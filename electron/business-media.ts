import { randomUUID } from 'node:crypto';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiLocalAppScenarioJobSpec } from '@nimiplatform/sdk';

import type {
  NimiAIConfigEffectiveSelection,
  NimiAIConfigSnapshot,
  NimiCapabilityProfile,
} from '@nimiplatform/sdk/ai';

const IMAGE_DIALECTS_WITHOUT_QUALITY = new Set([
  'sdcpp.diffusion',
  'flux.async',
  'gemini.images',
  'stability.images',
  'minimax.images',
  'luma.agents',
  'kling.async',
  'kling.omni_image',
]);

const IMAGE_DIALECTS_WITHOUT_STYLE = new Set([
  'sdcpp.diffusion',
  'flux.async',
  'gemini.images',
  'openrouter.images',
  'xai.images',
  'ideogram.images',
  'minimax.images',
  'kling.async',
  'kling.omni_image',
]);

function mediaError(
  message: string,
  reasonCode: 'AI_INPUT_INVALID' | 'AI_MEDIA_OPTION_UNSUPPORTED',
): Error & { reasonCode: string } {
  return Object.assign(new Error(message), { reasonCode });
}

async function defaultSpeechVoice(snapshot: NimiAIConfigSnapshot) {
  const { extractAudioSynthesizeDefaultVoice } = await import('@nimiplatform/kit/core/openai-compat');
  return extractAudioSynthesizeDefaultVoice(snapshot);
}

function resolveCapabilityProfile(
  selection: NimiAIConfigEffectiveSelection,
): NimiCapabilityProfile | undefined {
  if (selection.capabilityProfile) return selection.capabilityProfile;
  if (selection.resource?.oneofKind === 'local') return selection.resource.local?.capabilityProfile;
  if (selection.resource?.oneofKind === 'cloud') return selection.resource.cloud?.target?.capabilityProfile;
  if (selection.resource?.oneofKind === 'external') return selection.resource.external?.target?.capabilityProfile;
  return undefined;
}

function resolveImageWireDialect(
  selection: NimiAIConfigEffectiveSelection,
  profile: NimiCapabilityProfile | undefined,
): string {
  const raw = profile?.wireDialect
    || (selection.resource?.oneofKind === 'local'
      ? selection.resource.local?.implementation?.driverDialect
      : selection.resource?.oneofKind === 'cloud'
        ? selection.resource.cloud?.target?.target?.wireDialect
        : '')
    || '';
  return raw.trim().toLowerCase();
}

function normalizeSpeechFormat(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === 'wave') return 'wav';
  if (lower === 'mpeg') return 'mp3';
  return lower;
}

function isValidStableDiffusionSize(size: string): boolean {
  const match = /^(\d+)x(\d+)$/i.exec(size);
  if (!match) return false;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= 64 && width <= 4096 && width % 8 === 0
    && height >= 64 && height <= 4096 && height % 8 === 0;
}

function requireReadySelection(
  snapshot: NimiAIConfigSnapshot,
  capabilityContract: string,
  missingMessage: string,
): NimiAIConfigEffectiveSelection {
  const match = snapshot.effectiveSelections.find((row) => row.capabilityContract === capabilityContract);
  if (match?.state !== 'ready' || !snapshot.revision || snapshot.revision === '0') {
    throw mediaError(missingMessage, 'AI_INPUT_INVALID');
  }
  return match;
}

function speechSelection(snapshot: NimiAIConfigSnapshot) {
  const speech = requireReadySelection(
    snapshot,
    'audio.synthesize',
    'Choose an available speech model in Nimi Center.',
  );
  const loadout = speech.resource?.oneofKind === 'local' ? speech.resource.local : null;
  return {
    selection: speech,
    pinned: {
      expectedRevision: snapshot.revision,
      ...(loadout?.loadoutRef && speech.localLoadoutRevision ? {
        expectedLocalLoadoutRef: loadout.loadoutRef,
        expectedLocalLoadoutRevision: speech.localLoadoutRevision,
      } : {}),
    },
  };
}

const CHUNK_BYTES = 512 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const DECLARED_SLOT_CONTRACTS = Object.freeze([
  { slotId: 'main', capabilityContract: 'text.generate' },
  { slotId: 'embed', capabilityContract: 'text.embed' },
  { slotId: 'speech', capabilityContract: 'audio.synthesize' },
  { slotId: 'transcribe', capabilityContract: 'audio.transcribe' },
  { slotId: 'image', capabilityContract: 'image.generate' },
  { slotId: 'video', capabilityContract: 'video.generate' },
] as const);
const terminal = (status: string) => ['completed', 'failed', 'canceled', 'timeout'].includes(status);
function object(value: unknown, keys: string[]): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !keys.includes(key))) throw new Error('Invalid media business input.');
  return value as Record<string, any>;
}
function text(value: unknown, optional = false): string {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || (!optional && !value.trim())) throw new Error('Invalid media text input.');
  return value;
}
function normalizeAudioUploadMime(raw: string): 'audio/wav' | 'audio/mpeg' | 'audio/flac' {
  const normalized = raw.trim().toLowerCase().split(';', 1)[0] ?? '';
  if (normalized === 'audio/wav' || normalized === 'audio/x-wav' || normalized === 'audio/wave') return 'audio/wav';
  if (normalized === 'audio/mpeg' || normalized === 'audio/mp3') return 'audio/mpeg';
  if (normalized === 'audio/flac' || normalized === 'audio/x-flac') return 'audio/flac';
  throw new Error(`Unsupported transcription audio MIME type: ${raw}`);
}

function requestId(value: unknown): string {
  const id = text(value);
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid media submission identity.');
  return id;
}
function jobProjection(job: any) {
  return { ...job, artifacts: job.artifacts.map(({ bytes: _bytes, ...artifact }: any) => artifact) };
}

/** App-owned media calls on the same verified Kit business services as text.
 * Binary chunks stay below the existing pipe frame limit; no provider custody
 * or generic Runtime dispatch is given to the Python business process. */
// @nimi-authority: rule.nimi.platform.app-ecosystem.p-scaf-016b
export class DeepTutorBusinessMedia {
  private uploads = new Map<string, { bytes: Buffer; offset: number }>();
  private artifact: { key: string; bytes: Uint8Array; mimeType: string } | undefined;
  clear() { this.uploads.clear(); this.artifact = undefined; }

  async request(operation: string, raw: unknown, services: NimiElectronAppBusinessServices, guard: () => void, signal: AbortSignal) {
    if (operation === 'media.config') {
      object(raw, []);
      const selections = [];
      let revision = '0';
      for (const { slotId, capabilityContract } of DECLARED_SLOT_CONTRACTS) {
        const snapshot = await services.aiConfig.get({ slotId });
        guard();
        if (slotId === 'main') revision = snapshot.revision;
        const match = snapshot.effectiveSelections.find((row) => row.capabilityContract === capabilityContract);
        if (match) selections.push({ capabilityContract, state: match.state, reasons: match.reasons });
      }
      return { revision, selections };
    }
    if (operation === 'media.voices') {
      object(raw, []);
      const snapshot = await services.aiConfig.get({ slotId: 'speech' });
      guard();
      const { selection, pinned } = speechSelection(snapshot);
      const speechDetail = resolveCapabilityProfile(selection)?.detail;
      const speechCaps = speechDetail?.oneofKind === 'speech' ? speechDetail.speech : undefined;
      if (speechCaps?.supportedVoiceRefKinds?.length && !speechCaps.supportedVoiceRefKinds.includes('preset')) {
        throw mediaError(
          'The current speech model does not support preset speaker voices. Choose a preset-voice speech model in Nimi Center.',
          'AI_MEDIA_OPTION_UNSUPPORTED',
        );
      }
      const selected = await defaultSpeechVoice(snapshot);
      guard();
      const voices = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId: 'speech' });
      guard();
      if (voices.kind !== 'preset-voices') throw new Error('Nimi returned an unexpected voice list.');
      return { selected, selection: pinned, voices: voices.options.map(voice => voice.voiceId) };
    }
    if (operation === 'media.audio.begin') {
      const input = object(raw, ['sizeBytes']);
      if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > MAX_AUDIO_BYTES || this.uploads.size >= 4) throw new Error('Audio upload exceeds the App limit.');
      const id = randomUUID();
      this.uploads.set(id, { bytes: Buffer.alloc(input.sizeBytes), offset: 0 });
      return { id };
    }
    if (operation === 'media.audio.chunk') {
      const input = object(raw, ['id', 'offset', 'bytes']);
      const upload = this.uploads.get(text(input.id));
      const encoded = text(input.bytes);
      const bytes = Buffer.from(encoded, 'base64');
      if (!upload || input.offset !== upload.offset || !bytes.length || bytes.length > CHUNK_BYTES
        || bytes.toString('base64') !== encoded || upload.offset + bytes.length > upload.bytes.length) throw new Error('Invalid audio chunk.');
      bytes.copy(upload.bytes, upload.offset); upload.offset += bytes.length;
      return { offset: upload.offset };
    }
    if (operation === 'media.audio.release') {
      const input = object(raw, ['id']); this.uploads.delete(text(input.id)); return { released: true };
    }
    if (operation === 'media.submit') {
      const input = object(raw, ['requestId', 'type', 'parameters', 'audioId']);
      const id = requestId(input.requestId);
      let spec: NimiLocalAppScenarioJobSpec;
      let slotId: 'speech' | 'transcribe' | 'image' | 'video';
      let pinnedSpeech: ReturnType<typeof speechSelection>['pinned'] | undefined;
      if (input.type === 'speech-synthesize') {
        slotId = 'speech';
        const p = object(input.parameters, ['text', 'voice', 'format', 'selection']);
        const voice = text(p.voice, true).trim();
        const format = text(p.format, true).trim();
        const snapshot = await services.aiConfig.get({ slotId });
        guard();
        const currentSpeech = speechSelection(snapshot);
        if (p.selection !== undefined) {
          const expected = object(p.selection, ['expectedRevision', 'expectedLocalLoadoutRef', 'expectedLocalLoadoutRevision']);
          pinnedSpeech = currentSpeech.pinned;
          if (expected.expectedRevision !== pinnedSpeech.expectedRevision
            || expected.expectedLocalLoadoutRef !== pinnedSpeech.expectedLocalLoadoutRef
            || expected.expectedLocalLoadoutRevision !== pinnedSpeech.expectedLocalLoadoutRevision) {
            throw new Error('Speech settings changed. Start a new audio overview to use the new settings.');
          }
        }
        const speechDetail = resolveCapabilityProfile(currentSpeech.selection)?.detail;
        const speechCaps = speechDetail?.oneofKind === 'speech' ? speechDetail.speech : undefined;
        if (format && speechCaps?.supportedAudioFormats?.length) {
          const normalizedFormat = normalizeSpeechFormat(format);
          const supportedFormats = speechCaps.supportedAudioFormats.map(normalizeSpeechFormat);
          if (!supportedFormats.includes(normalizedFormat)) {
            throw mediaError(
              `The current speech model does not support audio format "${format}". Supported formats: ${speechCaps.supportedAudioFormats.join(', ')}.`,
              'AI_MEDIA_OPTION_UNSUPPORTED',
            );
          }
        }
        const presetSupported = !speechCaps?.supportedVoiceRefKinds?.length
          || speechCaps.supportedVoiceRefKinds.includes('preset');
        let voiceRef: { readonly type: 'preset' | 'voice-asset'; readonly id: string } | null;
        if (voice) {
          if (!presetSupported) {
            throw mediaError(
              'Choose a speaker voice supported by the current speech model in Nimi Center. The current speech model does not support preset voices.',
              'AI_MEDIA_OPTION_UNSUPPORTED',
            );
          }
          const voices = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId });
          guard();
          if (voices.kind !== 'preset-voices' || !voices.options.some(option => option.voiceId === voice)) {
            throw mediaError(
              'Choose a speaker voice supported by the current speech model in Nimi Center.',
              'AI_MEDIA_OPTION_UNSUPPORTED',
            );
          }
          voiceRef = { type: 'preset', id: voice };
        } else {
          if (!presetSupported) {
            throw mediaError(
              'The current speech model requires a reference voice and has no default preset voice. Choose a preset-voice speech model in Nimi Center.',
              'AI_MEDIA_OPTION_UNSUPPORTED',
            );
          }
          const configuredVoice = await defaultSpeechVoice(snapshot);
          guard();
          if (configuredVoice) {
            voiceRef = configuredVoice;
          } else {
            const voices = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId });
            guard();
            if (voices.kind !== 'preset-voices') throw new Error('Nimi returned an unexpected voice list.');
            if (voices.options.length > 0 || speechCaps?.supportedVoiceRefKinds?.includes('preset')) {
              throw mediaError(
                'Choose a default speaker voice for the speech model in Nimi Center.',
                'AI_INPUT_INVALID',
              );
            }
            voiceRef = null;
          }
        }
        spec = {
          type: 'speech-synthesize',
          text: text(p.text),
          language: '',
          audioFormat: format,
          emotion: '',
          voiceRef,
          timingMode: 'none',
          voiceRenderHints: null,
        };
      } else if (input.type === 'speech-transcribe') {
        slotId = 'transcribe';
        const p = object(input.parameters, ['mimeType', 'language', 'timestamps']);
        const upload = this.uploads.get(text(input.audioId));
        if (!upload || upload.offset !== upload.bytes.length || typeof p.timestamps !== 'boolean') throw new Error('Incomplete transcription input.');
        const mimeType = normalizeAudioUploadMime(text(p.mimeType));
        const source = await services.ai.artifacts.uploadStream({ body: upload.bytes, mimeType, signal });
        guard();
        const uploaded = mimeType === 'audio/flac'
          ? await services.ai.artifacts.upload({
              source: { kind: 'artifact', artifactId: source.artifactId },
              mimeType: 'audio/wav',
              audioPreparation: { profile: 'canonical-pcm-v1' },
            })
          : source;
        guard();
        spec = {
          type: 'speech-transcribe',
          mimeType: uploaded.mimeType,
          language: text(p.language, true),
          timestamps: p.timestamps,
          prompt: '',
          responseFormat: '',
          inputs: [{ role: 'source', mediaKind: 'audio', ref: { artifactId: uploaded.artifactId } }],
        };
        this.uploads.delete(input.audioId);
      } else if (input.type === 'image-generate') {
        slotId = 'image';
        const p = object(input.parameters, ['prompt', 'size', 'quality', 'style', 'n']);
        if (!Number.isInteger(p.n) || p.n < 1 || p.n > 4) {
          throw mediaError('Invalid image count.', 'AI_INPUT_INVALID');
        }
        const prompt = text(p.prompt);
        const size = text(p.size, true).trim();
        const quality = text(p.quality, true).trim();
        const style = text(p.style, true).trim();
        const snapshot = await services.aiConfig.get({ slotId });
        guard();
        const imageSelection = requireReadySelection(
          snapshot,
          'image.generate',
          'Choose an available image model in Nimi Center.',
        );
        const capabilityProfile = resolveCapabilityProfile(imageSelection);
        const imageProfile = capabilityProfile?.detail?.oneofKind === 'image'
          ? capabilityProfile.detail.image
          : undefined;
        const wireDialect = resolveImageWireDialect(imageSelection, capabilityProfile);
        const isLocalRoute = imageSelection.resource?.oneofKind === 'local';
        if (typeof imageProfile?.maxN === 'number' && imageProfile.maxN > 0 && p.n > imageProfile.maxN) {
          throw mediaError(
            `The current image model supports at most ${imageProfile.maxN} image(s) per request.`,
            'AI_MEDIA_OPTION_UNSUPPORTED',
          );
        }
        if (size) {
          if (imageProfile?.supportedSizes?.length) {
            const matched = imageProfile.supportedSizes.some(
              (allowed) => allowed.trim().toLowerCase() === size.toLowerCase(),
            );
            if (!matched) {
              throw mediaError(
                `The current image model does not support size "${size}". Supported sizes: ${imageProfile.supportedSizes.join(', ')}.`,
                'AI_MEDIA_OPTION_UNSUPPORTED',
              );
            }
          } else if (isLocalRoute && (wireDialect === 'sdcpp.diffusion' || !wireDialect)) {
            if (!isValidStableDiffusionSize(size)) {
              throw mediaError(
                `The current local image model requires size WIDTHxHEIGHT in multiples of 8 from 64 through 4096 (got "${size}").`,
                'AI_MEDIA_OPTION_UNSUPPORTED',
              );
            }
          }
        }
        if (quality && (isLocalRoute || IMAGE_DIALECTS_WITHOUT_QUALITY.has(wireDialect))) {
          throw mediaError(
            `The current image model does not support the "quality" option ("${quality}"). Omit quality or choose a compatible image model in Nimi Center.`,
            'AI_MEDIA_OPTION_UNSUPPORTED',
          );
        }
        if (style && (isLocalRoute || IMAGE_DIALECTS_WITHOUT_STYLE.has(wireDialect))) {
          throw mediaError(
            `The current image model does not support the "style" option ("${style}"). Omit style or choose a compatible image model in Nimi Center.`,
            'AI_MEDIA_OPTION_UNSUPPORTED',
          );
        }
        spec = {
          type: 'image-generate',
          prompt,
          negativePrompt: '',
          n: p.n,
          size,
          aspectRatio: '',
          quality,
          style,
        };
      } else if (input.type === 'video-generate') {
        slotId = 'video';
        const p = object(input.parameters, ['prompt', 'ratio', 'durationSec', 'resolution']);
        if (p.durationSec !== undefined && (!Number.isFinite(p.durationSec) || p.durationSec <= 0)) throw new Error('Invalid video duration.');
        const prompt = text(p.prompt);
        spec = {
          type: 'video-generate',
          prompt,
          negativePrompt: '',
          mode: 't2v',
          inputs: [],
          options: {
            ratio: text(p.ratio, true),
            resolution: text(p.resolution, true),
            ...(p.durationSec === undefined ? {} : { durationSeconds: p.durationSec }),
          },
        };
      } else throw new Error('Unsupported media task.');
      const result = await services.ai.scenarioJobs.submit(spec, {
        clientSubmissionId: id,
        selection: { slotId, ...pinnedSpeech },
      });
      guard(); return jobProjection(result.job);
    }
    if (operation === 'media.lookup') {
      const input = object(raw, ['requestId']);
      const result = await services.ai.scenarioJobs.lookupSubmission(requestId(input.requestId));
      guard(); return jobProjection(result.job);
    }
    if (operation === 'media.get' || operation === 'media.cancel') {
      const input = object(raw, ['jobId']);
      const id = text(input.jobId);
      const result = operation === 'media.get' ? await services.ai.scenarioJobs.get(id)
        : await services.ai.scenarioJobs.cancel(id, 'DeepTutor user stopped the media task');
      guard(); return jobProjection(result.job);
    }
    if (operation === 'media.artifact') {
      const input = object(raw, ['jobId', 'artifactId', 'offset']);
      const key = text(input.jobId) + ':' + text(input.artifactId);
      if (!Number.isSafeInteger(input.offset) || input.offset < 0) throw new Error('Invalid artifact offset.');
      if (this.artifact?.key !== key) {
        const { job } = await services.ai.scenarioJobs.get(input.jobId); guard();
        if (!terminal(job.status) || job.status !== 'completed' || !job.artifacts.some(a => a.artifactId === input.artifactId)) throw new Error('Media artifact is not a completed result.');
        const artifact = await services.ai.artifacts.read(input.artifactId); guard();
        this.artifact = { key, bytes: artifact.bytes, mimeType: artifact.mimeType };
      }
      const artifact = this.artifact;
      if (input.offset >= artifact.bytes.length) throw new Error('Artifact offset exceeds the result.');
      const bytes = artifact.bytes.subarray(input.offset, input.offset + CHUNK_BYTES);
      const result = { bytes: Buffer.from(bytes).toString('base64'), sizeBytes: artifact.bytes.length, mimeType: artifact.mimeType, offset: input.offset };
      if (input.offset + bytes.length === artifact.bytes.length) this.artifact = undefined;
      return result;
    }
    throw new Error('Unsupported DeepTutor media operation.');
  }
}
