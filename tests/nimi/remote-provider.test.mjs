import assert from 'node:assert/strict';
import { test } from 'node:test';
import http, { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { parse } from 'yaml';
import { tsImport } from 'tsx/esm/api';
import { REMOTE_TUNNEL_STREAM_KIND, matchTunnelRoute } from '@nimiplatform/kit/shell/electron/main';

const {
  DEEPTUTOR_MANIFEST_TUNNEL_ROUTES,
  DEEPTUTOR_TUNNEL_ROUTES,
  createTunnelAuthForwarder,
} = await tsImport('../../electron/tunnel-bridge.ts', import.meta.url);
const { isExposedBusinessHttpRoute } = await tsImport('../../electron/remote-policy.ts', import.meta.url);

function localRequest(baseUrl, pathAndQuery, { method = 'GET', headers = {}, body } = {}) {
  const target = new URL(pathAndQuery, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: target.hostname,
        port: Number(target.port),
        method,
        path: target.pathname + target.search,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.once('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function startHarness(t) {
  const requests = [];
  const socketMessages = [];
  const socketCookies = [];

  const backend = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({ method: req.method, url: req.url, cookie: req.headers.cookie, origin: req.headers.origin, body });
    if (req.url === '/api/system/status') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ backend: { status: 'online' } }));
      return;
    }
    res.setHeader('set-cookie', 'dt_token=should-be-stripped; HttpOnly');
    res.setHeader('content-type', 'application/octet-stream');
    res.end(body.length ? body : Buffer.from('学习记录 · original'));
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });
  backend.on('upgrade', (request, socket, head) => {
    socketCookies.push(request.headers.cookie);
    wss.handleUpgrade(request, socket, head, (connection) => {
      connection.on('message', (data) => {
        socketMessages.push(data.toString());
        connection.send(JSON.stringify({ type: 'received', bytes: data.length }));
      });
    });
  });

  await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${backend.address().port}`;
  const token = 'a'.repeat(64);
  const forwarder = await createTunnelAuthForwarder({
    targetOrigin: origin,
    token,
    routes: DEEPTUTOR_TUNNEL_ROUTES,
  });

  t.after(async () => {
    await forwarder.close();
    wss.close();
    await new Promise((resolve) => backend.close(resolve));
  });

  return { forwarder, requests, socketMessages, socketCookies, token };
}

test('nimi.app.yaml remote_access.routes stays 1:1 with DEEPTUTOR_MANIFEST_TUNNEL_ROUTES and has zero positional wildcards', async () => {
  const manifest = parse(await readFile(new URL('../../nimi.app.yaml', import.meta.url), 'utf8'));
  assert.equal(manifest.remote_access?.mode, 'pc-app-tunnel');
  assert.deepEqual(manifest.remote_access.routes, DEEPTUTOR_MANIFEST_TUNNEL_ROUTES);
  assert.ok(DEEPTUTOR_MANIFEST_TUNNEL_ROUTES.length > 0 && DEEPTUTOR_MANIFEST_TUNNEL_ROUTES.length <= 128);
  for (const route of DEEPTUTOR_MANIFEST_TUNNEL_ROUTES) {
    assert.doesNotMatch(route.path, /\/:p[1-9]\d*(?:\/|$)/, `Positional wildcard forbidden: ${route.path}`);
    assert.doesNotMatch(route.path, /\*/, `Asterisk wildcard forbidden: ${route.path}`);
  }
});

test('tunnel allowlist and forwarder strictly reject every RCE, SSRF, install, multi-user, and admin route with 403', async (t) => {
  const h = await startHarness(t);

  const forbiddenCases = [
    // Subagents (RCE)
    ['GET', '/api/subagents/detect'],
    ['GET', '/api/subagents/backends/options'],
    ['POST', '/api/subagents/backends/claude/sync'],
    ['GET', '/api/subagents/connections'],
    ['POST', '/api/subagents/connections'],
    ['DELETE', '/api/subagents/connections/claude'],
    ['POST', '/api/subagents/connections/claude/message'],
    ['GET', '/api/subagents/settings'],
    ['PUT', '/api/subagents/settings'],
    // Space CLI apps & MCP (RCE / install)
    ['GET', '/api/space/cli-apps/apps'],
    ['DELETE', '/api/space/cli-apps/apps/codex'],
    ['PUT', '/api/space/cli-apps/apps/codex/enabled'],
    ['GET', '/api/space/cli-apps/catalog'],
    ['POST', '/api/space/cli-apps/catalog/codex/install'],
    ['GET', '/api/space/mcp/servers'],
    ['POST', '/api/space/mcp/catalog/server-1/install'],
    ['POST', '/api/space/mcp/servers/test/authorize'],
    // Dangerous settings (SSRF / install / provider / network / workspace)
    ['GET', '/api/settings/mineru'],
    ['PUT', '/api/settings/mineru'],
    ['POST', '/api/settings/mineru/test'],
    ['POST', '/api/settings/mineru/models/download'],
    ['GET', '/api/settings/document-parsing'],
    ['PUT', '/api/settings/document-parsing'],
    ['POST', '/api/settings/document-parsing/install'],
    ['POST', '/api/settings/document-parsing/test'],
    ['POST', '/api/settings/document-parsing/docling/test'],
    ['POST', '/api/settings/document-parsing/tika/test'],
    ['POST', '/api/settings/test-provider'],
    ['GET', '/api/settings/network'],
    ['PUT', '/api/settings/network'],
    ['GET', '/api/settings/catalog'],
    ['PUT', '/api/settings/catalog'],
    ['GET', '/api/settings/web-fetch'],
    ['PUT', '/api/settings/web-fetch'],
    ['POST', '/api/settings/video-learning/test-invidious'],
    ['POST', '/api/settings/providers'],
    ['PUT', '/api/settings/workspace'],
    // Auth user admin & multi-user
    ['GET', '/api/auth/users'],
    ['POST', '/api/auth/users'],
    ['DELETE', '/api/auth/users/alice'],
    ['PUT', '/api/auth/users/alice/role'],
    ['PUT', '/api/auth/users/alice/password'],
    ['POST', '/api/auth/users/batch-delete'],
    ['POST', '/api/auth/users/import'],
    ['GET', '/api/multi-user/users'],
    ['GET', '/api/multi-user/guardians'],
    ['POST', '/api/multi-user/guardians'],
    ['POST', '/api/multi-user/admin/skills/install'],
    ['POST', '/api/multi-user/learners/u1/credentials/reset'],
    // Skills & plugins & visualizer install/exec
    ['POST', '/api/skills/install'],
    ['POST', '/api/skills/create'],
    ['PUT', '/api/skills/custom-skill'],
    ['DELETE', '/api/skills/custom-skill'],
    ['GET', '/api/plugins/catalog'],
    ['POST', '/api/plugins/p1/install'],
    ['POST', '/api/plugins/p1/enable'],
    ['POST', '/api/plugins/p1/approve'],
    ['POST', '/api/plugins/p1/exec'],
    ['GET', '/api/plugins/p1/exec'],
    ['POST', '/api/visualizers/import'],
    ['POST', '/api/visualizers/bundled/v1/install'],
    // SSRF & local filesystem connectors & KB config
    ['GET', '/api/knowledge-bases/my-kb/config'],
    ['PUT', '/api/knowledge-bases/my-kb/config'],
    ['POST', '/api/reading/library/import-urls'],
    ['POST', '/api/knowledge-bases/connect-folder'],
    ['POST', '/api/knowledge-bases/probe-folder'],
    ['POST', '/api/knowledge-bases/kb1/link-folder'],
    ['POST', '/api/knowledge-bases/kb1/web-source'],
    ['POST', '/api/video-learning/materials/resolve'],
    // System & admin
    ['GET', '/api/system/status'],
    ['GET', '/api/system/runtime'],
    ['POST', '/api/system/update'],
    ['GET', '/api/admin/users'],
    ['POST', '/api/admin/users'],
  ];

  for (const [method, routePath] of forbiddenCases) {
    assert.equal(
      matchTunnelRoute(DEEPTUTOR_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, method, routePath),
      false,
      `Manifest tunnel routes must reject ${method} ${routePath}`,
    );
    assert.equal(
      isExposedBusinessHttpRoute(method, routePath),
      false,
      `remote-policy must reject ${method} ${routePath}`,
    );
    const resp = await localRequest(h.forwarder.baseUrl, routePath, {
      method,
      body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
    });
    assert.equal(resp.status, 403, `Forwarder must return 403 for ${method} ${routePath}`);
  }

  // Static sibling routes that share a shape with parameterized KB routes (including percent-encoded
  // spellings) must still be denied at the remote-policy & forwarder boundary (403).
  const shadowedDeniedCases = [
    ['GET', '/api/knowledge-bases/kiwix-catalog'],
    ['GET', '/api/knowledge-bases/%6biwix-catalog'],
    ['GET', '/api/knowledge-bases/kiwix-articles'],
    ['GET', '/api/knowledge-bases/configs'],
    ['GET', '/api/knowledge-bases/%63onfigs'],
    ['GET', '/api/knowledge-bases/rag-providers'],
    ['GET', '/api/knowledge-bases/%72ag-providers'],
    ['POST', '/api/knowledge-bases/rag-pipelines/files/preflight'],
    ['GET', '/api/knowledge-bases/rag-pipelines/files/preflight'],
    ['GET', '/api/knowledge-bases/%72ag-pipelines/files/preflight'],
    ['GET', '/api/knowledge-bases/my-kb/%63onfig'],
    ['PUT', '/api/knowledge-bases/my-kb/%63onfig'],
    ['GET', '/api/knowledge-bases/../etc'],
    ['GET', '/api/knowledge-bases/%2e%2e/files'],
  ];
  for (const [method, routePath] of shadowedDeniedCases) {
    assert.equal(
      isExposedBusinessHttpRoute(method, routePath),
      false,
      `remote-policy must reject shadowed KB route ${method} ${routePath}`,
    );
    const resp = await localRequest(h.forwarder.baseUrl, routePath, {
      method,
      body: method === 'GET' ? undefined : '{}',
    });
    assert.equal(resp.status, 403, `Forwarder must return 403 for shadowed KB route ${method} ${routePath}`);
  }
  assert.equal(h.requests.length, 0);
});

test('tunnel allowlist and forwarder permit core learner workspace routes', async (t) => {
  const h = await startHarness(t);

  const allowedCases = [
    ['GET', '/api/modules'],
    ['GET', '/api/notebooks'],
    ['POST', '/api/notebooks/actions/add-record'],
    ['GET', '/api/knowledge-bases'],
    ['GET', '/api/knowledge-bases/physics/files/notes.pdf'],
    ['GET', '/api/knowledge-bases/physics/file?path=sub%2Fdoc.pdf'],
    ['DELETE', '/api/knowledge-bases/physics/file?path=sub%2Fdoc.pdf'],
    ['GET', '/api/knowledge-bases/physics/file-preview-text?path=sub%2Fdoc.pdf'],
    ['GET', '/api/knowledge-bases/configs-history/files'],
    ['GET', '/api/knowledge-bases/kiwix-research/files'],
    ['GET', '/api/documents'],
    ['GET', '/api/documents/doc-1'],
    ['GET', '/api/learning-journal'],
    ['GET', '/api/reading/materials'],
    ['GET', '/api/reading/materials/m-1/render'],
    ['GET', '/api/question-notebook/entries'],
    ['POST', '/api/question-notebook/practice/questions/q-1/check'],
    ['GET', '/api/mastery-paths/topics'],
    ['GET', '/api/books'],
    ['GET', '/api/books/b-1/pages/p-1'],
    ['GET', '/api/sessions'],
    ['GET', '/api/dashboard/learning-index'],
    ['GET', '/api/creations/drafts/d-1'],
    ['GET', '/api/visualizers/list'],
    ['POST', '/api/voice/tts'],
    ['GET', '/files/library/f-1/download'],
    ['GET', '/files/outputs/file?path=workspace%2Fchat%2Fvideo_lesson%2Fturn-1%2Fartifacts%2Flesson.html'],
    ['GET', '/api/settings/page-customization'],
    ['PUT', '/api/settings/page-customization/chat'],
    ['PUT', '/api/settings/page-customization/learning'],
    ['PUT', '/api/settings/ui'],
    ['GET', '/api/settings/status'],
  ];

  for (const [method, routePath] of allowedCases) {
    assert.equal(
      matchTunnelRoute(DEEPTUTOR_TUNNEL_ROUTES, REMOTE_TUNNEL_STREAM_KIND.HTTP, method, routePath),
      true,
      `Manifest tunnel routes must allow ${method} ${routePath}`,
    );
    const pathname = routePath.split('?', 1)[0];
    assert.equal(
      isExposedBusinessHttpRoute(method, pathname),
      true,
      `remote-policy must allow ${method} ${pathname}`,
    );
    const resp = await localRequest(h.forwarder.baseUrl, routePath, {
      method,
      body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
    });
    assert.equal(resp.status, 200, `Forwarder must return 200 for ${method} ${routePath}`);
  }
  assert.equal(h.requests.length, allowedCases.length);
});

test('page customization only forwards writes for the two learner pages', async (t) => {
  const h = await startHarness(t);
  const result = await localRequest(h.forwarder.baseUrl, '/api/settings/page-customization/calendar', {
    method: 'PUT', body: '{}',
  });
  assert.equal(result.status, 403);
  assert.equal(h.requests.length, 0);
});

test('remote-policy and tunnel forwarder allow double-dot filenames (Physics..Notes) while rejecting traversal segments', async (t) => {
  const h = await startHarness(t);

  assert.equal(isExposedBusinessHttpRoute('GET', '/api/knowledge-bases/Physics..Notes/files'), true);
  assert.equal(isExposedBusinessHttpRoute('GET', '/api/knowledge-bases/../etc'), false);
  assert.equal(isExposedBusinessHttpRoute('GET', '/api/knowledge-bases/%2e%2e/files'), false);

  const traversalRaw = await localRequest(h.forwarder.baseUrl, '/api/knowledge-bases/../etc');
  assert.equal(traversalRaw.status, 403);
  const traversalEncoded = await localRequest(h.forwarder.baseUrl, '/api/knowledge-bases/%2e%2e/files');
  assert.equal(traversalEncoded.status, 403);

  const allowed = await localRequest(h.forwarder.baseUrl, '/api/knowledge-bases/Physics..Notes/files');
  assert.equal(allowed.status, 200);
});

test('tunnel forwarder injects private host cookie, strips set-cookie, and rejects CSRF headers and PC-only routes', async (t) => {
  const h = await startHarness(t);

  const okResp = await localRequest(h.forwarder.baseUrl, '/api/sessions');
  assert.equal(okResp.status, 200);
  assert.equal(okResp.headers['set-cookie'], undefined);
  assert.equal(okResp.body.toString('utf8'), '学习记录 · original');
  assert.equal(h.requests[0].cookie, `deeptutor_host=${h.token}`);
  assert.equal(h.requests[0].origin, undefined);

  const statusResp = await localRequest(h.forwarder.baseUrl, '/api/settings/status');
  assert.equal(statusResp.status, 200);
  assert.deepEqual(JSON.parse(statusResp.body.toString('utf8')), { backend: { status: 'online' } });
  assert.equal(h.requests[1].url, '/api/system/status');

  const deniedSystem = await localRequest(h.forwarder.baseUrl, '/api/system/update', { method: 'POST', body: '{}' });
  assert.equal(deniedSystem.status, 403);

  const deniedSetup = await localRequest(h.forwarder.baseUrl, '/api/settings/providers', { method: 'POST', body: '{}' });
  assert.equal(deniedSetup.status, 403);
  const deniedVoice = await localRequest(h.forwarder.baseUrl, '/api/settings/nimi-speech-voice', { method: 'PUT', body: '{}' });
  assert.equal(deniedVoice.status, 403);

  const deniedOrigin = await localRequest(h.forwarder.baseUrl, '/api/sessions', {
    headers: { origin: 'https://evil.example' },
  });
  assert.equal(deniedOrigin.status, 403);

  const deniedSecFetch = await localRequest(h.forwarder.baseUrl, '/api/sessions', {
    headers: { 'sec-fetch-mode': 'cors' },
  });
  assert.equal(deniedSecFetch.status, 403);

  assert.equal(h.requests.length, 2);
});

test('tunnel forwarder proxies allowlisted WebSockets with host cookie and rejects unknown WS paths', async (t) => {
  const h = await startHarness(t);
  const wsUrl = h.forwarder.baseUrl.replace('http:', 'ws:');

  const ws = new WebSocket(`${wsUrl}/ws/questions/judge`);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const payload = JSON.stringify({ question: '图片批改', payload: 'x'.repeat(200_000) });
  const reply = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS timeout')), 4000);
    ws.once('message', (data) => { clearTimeout(timer); resolve(JSON.parse(data.toString())); });
  });
  ws.send(payload);
  assert.deepEqual(await reply, { type: 'received', bytes: Buffer.byteLength(payload) });
  assert.deepEqual(h.socketMessages, [payload]);
  assert.deepEqual(h.socketCookies, [`deeptutor_host=${h.token}`]);
  ws.close();

  const forbiddenWs = new WebSocket(`${wsUrl}/api/private`);
  const code = await new Promise((resolve) => {
    forbiddenWs.once('unexpected-response', (_req, res) => resolve(res.statusCode));
    forbiddenWs.once('error', () => resolve(403));
  });
  assert.equal(code, 403);
});
