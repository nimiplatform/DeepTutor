import assert from 'node:assert/strict';
import http, { createServer } from 'node:http';
import { test } from 'node:test';
import { tsImport } from 'tsx/esm/api';

const { DEEPTUTOR_TUNNEL_ROUTES, createTunnelAuthForwarder } = await tsImport(
  '../../electron/tunnel-bridge.ts',
  import.meta.url,
);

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

test('pc-app-tunnel forwarder serves GET, large POST, and 1.7.4 routes while denying PC-only mutations', async (t) => {
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    received.push({ method: req.method, url: req.url, body });
    if (req.url === '/api/calendar/events') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ events: [{ id: 'ev-174', title: 'Upstream 1.7.4 review' }] }));
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ echoedBytes: body.length, text: body.toString('utf8') }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const forwarder = await createTunnelAuthForwarder({
    targetOrigin: origin,
    token: 'b'.repeat(64),
    routes: DEEPTUTOR_TUNNEL_ROUTES,
  });

  t.after(async () => {
    await forwarder.close();
    await new Promise((resolve) => server.close(resolve));
  });

  const calResp = await localRequest(forwarder.baseUrl, '/api/calendar/events');
  assert.equal(calResp.status, 200);
  const calJson = JSON.parse(calResp.body.toString('utf8'));
  assert.equal(calJson.events[0].id, 'ev-174');

  const bigNote = JSON.stringify({ notebook_id: 'nb-1', title: '笔记', content: '学习内容 '.repeat(25000) });
  const postResp = await localRequest(forwarder.baseUrl, '/api/notebooks/actions/add-record', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: bigNote,
  });
  assert.equal(postResp.status, 200);
  const postJson = JSON.parse(postResp.body.toString('utf8'));
  assert.equal(postJson.echoedBytes, Buffer.byteLength(bigNote));
  assert.equal(postJson.text, bigNote);

  const deniedResp = await localRequest(forwarder.baseUrl, '/api/settings/providers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(deniedResp.status, 403);
});
