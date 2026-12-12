import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import { chat } from '../functions/chat.js';

const source = readFileSync(new URL('../src/services/chatMedia.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });

test('the attachment request authenticates, reports upload bytes, and preserves the retry ID after a timeout', async () => {
  const requests = [];
  class Xhr {
    upload = {};
    headers = {};
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key] = value; }
    send(body) {
      requests.push(this);
      this.payload = JSON.parse(body);
      this.upload.onprogress({ lengthComputable: true, loaded: 3, total: 4 });
      if (requests.length === 1) { this.ontimeout(); return; }
      this.status = 200;
      this.responseText = JSON.stringify({ result: { id: 'confirmed-message' } });
      this.onload();
    }
  }
  const api = {};
  const config = {
    emulatorHost: '10.0.2.2', firebaseProjectId: 'demo-fieldtrack-chat', functionsEmulatorPort: 5001,
    functionsRegion: 'us-central1', isEmulator: true,
    firebase: { auth: { currentUser: { uid: 'sender', getIdToken: async () => 'emulator-token' } } },
  };
  new Function('require', 'exports', 'XMLHttpRequest', outputText)(name => name === '../config/firebase' ? config : {}, api, Xhr);
  const progress = [];
  const payload = { action: 'send', messageId: 'a-stable-local-id', attachment: { kind: 'photo', data: 'fixture' } };
  await assert.rejects(api.uploadChatMedia('sender', payload, value => progress.push(value)), /Could not confirm/);
  assert.deepEqual(await api.uploadChatMedia('sender', payload, value => progress.push(value)), { id: 'confirmed-message' });
  assert.deepEqual(progress, [0.75, 0.75]);
  assert.deepEqual(requests.map(request => request.payload.data.messageId), [payload.messageId, payload.messageId]);
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].headers.Authorization, 'Bearer emulator-token');
  assert.equal(requests[0].url, 'http://10.0.2.2:5001/demo-fieldtrack-chat/us-central1/chat');
});

test('an attachment to a transferred coworker is rejected before Storage is touched', async () => {
  const roomId = 'a'.repeat(64);
  const sender = { companyId: 'team', role: 'employee', active: true };
  const records = new Map([
    ['users/sender', sender],
    ['users/peer', { ...sender, companyId: 'different-company' }],
    [`companies/team/privateChats/${roomId}`, { participants: ['peer', 'sender'] }],
  ]);
  function doc(path) {
    return {
      collection: name => ({ doc: id => doc(`${path}/${name}/${id}`) }),
      get: async () => ({ exists: records.has(path), data: () => records.get(path) }),
    };
  }
  await assert.rejects(chat({
    auth: { getUser: async () => ({ disabled: false }) },
    db: { doc, getAll: (...refs) => Promise.all(refs.map(ref => ref.get())) },
    storage: { bucket: () => assert.fail('Unauthorized Storage access') },
    request: {
      auth: { uid: 'sender', token: { auth_time: 1 } },
      data: { action: 'send', kind: 'private', roomId, messageId: 'b'.repeat(20), text: '', attachment: { kind: 'photo', data: 'fixture' } },
    },
  }), { code: 'failed-precondition' });
});
