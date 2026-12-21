import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const built = await build({ entryPoints: ['electron/business-media.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { DeepTutorBusinessMedia } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('media uses only four closed public Jobs with Wave D1 slot selections and preserves task controls', async () => {
  const media = new DeepTutorBusinessMedia(); const calls = [];
  const services = {
    aiConfig: {
      get: async ({ slotId }) => {
        if (slotId === 'speech') {
          return {
            revision: '3',
            effectiveSelections: [
              { capabilityContract: 'audio.synthesize', state: 'ready', resource: { oneofKind: 'cloud' } },
            ],
            config: {
              capabilities: [
                { capabilityContract: 'audio.synthesize', defaults: { voiceId: 'current' } },
              ],
            },
          };
        }
        assert.equal(slotId, 'image');
        return {
          revision: '3',
          effectiveSelections: [
            {
              capabilityContract: 'image.generate',
              state: 'ready',
              resource: { oneofKind: 'cloud', cloud: { target: { target: { wireDialect: 'openai.images' } } } },
            },
          ],
        };
      },
      listOptions: async () => ({ kind: 'preset-voices', options: [{ voiceId: 'selected-preset', name: 'Selected' }] }),
    },
    ai: {
      scenarioJobs: {
        submit: async (spec, options) => {
          calls.push({ spec, options });
          return { job: { jobId: 'job', scenarioType: spec.type, status: 'submitted', artifacts: [] } };
        },
      },
    },
  };
  await media.request('media.submit', { requestId: 'speech', type: 'speech-synthesize', parameters: { text: '中文朗读', voice: 'selected-preset', format: 'wav' } }, services, () => {});
  await media.request('media.submit', { requestId: 'image', type: 'image-generate', parameters: { prompt: '学习插图', size: '', quality: '', style: '', n: 3 } }, services, () => {});
  await media.request('media.submit', { requestId: 'video', type: 'video-generate', parameters: { prompt: '运动轨迹', ratio: '16:9', durationSec: 5, resolution: '720p' } }, services, () => {});
  assert.equal(calls[0].spec.voiceRef.id, 'selected-preset');
  assert.equal(calls[0].spec.text, '中文朗读');
  assert.deepEqual(calls[0].options.selection, { slotId: 'speech' });
  assert.equal(calls[1].spec.n, 3);
  assert.equal(calls[1].spec.size, '');
  assert.deepEqual(calls[1].options.selection, { slotId: 'image' });
  assert.equal(calls[2].spec.mode, 't2v');
  assert.deepEqual(calls[2].spec.inputs, []);
  assert.equal(calls[2].spec.options.durationSeconds, 5);
  assert.equal(calls[2].spec.options.ratio, '16:9');
  assert.deepEqual(calls[2].options.selection, { slotId: 'video' });
  assert.deepEqual(calls.map(c => c.options.clientSubmissionId), ['speech', 'image', 'video']);
  await media.request('media.submit', { requestId: 'current-voice', type: 'speech-synthesize', parameters: { text: 'hello', voice: '', format: '' } }, services, () => {});
  assert.deepEqual(calls[3].spec.voiceRef, { type: 'preset', id: 'current' });
  assert.deepEqual((await media.request('media.voices', {}, services, () => {})).selected, calls[3].spec.voiceRef);
  await assert.rejects(media.request('media.submit', { requestId: 'missing-voice', type: 'speech-synthesize', parameters: { text: 'hello', voice: 'wrong', format: '' } }, services, () => {}), /Choose a speaker voice/);
  assert.equal(calls.length, 4);
  await assert.rejects(media.request('media.submit', { requestId: 'bad', type: 'voice-create', parameters: {} }, services, () => {}), /Unsupported/);
  await assert.rejects(media.request('media.submit', { requestId: 'bad', type: 'image-generate', parameters: { prompt: 'x', n: 1, provider: 'private' } }, services, () => {}), /Invalid/);
});

test('an audio overview pins both roles to one speech revision and local loadout', async () => {
  const media = new DeepTutorBusinessMedia();
  const submissions = [];
  let revision = '4';
  let voice = 'A';
  let localRevision = '9';
  let local = true;
  const services = {
    aiConfig: {
      get: async ({ slotId }) => {
        assert.equal(slotId, 'speech');
        return {
          revision,
          config: { capabilities: [
            { capabilityContract: 'audio.synthesize', defaults: { voiceId: voice } },
          ] },
          effectiveSelections: [{
            capabilityContract: 'audio.synthesize', state: 'ready',
            ...(local ? {
              localLoadoutRevision: localRevision,
              resource: { oneofKind: 'local', local: { loadoutRef: 'session-speakers' } },
            } : { resource: { oneofKind: 'cloud' } }),
          }],
        };
      },
      listOptions: async () => ({ kind: 'preset-voices', options: [{ voiceId: 'A' }, { voiceId: 'B' }] }),
    },
    ai: { scenarioJobs: { submit: async (spec, options) => {
      submissions.push({ voice: spec.voiceRef, selection: options.selection });
      return { job: { jobId: 'job', scenarioType: spec.type, status: 'submitted', artifacts: [] } };
    } } },
  };
  const request = (op, input) => media.request(op, input, services, () => {});
  const { selection, selected } = await request('media.voices', {});
  const submit = (id, speaker) => request('media.submit', {
    requestId: id, type: 'speech-synthesize', parameters: { text: id, voice: speaker, format: 'mp3', selection },
  });
  assert.equal(selected.id, 'A');
  assert.deepEqual(selection, {
    expectedRevision: '4', expectedLocalLoadoutRef: 'session-speakers', expectedLocalLoadoutRevision: '9',
  });
  await submit('host', '');
  await submit('expert', 'B');
  assert.deepEqual(submissions.map(row => row.voice.id), ['A', 'B']);
  for (const row of submissions) assert.deepEqual(row.selection, { slotId: 'speech', ...selection });
  localRevision = '10';
  await assert.rejects(submit('next-expert', 'B'), /Speech settings changed/);
  localRevision = '9';
  revision = '5';
  voice = 'B';
  await assert.rejects(submit('next-host', ''), /Speech settings changed/);
  assert.equal(submissions.length, 2);
  local = false;
  assert.deepEqual((await request('media.voices', {})).selection, { expectedRevision: '5' });
});

test('media readiness only accepts the assigned slot and propagates configuration and session errors', async () => {
  const media = new DeepTutorBusinessMedia();
  const services = { aiConfig: { get: async ({ slotId }) => ({
    revision: slotId === 'main' ? '1' : '2',
    effectiveSelections: slotId === 'embed'
      ? [{ capabilityContract: 'audio.synthesize', state: 'ready', reasons: [] }]
      : [],
  }) } };
  assert.deepEqual(await media.request('media.config', {}, services, () => {}), { revision: '1', selections: [] });
  await assert.rejects(media.request('media.config', {}, services, () => { throw new Error('revoked'); }), /revoked/);
  services.aiConfig.get = async () => { throw new Error('unavailable'); };
  await assert.rejects(media.request('media.config', {}, services, () => {}), /unavailable/);
});

test('audio larger than a pipe frame uploads as artifact and reaches Wave D1 speech-transcribe unchanged', async () => {
  const media = new DeepTutorBusinessMedia(); const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 137);
  const signal = new AbortController().signal;
  let uploadedAudio;
  let receivedSpec;
  let receivedOptions;
  const services = {
    ai: {
      artifacts: {
        uploadStream: async (input) => {
          uploadedAudio = input;
          return { artifactId: 'art-audio-1', mimeType: input.mimeType };
        },
      },
      scenarioJobs: {
        submit: async (spec, options) => {
          receivedSpec = spec;
          receivedOptions = options;
          return { job: { scenarioType: spec.type, status: 'submitted', artifacts: [] } };
        },
      },
    },
  };
  const { id } = await media.request('media.audio.begin', { sizeBytes: bytes.length }, services, () => {}, signal);
  await assert.rejects(media.request('media.audio.chunk', { id, offset: 1, bytes: 'YQ==' }, services, () => {}, signal), /Invalid/);
  for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
    await media.request('media.audio.chunk', { id, offset, bytes: bytes.subarray(offset, offset + 512 * 1024).toString('base64') }, services, () => {}, signal);
  }
  await media.request('media.submit', { requestId: 'transcription', type: 'speech-transcribe', audioId: id, parameters: { mimeType: 'audio/wav', language: 'zh', timestamps: true } }, services, () => {}, signal);
  assert.deepEqual(uploadedAudio.body, bytes);
  assert.equal(uploadedAudio.signal, signal);
  assert.equal(uploadedAudio.mimeType, 'audio/wav');
  assert.deepEqual(receivedSpec.inputs, [{ role: 'source', mediaKind: 'audio', ref: { artifactId: 'art-audio-1' } }]);
  assert.equal(receivedSpec.timestamps, true);
  assert.equal(receivedSpec.mimeType, 'audio/wav');
  assert.deepEqual(receivedOptions.selection, { slotId: 'transcribe' });
  await assert.rejects(media.request('media.submit', { requestId: 'again', type: 'speech-transcribe', audioId: id, parameters: { mimeType: 'audio/wav', timestamps: false } }, services, () => {}, signal), /Incomplete/);
});

test('FLAC transcription prepares the streamed artifact and submits the resulting WAV', async () => {
  const media = new DeepTutorBusinessMedia();
  const signal = new AbortController().signal;
  const services = { ai: {
    artifacts: {
      async uploadStream(input) {
        assert.deepEqual(input, { body: Buffer.from([1, 2]), mimeType: 'audio/flac', signal });
        return { artifactId: 'source-flac', mimeType: 'audio/flac' };
      },
      async upload(input) {
        assert.deepEqual(input, { source: { kind: 'artifact', artifactId: 'source-flac' },
          mimeType: 'audio/wav', audioPreparation: { profile: 'canonical-pcm-v1' } });
        return { artifactId: 'prepared-wav', mimeType: 'audio/wav' };
      },
    },
    scenarioJobs: { async submit(spec) {
      assert.equal(spec.mimeType, 'audio/wav');
      assert.equal(spec.inputs[0].ref.artifactId, 'prepared-wav');
      return { job: { jobId: 'job', status: 'submitted', artifacts: [] } };
    } },
  } };
  const request = (operation, input) => media.request(operation, input, services, () => {}, signal);
  const { id } = await request('media.audio.begin', { sizeBytes: 2 });
  await request('media.audio.chunk', { id, offset: 0, bytes: Buffer.from([1, 2]).toString('base64') });
  await request('media.submit', { requestId: 'flac', type: 'speech-transcribe', audioId: id,
    parameters: { mimeType: 'audio/flac', language: 'en', timestamps: false } });
});

test('completed artifact bytes round-trip in bounded chunks, and invalidation retires uploads', async () => {
  const media = new DeepTutorBusinessMedia(); const bytes = Buffer.alloc(2 * 1024 * 1024 + 39, 211); let reads = 0;
  const services = {
    ai: {
      scenarioJobs: { get: async () => ({ job: { status: 'completed', artifacts: [{ artifactId: 'artifact' }] } }) },
      artifacts: { read: async () => { reads++; return { bytes, mimeType: 'video/mp4' }; } },
    },
  };
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += 512 * 1024) {
    const result = await media.request('media.artifact', { jobId: 'job', artifactId: 'artifact', offset }, services, () => {});
    assert.equal(result.sizeBytes, bytes.length);
    assert.equal(result.offset, offset);
    parts.push(Buffer.from(result.bytes, 'base64'));
  }
  assert.deepEqual(Buffer.concat(parts), bytes);
  assert.equal(reads, 1);
  const { id } = await media.request('media.audio.begin', { sizeBytes: 1 }, services, () => {});
  media.clear();
  await assert.rejects(media.request('media.audio.chunk', { id, offset: 0, bytes: 'YQ==' }, services, () => {}), /Invalid/);
  await assert.rejects(media.request('media.artifact', { jobId: 'job', artifactId: 'foreign', offset: 0 }, services, () => {}), /not a completed/);
});

test('speech preserves explicit voice, rejects unsupported voice/format, and prompts clearly when speech or default voice is unconfigured', async () => {
  const media = new DeepTutorBusinessMedia();
  const submitted = [];
  let speechSnapshot;
  let presetOptions = [{ voiceId: 'vivian', name: 'Vivian' }, { voiceId: 'serena', name: 'Serena' }];
  const services = {
    aiConfig: {
      get: async ({ slotId }) => {
        assert.equal(slotId, 'speech');
        return speechSnapshot;
      },
      listOptions: async ({ kind, slotId }) => {
        assert.equal(kind, 'preset-voices');
        assert.equal(slotId, 'speech');
        return { kind: 'preset-voices', options: presetOptions };
      },
    },
    ai: {
      scenarioJobs: {
        submit: async (spec, options) => {
          submitted.push({ spec, options });
          return { job: { jobId: `job-${submitted.length}`, scenarioType: spec.type, status: 'submitted', artifacts: [] } };
        },
      },
    },
  };

  // 1. Unconfigured speech slot fails closed with actionable Nimi Center prompt.
  speechSnapshot = { revision: '0', effectiveSelections: [], config: null };
  await assert.rejects(
    media.request('media.submit', { requestId: 'unconfigured', type: 'speech-synthesize', parameters: { text: 'Hello', voice: '', format: '' } }, services, () => {}),
    (err) => /Choose an available speech model in Nimi Center/.test(err.message) && err.reasonCode === 'AI_INPUT_INVALID',
  );
  assert.equal(submitted.length, 0);

  // 2. Explicit user-selected voice is preserved even when defaults.voiceId is set to another voice (Struct form).
  speechSnapshot = {
    revision: '6',
    effectiveSelections: [{
      capabilityContract: 'audio.synthesize',
      state: 'ready',
      resource: { oneofKind: 'local', local: { loadoutRef: 'qwen3-tts' } },
      capabilityProfile: {
        wireDialect: 'audiocpp.tts',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'speech',
          speech: {
            supportedAudioFormats: ['wav'],
            supportedLanguages: ['en', 'zh'],
            supportsNativeStreaming: false,
            supportsLanguageSelection: true,
            supportsTimestamps: false,
            supportsDiarization: false,
            supportsVoiceCloning: false,
            supportedVoiceRefKinds: ['preset'],
            supportsSemitoneShift: false,
            supportsRange: false,
          },
        },
      },
    }],
    config: {
      capabilities: [{
        capabilityContract: 'audio.synthesize',
        defaults: { fields: { voiceId: { kind: { oneofKind: 'stringValue', stringValue: 'vivian' } } } },
      }],
    },
  };
  await media.request('media.submit', { requestId: 'explicit-voice', type: 'speech-synthesize', parameters: { text: 'Hello', voice: 'serena', format: 'wav' } }, services, () => {});
  assert.deepEqual(submitted[0].spec.voiceRef, { type: 'preset', id: 'serena' });

  // 3. Unsupported audio format fails closed clearly.
  await assert.rejects(
    media.request('media.submit', { requestId: 'bad-format', type: 'speech-synthesize', parameters: { text: 'Hello', voice: 'serena', format: 'mp3' } }, services, () => {}),
    (err) => /does not support audio format "mp3"/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );

  // 4. Unsupported explicit voice fails closed clearly without silent fallback.
  await assert.rejects(
    media.request('media.submit', { requestId: 'unsupported-voice', type: 'speech-synthesize', parameters: { text: 'Hello', voice: 'ghost-voice', format: 'wav' } }, services, () => {}),
    (err) => /Choose a speaker voice supported by the current speech model/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );

  // 5. No default voice configured on a preset-voice model fails closed (never silently picks options[0] or sends null).
  speechSnapshot = { ...speechSnapshot, config: { capabilities: [{ capabilityContract: 'audio.synthesize', defaults: {} }] } };
  await assert.rejects(
    media.request('media.submit', { requestId: 'missing-default-voice', type: 'speech-synthesize', parameters: { text: 'Hello', voice: '', format: 'wav' } }, services, () => {}),
    (err) => /Choose a default speaker voice/.test(err.message) && err.reasonCode === 'AI_INPUT_INVALID',
  );
  assert.equal(submitted.length, 1);

  // 6. Reference-voice-only speech model rejects both default and preset voices with clear feedback.
  speechSnapshot = {
    revision: '7',
    effectiveSelections: [{
      capabilityContract: 'audio.synthesize',
      state: 'ready',
      resource: { oneofKind: 'local', local: { loadoutRef: 'qwen3-clone' } },
      capabilityProfile: {
        wireDialect: 'audiocpp.tts',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'speech',
          speech: {
            supportedAudioFormats: ['wav'],
            supportedLanguages: [],
            supportsNativeStreaming: false,
            supportsLanguageSelection: false,
            supportsTimestamps: false,
            supportsDiarization: false,
            supportsVoiceCloning: true,
            supportedVoiceRefKinds: ['provider_voice_ref'],
            supportsSemitoneShift: false,
            supportsRange: false,
          },
        },
      },
    }],
    config: null,
  };
  await assert.rejects(
    media.request('media.submit', { requestId: 'clone-only-default', type: 'speech-synthesize', parameters: { text: 'Hello', voice: '', format: '' } }, services, () => {}),
    (err) => /requires a reference voice/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  await assert.rejects(
    media.request('media.submit', { requestId: 'clone-only-preset', type: 'speech-synthesize', parameters: { text: 'Hello', voice: 'vivian', format: '' } }, services, () => {}),
    (err) => /does not support preset voices/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );

  // 7. Single-voice model with no preset voices allows SDK direct-call voiceRef: null.
  presetOptions = [];
  speechSnapshot = {
    revision: '8',
    effectiveSelections: [{
      capabilityContract: 'audio.synthesize',
      state: 'ready',
      resource: { oneofKind: 'local', local: { loadoutRef: 'piper-single' } },
      capabilityProfile: {
        wireDialect: 'audiocpp.tts',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'speech',
          speech: {
            supportedAudioFormats: ['wav'],
            supportedLanguages: [],
            supportsNativeStreaming: false,
            supportsLanguageSelection: false,
            supportsTimestamps: false,
            supportsDiarization: false,
            supportsVoiceCloning: false,
            supportedVoiceRefKinds: [],
            supportsSemitoneShift: false,
            supportsRange: false,
          },
        },
      },
    }],
    config: null,
  };
  await media.request('media.submit', { requestId: 'single-voice', type: 'speech-synthesize', parameters: { text: 'Hello', voice: '', format: '' } }, services, () => {});
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].spec.voiceRef, null);
});

test('image generation enforces NimiImageCapabilityProfile without silent drops or model swaps', async () => {
  const media = new DeepTutorBusinessMedia();
  const submitted = [];
  let imageSnapshot;
  const services = {
    aiConfig: {
      get: async ({ slotId }) => {
        assert.equal(slotId, 'image');
        return imageSnapshot;
      },
    },
    ai: {
      scenarioJobs: {
        submit: async (spec, options) => {
          submitted.push({ spec, options });
          return { job: { jobId: `img-${submitted.length}`, scenarioType: spec.type, status: 'submitted', artifacts: [] } };
        },
      },
    },
  };

  // 1. Unconfigured image slot fails closed.
  imageSnapshot = { revision: '0', effectiveSelections: [], config: null };
  await assert.rejects(
    media.request('media.submit', { requestId: 'img-unconfigured', type: 'image-generate', parameters: { prompt: 'cell diagram', size: '', quality: '', style: '', n: 1 } }, services, () => {}),
    (err) => /Choose an available image model in Nimi Center/.test(err.message) && err.reasonCode === 'AI_INPUT_INVALID',
  );

  // 2. Local Stable Diffusion rejects quality, style, invalid WxH, and n > maxN without silently dropping params.
  imageSnapshot = {
    revision: '5',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      resource: {
        oneofKind: 'local',
        local: {
          loadoutRef: 'sd-local',
          implementation: { implementationId: 'sdxl', driverId: 'stablediffusion', driverDialect: 'sdcpp.diffusion' },
        },
      },
      capabilityProfile: {
        wireDialect: 'sdcpp.diffusion',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'image',
          image: {
            supportedBackgrounds: [],
            supportedControlTypes: [],
            supportedOutputFormats: ['png'],
            supportedSizes: [],
            supportedAspectRatios: [],
            maxN: 2,
            supportsNegativePrompt: true,
            supportsSeed: true,
            supportsStrength: true,
            supportedScales: [],
          },
        },
      },
    }],
  };
  await media.request('media.submit', { requestId: 'sd-valid', type: 'image-generate', parameters: { prompt: 'wave diagram', size: '1024x1024', quality: '  ', style: '', n: 2 } }, services, () => {});
  assert.equal(submitted.length, 1);
  assert.deepEqual(submitted[0].spec, {
    type: 'image-generate',
    prompt: 'wave diagram',
    negativePrompt: '',
    n: 2,
    size: '1024x1024',
    aspectRatio: '',
    quality: '',
    style: '',
  });
  await assert.rejects(
    media.request('media.submit', { requestId: 'sd-quality', type: 'image-generate', parameters: { prompt: 'wave', size: '', quality: 'hd', style: '', n: 1 } }, services, () => {}),
    (err) => /does not support the "quality" option/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  await assert.rejects(
    media.request('media.submit', { requestId: 'sd-style', type: 'image-generate', parameters: { prompt: 'wave', size: '', quality: '', style: 'vivid', n: 1 } }, services, () => {}),
    (err) => /does not support the "style" option/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  await assert.rejects(
    media.request('media.submit', { requestId: 'sd-bad-size', type: 'image-generate', parameters: { prompt: 'wave', size: '100x100', quality: '', style: '', n: 1 } }, services, () => {}),
    (err) => /multiples of 8/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  await assert.rejects(
    media.request('media.submit', { requestId: 'sd-max-n', type: 'image-generate', parameters: { prompt: 'wave', size: '', quality: '', style: '', n: 3 } }, services, () => {}),
    (err) => /supports at most 2 image\(s\)/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  assert.equal(submitted.length, 1);

  // 3. Cloud openai.images validates supportedSizes and preserves valid quality/style untouched.
  imageSnapshot = {
    revision: '6',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      resource: {
        oneofKind: 'cloud',
        cloud: { target: { target: { provider: 'openai', modelId: 'dall-e-3', wireDialect: 'openai.images' } } },
      },
      capabilityProfile: {
        wireDialect: 'openai.images',
        inputRoles: [],
        silentIgnoreFields: [],
        detail: {
          oneofKind: 'image',
          image: {
            supportedBackgrounds: [],
            supportedControlTypes: [],
            supportedOutputFormats: ['png'],
            supportedSizes: ['1024x1024', '1792x1024'],
            supportedAspectRatios: [],
            maxN: 4,
            supportsNegativePrompt: false,
            supportsSeed: false,
            supportsStrength: false,
            supportedScales: [],
          },
        },
      },
    }],
  };
  await media.request('media.submit', { requestId: 'oai-valid', type: 'image-generate', parameters: { prompt: 'optics', size: '1024x1024', quality: 'hd', style: 'vivid', n: 1 } }, services, () => {});
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].spec.size, '1024x1024');
  assert.equal(submitted[1].spec.quality, 'hd');
  assert.equal(submitted[1].spec.style, 'vivid');
  await assert.rejects(
    media.request('media.submit', { requestId: 'oai-bad-size', type: 'image-generate', parameters: { prompt: 'optics', size: '512x512', quality: 'hd', style: 'vivid', n: 1 } }, services, () => {}),
    (err) => /does not support size "512x512"/.test(err.message) && /1024x1024, 1792x1024/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  assert.equal(submitted.length, 2);

  // 4. Cloud dialect without quality/style support (gemini.images) rejects explicit quality/style.
  imageSnapshot = {
    revision: '7',
    effectiveSelections: [{
      capabilityContract: 'image.generate',
      state: 'ready',
      resource: {
        oneofKind: 'cloud',
        cloud: { target: { target: { provider: 'google', modelId: 'imagen-3', wireDialect: 'gemini.images' } } },
      },
      capabilityProfile: { wireDialect: 'gemini.images', inputRoles: [], silentIgnoreFields: [] },
    }],
  };
  await assert.rejects(
    media.request('media.submit', { requestId: 'gem-quality', type: 'image-generate', parameters: { prompt: 'optics', size: '', quality: 'high', style: '', n: 1 } }, services, () => {}),
    (err) => /does not support the "quality" option/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  await assert.rejects(
    media.request('media.submit', { requestId: 'gem-style', type: 'image-generate', parameters: { prompt: 'optics', size: '', quality: '', style: 'natural', n: 1 } }, services, () => {}),
    (err) => /does not support the "style" option/.test(err.message) && err.reasonCode === 'AI_MEDIA_OPTION_UNSUPPORTED',
  );
  assert.equal(submitted.length, 2);
});

test('media cancel stops active jobs cleanly and guard/clear prevent stale state retention', async () => {
  const media = new DeepTutorBusinessMedia();
  const canceled = [];
  const services = {
    ai: {
      scenarioJobs: {
        cancel: async (jobId, reason) => {
          canceled.push({ jobId, reason });
          return {
            job: {
              jobId,
              scenarioType: 'image-generate',
              status: 'canceled',
              artifacts: [{ artifactId: 'a1', bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' }],
            },
          };
        },
        get: async () => ({ job: { jobId: 'job-2', status: 'completed', artifacts: [{ artifactId: 'a2' }] } }),
      },
      artifacts: {
        read: async () => ({ bytes: Uint8Array.from([9, 8, 7]), mimeType: 'image/png' }),
      },
    },
  };
  const stopped = await media.request('media.cancel', { jobId: 'job-1' }, services, () => {});
  assert.equal(stopped.status, 'canceled');
  assert.equal('bytes' in stopped.artifacts[0], false);
  assert.deepEqual(canceled, [{ jobId: 'job-1', reason: 'DeepTutor user stopped the media task' }]);

  // An invalidated guard after artifact read must not retain artifact bytes.
  let calls = 0;
  await assert.rejects(
    media.request('media.artifact', { jobId: 'job-2', artifactId: 'a2', offset: 0 }, services, () => {
      calls += 1;
      if (calls === 2) throw new Error('NIMI_SESSION_CHANGED');
    }),
    /NIMI_SESSION_CHANGED/,
  );
  const { id } = await media.request('media.audio.begin', { sizeBytes: 4 }, services, () => {});
  media.clear();
  await assert.rejects(
    media.request('media.audio.chunk', { id, offset: 0, bytes: Buffer.from([1, 2, 3, 4]).toString('base64') }, services, () => {}),
    /Invalid audio chunk/,
  );
});
