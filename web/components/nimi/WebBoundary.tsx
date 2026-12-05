'use client';
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { createMobileNimiAppSession } from '@nimiplatform/kit/auth/app/mobile';
import type { NimiAIConfigSnapshot } from '@nimiplatform/sdk/ai';
import { AppModelConfigSurface } from '@nimiplatform/kit/features/model-config';
import { DEEPTUTOR_APP_ID } from '@/lib/nimi-client';
import { IdentityFiles } from './identity-files';
import { saveAndroidFile } from '@/lib/nimi/android-file';
import { createWebNimiAppSession, type NimiRemoteAppConfig } from '@nimiplatform/kit/auth/app/web';
import { NimiAccountControl, NimiConnectionTrigger, NimiAppAccessGate, NimiAppSessionProvider, useNimiAppSession, type NimiAppScope, type NimiAppWebView } from '@nimiplatform/kit/auth/app';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import { bindWebWorkspace, rememberWorkspaceRoute } from '@/lib/nimi/web-connection';
import { bindBrowserWorkspaceStorage } from '@/shared/storage/web-workspace';
import { installBusinessFetch } from '@/lib/nimi/web-business-transport';
import { INTEGRATION_ID } from '../../../electron/remote-contract';
import './web.css';

declare const __NIMI_APP_WEB_CONFIG__: NimiRemoteAppConfig | undefined;

const language = () => navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
const labels = () => language() === 'zh' ? {
  description: '继续在电脑上进行的学习：提问、解题、整理笔记。', models: '学习模型', close: '完成',
  provider: '请在电脑上打开 DeepTutor，并在 Nimi Home 的「集成」中允许此网页使用学习工作区。', opening: '正在连接电脑上的学习工作区…', reconnect: '重新连接工作区', offline: '连接中断。你仍可编辑草稿。恢复连接后即可发送。',
} : {
  description: 'Ask questions, work through problems, and continue studying with your PC notebooks.', models: 'Learning models', close: 'Done',
  provider: 'Open DeepTutor on your PC, then allow this Web app to use the learning workspace in Nimi Home under Integrations.', opening: 'Connecting to your PC learning workspace…', reconnect: 'Reconnect workspace', offline: 'Connection interrupted. You can edit your draft and send it after reconnecting.',
};
function textState(snapshot: NimiAIConfigSnapshot) {
  return snapshot.effectiveSelections.find(choice => choice.capabilityContract === 'text.generate')?.state ?? 'missing';
}
const BusinessShell = lazy(() => import('./BusinessShell'));

function Workspace({
  scope,
  kind,
  files,
  choose,
  save,
}: {
  scope: NimiAppScope | null;
  kind: 'web' | 'android';
  files: IdentityFiles;
  choose(accept: string, multiple: boolean): void;
  save(blob: Blob, name: string): Promise<void>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const businessPort = useRef<MessagePort | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [frameSource, setFrameSource] = useState<{namespace: string; route: string} | null>(null);
  const [modelsOpen, setModelsOpen] = useState(false);
  const copy = labels();

  useEffect(() => {
    if (!scope) return;
    const control = new AbortController();
    const signal = AbortSignal.any([scope.signal, control.signal]);
    let port: MessagePort | undefined;
    let target = '';
    let sessionId = '';
    let namespace = '';
    let routes: unknown;
    let modelState = 'missing';
    let routeToOpen = '/';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let documentControl: AbortController | undefined;

    const runCall = async (operation: string, input: unknown) => {
      signal.throwIfAborted();
      const deadline = Date.now() + 70000;
      let call = await scope.client.integration.invoke({
        targetRef: target,
        operation,
        inputJson: JSON.stringify(input),
      });
      while (call.status === 'accepted') {
        signal.throwIfAborted();
        if (Date.now() > deadline) {
          throw new Error('Connection timed out. Check the existing task before trying another action.');
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
        call = await scope.client.integration.getCall({ callId: call.callId });
      }
      signal.throwIfAborted();
      if (call.status !== 'completed') throw new Error(call.errorCode || call.status);
      return JSON.parse(call.resultJson);
    };

    // The workspace loads many tools at once. Admit new calls in small lanes so
    // the direct transport still has room for status and account operations.
    const lanes = Array.from({length: 3}, () => Promise.resolve());
    let nextLane = 0;
    const invoke = (operation: string, input: unknown) => {
      const lane = nextLane;
      nextLane = (nextLane + 1) % lanes.length;
      const call = lanes[lane].then(() => runCall(operation, input));
      lanes[lane] = call.then(() => {}, () => {});
      return call;
    };

    const receive = (event: MessageEvent) => {
      if (
        signal.aborted ||
        event.origin !== location.origin ||
        event.source !== frame.current?.contentWindow ||
        event.data !== 'deeptutor-workspace-ready' ||
        !sessionId
      ) {
        return;
      }
      documentControl?.abort();
      documentControl = new AbortController();
      const documentSignal = AbortSignal.any([signal, documentControl.signal]);
      port?.postMessage({ ended: true });
      port?.close();
      const channel = new MessageChannel();
      const captured = channel.port1;
      port = captured;
      businessPort.current = captured;
      captured.onmessage = (message) => {
        if (documentSignal.aborted) return;
        const data = message.data;
        if (kind === 'web' && data.type === 'models') {
          setModelsOpen(true);
          return;
        }
        if (data.type === 'route' && typeof data.route === 'string') {
          files.setRoute(data.route);
          routeToOpen = data.route;
          return;
        }
        if (data.type === 'file-accepted' && typeof data.id === 'string') {
          files.accepted(data.id, data.error);
          return;
        }
        if (kind === 'android' && data.type === 'draft' && typeof data.key === 'string') {
          files.drafts[data.key] = data.value;
          return;
        }
        if (
          kind === 'android' &&
          data.type === 'pick-files' &&
          typeof data.id === 'string' &&
          typeof data.accept === 'string'
        ) {
          files.request(data.id, documentSignal, (value) => captured.postMessage(value));
          if (!files.files.length) choose(data.accept, data.multiple === true);
          return;
        }
        const { id, operation, input } = data;
        const result =
          operation === 'workspace.draft-owner'
            ? invoke('inspect', {}).then(value => ({draftOwner: value.singleUserDraftOwner ?? null}))
            : kind === 'android' && operation === 'client.save-file'
            ? input?.blob instanceof Blob && typeof input.name === 'string'
              ? save(input.blob, input.name)
              : Promise.reject(new Error('Invalid learning file'))
            : invoke(operation, operation === 'inspect' || operation === 'voices' ? input : { ...input, sessionId });
        void result.then(
          (value) => {
            if (!signal.aborted) captured.postMessage({ id, result: value });
          },
          (cause) => {
            captured.postMessage({ id, error: String(cause) });
          },
        );
      };
      captured.start();
      frame.current!.contentWindow!.postMessage(
        {
          type: 'deeptutor-workspace-connect',
          namespace,
          routes,
          modelState,
          kind,
          drafts: files.drafts,
          initialRoute: routeToOpen,
        },
        location.origin,
        [channel.port2],
      );
    };

    window.addEventListener('message', receive);
    void (async () => {
      try {
        const catalog = await scope.client.integration.listCatalog();
        const matches = catalog.filter(
          (item) =>
            item.integrationId === INTEGRATION_ID &&
            item.available &&
            item.permittedOperations.includes('workspace.open') &&
            item.permittedOperations.includes('inspect'),
        );
        if (matches.length !== 1) {
          throw new Error(labels().provider);
        }
        target = matches[0].targetRef;
        const inspected = await invoke('inspect', {});
        if (inspected.stage !== 'ready') throw new Error('The PC learning workspace is still starting.');
        routes = inspected.routes;
        modelState = textState(inspected.configuration);
        if (!/^[a-f0-9]{64}$/.test(inspected.browserStorageNamespace)) {
          throw new Error('Invalid workspace identity');
        }
        namespace = Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              'SHA-256',
              new TextEncoder().encode(inspected.browserStorageNamespace + '\0' + target),
            ),
          ),
          (x) => x.toString(16).padStart(2, '0'),
        ).join('');
        files.bind(namespace);
        routeToOpen = files.route && files.route !== '/' ? files.route : '/chat';

        sessionId = (await invoke('workspace.open', {})).id;
        signal.throwIfAborted();
        setFrameSource(previous => previous?.namespace === namespace ? previous : {namespace, route: routeToOpen});
        frame.current?.contentWindow?.postMessage('deeptutor-workspace-resume', location.origin);
        setReady(true);
        setError('');
        const inspect = async () => {
          try {
            const current = await invoke('inspect', {});
            if (current.stage !== 'ready') throw new Error('PC workspace unavailable');
            port?.postMessage({type: 'text-state', state: textState(current.configuration)});
          } catch (cause) {
            if (!signal.aborted) {
              documentControl?.abort();
              setError(String(cause));
              setReady(false);
              port?.postMessage({ ended: true });
              port?.close();
            }
          }
          if (!signal.aborted) timer = setTimeout(() => void inspect(), 10000);
        };
        timer = setTimeout(() => void inspect(), 10000);
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();

    return () => {
      if (sessionId && !scope.signal.aborted) {
        void scope.client.integration
          .invoke({ targetRef: target, operation: 'workspace.close', inputJson: JSON.stringify({ id: sessionId }) })
          .catch(() => {});
      }
      control.abort();
      documentControl?.abort();
      port?.postMessage({ ended: true });
      port?.close();
      businessPort.current = null;
      if (timer) clearTimeout(timer);
      window.removeEventListener('message', receive);
    };
  }, [scope, attempt, kind, files, choose, save]);

  const closeModels = () => {
    setModelsOpen(false);
    if (scope) void scope.client.aiConfig.get().then(current => {
      if (!scope.signal.aborted) businessPort.current?.postMessage({type: 'text-state', state: textState(current)});
    }).catch(() => {
      if (!scope.signal.aborted) businessPort.current?.postMessage({type: 'text-state', state: 'unavailable'});
    });
  };
  return (
    <section className="dt-web-workspace">
      {kind === 'web' && !ready && scope && !modelsOpen && (
        <button className="dt-model-open" onClick={() => setModelsOpen(true)}>{copy.models}</button>
      )}
      {modelsOpen && scope && <dialog className="dt-model-dialog" aria-label={copy.models} ref={node => { if (node && !node.open) node.showModal(); }}
        onCancel={closeModels}>
        <header><h2>{copy.models}</h2><button onClick={closeModels}>{copy.close}</button></header>
        <AppModelConfigSurface scope={scope} appId={DEEPTUTOR_APP_ID} language={language()} contentLayer="dialog"
          capabilityContracts={['text.generate', 'text.embed', 'audio.synthesize', 'audio.transcribe', 'image.generate', 'video.generate']} />
      </dialog>}
      {!scope && frameSource && <p className="dt-offline" role="status">{copy.offline}</p>}
      {error && (
        <div role="alert" className="dt-web-error">
          <p>{error}</p>
          <button
            onClick={() => {
              setReady(false);
              setAttempt((n) => n + 1);
            }}
          >
            {copy.reconnect}
          </button>

        </div>
      )}
      {!frameSource && !error && scope && <p role="status">{copy.opening}</p>}
      {frameSource && (
        <iframe
          ref={frame}
          key={kind === 'android' ? attempt : frameSource.namespace}
          src={`/?__dt_workspace=${encodeURIComponent(frameSource.route)}`}
          title="DeepTutor learning workspace"
          allow="microphone; clipboard-read; clipboard-write"
        />
      )}
    </section>
  );
}

function IdentityWorkspace({ kind, signal, view }: { kind: 'web' | 'android'; signal: AbortSignal; view?: NimiAppWebView }) {
  const input = useRef<HTMLInputElement>(null);
  const [, update] = useState(0);
  const [files] = useState(() => new IdentityFiles(signal, () => update((n) => n + 1)));
  const [delivery, setDelivery] = useState('');
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [choose] = useState(
    () => (accept: string, multiple: boolean) => {
      if (input.current) {
        input.current.accept = accept;
        input.current.multiple = multiple;
        input.current.click();
      }
    },
  );
  const [save] = useState(
    () => async (blob: Blob, name: string) => {
      setDelivery(`Preparing ${name} for Android Save…`);
      setDeliveryBusy(true);
      try {
        const savedName = await saveAndroidFile(blob, name, signal);
        if (!signal.aborted) setDelivery(savedName ? `Saved ${savedName}.` : 'File saved.');
      } catch (error) {
        if (!signal.aborted) setDelivery(String(error));
        throw error;
      } finally {
        if (!signal.aborted) setDeliveryBusy(false);
      }
    },
  );
  return (
    <>
      {kind === 'android' && (
        <input
          ref={input}
          type="file"
          hidden
          aria-label="Select learning files"
          onChange={(event) => {
            files.selected(Array.from(event.currentTarget.files || []));
            event.currentTarget.value = '';
          }}
        />
      )}
      {files.files.length > 0 && (
        <section className="dt-mobile-files" aria-live="polite">
          <strong>{files.files.map((file) => file.name).join(', ')}</strong>
          <p>
            {files.notice ||
              (files.canDeliver()
                ? 'Use these files for the attachment or upload action you opened.'
                : 'Your files are retained. Reconnect and reopen the intended attachment or upload action. Unfinished work was not replayed.')}
          </p>
          <button disabled={!files.canDeliver()} onClick={() => files.deliver()}>
            Use selected files
          </button>
          <button disabled={files.delivering} onClick={() => files.discard()}>
            Discard selection
          </button>
        </section>
      )}
      {delivery && (
        <div className="dt-mobile-files dt-file-status" role="status">
          <p>{delivery}</p>
          {!deliveryBusy && (
            <button aria-label="Dismiss file message" onClick={() => setDelivery('')}>
              Close
            </button>
          )}
        </div>
      )}
      {view ? <Workspace scope={view.scope} kind={kind} files={files} choose={choose} save={save} /> : <NimiAppAccessGate externalAccountControl title="DeepTutor" language="en">
        {(scope) => <Workspace key={scope.viewKey} scope={scope} kind={kind} files={files} choose={choose} save={save} />}
      </NimiAppAccessGate>}
    </>
  );
}

function RemoteShell({ kind }: { kind: 'web' | 'android' }) {
  const { snapshot } = useNimiAppSession();
  const identity = snapshot.identity.status === 'signed-in' ? snapshot.identity : null;
  if (kind === 'web') {
    const webApp = {iconUrl: new URL('../../../assets/nimi-app-icon.png', import.meta.url).href,
      description: labels().description,
      introductionUrl: '/apps/deeptutor'};
    return <div className="dt-web-shell">
      {identity && <header><strong>DeepTutor</strong><NimiConnectionTrigger variant="pill" language={language()} /></header>}
      <NimiAppAccessGate title="DeepTutor" webApp={webApp} language={language()} retainWebView externalAccountControl>
        {view => identity && <IdentityWorkspace key={view.viewKey} signal={identity.signal} view={view} kind="web" />}
      </NimiAppAccessGate>
    </div>;
  }
  return (
    <div className="dt-web-shell">
      <header>
        <div>
          <strong>DeepTutor</strong>
          <p>Study, write and continue your PC learning tasks.</p>
        </div>
        {identity && (
          <details className="dt-account">
            <summary>{identity.user?.displayName || 'Nimi account'}</summary>
            <div>
              <NimiAccountControl hideSignedOut language="en" />
            </div>
          </details>
        )}
      </header>
      <NimiAppAccessGate externalAccountControl title="DeepTutor" language="en" requireRuntime={false}>
        {identity && <IdentityWorkspace key={identity.viewKey} kind={kind} signal={identity.signal} />}
      </NimiAppAccessGate>
    </div>
  );
}

let documentSession: ReturnType<typeof createWebNimiAppSession> | undefined;

function readWebConfig(): NimiRemoteAppConfig {
  if (typeof __NIMI_APP_WEB_CONFIG__ !== 'undefined' && __NIMI_APP_WEB_CONFIG__) {
    return __NIMI_APP_WEB_CONFIG__;
  }
  const envConfig = process.env.NEXT_PUBLIC_NIMI_WEB_CONFIG;
  if (envConfig) {
    return JSON.parse(envConfig) as NimiRemoteAppConfig;
  }
  throw new Error('Missing Nimi Web configuration.');
}

function getDocumentSession() {
  if (!documentSession) {
    const mobile = Capacitor.getPlatform() === 'android';
    if (mobile) {
      const config = process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG;
      if (!config) {
        throw new Error('This Android development App requires the configured local editor service.');
      }
      documentSession = createMobileNimiAppSession(JSON.parse(config));
    } else {
      documentSession = createWebNimiAppSession({...readWebConfig(), credentialMode: 'same-origin-cookie'});
    }
  }
  return documentSession;
}

function watchTheme(change: () => void) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, {attributes: true, attributeFilter: ['class']});
  return () => observer.disconnect();
}
function WebEntry() {
  const dark = useSyncExternalStore(watchTheme, () => document.documentElement.classList.contains('dark'), () => false);
  const [session] = useState(getDocumentSession);
  // Document identity survives React development effect replay; the carrier owns background scope ending.
  useEffect(() => {
    void session.start();
  }, [session]);
  return (
    <NimiThemeProvider accentPack="nimi-accent" scheme={dark ? 'dark' : 'light'}>
      <TooltipProvider>
        <NimiAppSessionProvider session={session}>
          <RemoteShell kind={Capacitor.getPlatform() === 'android' ? 'android' : 'web'} />
        </NimiAppSessionProvider>
      </TooltipProvider>
    </NimiThemeProvider>
  );
}

function RouteMemory() {
  const pathname = usePathname();
  const query = useSearchParams();
  useEffect(() => {
    if (query.has('__dt_workspace')) return;
    rememberWorkspaceRoute(pathname + (query.size ? '?' + query.toString() : ''));
  }, [pathname, query]);
  return null;
}

export default function WebBoundary({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<'loading' | 'entry' | 'workspace'>('loading');
  const advertised = useRef(false);
  const bound = useRef('');

  useEffect(() => {
    if (window === parent) {
      setMode('entry');
      return;
    }
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== parent) return;
      if (event.data === 'deeptutor-workspace-resume') {
        parent.postMessage('deeptutor-workspace-ready', location.origin);
        return;
      }
      if (
        (bound.current && bound.current !== event.data?.namespace) ||
        event.origin !== location.origin ||
        event.source !== parent ||
        event.data?.type !== 'deeptutor-workspace-connect' ||
        !event.ports[0]
      ) {
        return;
      }
      const targetRoute =
        typeof event.data.initialRoute === 'string' && event.data.initialRoute.startsWith('/')
          ? event.data.initialRoute
          : '/';
      if (!bound.current) {
        window.history.replaceState(null, '', targetRoute);
        window.dispatchEvent(new PopStateEvent('popstate'));
        bindBrowserWorkspaceStorage(event.data.namespace);
      }
      bindWebWorkspace(
        event.ports[0],
        event.data.routes,
        event.data.modelState,
        event.data.kind === 'android' ? { drafts: event.data.drafts } : undefined,
      );
      installBusinessFetch();
      bound.current = event.data.namespace;
      setMode('workspace');
    };
    window.addEventListener('message', receive);
    if (!advertised.current) {
      advertised.current = true;
      parent.postMessage('deeptutor-workspace-ready', location.origin);
    }
    return () => window.removeEventListener('message', receive);
  }, []);

  return mode === 'entry' ? (
    <WebEntry />
  ) : mode === 'workspace' ? (
    <Suspense fallback={<p>Loading learning workspace…</p>}>
      <BusinessShell>
        <RouteMemory />
        {children}
      </BusinessShell>
    </Suspense>
  ) : (
    <p role="status">Connecting DeepTutor…</p>
  );
}
