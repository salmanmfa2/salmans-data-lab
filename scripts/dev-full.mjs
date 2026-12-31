import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';

const pyCmd = isWin ? 'python' : 'python3';
const mlProc = spawn(
  pyCmd,
  ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8000'],
  { cwd: path.join(root, 'ml-backend'), stdio: 'inherit' }
);

const viteCmd = isWin ? 'npx.cmd' : 'npx';
const viteProc = spawn(
  viteCmd,
  ['vite', '--port', '5173', '--host', '127.0.0.1'],
  { cwd: root, stdio: 'inherit', shell: isWin }
);

function shutdown() {
  try { mlProc.kill(); } catch {}
  try { viteProc.kill(); } catch {}
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
mlProc.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`[ml-backend] exited with code ${code}`);
  }
});
viteProc.on('exit', (code) => {
  try { mlProc.kill(); } catch {}
  process.exit(code ?? 0);
});
