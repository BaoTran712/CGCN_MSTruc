import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'vite';

function request(url, host = 'dev-test.trycloudflare.com') {
  return new Promise((resolve, reject) => {
    http.get(url, { headers: { Host: host } }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      res.on('error', reject);
    }).on('error', reject);
  });
}

test('development tunnel host serves frontend and proxies API without exposing private files', async () => {
  // Loopback-only checks with a fake backend: no tunnel, database or email.
  const backend = http.createServer((req, res) => {
    res.writeHead(req.url.startsWith('/uploads/') ? 401 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ path: req.url }));
  });
  backend.listen(0, '127.0.0.1');
  await once(backend, 'listening');
  const previousTarget = process.env.BACKEND_URL;
  const previousHosts = process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS;
  process.env.BACKEND_URL = `http://127.0.0.1:${backend.address().port}`;
  process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = 'dev-test.trycloudflare.com';
  let vite;
  try {
    vite = await createServer({
      root: path.resolve(import.meta.dirname, '../..'),
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    });
    await vite.listen();
    const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
    const page = await request(base);
    assert.equal(page.status, 200);
    assert.match(page.body, /\/src\/main\.tsx/);
    assert.equal(page.headers['cross-origin-opener-policy'], 'same-origin-allow-popups');
    assert.equal(page.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    const api = await request(base + '/api/status');
    assert.equal(api.status, 200);
    assert.deepEqual(JSON.parse(api.body), { path: '/api/status' });
    assert.equal((await request(base + '/uploads/private.pdf')).status, 401);
    for (const file of ['.env', 'server/.env', 'server/src/server.js', '.local/google-origins.txt']) {
      assert.equal((await request(`${base}/${file}`)).status, 403, file);
    }
    assert.equal((await request(base, 'untrusted.example.com')).status, 403);
  } finally {
    await vite?.close();
    backend.closeAllConnections();
    await new Promise(resolve => backend.close(resolve));
    if (previousTarget === undefined) delete process.env.BACKEND_URL;
    else process.env.BACKEND_URL = previousTarget;
    if (previousHosts === undefined) delete process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS;
    else process.env.__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = previousHosts;
  }
});
