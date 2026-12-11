const fs = require('node:fs/promises');
const { createReadStream, constants } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');

const metadataName = 'firebase-export-metadata.json';
const verificationName = 'fieldtrack-verified.json';
const services = ['auth', 'firestore', 'storage'];

async function readJson(file) {
  return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}

async function json(file, data) {
  await fs.writeFile(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
}

function inside(dir, relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split(/[/\\]/).includes('..')) {
    throw new Error('Invalid export metadata path');
  }
  return path.join(dir, relative);
}

async function files(dir, relative = '') {
  const result = [];
  for (const entry of await fs.readdir(path.join(dir, relative), { withFileTypes: true })) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) result.push(...await files(dir, name));
    else if (entry.isFile()) result.push(name);
    else throw new Error(`Unexpected export entry ${name}`);
  }
  return result.sort();
}

async function fingerprint(dir, names) {
  const hashes = {};
  for (const name of names) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path.join(dir, name))) hash.update(chunk);
    hashes[name.replaceAll('\\', '/')] = hash.digest('hex');
  }
  return hashes;
}

async function verifyExport(dir, project, requireMarker = false) {
  const names = await files(dir);
  const meta = await readJson(path.join(dir, metadataName));
  if (!meta.version || services.some(service => !meta[service]?.path)) {
    throw new Error('Firebase metadata must include Auth, Firestore and Storage');
  }
  const authDir = inside(dir, meta.auth.path);
  const accounts = await readJson(path.join(authDir, 'accounts.json'));
  const authConfig = await readJson(path.join(authDir, 'config.json'));
  if (!authConfig || typeof authConfig !== 'object' || Array.isArray(authConfig) || !Array.isArray(accounts.users)) {
    throw new Error('Invalid Auth config or accounts file');
  }
  const users = accounts.users;
  if (users.some(user => !user.localId) || new Set(users.map(user => user.localId)).size !== users.length) {
    throw new Error('Missing or duplicate Auth account UIDs');
  }
  const firestoreDir = inside(dir, meta.firestore.path);
  const firestoreMeta = inside(dir, meta.firestore.metadata_file);
  if (!firestoreMeta.startsWith(firestoreDir + path.sep) || !(await fs.stat(firestoreMeta)).size) {
    throw new Error('Missing Firestore export metadata');
  }
  const firestoreFiles = await files(firestoreDir);
  const shards = firestoreFiles.filter(file => path.basename(file).startsWith('output-'));
  if (!shards.length || !firestoreFiles.some(file => file.endsWith('.export_metadata'))) {
    throw new Error('Missing Firestore export metadata or data shards');
  }
  const storageDir = inside(dir, meta.storage.path);
  const storageFiles = await files(storageDir);
  const { buckets } = await readJson(path.join(storageDir, 'buckets.json'));
  if (!Array.isArray(buckets) || buckets.some(bucket => !bucket.id)) throw new Error('Invalid Storage bucket manifest');
  const objects = storageFiles.filter(file => file.startsWith(`metadata${path.sep}`));
  const blobs = new Set(storageFiles.filter(file => file.startsWith(`blobs${path.sep}`)));
  for (const file of objects) {
    const blob = path.join('blobs', file.slice('metadata'.length + 1, -'.json'.length));
    const object = await readJson(path.join(storageDir, file));
    if (!file.endsWith('.json') || !blobs.delete(blob) || !buckets.some(bucket => bucket.id === object.bucket)) {
      throw new Error('Storage object metadata and blobs do not match');
    }
  }
  if (blobs.size) throw new Error('Storage contains blobs without object metadata');

  if (requireMarker || names.includes(verificationName)) {
    const marker = await readJson(path.join(dir, verificationName));
    const actual = await fingerprint(dir, names.filter(name => name !== verificationName));
    if (marker.project !== project || !Number.isFinite(Date.parse(marker.createdAt)) ||
        JSON.stringify(marker.files) !== JSON.stringify(actual)) {
      throw new Error('Backup project or file checksums do not match');
    }
  }
  return { accounts: users.length, firestoreShards: shards.length, storageObjects: objects.length };
}

async function response(port, route, { data, secret = false, timeout = 8000, method } = {}) {
  const headers = { Authorization: 'Bearer owner' };
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${port}${route}`, {
      headers, method: method ?? (data === undefined ? 'GET' : 'POST'),
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(timeout), redirect: 'error',
    });
  } catch (error) {
    throw new Error(`Local port ${port}: ${error.cause?.code ?? error.message}`);
  }
  if (!res.ok) {
    const detail = secret ? '' : ` ${((await res.text()).trim()).slice(0, 320)}`;
    throw new Error(`Local port ${port}: HTTP ${res.status}${detail}`);
  }
  return res;
}

async function backupEmulators({ project, ports, backupRoot, cliVersion, firestoreVersion }) {
  await fs.mkdir(backupRoot, { recursive: true });
  const createdAt = new Date().toISOString();
  const destination = path.join(backupRoot, `${createdAt.replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
  // Export directly to a fresh directory. A failed or interrupted export has no verification marker.
  await fs.mkdir(destination);
  const meta = {
    version: cliVersion,
    firestore: { version: firestoreVersion, path: 'firestore_export', metadata_file: 'firestore_export/firestore_export.overall_export_metadata' },
    auth: { version: cliVersion, path: 'auth_export' },
    storage: { version: cliVersion, path: 'storage_export' },
  };
  try {
    await response(ports.firestore, `/emulator/v1/projects/${project}:export`, {
      data: { database: `projects/${project}/databases/(default)`, export_directory: destination, export_name: meta.firestore.path },
      timeout: 180_000,
    });
    const authDir = path.join(destination, meta.auth.path);
    await fs.mkdir(authDir);
    const accountPath = `/identitytoolkit.googleapis.com/v1/projects/${project}/accounts:batchGet?maxResults=-1`;
    let nextPageToken;
    do {
      const query = nextPageToken ? `?pageToken=${encodeURIComponent(nextPageToken)}` : '';
      const page = await (await response(ports.auth, `/identitytoolkit.googleapis.com/v2/projects/${project}/tenants${query}`, { secret: true })).json();
      for (const tenant of page.tenants ?? []) {
        const id = tenant.tenantId;
        if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Invalid Auth tenant identifier');
        await json(path.join(authDir, `accounts-${id}.json`), await (await response(ports.auth, `${accountPath}&tenantId=${id}`, { secret: true })).json());
      }
      nextPageToken = page.nextPageToken;
    } while (nextPageToken);
    await json(path.join(authDir, 'accounts.json'), await (await response(ports.auth, accountPath, { secret: true })).json());
    await json(path.join(authDir, 'config.json'), await (await response(ports.auth, `/emulator/v1/projects/${project}/config`, { secret: true })).json());
    const storageDir = path.join(destination, meta.storage.path);
    await fs.mkdir(storageDir);
    await response(ports.storage, '/internal/export', { data: { path: storageDir, initiatedBy: 'fieldtrack' }, timeout: 180_000 });
    await json(path.join(destination, metadataName), meta);
    const summary = await verifyExport(destination, project);
    await json(path.join(destination, verificationName), { project, createdAt, files: await fingerprint(destination, await files(destination)) });
    await verifyExport(destination, project, true);
    return { destination, ...summary };
  } catch (error) {
    throw new Error(`Backup failed. Partial files were preserved at ${destination}. ${error.message}`);
  }
}

async function latestBackup(root, project, legacyPaths) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const candidates = entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort().reverse();
  for (const candidate of [...candidates.map(name => ({ dir: path.join(root, name), managed: true })),
    ...legacyPaths.map(dir => ({ dir, managed: false }))]) {
    try { await fs.access(candidate.dir, constants.R_OK); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    try {
      await verifyExport(candidate.dir, project, candidate.managed);
      return candidate.dir;
    } catch (error) {
      console.warn(`Skipping invalid backup ${candidate.dir}: ${error.message}`);
    }
  }
  throw new Error('No verified Firebase backup found. Restore a known-good backup before starting FieldTrack.');
}

module.exports = { backupEmulators, latestBackup, readJson, response, verifyExport };
