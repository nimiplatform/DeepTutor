import React, { StrictMode } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const waitForNimiShell = vi.fn();
let currentShell: FakeShell | null = null;
const workspaceConnected = vi.fn(() => false);
const fetchAuthStatus = vi.fn(async () => ({ enabled: false, authenticated: false }));

type FakeShell = {
  scope: { viewKey: string; signal: AbortSignal; client: Record<string, unknown> } | null;
  snapshot: {
    identity:
      | { status: 'signed-out' | 'checking' | 'unavailable' }
      | { status: 'signed-in'; user: { accountId: string; displayName: string } | null; viewKey: string };
    runtime: { status: string };
    webView: { viewKey: string; scope: FakeShell['scope'] } | null;
  };
  session: Record<string, unknown>;
  addEventListener: (name: string, fn: EventListener) => void;
  removeEventListener: (name: string, fn: EventListener) => void;
  emit: (name: string) => void;
};

vi.mock('@nimiplatform/app-shell', () => ({
  waitForNimiShell,
  getNimiShell: () => currentShell,
}));
vi.mock('@/lib/nimi/web-connection', () => ({
  installTunnelMediaObserver: () => () => {},
  notifyWorkspaceConnectionChanged: vi.fn(),
  workspaceConnected,
}));
vi.mock('@/lib/auth', () => ({
  fetchAuthStatus,
}));

const businessShellMounts = vi.fn();
vi.mock('../components/nimi/BusinessShell', () => ({
  default: ({ children }: { children: React.ReactNode }) => {
    React.useEffect(() => {
      businessShellMounts();
    }, []);
    return <div data-testid="business-shell">{children}</div>;
  },
}));

function createFakeShell(initial: Pick<FakeShell, 'scope' | 'snapshot'>): FakeShell {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    scope: initial.scope,
    snapshot: initial.snapshot,
    session: {},
    addEventListener: (name, fn) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(fn);
    },
    removeEventListener: (name, fn) => {
      listeners.get(name)?.delete(fn);
    },
    emit: (name) => {
      for (const fn of listeners.get(name) ?? []) {
        fn(new Event(name));
      }
    },
  };
}

const originalCarrier = process.env.NEXT_PUBLIC_NIMI_CARRIER;

beforeEach(() => {
  vi.resetModules();
  process.env.NEXT_PUBLIC_NIMI_CARRIER = 'web';
  currentShell = null;
  waitForNimiShell.mockReset();
  workspaceConnected.mockReset();
  workspaceConnected.mockReturnValue(false);
  fetchAuthStatus.mockReset();
  fetchAuthStatus.mockResolvedValue({ enabled: false, authenticated: false });
  businessShellMounts.mockReset();
});

afterEach(() => {
  process.env.NEXT_PUBLIC_NIMI_CARRIER = originalCarrier;
  vi.restoreAllMocks();
});

it('derives a 64-hex SHA-256 workspace namespace with real bindBrowserWorkspaceStorage and handles idempotent rebinds + sign-out reset', async () => {
  const original = new AbortController();
  const initial = { viewKey: 'connection-1', signal: original.signal, client: {} };
  const fakeShell = createFakeShell({
    scope: initial,
    snapshot: {
      identity: { status: 'signed-in', user: { accountId: 'acct-1', displayName: 'Learner' }, viewKey: 'v1' },
      runtime: { status: 'connected' },
      webView: { viewKey: 'view-1', scope: initial },
    },
  });
  currentShell = fakeShell;
  waitForNimiShell.mockResolvedValue(fakeShell);

  const webWorkspace = await import('@/shared/storage/web-workspace');
  const workspaceDrafts = await import('@/lib/workspace-drafts');
  const { default: WebBoundary } = await import('../components/nimi/WebBoundary');

  const { container, findByTestId, queryByTestId } = render(
    <StrictMode>
      <WebBoundary>Business page</WebBoundary>
    </StrictMode>,
  );

  expect(container.querySelector('nimi-model-pill, nimi-status-pill')).toBeNull();
  const shellEl = await findByTestId('business-shell');
  expect(shellEl.textContent).toContain('Business page');

  // Verify the real bindBrowserWorkspaceStorage bound a valid 64-hex SHA-256 namespace.
  const firstKey = webWorkspace.workspaceStorageKey('drafts');
  expect(firstKey).toMatch(/^deeptutor\.web\.[a-f0-9]{64}\.drafts$/);

  // Repeated shell events for the same account must be idempotent and never throw.
  await act(async () => {
    fakeShell.emit('nimi:state-change');
    fakeShell.emit('nimi:slot-change');
    fakeShell.emit('nimi:scope-change');
  });
  expect(webWorkspace.workspaceStorageKey('drafts')).toBe(firstKey);
  expect(container.querySelector('[role="alert"]')).toBeNull();

  // Direct invalid binding attempts must still be rejected by real bindBrowserWorkspaceStorage.
  expect(() => webWorkspace.bindBrowserWorkspaceStorage('acct-1')).toThrow(
    'Invalid DeepTutor browser workspace binding',
  );

  // Temporary disconnect while still signed-in keeps BusinessShell mounted with offline status.
  await act(async () => {
    original.abort();
    fakeShell.scope = null;
    fakeShell.snapshot = {
      ...fakeShell.snapshot,
      runtime: { status: 'disconnected' },
      webView: { viewKey: 'view-1', scope: null },
    };
    fakeShell.emit('nimi:scope-change');
  });
  expect(queryByTestId('business-shell')).not.toBeNull();
  expect(container.querySelector('.dt-offline')).not.toBeNull();

  const mounted = businessShellMounts.mock.calls.length;
  await act(async () => {
    fakeShell.scope = { viewKey: 'connection-2', signal: new AbortController().signal, client: {} };
    fakeShell.snapshot = {
      ...fakeShell.snapshot,
      runtime: { status: 'connected' },
      webView: { viewKey: 'view-1', scope: fakeShell.scope },
    };
    fakeShell.emit('nimi:scope-change');
  });
  expect(queryByTestId('business-shell')).toBe(shellEl);
  expect(container.querySelector('.dt-offline')).toBeNull();
  expect(businessShellMounts).toHaveBeenCalledTimes(mounted);

  // A revoked Web view cannot be retained just because the account is still signed in,
  // and surfaces distinct PC-not-started / reconnect guidance instead of sign-in copy.
  await act(async () => {
    fakeShell.scope = null;
    fakeShell.snapshot = { ...fakeShell.snapshot, runtime: { status: 'disconnected' }, webView: null };
    fakeShell.emit('nimi:state-change');
  });
  expect(queryByTestId('business-shell')).toBeNull();
  expect(container.querySelector('.dt-web-status')?.textContent).toMatch(/Start DeepTutor on your primary PC|主电脑上启动 DeepTutor/);

  // Sign-out must reset viewKey, unmount BusinessShell, unbind storage, and clear retainedDraftOwner.
  await act(async () => {
    fakeShell.scope = null;
    fakeShell.snapshot = {
      identity: { status: 'signed-out' },
      webView: null,
      runtime: { status: 'disconnected' },
    };
    fakeShell.emit('nimi:state-change');
  });
  await waitFor(() => expect(queryByTestId('business-shell')).toBeNull());
  expect(container.querySelector('.dt-web-status')?.textContent).toMatch(/Sign in and connect|请先登录并连接/);
  expect(() => webWorkspace.workspaceStorageKey('drafts')).toThrow(
    'DeepTutor browser workspace is not bound',
  );
  await expect(workspaceDrafts.readWorkspaceDraft('ws-1', '/chat')).rejects.toThrow(
    /Reconnect to your DeepTutor workspace/,
  );

  // Signing in as a different account derives a distinct 64-hex namespace and mounts a fresh view.
  const mountsBeforeSecondSignIn = businessShellMounts.mock.calls.length;
  await act(async () => {
    fakeShell.scope = { viewKey: 'v2', signal: new AbortController().signal, client: {} };
    fakeShell.snapshot = {
      identity: { status: 'signed-in', user: { accountId: 'acct-2', displayName: 'Second Learner' }, viewKey: 'v2' },
      runtime: { status: 'connected' },
      webView: { viewKey: 'view-2', scope: fakeShell.scope },
    };
    fakeShell.emit('nimi:scope-change');
  });
  await findByTestId('business-shell');
  expect(businessShellMounts.mock.calls.length).toBeGreaterThan(mountsBeforeSecondSignIn);
  const secondKey = webWorkspace.workspaceStorageKey('drafts');
  expect(secondKey).toMatch(/^deeptutor\.web\.[a-f0-9]{64}\.drafts$/);
  expect(secondKey).not.toBe(firstKey);
});

it('surfaces shell initialization errors instead of swallowing them', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  waitForNimiShell.mockRejectedValue(new Error('shell-bootstrap-failed'));

  const { default: WebBoundary } = await import('../components/nimi/WebBoundary');
  const { findByRole } = render(<WebBoundary>Business page</WebBoundary>);

  const alert = await findByRole('alert');
  expect(alert.textContent).toContain('shell-bootstrap-failed');
  expect(consoleError).toHaveBeenCalled();
});
