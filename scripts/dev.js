import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { loadEnv } from 'vite';
import { ensureQuickTunnel, projectRoot } from './lib/quickTunnel.js';

const children = new Set();
let stopping = false;

async function cleanup(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log('\nĐang dừng Frontend & Backend...');
  await Promise.all([...children].map(child => new Promise(resolve => {
    if (process.platform === 'win32') {
      // Stop the watch supervisor and its descendants, without a shell wrapper.
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', resolve);
      killer.once('exit', resolve);
    } else {
      child.once('exit', resolve);
      child.kill('SIGTERM');
    }
  })));
  process.exit(code);
}

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => cleanup());

function start(label, args, env) {
  const child = spawn(process.execPath, args, { cwd: projectRoot, stdio: 'inherit', env, windowsHide: true });
  children.add(child);
  child.once('error', error => {
    children.delete(child);
    console.error(`[${label}] ${error.message}`);
    cleanup(1);
  });
  child.once('exit', (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`[${label}] đã dừng (${signal || code}).`);
      cleanup(code || 1);
    }
  });
}

async function checkPort(port) {
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', error => reject(new Error(`Không thể dùng cổng ${port}: ${error.message}. Hãy dừng dịch vụ đang chiếm cổng rồi chạy lại.`)));
    probe.listen(port, '0.0.0.0', () => probe.close(resolve));
  });
}

try {
  const serverEnv = loadEnv('development', path.join(projectRoot, 'server'), '');
  const port = Number(process.env.PORT || serverEnv.PORT || 5001);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 3000) throw new Error('PORT backend phải là cổng hợp lệ và khác 3000.');
  await checkPort(3000);
  await checkPort(port);
  console.log('Đang chuẩn bị Cloudflare HTTPS cho npm run dev:all...');
  const { url } = await ensureQuickTunnel({ target: 'http://127.0.0.1:3000', name: 'dev-tunnel' });
  if (stopping) process.exit(0);
  const origins = new Set([
    ...(process.env.ALLOWED_ORIGINS || serverEnv.ALLOWED_ORIGINS || serverEnv.APP_URL || '').split(',').map(value => value.trim()).filter(Boolean),
    'http://localhost:3000', url,
  ]);
  const env = {
    ...process.env, NODE_ENV: 'development', APP_URL: url, ALLOWED_ORIGINS: [...origins].join(','),
    __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: new URL(url).hostname,
    VITE_API_BASE_URL: '/api',
  };
  const originsFile = path.join(projectRoot, '.local', 'dev-google-origins.txt');
  fs.writeFileSync(originsFile, [
    'Google Cloud Console > APIs & Services > Credentials > OAuth Client > Authorized JavaScript origins',
    url, 'http://localhost', 'http://localhost:3000', '',
    'Dùng OAuth Client ID trùng VITE_GOOGLE_CLIENT_ID ở .env và GOOGLE_CLIENT_ID ở server/.env.',
    'Không thêm /api hoặc IP LAN. Nếu URL đổi, thêm origin mới và lưu trong Google Cloud.',
  ].join('\n'));
  const localIp = Object.values(os.networkInterfaces()).flat().find(iface => iface?.family === 'IPv4' && !iface.internal)?.address || 'localhost';
  console.log('=======================================================');
  console.log('  CTUMP DocuGov - Frontend, Backend & Cloudflare HTTPS');
  console.log(`  - Chia sẻ / Google: ${url}`);
  console.log('  - Máy bạn (Local):  http://localhost:3000');
  console.log(`  - Cùng Wi-Fi (LAN): http://${localIp}:3000`);
  console.log(`  Thêm ${url} vào Authorized JavaScript origins của Google Cloud.`);
  console.log(`  Hướng dẫn sao chép: ${originsFile}`);
  console.log('  Ctrl+C dừng ứng dụng; giữ tunnel để tái sử dụng URL khi chạy lại.');
  console.log('=======================================================\n');
  start('Backend', ['--watch', '--watch-path=server/src', 'server/src/server.js'], env);
  start('Frontend', ['node_modules/vite/bin/vite.js', '--port=3000', '--strictPort', '--host=0.0.0.0'], env);
} catch (error) {
  console.error(`[dev:all] ${error.message}`);
  await cleanup(1);
}
