import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readProcessIdentity, matchesTunnelProcess } from './processIdentity.js';

export const projectRoot = path.resolve(import.meta.dirname, '../..');

// Keep the tunnel alive across dev restarts to avoid changing the OAuth origin.
export async function ensureQuickTunnel({ target = 'http://127.0.0.1:5001', name = 'tunnel' } = {}) {
  const local = path.join(projectRoot, '.local');
  const manifestPath = path.join(local, `${name}-process.json`);
  const releasePath = path.join(local, 'cloudflared-release.json');
  const binary = path.join(local, 'bin', 'cloudflared.exe');
  if (!fs.existsSync(releasePath) || !fs.existsSync(binary)) {
    throw new Error('Chưa có cloudflared đã xác minh trong .local/bin. Xem docs/google-oauth-https.md.');
  }
  const release = JSON.parse(fs.readFileSync(releasePath, 'utf8'));
  if (createHash('sha256').update(fs.readFileSync(binary)).digest('hex') !== release.sha256) {
    throw new Error('Checksum cloudflared không khớp.');
  }
  let state = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
  const actual = state.pid ? await readProcessIdentity(Number(state.pid)) : null;
  const running = matchesTunnelProcess(state, actual, binary, target);
  if (running) state.processStartedAt = actual.startedAt;
  if (!running) {
    const out = fs.openSync(path.join(local, `${name}.stdout.log`), 'w');
    const err = fs.openSync(path.join(local, `${name}.stderr.log`), 'w');
    let child;
    try {
      child = spawn(binary, ['--no-autoupdate', 'tunnel', '--url', target, '--protocol', 'http2'], {
        cwd: projectRoot, detached: true, windowsHide: true, stdio: ['ignore', out, err],
      });
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
      child.unref();
    } finally {
      fs.closeSync(out);
      fs.closeSync(err);
    }
    state = { pid: child.pid, backend: target, startedAt: new Date().toISOString(), version: release.version };
    fs.writeFileSync(manifestPath, JSON.stringify(state, null, 2));
    const identity = await readProcessIdentity(child.pid);
    if (identity) state.processStartedAt = identity.startedAt;
    fs.writeFileSync(manifestPath, JSON.stringify(state, null, 2));
  }
  let url = state.url;
  for (let attempt = 0; !url && attempt < 60; attempt++) {
    const logs = ['stderr', 'stdout'].map(stream => {
      try { return fs.readFileSync(path.join(local, `${name}.${stream}.log`), 'utf8'); } catch { return ''; }
    }).join('\n');
    url = [...logs.matchAll(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g)]
      .find(match => !['api', 'www'].includes(match[1]))?.[0];
    if (!url) await delay(1000);
  }
  if (!url) throw new Error(`Chưa nhận được URL. Xem .local/${name}.stderr.log; chạy lại để kiểm tra tunnel hiện tại.`);
  state.url = url;
  fs.writeFileSync(manifestPath, JSON.stringify(state, null, 2));
  return state;
}
