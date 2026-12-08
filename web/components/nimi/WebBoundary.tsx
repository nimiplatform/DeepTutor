'use client';

import { lazy, Suspense, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { waitForNimiShell, type NimiAppScope, type NimiShellElement } from '@nimiplatform/app-shell';
import { bindBrowserWorkspaceStorage, resetBrowserWorkspaceStorage } from '@/shared/storage/web-workspace';
import { clearRetainedDraftOwner } from '@/lib/workspace-drafts';
import { installTunnelMediaObserver, notifyWorkspaceConnectionChanged } from '@/lib/nimi/web-connection';
import './web.css';

const BusinessShell = lazy(() => import('./BusinessShell'));

const isZh = () => typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh');
const labels = () =>
  isZh()
    ? {
        offline: '连接中断。你仍可编辑草稿，恢复连接后即可继续发送。',
        signIn: '请先登录并连接到你的主电脑学习工作区…',
        loading: '正在加载学习工作区…',
        errorPrefix: '无法初始化学习工作区：',
      }
    : {
        offline: 'Connection interrupted. You can keep editing drafts and send once reconnected.',
        signIn: 'Sign in and connect to your primary PC learning workspace…',
        loading: 'Loading learning workspace…',
        errorPrefix: 'Unable to initialize learning workspace: ',
      };

async function deriveWorkspaceNamespace(identityKey: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto SHA-256 is unavailable for workspace isolation.');
  }
  const input = new TextEncoder().encode(`deeptutor:web-workspace:v1:${identityKey}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError')
    || (error instanceof Error && error.name === 'AbortError')
  );
}

async function attachMobileSessionIfNeeded(shell: NimiShellElement): Promise<void> {
  if (Capacitor.getPlatform() !== 'android' || shell.session) return;
  const rawConfig = process.env.NEXT_PUBLIC_NIMI_MOBILE_CONFIG;
  if (!rawConfig) return;
  const { createMobileNimiAppSession } = await import('@nimiplatform/app-shell/mobile');
  const session = createMobileNimiAppSession(JSON.parse(rawConfig));
  shell.attachSession(session, { autoStart: true });
}

export default function WebBoundary({ children }: { children: React.ReactNode }) {
  const [scope, setScope] = useState<NimiAppScope | null>(null);
  const [viewKey, setViewKey] = useState('initial');
  const [mountedOnce, setMountedOnce] = useState(false);
  const [shellError, setShellError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cleanupShell: (() => void) | undefined;
    let syncGeneration = 0;
    let activeIdentityKey: string | null = null;
    let activeNamespace: string | null = null;
    const stopMediaObserver = installTunnelMediaObserver();

    const reportError = (error: unknown) => {
      if (controller.signal.aborted || isAbortError(error)) return;
      const message = error instanceof Error ? error.message : String(error);
      console.error('[deeptutor-web-boundary]', error);
      setShellError(message);
    };

    const resetSignedOutWorkspace = () => {
      activeIdentityKey = null;
      activeNamespace = null;
      resetBrowserWorkspaceStorage();
      clearRetainedDraftOwner();
      setScope(null);
      setMountedOnce(false);
      setViewKey('initial');
      notifyWorkspaceConnectionChanged();
    };

    void waitForNimiShell({ signal: controller.signal })
      .then(async (shell) => {
        if (controller.signal.aborted) return;
        await attachMobileSessionIfNeeded(shell);
        if (controller.signal.aborted) return;

        const sync = async () => {
          const generation = ++syncGeneration;
          const currentScope = shell.scope;
          const identity = shell.snapshot.identity;

          if (identity.status !== 'signed-in') {
            setShellError(null);
            resetSignedOutWorkspace();
            return;
          }

          const rawIdentityKey = identity.user?.accountId || identity.viewKey;
          if (!rawIdentityKey) {
            resetSignedOutWorkspace();
            throw new Error('Signed-in Nimi identity is missing an account identifier.');
          }

          if (activeIdentityKey !== null && activeIdentityKey !== rawIdentityKey) {
            resetSignedOutWorkspace();
          }

          let ns = activeIdentityKey === rawIdentityKey ? activeNamespace : null;
          if (!ns) {
            ns = await deriveWorkspaceNamespace(rawIdentityKey);
            if (controller.signal.aborted || generation !== syncGeneration) return;
          }

          bindBrowserWorkspaceStorage(ns);
          activeIdentityKey = rawIdentityKey;
          activeNamespace = ns;
          setShellError(null);
          setScope(currentScope);
          if (currentScope) {
            setMountedOnce(true);
            setViewKey(currentScope.viewKey);
          }
          notifyWorkspaceConnectionChanged();
        };

        const runSync = () => {
          void sync().catch(reportError);
        };

        await sync();
        if (controller.signal.aborted) return;
        shell.addEventListener('nimi:scope-change', runSync);
        shell.addEventListener('nimi:state-change', runSync);
        shell.addEventListener('nimi:slot-change', runSync);
        cleanupShell = () => {
          shell.removeEventListener('nimi:scope-change', runSync);
          shell.removeEventListener('nimi:state-change', runSync);
          shell.removeEventListener('nimi:slot-change', runSync);
        };
      })
      .catch(reportError);

    return () => {
      controller.abort();
      syncGeneration += 1;
      cleanupShell?.();
      stopMediaObserver();
    };
  }, []);

  const copy = labels();

  return (
    <div className="dt-web-shell">
      <header className="dt-web-header">
        <div className="dt-web-brand">
          <img src="/brand/favicon-32x32.png" alt="" width={20} height={20} />
          <strong>DeepTutor</strong>
        </div>
        <div className="dt-web-controls">
          <nimi-model-pill slot-id="main" />
          <nimi-status-pill variant="pill" align="end" />
        </div>
      </header>
      <div className="dt-web-workspace">
        {shellError && (
          <p className="dt-offline" role="alert">
            {copy.errorPrefix}
            {shellError}
          </p>
        )}
        {!scope && mountedOnce && (
          <p className="dt-offline" role="status">
            {copy.offline}
          </p>
        )}
        {!mountedOnce && !scope ? (
          <p role="status" className="dt-web-status">
            {copy.signIn}
          </p>
        ) : (
          <Suspense
            fallback={
              <p role="status" className="dt-web-status">
                {copy.loading}
              </p>
            }
          >
            <BusinessShell key={viewKey}>{children}</BusinessShell>
          </Suspense>
        )}
      </div>
    </div>
  );
}
