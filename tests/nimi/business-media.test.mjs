import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const built = await build({ entryPoints: ['electron/business-media.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
const { DeepTutorBusinessMedia } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);

test('media uses only four closed public Jobs with Wave D1 slot selections and preserves task controls', async () => {
  const media = new DeepTutorBusinessMedia(); const calls = [];
  const services = {
    aiConfig: { listOptions: async () => ({ kind: 'preset-voices', options: [{ voiceId: 'selected-preset', name: 'Selected' }] }) },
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
  await assert.rejects(media.request('media.submit', { requestId: 'missing-voice', type: 'speech-synthesize', parameters: { text: 'hello', voice: '', format: '' } }, services, () => {}), /Choose a voice/);
  assert.equal(calls.length, 3);
  await assert.rejects(media.request('media.submit', { requestId: 'bad', type: 'voice-create', parameters: {} }, services, () => {}), /Unsupported/);
  await assert.rejects(media.request('media.submit', { requestId: 'bad', type: 'image-generate', parameters: { prompt: 'x', n: 1, provider: 'private' } }, services, () => {}), /Invalid/);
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
