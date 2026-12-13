import type { Duplex } from 'node:stream';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  collectNimiTextStream, createNimiLocalAppTextModel,
  type NimiGenerateTextRequest,
} from '@nimiplatform/sdk/ai';
import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import { DeepTutorBusinessMedia } from './business-media.js';

const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const encode = (value: unknown) => JSON.stringify(value, (_key, item) => item instanceof Uint8Array ? Buffer.from(item).toString('base64') : item) + '\n';
function continuityBytes(value: unknown): Uint8Array {
  if (typeof value !== 'string' || !value) throw new Error('Invalid continuity payload');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('Invalid continuity encoding');
  return bytes;
}

/** App business requests only. No method names, credentials, owner selectors,
 * Runtime endpoints or tool execution cross this private child pipe. */
// @nimi-authority: rule.nimi.platform.app-ecosystem.p-scaf-016b
export class DeepTutorBusinessAI {
  generation = 1;
  private pipe: Duplex | undefined;
  private readonly active = new Map<string, AbortController>();
  private services: NimiElectronAppBusinessServices | undefined;
  private readonly media = new DeepTutorBusinessMedia();
  constructor(private readonly failureDirectory?: string) {}

  bind(services: NimiElectronAppBusinessServices): void { this.services = services; }

  attach(pipe: Duplex): void {
    this.pipe = pipe;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffered = '';
    pipe.on('data', (chunk: Buffer) => {
      try {
        buffered += decoder.decode(chunk, { stream: true });
        let newline: number;
        while ((newline = buffered.indexOf('\n')) >= 0) {
          const line = buffered.slice(0, newline);
          buffered = buffered.slice(newline + 1);
          if (Buffer.byteLength(line, 'utf8') > MAX_FRAME_BYTES) throw new Error('Business request exceeds the frame limit.');
          const frame = JSON.parse(line);
          if (frame.v !== 1 || typeof frame.id !== 'string' || frame.id.length > 80) throw new Error('Invalid business envelope.');
          if (frame.kind === 'cancel') {
            if (frame.generation === this.generation) this.active.get(frame.id)?.abort();
          } else if (frame.kind === 'request') {
            void this.request(frame);
          } else throw new Error('Unknown business envelope.');
        }
        if (Buffer.byteLength(buffered, 'utf8') > MAX_FRAME_BYTES) throw new Error('Business request exceeds the frame limit.');
      } catch (error) {
        this.invalidate();
        pipe.destroy(error instanceof Error ? error : new Error('Invalid business stream.'));
      }
    });
    pipe.on('error', () => this.invalidate());
    pipe.on('close', () => this.invalidate());
  }

  invalidate(): void {
    this.services = undefined;
    this.media.clear();
    this.generation += 1;
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
    this.send({ v: 1, kind: 'scope-invalidated', generation: this.generation });
  }

  private send(value: unknown): void {
    if (this.pipe && !this.pipe.destroyed && this.pipe.writable) this.pipe.write(encode(value), 'utf8');
  }

  private async request(frame: { id: string; generation: number; operation: string; input: unknown }): Promise<void> {
    const controller = new AbortController();
    const eventTypes: Record<string, number> = {};
    let lastEvent: unknown;
    const { id, generation } = frame;
    const emit = (kind: string, value: unknown) => this.send({ v: 1, id, generation, kind, value });
    const guard = () => {
      controller.signal.throwIfAborted();
      if (generation !== this.generation) throw new Error('NIMI_SESSION_CHANGED: start a new learning turn.');
    };
    try {
      guard();
      const services = this.services;
      if (!services) throw Object.assign(new Error('NIMI_SESSION_UNAVAILABLE: wait for Nimi access, then start a new learning turn.'),
        { reasonCode: 'session-invalid', actionHint: 'refresh_local_app_runtime_projection' });
      if (this.active.has(id) || this.active.size >= 32) throw new Error('Invalid or excessive concurrent business requests.');
      this.active.set(id, controller);
      if (frame.operation === 'text.step') {
        const input = frame.input as NimiGenerateTextRequest;
        const slotId = 'main';
        const { revision } = await services.aiConfig.get({ slotId });
        guard();
        // Keep previous answers and tool calls after a model change. Only the
        // original slot revision can resume its opaque continuation.
        const messages = input.messages.map((message) => {
          const { slotRevision, ...step } = message as typeof message & { slotRevision?: string };
          if (!step.turnItems) return step;
          const turnItems = step.turnItems.filter(item =>
            item.type !== 'output' || item.output.type !== 'reasoning-continuity' || slotRevision === revision,
          ).map(item => item.type === 'output' && item.output.type === 'reasoning-continuity'
            ? { ...item, output: { ...item.output, carrier: { ...item.output.carrier,
              payload: continuityBytes(item.output.carrier.payload) } } } : item);
          return { ...step, turnItems };
        });
        const model = createNimiLocalAppTextModel(services.ai, {
          executionMode: 'sync', selection: { slotId, expectedRevision: revision },
        });
        const stream = await model.streamText!({ ...input, messages, signal: controller.signal });
        async function* observe() {
          for await (const event of stream) {
            guard();
            eventTypes[event.type] = (eventTypes[event.type] ?? 0) + 1;
            lastEvent = event;
            if (event.type === 'text-delta') emit('delta', { text: event.text });
            yield event;
          }
        }
        const result = await collectNimiTextStream(observe());
        guard();
        if (!['stop', 'tool-calls', 'length'].includes(result.finishReason)
          || (result.finishReason === 'length' && result.toolCalls?.length)) {
          throw new Error(`DEEPTUTOR_MODEL_INCOMPLETE: ${result.finishReason}`);
        }
        emit('result', { slotRevision: revision, text: result.text, finishReason: result.finishReason,
          outputItems: result.outputItems, toolCalls: result.toolCalls ?? [] });
      } else if (frame.operation === 'embedding.batch') {
        const input = frame.input as { inputs?: unknown; purpose?: 'retrieval-document' | 'retrieval-query' };
        if (!input || Object.keys(input).some((key) => !['inputs', 'purpose'].includes(key)) || !Array.isArray(input.inputs)
          || !['retrieval-document', 'retrieval-query'].includes(input.purpose ?? '')
          || input.inputs.some((item) => typeof item !== 'string')) throw new Error('Invalid embedding business input.');
        const result = await services.ai.scenario.execute({ type: 'text-embed', inputs: input.inputs, purpose: input.purpose }, { signal: controller.signal, selection: { slotId: 'embed' } });
        guard();
        if (result.output.type !== 'text-embed') throw new Error('Unexpected embedding output.');
        emit('result', result.output);
      } else if (frame.operation.startsWith('media.')) {
        emit('result', await this.media.request(frame.operation, frame.input, services, guard, controller.signal));
      } else {
        throw new Error('Unsupported DeepTutor business operation.');
      }
    } catch (error) {
      const failure = error as { message?: string; reasonCode?: string; actionHint?: string; traceId?: string; interruption?: unknown };
      emit('error', { message: failure.message ?? String(error),
        reasonCode: failure.reasonCode ?? (controller.signal.aborted ? 'DEEPTUTOR_REQUEST_CANCELLED' : 'DEEPTUTOR_AI_REQUEST_FAILED'),
        actionHint: failure.actionHint, traceId: failure.traceId, interruption: failure.interruption });
      if (this.failureDirectory && frame.operation === 'text.step' && !controller.signal.aborted) {
        const diagnostic = JSON.stringify({
          api: 'createNimiLocalAppTextModel.streamText', input: frame.input,
          eventTypes, lastEvent,
          failure: { message: failure.message, reasonCode: failure.reasonCode,
            actionHint: failure.actionHint, traceId: failure.traceId },
        }, (key, value) => {
          if (key === 'carrier' && value?.payload) {
            const bytes = typeof value.payload === 'string' ? Buffer.from(value.payload, 'base64') : Buffer.from(value.payload);
            return { kind: value.kind, version: value.version, payloadRedacted: true,
              bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
          }
          return value instanceof Uint8Array ? Array.from(value) : value;
        }, 2);
        if (Buffer.byteLength(diagnostic, 'utf8') <= 4 * 1024 * 1024) {
          try {
            await mkdir(this.failureDirectory, { recursive: true, mode: 0o700 });
            await writeFile(path.join(this.failureDirectory, `${randomUUID()}.json`), diagnostic, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
          } catch { console.warn('DeepTutor could not write the opted-in model failure diagnostic.'); }
        }
      }
    } finally {
      if (this.active.get(id) === controller) this.active.delete(id);
    }
  }
}
