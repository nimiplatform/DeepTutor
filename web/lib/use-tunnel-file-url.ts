"use client";

import { getNimiShell } from "@nimiplatform/app-shell";
import { useEffect, useState } from "react";
import { apiFetch } from "@/shared/api/client";

const OUTPUTS_URL_PREFIX = "/files/outputs/";

/**
 * Rewrites nested `/files/outputs/<relative>` URLs to the single-segment
 * query route `/files/outputs/file?path=<relative>` so they traverse the
 * Hosted Web / remote pc-app-tunnel allowlist.
 */
export function normalizeTunnelFileUrl(url: string): string {
  if (!url.startsWith(OUTPUTS_URL_PREFIX)) return url;
  const queryIndex = url.indexOf("?");
  const pathname = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  if (pathname === "/files/outputs/file") return url;
  const rawRelative = pathname.slice(OUTPUTS_URL_PREFIX.length);
  if (!rawRelative) return url;
  let relative: string;
  try {
    relative = decodeURIComponent(rawRelative);
  } catch {
    relative = rawRelative;
  }
  const params = new URLSearchParams(
    queryIndex >= 0 ? url.slice(queryIndex + 1) : "",
  );
  params.set("path", relative);
  return `/files/outputs/file?${params.toString()}`;
}

export function isRemoteTunnelWebMode(): boolean {
  if (typeof window === "undefined") return false;
  if (
    "electronAPI" in window &&
    Boolean((window as { electronAPI?: unknown }).electronAPI)
  ) {
    return false;
  }
  return (
    process.env.NEXT_PUBLIC_NIMI_CARRIER === "web" ||
    process.env.NIMI_DEEPTUTOR_CARRIER === "web"
  );
}

export function shouldFetchViaTunnel(
  url: string | null | undefined,
): url is string {
  if (!url || !isRemoteTunnelWebMode()) return false;
  if (url.startsWith("blob:") || url.startsWith("data:")) return false;
  if (/^https?:\/\//i.test(url) || url.startsWith("//")) return false;
  if (!url.startsWith("/api/") && !url.startsWith("/files/")) return false;
  if (/^\/api\/(?:runtime-access|auth\/runtime-clients)(?:\/|$)/.test(url)) {
    return false;
  }
  return true;
}

function isShellConnected(shell: ReturnType<typeof getNimiShell>): boolean {
  if (!shell) return true;
  const status = shell.snapshot?.runtime?.status;
  if (typeof status === "string") {
    return status === "connected";
  }
  return Boolean(shell.scope);
}

/**
 * Resolves `/api/*` and `/files/*` URLs to revocable `blob:` object URLs in
 * Hosted Web / remote tunnel mode so `<iframe>`, `<img>`, `<video>`, and
 * `<a download>` route through `apiFetch` and `@nimiplatform/app-shell`'s
 * DC2 tunnel instead of hitting the static host origin.
 *
 * Outside remote tunnel mode (e.g. Electron desktop) or for non-tunnel URLs
 * (`blob:`, `data:`, `http(s):`), returns the input URL directly with zero
 * overhead.
 */
export function useTunnelFileUrl(url: string | null): string | null {
  const needsTunnel = shouldFetchViaTunnel(url);
  const [resolved, setResolved] = useState<{
    source: string;
    objectUrl: string;
  } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!needsTunnel || !url) {
      setResolved(null);
      return;
    }

    let cancelled = false;
    let revoked = false;
    let failed = false;
    let activeObjectUrl: string | null = null;
    const controller = new AbortController();

    const revoke = () => {
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
      }
    };

    const onRevoked = () => {
      revoked = true;
      cancelled = true;
      failed = false;
      controller.abort();
      revoke();
      setResolved(null);
    };

    const onReconnect = () => {
      if (cancelled || revoked || activeObjectUrl || !failed) return;
      if (!isShellConnected(getNimiShell())) return;
      failed = false;
      setRetryNonce((value) => value + 1);
    };

    const shell = getNimiShell();
    window.addEventListener("nimi:revoked", onRevoked);
    window.addEventListener("nimi:state-change", onReconnect);
    window.addEventListener("nimi:scope-change", onReconnect);
    shell?.addEventListener("nimi:revoked", onRevoked);
    shell?.addEventListener("nimi:state-change", onReconnect);
    shell?.addEventListener("nimi:scope-change", onReconnect);

    setResolved(null);

    const fetchUrl = normalizeTunnelFileUrl(url);
    void apiFetch(fetchUrl, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Tunnel file request failed (${response.status})`);
        }
        return response.blob();
      })
      .then((blob) => {
        if (cancelled || revoked || controller.signal.aborted) return;
        activeObjectUrl = URL.createObjectURL(blob);
        setResolved({ source: url, objectUrl: activeObjectUrl });
      })
      .catch(() => {
        if (!cancelled && !revoked && !controller.signal.aborted) {
          failed = true;
          setResolved(null);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      window.removeEventListener("nimi:revoked", onRevoked);
      window.removeEventListener("nimi:state-change", onReconnect);
      window.removeEventListener("nimi:scope-change", onReconnect);
      shell?.removeEventListener("nimi:revoked", onRevoked);
      shell?.removeEventListener("nimi:state-change", onReconnect);
      shell?.removeEventListener("nimi:scope-change", onReconnect);
      revoke();
    };
  }, [needsTunnel, url, retryNonce]);

  if (!url) return null;
  if (!needsTunnel) return url;
  return resolved?.source === url ? resolved.objectUrl : null;
}

function triggerAnchorDownload(href: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function downloadTunnelFile(
  url: string,
  filename: string,
  existingBlobUrl?: string | null,
): Promise<void> {
  if (existingBlobUrl && existingBlobUrl.startsWith("blob:")) {
    triggerAnchorDownload(existingBlobUrl, filename);
    return;
  }
  const fetchUrl = shouldFetchViaTunnel(url) ? normalizeTunnelFileUrl(url) : url;
  const response = await apiFetch(fetchUrl);
  if (!response.ok) {
    throw new Error(`Tunnel file download failed (${response.status})`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  triggerAnchorDownload(objectUrl, filename);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5_000);
}
