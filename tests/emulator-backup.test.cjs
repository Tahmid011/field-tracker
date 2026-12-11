const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { latestBackup, verifyExport } = require('../scripts/emulator-backup.cjs');

const project = 'demo-fieldtrack';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fieldtrack-backup-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const legacy = path.join(root, 'recovered-export');
  const contents = {
    'firebase-export-metadata.json': {
      version: '15', auth: { path: 'auth' }, storage: { path: 'storage' },
      firestore: { path: 'firestore', metadata_file: 'firestore/overall' },
    },
    'auth/accounts.json': { users: [{ localId: 'sample-uid' }] },
    'auth/config.json': { signIn: {} },
    'firestore/overall': 'metadata',
    'firestore/data/collection.export_metadata': 'collection metadata',
    'firestore/data/output-0': 'shard',
    'storage/buckets.json': { buckets: [{ id: 'example-bucket' }] },
    'storage/blobs/object': 'blob',
    'storage/metadata/object.json': { bucket: 'example-bucket', name: 'object' },
  };
  for (const [name, data] of Object.entries(contents)) {
    const file = path.join(legacy, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
  }
  return { root, legacy };
}

test('recognizes a complete Firebase snapshot and rejects a missing Storage blob', async t => {
  const { legacy } = await fixture(t);
  assert.deepEqual(await verifyExport(legacy, project), { accounts: 1, firestoreShards: 1, storageObjects: 1 });
  await fs.unlink(path.join(legacy, 'storage/blobs/object'));
  await assert.rejects(verifyExport(legacy, project), /metadata and blobs do not match/);
});

test('rejects missing Auth and Firestore data', async t => {
  const { legacy } = await fixture(t);
  await fs.unlink(path.join(legacy, 'firestore/data/output-0'));
  await assert.rejects(verifyExport(legacy, project), /Firestore export metadata or data shards/);
  await fs.unlink(path.join(legacy, 'auth/accounts.json'));
  await assert.rejects(verifyExport(legacy, project), /accounts\.json/);
});

test('skips an unfinished new backup and refuses to start empty when no valid backup remains', async t => {
  const { root, legacy } = await fixture(t);
  const backups = path.join(root, 'backups');
  const incomplete = path.join(backups, '2030-01-01-incomplete');
  await fs.mkdir(backups);
  await fs.cp(legacy, incomplete, { recursive: true });
  assert.equal(await latestBackup(backups, project, [legacy]), legacy);
  await fs.unlink(path.join(legacy, 'firestore/overall'));
  await assert.rejects(latestBackup(backups, project, [legacy]), /No verified Firebase backup/);
  assert.equal((await fs.stat(path.join(incomplete, 'firestore/overall'))).isFile(), true);
});
