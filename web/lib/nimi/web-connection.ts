import { getNimiShell } from '@nimiplatform/app-shell';
import { apiFetch } from '@/shared/api/client';
import { notify } from '@/lib/notifications';
import { normalizeTunnelFileUrl } from '@/lib/use-tunnel-file-url';
import { Capacitor } from '@capacitor/core';
import { saveAndroidFile } from './android-file';

export const isWebWorkspace = process.env.NEXT_PUBLIC_NIMI_CARRIER === 'web';

const READY_SLOT_POSTURES = new Set([
  'local-configured',
  'cloud-configured',
  'external-configured',
]);

const MISSING_SLOT_POSTURES = new Set([
  'not-configured',
  'local-selection-missing',
  'cloud-selection-missing',
  'external-selection-missing',
]);

const UNAVAILABLE_SLOT_POSTURES = new Set([
  'local-configuration-blocked',
  'local-configuration-unavailable',
  'local-feature-mismatch',
  'cloud-configuration-blocked',
  'cloud-configuration-unavailable',
  'external-configuration-blocked',
  'external-configuration-unavailable',
]);

function isWebCarrierActive(): boolean {
  return isWebWorkspace || process.env.NEXT_PUBLIC_NIMI_CARRIER === 'web';
}

const connectivity = new EventTarget();
let mediaObserverInstalled = false;

export function notifyWorkspaceConnectionChanged(): void {
  connectivity.dispatchEvent(new Event('change'));
}

export function workspaceTextStatus(): 'ready' | 'missing' | 'unavailable' {
  if (!isWebCarrierActive() && process.env.NEXT_PUBLIC_NIMI_CARRIER !== 'desktop') return 'ready';
  const shell = getNimiShell();
  const slot = shell?.getSlotState('main');
  if (!slot) return 'missing';
  if (slot.source === 'unset' || MISSING_SLOT_POSTURES.has(slot.posture)) {
    return 'missing';
  }
  if (UNAVAILABLE_SLOT_POSTURES.has(slot.posture)) {
    return 'unavailable';
  }
  if (READY_SLOT_POSTURES.has(slot.posture)) {
    return 'ready';
  }
  return 'unavailable';
}

export function watchWorkspaceConnection(update: () => void): () => void {
  connectivity.addEventListener('change', update);
  return () => connectivity.removeEventListener('change', update);
}

export function workspaceConnected(): boolean {
  if (!isWebWorkspace) return true;
  const scope = getNimiShell()?.scope;
  return Boolean(scope && !scope.signal.aborted);
}

export function openWebModelSettings(): void {
  getNimiShell()?.openCenter({ section: 'models', slotId: 'main' });
}

function isTunnelAssetUrl(url: URL): boolean {
  if (url.origin !== location.origin) return false;
  if (!/^\/(api|files)\//.test(url.pathname)) return false;
  if (/^\/api\/(?:runtime-access\/|auth\/runtime-clients\/)/.test(url.pathname)) return false;
  return true;
}

/**
 * Hydrates `<img src="/files/...">`, `<audio>`, `<video>` and business download links
 * through `apiFetch` (which traverses the `<nimi-shell>` DC2 tunnel on Hosted Web / Mobile).
 */
export function installTunnelMediaObserver(signal: AbortSignal): () => void {
  if (mediaObserverInstalled || typeof document === 'undefined') {
    return () => {};
  }
  mediaObserverInstalled = true;
  const activeUrls = new WeakMap<Element, { raw: string; blobUrl: string }>();

  const hydrate = (node: Element) => {
    if (
      !(
        node instanceof HTMLImageElement ||
        node instanceof HTMLMediaElement ||
        node instanceof HTMLSourceElement
      )
    ) {
      return;
    }
    const raw = node.getAttribute('src');
    if (!raw || raw.startsWith('blob:') || raw.startsWith('data:')) return;
    let parsed: URL;
    try {
      parsed = new URL(raw, location.origin);
    } catch {
      return;
    }
    if (!isTunnelAssetUrl(parsed)) return;
    const current = activeUrls.get(node);
    if (current && current.raw === parsed.href) return;
    const requestedHref = parsed.href;
    const tunnelPath = normalizeTunnelFileUrl(`${parsed.pathname}${parsed.search}`);
    void apiFetch(tunnelPath, { signal })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (signal.aborted || !node.isConnected || node.getAttribute('src') !== raw) return;
        const previous = activeUrls.get(node);
        if (previous) URL.revokeObjectURL(previous.blobUrl);
        const blobUrl = URL.createObjectURL(blob);
        activeUrls.set(node, { raw: requestedHref, blobUrl });
        node.setAttribute('src', blobUrl);
      })
      .catch(() => {});
  };

  const scan = (root: ParentNode) => {
    if (root instanceof Element) hydrate(root);
    for (const el of root.querySelectorAll('img[src],audio[src],video[src],source[src]')) {
      hydrate(el);
    }
  };

  let observer: MutationObserver | undefined;
  if (document.documentElement) {
    scan(document.documentElement);
    observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          hydrate(record.target);
        } else {
          for (const added of record.addedNodes) {
            if (added instanceof Element) scan(added);
          }
        }
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src'],
    });
  }

  const mobile = Capacitor.getPlatform() === 'android';
  const handleWorkspaceClick = (event: MouseEvent) => {
    const target = event.target;
    const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!anchor) return;
    let url: URL;
    try {
      url = new URL(anchor.href, location.origin);
    } catch {
      return;
    }
    const tunnelPath = normalizeTunnelFileUrl(`${url.pathname}${url.search}`);
    const fallbackName =
      url.pathname === '/files/outputs/file'
        ? (url.searchParams.get('path')?.split('/').pop() || 'deeptutor-file')
        : decodeURIComponent(url.pathname.split('/').pop() || 'deeptutor-file');
    const hasDownload = anchor.hasAttribute('download');
    if (mobile && hasDownload && (url.origin === location.origin || ['blob:', 'data:'].includes(url.protocol))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void (async () => {
        const response = await apiFetch(isTunnelAssetUrl(url) ? tunnelPath : url, { signal });
        if (!response.ok) throw new Error(`File download failed (HTTP ${response.status}).`);
        const blob = await response.blob();
        const name = anchor.download || fallbackName;
        await saveAndroidFile(blob, name, signal);
      })().catch((error) => {
        if (!signal.aborted) notify(String(error), { tone: 'error' });
      });
      return;
    }
    if (!mobile && isTunnelAssetUrl(url)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void (async () => {
        const response = await apiFetch(tunnelPath, { signal });
        if (!response.ok) throw new Error(`File download failed (HTTP ${response.status}).`);
        const blob = await response.blob();
        if (signal.aborted) return;
        const blobUrl = URL.createObjectURL(blob);
        if (hasDownload) {
          const temp = document.createElement('a');
          temp.href = blobUrl;
          temp.download = anchor.download || fallbackName;
          document.body.appendChild(temp);
          temp.click();
          temp.remove();
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        } else {
          window.open(blobUrl, anchor.target || '_blank', 'noopener');
          window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        }
      })().catch((error) => {
        if (!signal.aborted) notify(String(error), { tone: 'error' });
      });
    }
  };
  document.addEventListener('click', handleWorkspaceClick, true);

  return () => {
    mediaObserverInstalled = false;
    observer?.disconnect();
    document.removeEventListener('click', handleWorkspaceClick, true);
  };
}
