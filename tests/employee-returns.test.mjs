import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

function load(file, modules) {
  const { outputText } = ts.transpileModule(readFileSync('src/' + file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => modules[id]);
  return api;
}

function hooks() {
  let index = 0;
  const slots = [];
  return {
    useState(value) {
      const i = index++;
      if (!(i in slots)) slots[i] = value;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useRef: value => slots[index++] ??= { current: value },
    useEffect(fn, deps) {
      const i = index++, old = slots[i];
      if (old && old.deps.every((v, j) => v === deps[j])) return;
      old?.stop?.();
      slots[i] = { stop: fn(), deps };
    },
    reset() { index = 0; },
    unmount() { slots.forEach(slot => slot?.stop?.()); slots.length = 0; index = 0; },
  };
}

const profile = { role: 'employee', active: true, uid: 'worker', companyId: 'a' };
const item = (id, change = {}) => ({ id: String(id), employeeUid: 'worker', companyId: 'a', incidentId: String(id), kind: 'INITIAL',
  senderName: 'Amina', message: 'যোগাযোগ করুন।', status: 'SENT', sentAt: { toMillis: () => Number(id) }, ...change });
const docs = items => items.map(value => ({ id: value.id, data: () => value }));
const turn = () => new Promise(resolve => setImmediate(resolve));
const jsx = (type, props) => ({ type, props });
function find(node, type, label) {
  if (!node) return;
  if (Array.isArray(node)) return node.map(child => find(child, type, label)).find(Boolean);
  if (node.type === type && (!label || node.props.label === label)) return node.props;
  return find(node.props?.children, type, label);
}

function fixture() {
  const auth = { currentUser: { uid: 'worker' } };
  const calls = [], listeners = [], pages = [];
  const react = hooks(), ui = hooks();
  const modules = {
    react, '../config/firebase': { firebase: { auth, db: {}, functions: {} } },
    './geofenceMonitoring': { milliseconds: ts => ts.toMillis() },
    'firebase/firestore': {
      collection: (_, ...path) => path.join('/'), query: (...args) => args.flat(),
      where: (...args) => args, orderBy: (...args) => args, limit: n => n, startAfter: doc => doc.id,
      onSnapshot(filter, options, emit, fail) {
        const entry = { filter, emit, fail, active: true };
        listeners.push(entry);
        return () => { entry.active = false; };
      },
      getDocsFromServer(filter) {
        pages.push(filter);
        return { size: 21, docs: docs(Array.from({ length: 21 }, (_, i) => item(40 - i, { status: 'READ' }))) };
      },
    },
    'firebase/functions': { httpsCallable: (_, name) => request => new Promise((resolve, reject) => {
      calls.push({ name, request, reject, confirm: status => resolve({ data: { noticeId: request.noticeId, status } }) });
    }) },
  };
  const api = load('services/employeeReturns.ts', modules);
  const screen = load('screens/EmployeeReturnNotices.tsx', {
    react: ui, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', Text: 'Text', StyleSheet: { create: x => x } },
    '../services/geofenceMonitoring': { dhaka: () => 'Dhaka time' },
    '../ui/theme': { space: {}, type: {}, colors: {} }, '../ui/controls': new Proxy({}, { get: (_, key) => key }),
    './WorkZonePreview': { MyWorkZones: 'zones' }, '../services/employeeReturns': api,
  }).default;
  function render(foreground = true) {
    react.reset();
    return api.useEmployeeReturns(profile, foreground);
  }
  function details(selected) {
    const props = { profile, feed: render(), selected, select() {} };
    const view = screen(props);
    const tree = view.type(view.props);
    ui.reset();
    return (type, label) => find(tree, type, label);
  }
  const emit = (items, metadata = {}) => listeners.at(-1).emit({ metadata, docs: docs(items) });
  return { api, auth, calls, pages, listeners, render, emit, details, close: () => react.unmount() };
}

test('one foreground listener, owned unread records only, no historical or duplicate alerts across reconnect', () => {
  const f = fixture();
  f.render();
  assert.deepEqual(f.listeners[0].filter, ['companies/a/returnNotices','employeeUid','==','worker','status','==','SENT']);
  f.emit([item(1), item(2, { employeeUid: 'peer' }), item(3, { companyId: 'b' }), item(4, { status: 'READ' })]);
  assert.equal(f.render().unread.length, 1);
  assert.equal(f.render().banner, undefined);
  f.emit([item(1), item(5)], { fromCache: true });
  assert.equal(f.render().current, false);
  f.emit([item(1), item(5)]);
  assert.equal(f.render().banner.incidentId, '5');
  f.render().dismiss();
  f.emit([item(5), item(1)]);
  assert.equal(f.render().banner, undefined);
  assert.equal(f.listeners.length, 1);
  f.render(false);
  assert.equal(f.listeners[0].active, false);
  f.render();
  f.emit([item(5)]);
  assert.equal(f.render().banner, undefined);
  f.close();
  f.render();
  f.emit([item(5), item(6)]);
  assert.equal(f.render().banner.incidentId, '6');
  f.close();
  assert.ok(f.listeners.every(l => !l.active));
});

test('inbox and button actions require an active matching employee and never send identity overrides', async () => {
  const f = fixture();
  for (const patch of [{ active: false }, { role: 'admin' }, { uid: 'peer' }]) {
    const invalid = { ...profile, ...patch };
    f.api.watchUnread(invalid, assert.fail);
    await assert.rejects(f.api.previousReturns(invalid));
  }
  assert.equal(f.listeners.length, 0);
  f.render();
  f.emit([item(1)]);
  f.render().request(item(1, { employeeUid: 'peer' }), 'read');
  f.render().request(item(1, { companyId: 'b' }), 'read');
  f.render().request(item(1), 'acknowledge');
  assert.equal(f.calls.length, 0);
  f.close();
});

test('detail opens mark read once, explicit acknowledgement is guarded and My Zone is available', async () => {
  const f = fixture();
  const notice = item(1);
  f.render();
  f.emit([notice]);
  f.render();
  assert.equal(f.calls.length, 0);
  f.details(notice);
  assert.equal(f.details(notice)('Action', 'Acknowledge').disabled, true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].name, 'markReturnNoticeRead');
  assert.deepEqual(f.calls[0].request, { companyId: 'a', noticeId: '1' });
  f.calls[0].confirm('READ');
  await turn();
  f.emit([]);
  assert.equal(f.render().unread.length, 0);
  const button = f.details(notice)('Action', 'Acknowledge');
  assert.equal(button.disabled, false);
  button.onPress(); button.onPress();
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].name, 'acknowledgeReturnNotice');
  f.calls[1].confirm('ACKNOWLEDGED');
  await turn();
  assert.equal(f.details(notice)('Action', 'Acknowledge'), undefined);
  assert.equal(f.details(notice)('Feedback').tone, 'success');
  assert.equal(f.details(notice)('zones').label, 'View My Zone');
  f.close();
});

test('only explicit failed acknowledgements retry after verified reconnect and never cross auth sessions', async () => {
  const f = fixture();
  f.render();
  f.emit([]);
  const read = item(7, { status: 'READ' });
  f.render().request(read, 'acknowledge');
  f.calls[0].reject(new Error('offline'));
  await turn();
  assert.equal(f.render().receipts.get('7').failed, true);
  f.close();
  f.render();
  f.emit([], { fromCache: true });
  f.render();
  assert.equal(f.calls.length, 1);
  f.emit([]);
  f.render();
  assert.equal(f.calls[1].name, 'acknowledgeReturnNotice');
  f.calls[1].reject(new Error('offline'));
  await turn();
  f.close();
  f.auth.currentUser = { uid: profile.uid };
  f.render();
  f.emit([]);
  f.render();
  assert.equal(f.calls.length, 2);
  f.close();
});

test('read history is requested on demand in bounded pages with a document cursor', async () => {
  const f = fixture();
  f.render();
  f.emit([]);
  assert.equal(f.pages.length, 0);
  const page = await f.api.previousReturns(profile);
  assert.equal(page.items.length, 20);
  assert.equal(page.next.id, '21');
  await f.api.previousReturns(profile, page.next);
  assert.deepEqual(f.pages[1], ['companies/a/returnNotices', 'employeeUid', '==', 'worker',
    'status', 'in', ['READ','ACKNOWLEDGED'], 'sentAt', 'desc', '21', 21]);
  f.close();
});

test('same-incident reminders keep independent banners, offline read retries and acknowledgment IDs', async () => {
  const f = fixture();
  const initial = item(1);
  const reminder = item(2, { id: '1~1', incidentId: '1', kind: 'REMINDER', sequence: 1 });
  f.render();
  f.emit([initial]);
  f.render();
  f.emit([initial, reminder, { ...reminder, id: 'malformed' }]);
  assert.equal(f.render().banner.id, '1~1');
  assert.equal(f.render().unread.length, 2);
  f.render().request(reminder, 'read');
  f.calls[0].reject(new Error('offline'));
  await turn();
  f.close();
  f.render();
  f.emit([initial, reminder]);
  assert.equal(f.render().banner, undefined);
  assert.equal(f.calls[1].request.noticeId, '1~1');
  f.calls[1].confirm('READ');
  await turn();
  f.emit([initial]);
  assert.equal(f.render().unread[0].id, '1');
  f.render().request(reminder, 'acknowledge');
  assert.equal(f.calls[2].request.noticeId, '1~1');
  f.calls[2].confirm('ACKNOWLEDGED');
  await turn();
  assert.equal(f.render().receipts.get('1~1').status, 'ACKNOWLEDGED');
  assert.equal(f.render().receipts.has('1'), false);
  f.close();
});
