// Публічний HTTPS-адрес для Telegram через безкоштовний SSH-тунель localhost.run (без акаунта та без завантажень).
// Адреса тунелю періодично змінюється. Модуль сам перезапускає тунель, ловить нову адресу з виводу ssh
// і викликає onUrl, а сервер після цього оновлює кнопку бота.
// Вмикається змінною TUNNEL=localhost.run у .env.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const pidFile = path.join(dir, 'data', 'tunnel.pid');
const URL_RE = /https:\/\/[a-z0-9-]+(?:\.app)?\.lhr\.life/g;
const strip = s => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

// Якщо попередній запуск сервера обірвався й лишив ssh сиротою, прибираємо лише наш ssh
function killStale() {
  try {
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    if (!pid) return;
    let name = '';
    if (process.platform === 'win32') {
      name = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
    } else {
      name = execFileSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
    }
    if (/ssh/i.test(name)) process.kill(pid);
  } catch { /* процесу вже немає */ }
  try { fs.unlinkSync(pidFile); } catch { /* файлу немає */ }
}

export function startTunnel({ port, onUrl }) {
  if (process.env.TUNNEL !== 'localhost.run') return null;
  killStale();

  let child = null;
  let stopped = false;
  let current = '';
  let delay = 3000;

  const launch = () => {
    if (stopped) return;
    child = spawn('ssh', [
      '-T', // без псевдотерміналу: інакше localhost.run вмикає повноекранний інтерфейс і адреси не видно
      '-o', 'StrictHostKeyChecking=accept-new',
      '-o', 'ServerAliveInterval=30',
      '-o', 'ExitOnForwardFailure=yes',
      '-R', `80:localhost:${port}`,
      'nokey@localhost.run',
    ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    try { fs.writeFileSync(pidFile, String(child.pid)); } catch { /* не критично */ }

    const onData = chunk => {
      if (process.env.TUNNEL_DEBUG) {
        try { fs.appendFileSync(path.join(dir, 'data', 'tunnel.log'), `[${new Date().toISOString()}] ${strip(chunk.toString())}\n`); } catch { /* не критично */ }
      }
      for (const m of strip(chunk.toString()).matchAll(URL_RE)) {
        const url = m[0];
        if (url !== current) {
          current = url;
          delay = 3000;
          console.log(`Тунель: новий адрес ${url}`);
          Promise.resolve(onUrl(url)).catch(e => console.warn('Тунель: onUrl:', e.message));
        }
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', code => {
      current = '';
      if (stopped) return;
      console.warn(`Тунель: ssh завершився (код ${code}), повтор через ${Math.round(delay / 1000)} с`);
      setTimeout(launch, delay);
      delay = Math.min(delay * 2, 60000);
    });
  };

  const stop = () => { stopped = true; try { child?.kill(); } catch { /* ігноруємо */ } try { fs.unlinkSync(pidFile); } catch { /* ігноруємо */ } };
  process.on('exit', stop);
  process.on('SIGINT', () => { stop(); process.exit(0); });
  process.on('SIGTERM', () => { stop(); process.exit(0); });

  launch();
  return { stop };
}
