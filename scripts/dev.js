const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const isWindows = process.platform === 'win32';
const services = [
  {
    name: 'API',
    command: 'php',
    args: ['-S', '127.0.0.1:8000', '-t', '.', 'index.php'],
    cwd: path.join(root, 'backend'),
    shell: false,
  },
  {
    name: 'Web',
    command: isWindows ? process.env.ComSpec || 'cmd.exe' : 'npm',
    args: isWindows ? ['/d', '/s', '/c', 'npm run dev'] : ['run', 'dev'],
    cwd: path.join(root, 'frontend'),
    shell: false,
  },
];

let stopping = false;
const children = [];

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill();
  }
}

for (const service of services) {
  const child = spawn(service.command, service.args, {
    cwd: service.cwd,
    stdio: 'inherit',
    shell: service.shell,
  });
  children.push(child);

  child.on('error', (error) => {
    console.error(`${service.name} failed to start: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code) => {
    if (!stopping) stop(code ?? 1);
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
