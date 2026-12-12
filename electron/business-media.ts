import { randomUUID } from 'node:crypto';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiLocalAppScenarioJobSpec } from '@nimiplatform/sdk';

import type { NimiAIConfigSnapshot } from '@nimiplatform/sdk/ai';

async function defaultSpeechVoice(snapshot: NimiAIConfigSnapshot) {
  const { extractAudioSynthesizeDefaultVoice } = await import('@nimiplatform/kit/core/openai-compat');
  return extractAudioSynthesizeDefaultVoice(snapshot);
}

function speechSelection(snapshot: NimiAIConfigSnapshot) {
  const speech = snapshot.effectiveSelections.find(row => row.capabilityContract === 'audio.synthesize');
  if (speech?.state !== 'ready' || !snapshot.revision || snapshot.revision === '0') {
    throw new Error('Choose an available speech model in Nimi Center.');
  }
  const loadout = speech.resource?.oneofKind === 'local' ? speech.resource.local : null;
  return {
    expectedRevision: snapshot.revision,
    ...(loadout?.loadoutRef && speech.localLoadoutRevision ? {
      expectedLocalLoadoutRef: loadout.loadoutRef,
      expectedLocalLoadoutRevision: speech.localLoadoutRevision,
    } : {}),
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
      const selection = speechSelection(snapshot);
      const selected = await defaultSpeechVoice(snapshot);
      guard();
      const voices = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId: 'speech' });
      guard();
      if (voices.kind !== 'preset-voices') throw new Error('Nimi returned an unexpected voice list.');
      return { selected, selection, voices: voices.options.map(voice => voice.voiceId) };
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
      let pinnedSpeech: ReturnType<typeof speechSelection> | undefined;
      if (input.type === 'speech-synthesize') {
        slotId = 'speech';
        const p = object(input.parameters, ['text', 'voice', 'format', 'selection']);
        const voice = text(p.voice, true);
        const snapshot = await services.aiConfig.get({ slotId });
        guard();
        if (p.selection !== undefined) {
          const expected = object(p.selection, ['expectedRevision', 'expectedLocalLoadoutRef', 'expectedLocalLoadoutRevision']);
          pinnedSpeech = speechSelection(snapshot);
          if (expected.expectedRevision !== pinnedSpeech.expectedRevision
            || expected.expectedLocalLoadoutRef !== pinnedSpeech.expectedLocalLoadoutRef
            || expected.expectedLocalLoadoutRevision !== pinnedSpeech.expectedLocalLoadoutRevision) {
            throw new Error('Speech settings changed. Start a new audio overview to use the new settings.');
          }
        }
        const voiceRef = voice
          ? { type: 'preset' as const, id: voice }
          : await defaultSpeechVoice(snapshot);
        guard();
        if (voice) {
          const voices = await services.aiConfig.listOptions({ kind: 'preset-voices', slotId });
          guard();
          if (voices.kind !== 'preset-voices' || !voices.options.some(option => option.voiceId === voice)) {
            throw new Error('Choose a speaker voice supported by the current speech model in Nimi Center.');
          }
        }
        spec = { type: 'speech-synthesize', text: text(p.text), language: '', audioFormat: text(p.format, true),
          emotion: '', voiceRef, timingMode: 'none', voiceRenderHints: null };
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
        if (!Number.isInteger(p.n) || p.n < 1 || p.n > 4) throw new Error('Invalid image count.');
        spec = {
          type: 'image-generate',
          prompt: text(p.prompt),
          negativePrompt: '',
          n: p.n,
          size: text(p.size, true),
          aspectRatio: '',
          quality: text(p.quality, true),
          style: text(p.style, true),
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
