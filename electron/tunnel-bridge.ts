import http, { type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import type { RemoteTunnelRouteRule } from '@nimiplatform/kit/shell/electron/main';
import { isExposedBusinessHttpRoute, isExposedBusinessWebSocketPath } from './remote-policy.js';

export type ManifestTunnelRouteEntry = Readonly<{
  path: string;
  methods?: readonly string[];
  kind: 'http' | 'websocket';
}>;

/**
 * Canonical pc-app-tunnel route allowlist for DeepTutor.
 * Must stay 1:1 with `remote_access.routes` in `nimi.app.yaml`.
 * Minimal, explicit learner-workspace allowlist with exact action segments and
 * semantic `:param` placeholders (zero `:p1..:p6` catch-alls).
 * Strictly excludes `/api/subagents/*`, `/api/space/*`, `/api/multi-user/*`,
 * `/api/auth/users*`, `/api/skills/*`, `/api/plugins/*`, `/api/system/*`,
 * `/api/admin/*`, `/api/mcp*`, `/api/internal*`, `/api/debug*`, and PC-only
 * provider/parsing/SSRF/install setup endpoints.
 */
export const DEEPTUTOR_MANIFEST_TUNNEL_ROUTES: readonly ManifestTunnelRouteEntry[] = Object.freeze([
  { path: '/api/auth/avatar/:user_id', methods: ['GET'], kind: 'http' },
  { path: '/api/auth/login', methods: ['POST'], kind: 'http' },
  { path: '/api/auth/logout', methods: ['POST'], kind: 'http' },
  { path: '/api/auth/profile', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/auth/profile/learner-profile', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/auth/status', methods: ['GET'], kind: 'http' },
  { path: '/api/books', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/books/:book_id', methods: ['DELETE', 'GET'], kind: 'http' },
  { path: '/api/books/:book_id/export', methods: ['GET'], kind: 'http' },
  { path: '/api/books/:book_id/pages/:page_id', methods: ['GET'], kind: 'http' },
  { path: '/api/books/:book_id/spine', methods: ['GET'], kind: 'http' },
  { path: '/api/books/progress/visit', methods: ['POST'], kind: 'http' },
  { path: '/api/books/quiz-attempt', methods: ['POST'], kind: 'http' },
  { path: '/api/calendar/calendars', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/calendar/events', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/calendar/events/:id', methods: ['DELETE', 'PATCH'], kind: 'http' },
  { path: '/api/capabilities/registered', methods: ['GET'], kind: 'http' },
  { path: '/api/creations/drafts/:draft_id', methods: ['GET'], kind: 'http' },
  { path: '/api/creations/drafts/:draft_id/approve', methods: ['POST'], kind: 'http' },
  { path: '/api/dashboard/:entry_id', methods: ['GET'], kind: 'http' },
  { path: '/api/dashboard/learning-library/:kind', methods: ['GET'], kind: 'http' },
  { path: '/api/dashboard/source-library/:kind', methods: ['GET'], kind: 'http' },
  { path: '/api/documents', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/documents/:doc_id', methods: ['DELETE', 'GET', 'PUT'], kind: 'http' },
  { path: '/api/documents/:doc_id/assets', methods: ['POST'], kind: 'http' },
  { path: '/api/documents/:doc_id/assets/:name', methods: ['GET'], kind: 'http' },
  { path: '/api/documents/:doc_id/suggestions', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/documents/:doc_id/threads', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/documents/actions/edit', methods: ['POST'], kind: 'http' },
  { path: '/api/documents/actions/edit-react/stream', methods: ['POST'], kind: 'http' },
  { path: '/api/file-preview/pdf', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/knowledge-bases', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name', methods: ['DELETE', 'GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/file', methods: ['DELETE', 'GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/file-preview-text', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/file-preview-text/:filename', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/files', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/files/:filename', methods: ['DELETE', 'GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/progress', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/reindex', methods: ['POST'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/source-page', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/upload', methods: ['POST'], kind: 'http' },
  { path: '/api/knowledge-bases/:kb_name/visual-assets/:asset_id', methods: ['GET'], kind: 'http' },
  { path: '/api/knowledge-bases/default/:kb_name', methods: ['PUT'], kind: 'http' },
  { path: '/api/learning-journal', methods: ['GET'], kind: 'http' },
  { path: '/api/mastery-paths/progress', methods: ['GET'], kind: 'http' },
  { path: '/api/mastery-paths/progress/:book_id', methods: ['DELETE', 'GET', 'PATCH'], kind: 'http' },
  { path: '/api/mastery-paths/progress/:book_id/map', methods: ['GET'], kind: 'http' },
  { path: '/api/mastery-paths/progress/:book_id/sessions', methods: ['GET'], kind: 'http' },
  { path: '/api/mastery-paths/topics', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/mastery-paths/topics/:path_id', methods: ['GET'], kind: 'http' },
  { path: '/api/mastery-paths/topics/:path_id/sessions', methods: ['GET'], kind: 'http' },
  { path: '/api/memory/overview', methods: ['GET'], kind: 'http' },
  { path: '/api/modules', methods: ['GET'], kind: 'http' },
  { path: '/api/notebooks', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/notebooks/:notebook_id', methods: ['DELETE', 'GET', 'PUT'], kind: 'http' },
  { path: '/api/notebooks/:notebook_id/export', methods: ['GET'], kind: 'http' },
  { path: '/api/notebooks/:notebook_id/records/:record_id', methods: ['DELETE', 'PUT'], kind: 'http' },
  { path: '/api/notebooks/:notebook_id/records/:record_id/actions/copy', methods: ['POST'], kind: 'http' },
  { path: '/api/notebooks/:notebook_id/records/:record_id/actions/move', methods: ['POST'], kind: 'http' },
  { path: '/api/notebooks/actions/add-record', methods: ['POST'], kind: 'http' },
  { path: '/api/notebooks/actions/add-record-with-summary', methods: ['POST'], kind: 'http' },
  { path: '/api/notebooks/records/:record_id/location', methods: ['GET'], kind: 'http' },
  { path: '/api/question-notebook/categories', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/question-notebook/entries', methods: ['GET'], kind: 'http' },
  { path: '/api/question-notebook/entries/:entry_id', methods: ['DELETE', 'GET', 'PATCH'], kind: 'http' },
  { path: '/api/question-notebook/entries/upsert', methods: ['POST'], kind: 'http' },
  { path: '/api/question-notebook/practice/questions/:entry_id/check', methods: ['POST'], kind: 'http' },
  { path: '/api/question-notebook/practice/questions/:entry_id/review', methods: ['POST'], kind: 'http' },
  { path: '/api/question-notebook/practice/queue', methods: ['GET'], kind: 'http' },
  { path: '/api/question-notebook/practice/summary', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/library/materials', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/materials', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/reading/materials/:material_id', methods: ['DELETE', 'GET'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/annotations', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/assets/:asset_name', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/bookmarks', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/position', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/raw', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/render', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/transcript', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/materials/:material_id/units/:locator', methods: ['GET'], kind: 'http' },
  { path: '/api/reading/workspaces', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/reading/workspaces/:workspace_id', methods: ['DELETE', 'GET', 'PATCH'], kind: 'http' },
  { path: '/api/reading/workspaces/:workspace_id/sessions', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/sessions', methods: ['GET'], kind: 'http' },
  { path: '/api/sessions/:session_id', methods: ['DELETE', 'GET', 'PATCH'], kind: 'http' },
  { path: '/api/sessions/:session_id/ask-hint', methods: ['GET'], kind: 'http' },
  { path: '/api/sessions/:session_id/branch-selection', methods: ['PUT'], kind: 'http' },
  { path: '/api/sessions/:session_id/messages/:message_id', methods: ['DELETE'], kind: 'http' },
  { path: '/api/sessions/:session_id/messages/:message_id/events', methods: ['GET'], kind: 'http' },
  { path: '/api/sessions/:session_id/nimi-media', methods: ['GET'], kind: 'http' },
  { path: '/api/sessions/:session_id/nimi-media/:request_id', methods: ['POST'], kind: 'http' },
  { path: '/api/sessions/:session_id/organization', methods: ['GET', 'PATCH'], kind: 'http' },
  { path: '/api/sessions/:session_id/quiz-results', methods: ['POST'], kind: 'http' },
  { path: '/api/sessions/:session_id/reply-language', methods: ['PATCH'], kind: 'http' },
  { path: '/api/settings', methods: ['GET'], kind: 'http' },
  { path: '/api/settings/display', methods: ['GET'], kind: 'http' },
  { path: '/api/settings/nimi-speech-voice', methods: ['PUT'], kind: 'http' },
  { path: '/api/settings/page-customization', methods: ['GET'], kind: 'http' },
  { path: '/api/settings/page-customization/:section', methods: ['PUT'], kind: 'http' },
  { path: '/api/settings/readiness', methods: ['GET'], kind: 'http' },
  { path: '/api/settings/status', methods: ['GET'], kind: 'http' },
  { path: '/api/settings/ui', methods: ['GET', 'PUT'], kind: 'http' },
  { path: '/api/task-board', methods: ['GET'], kind: 'http' },
  { path: '/api/task-board/cards', methods: ['POST'], kind: 'http' },
  { path: '/api/task-board/cards/:card_id', methods: ['PATCH'], kind: 'http' },
  { path: '/api/tools', methods: ['GET'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id', methods: ['GET'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id/marks', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id/notes', methods: ['GET', 'POST'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id/progress', methods: ['PUT'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id/stream/:format_id', methods: ['GET'], kind: 'http' },
  { path: '/api/video-learning/materials/:material_id/subtitles.vtt', methods: ['GET'], kind: 'http' },
  { path: '/api/visualizers/:visualizer_id/assets/:asset_path', methods: ['GET'], kind: 'http' },
  { path: '/api/visualizers/list', methods: ['GET'], kind: 'http' },
  { path: '/api/voice/stt', methods: ['POST'], kind: 'http' },
  { path: '/api/voice/tts', methods: ['POST'], kind: 'http' },
  { path: '/files/attachments/:session_id/:attachment_id/:filename', methods: ['GET'], kind: 'http' },
  { path: '/files/library/:file_id', methods: ['GET'], kind: 'http' },
  { path: '/files/library/:file_id/download', methods: ['GET'], kind: 'http' },
  { path: '/files/outputs/file', methods: ['GET'], kind: 'http' },
  { path: '/files/workspace-items/:workspace_id/:workspace_item_id', methods: ['GET'], kind: 'http' },
  { path: '/ws', kind: 'websocket' },
  { path: '/ws/books', kind: 'websocket' },
  { path: '/ws/questions/judge', kind: 'websocket' },
  { path: '/ws/mastery-paths', kind: 'websocket' },
  { path: '/ws/knowledge-bases/:kb/progress', kind: 'websocket' },
]);

export const DEEPTUTOR_TUNNEL_ROUTES: readonly RemoteTunnelRouteRule[] = Object.freeze(
  DEEPTUTOR_MANIFEST_TUNNEL_ROUTES.map((entry) => Object.freeze({
    path: entry.path,
    methods: Object.freeze(entry.kind === 'websocket' ? [] : [...(entry.methods ?? [])]),
    websocket: entry.kind === 'websocket',
  })),
);

export type TunnelAuthForwarder = Readonly<{
  baseUrl: string;
  close: () => Promise<void>;
}>;

const REJECTED_BROWSER_HEADERS = new Set(['origin', 'referer', 'cookie', 'authorization']);

function isLoopbackAddress(remoteAddress: string | undefined): boolean {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::ffff:127.0.0.1';
}

function hasForbiddenBrowserHeader(headers: IncomingHttpHeaders): boolean {
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (REJECTED_BROWSER_HEADERS.has(lower) || lower.startsWith('sec-fetch-')) {
      return true;
    }
  }
  return false;
}

function buildForwardedHeaders(
  incoming: IncomingHttpHeaders,
  targetHost: string,
  token: string,
  preserveUpgradeHeaders: boolean,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [rawKey, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const key = rawKey.toLowerCase();
    if (key === 'host' || REJECTED_BROWSER_HEADERS.has(key)) {
      continue;
    }
    if (!preserveUpgradeHeaders && (key === 'connection' || key === 'upgrade' || key === 'keep-alive')) {
      continue;
    }
    out[key] = value;
  }
  out.host = targetHost;
  out.cookie = `deeptutor_host=${token}`;
  return out;
}

function resolveUpstreamPath(method: string, pathAndQuery: string): string {
  const queryIdx = pathAndQuery.indexOf('?');
  const pathname = queryIdx >= 0 ? pathAndQuery.slice(0, queryIdx) : pathAndQuery;
  const search = queryIdx >= 0 ? pathAndQuery.slice(queryIdx) : '';
  if (method.toUpperCase() === 'GET' && pathname === '/api/settings/status') {
    return `/api/system/status${search}`;
  }
  return pathAndQuery;
}

/**
 * Localhost-only reverse proxy used exclusively as the `baseUrl` target of Kit's
 * `startLocalAppTunnel()`. It enforces both the manifest allowlist and DeepTutor's
 * fine-grained OpenAPI policy, and injects the private per-session `deeptutor_host`
 * cookie while rejecting browser CSRF headers.
 */
export async function createTunnelAuthForwarder(options: {
  readonly targetOrigin: string;
  readonly token: string;
  readonly routes?: readonly RemoteTunnelRouteRule[];
}): Promise<TunnelAuthForwarder> {
  const { REMOTE_TUNNEL_STREAM_KIND, matchTunnelRoute } = await import('@nimiplatform/kit/shell/electron/main');
  const target = new URL(options.targetOrigin);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port) {
    throw new Error('Tunnel auth forwarder targetOrigin must be http://127.0.0.1:<port>');
  }
  const routes = options.routes ?? DEEPTUTOR_TUNNEL_ROUTES;
  const targetPort = Number(target.port);
  const targetHost = target.host;
  let boundHost = '';
  let closed = false;
  const activeUpgradeSockets = new Set<Duplex>();

  const isAuthorizedTunnelRequest = (
    req: IncomingMessage,
    streamKind: typeof REMOTE_TUNNEL_STREAM_KIND.HTTP | typeof REMOTE_TUNNEL_STREAM_KIND.WEBSOCKET,
  ): boolean => {
    if (closed) return false;
    if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
    if (!boundHost || req.headers.host !== boundHost) return false;
    if (hasForbiddenBrowserHeader(req.headers)) return false;
    const method = (req.method ?? 'GET').toUpperCase();
    const pathAndQuery = req.url ?? '';
    if (!matchTunnelRoute(routes, streamKind, method, pathAndQuery)) return false;
    const pathname = pathAndQuery.split(/[?#]/u, 1)[0] ?? '';
    if (streamKind === REMOTE_TUNNEL_STREAM_KIND.WEBSOCKET) {
      return isExposedBusinessWebSocketPath(pathname);
    }
    return isExposedBusinessHttpRoute(method, pathname);
  };

  const server: Server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!isAuthorizedTunnelRequest(req, REMOTE_TUNNEL_STREAM_KIND.HTTP)) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ detail: 'Route forbidden by Nimi tunnel allowlist.' }));
      return;
    }

    const method = (req.method ?? 'GET').toUpperCase();
    const upstreamReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        method,
        path: resolveUpstreamPath(method, req.url ?? '/'),
        headers: buildForwardedHeaders(req.headers, targetHost, options.token, false),
      },
      (upstreamRes) => {
        if (res.destroyed) {
          upstreamRes.destroy();
          return;
        }
        const headers: IncomingHttpHeaders = { ...upstreamRes.headers };
        delete headers['set-cookie'];
        res.writeHead(upstreamRes.statusCode ?? 502, headers);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on('error', () => {
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ detail: 'Local DeepTutor backend unavailable.' }));
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
    req.on('aborted', () => upstreamReq.destroy());
    res.on('close', () => {
      if (!res.writableFinished) upstreamReq.destroy();
    });
    req.pipe(upstreamReq);
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!isAuthorizedTunnelRequest(req, REMOTE_TUNNEL_STREAM_KIND.WEBSOCKET)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }

    activeUpgradeSockets.add(socket);
    socket.once('close', () => activeUpgradeSockets.delete(socket));

    const upstreamReq = http.request({
      hostname: '127.0.0.1',
      port: targetPort,
      method: 'GET',
      path: req.url,
      headers: buildForwardedHeaders(req.headers, targetHost, options.token, true),
    });

    upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
      if (closed || socket.destroyed) {
        upstreamSocket.destroy();
        return;
      }
      activeUpgradeSockets.add(upstreamSocket);
      const statusLine = `HTTP/1.1 ${upstreamRes.statusCode ?? 101} ${upstreamRes.statusMessage || 'Switching Protocols'}\r\n`;
      let rawHeaders = '';
      for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
        if (upstreamRes.rawHeaders[i]?.toLowerCase() === 'set-cookie') continue;
        rawHeaders += `${upstreamRes.rawHeaders[i]}: ${upstreamRes.rawHeaders[i + 1]}\r\n`;
      }
      socket.write(`${statusLine}${rawHeaders}\r\n`);
      if (upstreamHead.byteLength > 0) socket.write(upstreamHead);
      if (head.byteLength > 0) upstreamSocket.write(head);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);

      const teardown = () => {
        activeUpgradeSockets.delete(socket);
        activeUpgradeSockets.delete(upstreamSocket);
        if (!socket.destroyed) socket.destroy();
        if (!upstreamSocket.destroyed) upstreamSocket.destroy();
      };
      socket.on('error', teardown);
      upstreamSocket.on('error', teardown);
      socket.on('close', teardown);
      upstreamSocket.on('close', teardown);
    });

    upstreamReq.on('response', (upstreamRes) => {
      upstreamRes.resume();
      activeUpgradeSockets.delete(socket);
      if (!socket.destroyed) {
        socket.end(`HTTP/1.1 ${upstreamRes.statusCode ?? 502} Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
      }
    });

    upstreamReq.on('error', () => {
      activeUpgradeSockets.delete(socket);
      if (!socket.destroyed) {
        socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      }
    });

    upstreamReq.end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address() as AddressInfo | null;
      if (!addr || addr.port < 1) {
        reject(new Error('Failed to bind DeepTutor tunnel auth forwarder'));
        return;
      }
      boundHost = `127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  return Object.freeze({
    baseUrl: `http://${boundHost}`,
    close: async () => {
      if (closed) return;
      closed = true;
      for (const upgradedSocket of activeUpgradeSockets) {
        try {
          upgradedSocket.destroy();
        } catch {
          // ignore
        }
      }
      activeUpgradeSockets.clear();
      try {
        server.closeAllConnections();
      } catch {
        // ignore if already closed
      }
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    },
  });
}
