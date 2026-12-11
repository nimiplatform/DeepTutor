"use client";

import { getNimiShell } from "@nimiplatform/app-shell";
import { Clapperboard, Code2, Download, ExternalLink, Loader2, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, apiUrl } from "@/shared/api/client";
import {
  normalizeTunnelFileUrl,
  shouldFetchViaTunnel,
} from "@/lib/use-tunnel-file-url";
import type { VideoLessonResult } from "@/lib/video-lesson-types";

function resolvePreviewSandboxUrl(): string {
  const bootstrap = getNimiShell()?.bootstrap as
    | { readonly previewSandboxUrl?: unknown }
    | undefined;
  if (
    typeof bootstrap?.previewSandboxUrl === "string" &&
    bootstrap.previewSandboxUrl.trim()
  ) {
    return bootstrap.previewSandboxUrl.trim();
  }
  if (
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".nimi.xyz")
  ) {
    return "https://sandbox.nimi.xyz/frame";
  }
  return "/__nimi/sandbox/frame";
}

function isShellConnected(shell: ReturnType<typeof getNimiShell>): boolean {
  if (!shell) return true;
  const status = shell.snapshot?.runtime?.status;
  if (typeof status === "string") {
    return status === "connected";
  }
  return Boolean(shell.scope);
}

function lessonDownloadFilename(filename: string | undefined): string {
  const trimmed = filename?.trim() ?? "";
  if (!trimmed) return "video-lesson.html";
  const base = trimmed.split(/[\\/]/).pop()?.trim() ?? "";
  if (!base) return "video-lesson.html";
  return base.toLowerCase().endsWith(".html") ? base : `${base}.html`;
}

export function VideoLessonFrame({
  src,
  title,
  className,
}: {
  src: string;
  title: string;
  className: string;
}) {
  return (
    // Scripts are required for the lesson player. The sandbox isolates its origin.
    <iframe
      src={src}
      title={title}
      sandbox="allow-scripts"
      allow="fullscreen"
      allowFullScreen
      loading="lazy"
      className={className}
    />
  );
}

export default function VideoLessonViewer({
  result,
}: {
  result: VideoLessonResult;
}) {
  const { t } = useTranslation();
  const url = result.page.url;
  const rawSrc =
    url.startsWith("http://") || url.startsWith("https://")
      ? url
      : apiUrl(url);
  const needsTunnel = shouldFetchViaTunnel(rawSrc);
  const sandboxUrl = needsTunnel ? resolvePreviewSandboxUrl() : null;
  const sandboxInstanceKey = sandboxUrl ? `${sandboxUrl}\0${rawSrc}` : "";
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [loaded, setLoaded] = useState<{
    source: string;
    html: string;
    downloadUrl: string;
  } | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const lessonHtml = needsTunnel && loaded?.source === rawSrc ? loaded.html : null;
  const downloadUrl =
    needsTunnel && loaded?.source === rawSrc ? loaded.downloadUrl : null;
  const sandboxReady =
    needsTunnel && Boolean(sandboxInstanceKey) && readyKey === sandboxInstanceKey;

  useEffect(() => {
    if (!needsTunnel) return;

    let cancelled = false;
    let revoked = false;
    let failed = false;
    let activeBlobUrl: string | null = null;
    const controller = new AbortController();

    const revokeDownloadUrl = () => {
      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
        activeBlobUrl = null;
      }
    };

    const onRevoked = () => {
      revoked = true;
      cancelled = true;
      failed = false;
      controller.abort();
      revokeDownloadUrl();
      setLoaded(null);
      setReadyKey(null);
    };

    const onReconnect = () => {
      if (cancelled || revoked || !failed) return;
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

    const fetchUrl = normalizeTunnelFileUrl(rawSrc);
    void apiFetch(fetchUrl, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Tunnel video lesson request failed (${response.status})`);
        }
        return response.text();
      })
      .then((html) => {
        if (cancelled || revoked || controller.signal.aborted) return;
        activeBlobUrl = URL.createObjectURL(
          new Blob([html], { type: "text/html;charset=utf-8" }),
        );
        setLoaded({ source: rawSrc, html, downloadUrl: activeBlobUrl });
      })
      .catch(() => {
        if (!cancelled && !revoked && !controller.signal.aborted) {
          failed = true;
          setLoaded(null);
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
      revokeDownloadUrl();
    };
  }, [needsTunnel, rawSrc, retryNonce]);

  useEffect(() => {
    if (!needsTunnel || !sandboxInstanceKey) return;
    const onMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || event.source !== targetWindow) return;
      if (
        event.data &&
        typeof event.data === "object" &&
        (event.data as { type?: unknown }).type === "nimi:sandbox-ready"
      ) {
        setReadyKey(sandboxInstanceKey);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [needsTunnel, sandboxInstanceKey]);

  useEffect(() => {
    if (!needsTunnel || !sandboxReady || lessonHtml === null) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "nimi:sandbox-render", html: lessonHtml },
      "*",
    );
  }, [needsTunnel, sandboxReady, lessonHtml]);

  const downloadFilename = lessonDownloadFilename(result.page.filename);

  return (
    <div className="mb-3 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--card)]/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-[var(--foreground)]">
          <Clapperboard size={14} className="shrink-0" />
          <span className="truncate">{result.title || t("Video Lesson")}</span>
        </div>
        {!needsTunnel && rawSrc ? (
          <a
            href={rawSrc}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <ExternalLink size={12} />
            {t("Open in new tab")}
          </a>
        ) : needsTunnel && downloadUrl ? (
          <a
            href={downloadUrl}
            download={downloadFilename}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <Download size={12} />
            {t("Download")}
          </a>
        ) : null}
      </div>

      {/* The page runs model-written code: scripts yes, same-origin access no. */}
      {!needsTunnel ? (
        <VideoLessonFrame
          src={rawSrc}
          title={result.title || t("Video Lesson")}
          className="aspect-video w-full rounded-xl border border-[var(--border)] bg-[#fdfcf9]"
        />
      ) : lessonHtml !== null && sandboxUrl ? (
        <iframe
          ref={iframeRef}
          key={sandboxInstanceKey}
          src={sandboxUrl}
          title={result.title || t("Video Lesson")}
          sandbox="allow-scripts"
          allow="fullscreen"
          allowFullScreen
          loading="lazy"
          className="aspect-video w-full rounded-xl border border-[var(--border)] bg-[#fdfcf9]"
        />
      ) : (
        <div
          role="status"
          aria-label={t("Loading video lesson")}
          className="flex aspect-video w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[#fdfcf9] text-[var(--muted-foreground)]"
        >
          <Loader2 size={18} className="animate-spin" />
        </div>
      )}

      {result.durationSeconds || result.attempts > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted-foreground)]">
          {result.durationSeconds ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5">
              <Timer size={12} />
              {t("{{seconds}} s", { seconds: result.durationSeconds })}
            </span>
          ) : null}
          {result.attempts > 1 ? (
            <span className="rounded-full border border-[var(--border)] px-2 py-0.5">
              {t("Fixed after {{count}} checks", { count: result.attempts })}
            </span>
          ) : null}
        </div>
      ) : null}

      {result.code ? (
        <details className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--background)]">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[12px] font-medium text-[var(--foreground)]">
            <Code2 size={14} />
            {t("View Remotion Code")}
          </summary>
          <pre className="max-h-[360px] overflow-auto border-t border-[var(--border)] px-3 py-3 font-mono text-[11px] leading-[1.6] text-[var(--foreground)]">
            {result.code}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
