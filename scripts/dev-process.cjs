const fs = require('node:fs/promises');
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { readJson } = require('./emulator-backup.cjs');

function socketName(token) {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\fieldtrack-${token}`
    : path.join(os.tmpdir(), `fieldtrack-${token}.sock`);
}

async function lock(root, action) {
  const server = net.createServer(socket => socket.destroy());
  const id = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 24);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketName(`operation-${id}`), resolve);
  }).catch(error => {
    if (error.code === 'EADDRINUSE') throw new Error('Another FieldTrack startup, backup or shutdown is in progress. Wait for it to finish.');
    throw error;
  });
  try { return await action(); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function listeningPorts() {
  const result = new Map();
  const output = execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  for (const line of output.split(/\r?\n/)) {
    const [, address, state, pid] = line.match(/^\s*TCP\s+(\S+)\s+\S+\s+(\S+)\s+(\d+)\s*$/) ?? [];
    if (state?.toUpperCase() !== 'LISTENING') continue;
    const port = Number(address.slice(address.lastIndexOf(':') + 1));
    if (!result.has(port)) result.set(port, new Set());
    result.get(port).add(Number(pid));
  }
  return result;
}

function handleRequest(worker, action) {
  return new Promise(resolve => {
    const socket = net.createConnection(socketName(worker.token));
    let answer = '';
    socket.setTimeout(1800, () => socket.destroy());
    socket.on('connect', () => socket.write(action + '\n'));
    socket.on('data', chunk => { answer += chunk; });
    socket.on('error', () => {});
    socket.on('close', () => resolve(answer.trim() === String(worker.pid)));
  });
}

function processExists(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === 'EPERM'; }
}

async function savedWorker(dir, kind) {
  try { return await readJson(path.join(dir, `${kind}.json`)); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

async function launch(dir, kind, { node, cli, args, cwd, env, port, mode, importedFrom }) {
  const token = randomUUID();
  const log = path.join(dir, `${kind}-${token}.log`);
  await fs.mkdir(dir, { recursive: true });
  const output = await fs.open(log, 'wx');
  try {
    const child = spawn(node, [path.join(__dirname, 'dev-worker.cjs'), token, cli, ...args], {
      cwd, env, detached: true, windowsHide: true, stdio: ['ignore', output.fd, output.fd],
    });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    const worker = { pid: child.pid, token, port, mode, log, importedFrom };
    await fs.writeFile(path.join(dir, `${kind}.json`), JSON.stringify(worker));
    return worker;
  } finally { await output.close(); }
}

async function shutdown(worker, label, ports) {
  if (!await handleRequest(worker, 'stop')) throw new Error(`${label} did not acknowledge graceful shutdown. See ${worker.log}.`);
  const deadline = Date.now() + 35_000;
  do {
    if (!processExists(worker.pid) && ports.every(port => !listeningPorts().has(port))) return;
    await delay(500);
  } while (Date.now() < deadline);
  throw new Error(`${label} did not release its process and ports. See ${worker.log}.`);
}

module.exports = { handleRequest, launch, listeningPorts, lock, processExists, savedWorker, shutdown, socketName };
