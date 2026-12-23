import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import messages from '../functions/returnNoticeMessage.js';

// Exercise the actual component handlers with lightweight host controls, without a device.
function load(file, imports = {}) {
  const { outputText } = ts.transpileModule(readFileSync('src/' + file, 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX },
  });
  const api = {};
  new Function('exports', 'require', outputText)(api, id => imports[id]);
  return api;
}
const monitor = load('services/geofenceMonitoring.ts');
const stamp = n => ({ toMillis: () => n });
const jsx = (type, props, key) => ({ type, props, key });
const hosts = new Proxy({}, { get: (_, name) => name });
function find(node, type, label) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, type, label);
      if (match) return match;
    }
  } else if (node.type === type && (!label || node.props.label === label)) return node.props;
  else return find(node.props?.children, type, label);
}

function fixture() {
  const slots = [], calls = [], listeners = [];
  let cursor = 0;
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
    },
    useRef: initial => slots[cursor++] ??= { current: initial },
    useMemo: make => make(),
    useEffect(effect, deps) {
      const i = cursor++, prior = slots[i];
      if (prior && deps.every((v, j) => v === prior.deps[j])) return;
      prior?.stop?.();
      slots[i] = { deps, stop: effect() };
    },
  };
  const firestore = {
    collection: (_, ...path) => path.join('/'), query: (path, ids) => ({ path, ids }),
    documentId: () => 'id', where: (_, op, ids) => { assert.equal(op, 'in'); return ids; },
    onSnapshot(request, options, emit, fail) {
      const listener = { request, emit, fail, active: true };
      listeners.push(listener);
      return () => { listener.active = false; };
    },
  };
  const service = load('services/returnNotices.ts', {
    react: hooks, './geofenceMonitoring': monitor, '../config/firebase': { firebase: {} },
    'firebase/firestore': firestore, 'firebase/functions': {
      httpsCallable: (_, name) => data => new Promise((resolve, reject) => calls.push({ name, data, resolve, reject })),
    },
  });
  const imports = {
    react: hooks, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'View', Text: 'Text' },
    '../ui/controls': hosts, '../ui/theme': { space: {}, type: {} }, '../services/geofenceMonitoring': monitor,
    '../../functions/returnNoticeMessage': messages, '../services/returnNotices': service,
  };
  const { default: Component, ReminderAction } = load('screens/ReturnNoticeAction.tsx', imports);
  const now = Date.now();
  const scope = { companyId: 'a', employeeUid: 'employee', shiftId: 'day', sharingId: 'on' };
  const state = { ...scope, incidentId: 'event', status: 'OUTSIDE', precisionMode: 'precise6', sampleAt: stamp(now),
    firstOutsideAt: stamp(now - 300000), confirmedAt: stamp(now), validUntil: stamp(now + 480000) };
  const row = { employee: { uid: 'employee', companyId: 'a', active: true, role: 'employee' }, status: 'Live',
    point: { ...scope, updatedAt: stamp(now), expiresAt: stamp(now + 86400000) }, zone: { state, status: 'OUTSIDE' } };
  const feed = { records: new Map(), companyId: 'a' };
  const render = () => {
    cursor = 0;
    const tree = Component({ row, now, feed });
    return (type, label) => find(tree, type, label);
  };
  const watch = (company, ids) => { cursor = 0; return service.useReturnNotices(company, ids); };
  const screen = (name, props) => {
    cursor = 0;
    const View = load('screens/' + name + '.tsx', { ...imports,
      'react-native': { ...imports['react-native'], StyleSheet: { create: s => s }, ScrollView: 'ScrollView' },
      '../ui/theme': { space: {}, type: {}, radius: {}, colors: {} },
      '../services/trackingRoster': { pointDetails: () => ({}) },
      '../services/geofenceFeed': { watchLatestAttendance: () => {}, incidentPage: async () => ({ items: [] }) },
      './ReturnNoticeAction': { __esModule: true, default: Component },
    }).default;
    return View({ companyId: 'a', ready: true, now, rows: [row], toTop() {}, ...props });
  };
  function reminder(initial) {
    cursor = 0;
    const tree = ReminderAction({ initial, row, now });
    return (type, label) => find(tree, type, label);
  }
  return { calls, render, feed, row, now, listeners, watch, screen, Component, reminder };
}

test('only an explicit reminder tap after 30 minutes submits the next sequence, once', async () => {
  const { reminder, now, row, calls } = fixture();
  const notice = { kind: 'INITIAL', companyId: 'a', employeeUid: 'employee', incidentId: 'event',
    sentAt: stamp(now - 1799999) };
  assert.equal(reminder(notice)('Action', 'Send Reminder').disabled, true);
  notice.sentAt = stamp(now - 1800000);
  row.zone.status = 'UNKNOWN';
  assert.equal(reminder(notice)('Action').disabled, true);
  row.zone.status = 'OUTSIDE';
  const button = reminder(notice)('Action');
  assert.equal(button.disabled, false);
  assert.equal(calls.length, 0);
  const task = button.onPress();
  await button.onPress();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'sendReturnReminder');
  assert.deepEqual(calls[0].data, { companyId: 'a', incidentId: 'event', sequence: 1 });
  calls[0].resolve();
  await task;
  notice.lastReminderSequence = 1;
  notice.lastReminderAt = stamp(now);
  assert.equal(reminder(notice)('Action').disabled, true);
  assert.equal(reminder(notice)('Feedback').tone, 'success');
  notice.lastReminderAt = stamp(now - 1800000);
  assert.equal(reminder(notice)('Action').disabled, false);
  assert.equal(calls.length, 1);
});

test('history finds employees by name and ID and never confuses monitoring ended with a return', () => {
  const { employeeMatches, outcomeLabel } = load('services/returnHistory.ts');
  const rows = [{ employee: { displayName: 'Rahim Ahmed', employeeId: 'FT-009' } }];
  assert.deepEqual(employeeMatches(rows, ' AHMED '), rows);
  assert.deepEqual(employeeMatches(rows, 'ft-009'), rows);
  assert.deepEqual(employeeMatches(rows, 'other'), []);
  const item = { employeeUid: 'employee', companyId: 'a' };
  for (const [resolution, label] of [[null, 'Open'], ['RETURNED', 'Returned'], ['SHARING_ENDED', 'Monitoring ended']]) {
    assert.equal(outcomeLabel({ ...item, resolution }, item), label);
  }
  assert.equal(outcomeLabel({ ...item, companyId: 'b', resolution: 'RETURNED' }, item), 'Unavailable');
});

test('the shared list/map sheet and active alerts bind the right incident and history releases the query', () => {
  const tracking = fixture();
  const detail = find(tracking.screen('TrackingDetails', { assigned: { records: [], state: 'ready' } }), 'ScrollView').children;
  const action = find(detail.type(detail.props), tracking.Component);
  assert.equal(action.row, tracking.row);
  assert.deepEqual(tracking.listeners[0].request.ids, ['event']);

  const alerts = fixture();
  const active = alerts.screen('ZoneAlerts');
  assert.equal(find(active, alerts.Component).row, alerts.row);
  assert.deepEqual(alerts.listeners[0].request.ids, ['event']);
  find(active, 'FilterChip', 'Returned').onPress();
  assert.equal(find(alerts.screen('ZoneAlerts'), alerts.Component), undefined);
  assert.equal(alerts.listeners[0].active, false);
});

test('one tap sends the exact Bangla default, locks synchronously and waits for server receipts', async () => {
  const { render, calls } = fixture();
  const button = render()('Action', 'Send Return Notice');
  assert.equal(button.disabled, false);
  const sent = button.onPress();
  await button.onPress();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'sendReturnNotice');
  assert.deepEqual(calls[0].data, { companyId: 'a', incidentId: 'event',
    message: 'আপনি বর্তমানে আপনার নির্ধারিত কর্মক্ষেত্রের বাইরে অবস্থান করছেন। অনুগ্রহ করে আপনার নির্ধারিত কর্মক্ষেত্রে ফিরে আসুন অথবা আপনার সুপারভাইজারের সঙ্গে যোগাযোগ করুন।' });
  assert.equal(render()('Feedback').tone, 'loading');
  assert.equal(render()('Action').disabled, true);
  calls[0].resolve();
  await sent;
  assert.equal(render()('Feedback').tone, 'success');
  assert.equal(render()('Action'), undefined);
});

test('edit, reject blank text, restore default, retry errors and handle another admin winning the race', async () => {
  const { render, calls } = fixture();
  render()('FilterChip', 'Edit message').onPress();
  assert.equal(render()('Field').value, messages.defaultMessage);
  for (const invalid of ['  ', '\u200b', 'x'.repeat(501)]) {
    render()('Field').onChangeText(invalid);
    assert.equal(render()('Action').disabled, true);
  }
  render()('FilterChip', 'Use default message').onPress();
  assert.equal(render()('Field'), undefined);
  render()('FilterChip').onPress();
  render()('Field').onChangeText('  দয়া করে ফোন করুন। ');
  const sending = render()('Action').onPress();
  assert.equal(calls[0].data.message, 'দয়া করে ফোন করুন।');
  calls[0].reject({ code: 'functions/unavailable' });
  await sending;
  assert.equal(render()('Feedback').tone, 'error');
  const retry = render()('Action').onPress();
  calls[1].reject({ code: 'functions/already-exists' });
  await retry;
  assert.equal(render()('Action'), undefined);
  assert.match(render()('Feedback').children, /Notice Sent/);
});

test('only a confirmed, scoped, fresh live report with verified notice status enables sending', async () => {
  const { render, feed, row, calls, now } = fixture();
  for (const status of ['PENDING_EXIT','UNKNOWN','INSIDE','UNASSIGNED','NOT_TRACKING']) {
    row.zone.status = status;
    assert.equal(render()('Action').disabled, true);
  }
  row.zone.status = 'OUTSIDE';
  for (const [target, field, value] of [[feed,'records',undefined], [feed,'companyId','b'],
    [row,'point',undefined], [row,'stopped',true], [row.employee,'active',false], [row.zone.state,'precisionMode',undefined],
    [row.zone.state,'incidentId',null], [row.zone.state,'validUntil',stamp(now)], [row.zone.state,'employeeUid','other']]) {
    const original = target[field];
    target[field] = value;
    assert.equal(render()('Action').disabled, true);
    target[field] = original;
  }
  const beforeExpiry = render()('Action');
  row.zone.state.validUntil = stamp(now);
  await beforeExpiry.onPress();
  assert.equal(calls.length, 0);
  assert.equal(render()('Feedback').tone, 'error');
});

test('server sent, read and acknowledgement times update separately and never re-enable delivery', () => {
  const { feed, render, now } = fixture();
  const item = { companyId: 'a', employeeUid: 'employee', incidentId: 'event', kind: 'INITIAL',
    status: 'SENT', sentAt: stamp(now) };
  feed.records.set('event', item);
  assert.equal(render()('Detail', 'Sent · Dhaka').value, monitor.dhaka(item.sentAt));
  assert.equal(render()('Detail', 'Read').value, 'Pending');
  Object.assign(item, { status: 'READ', readAt: stamp(now + 1000) });
  assert.equal(render()('Detail', 'Read').value, monitor.dhaka(item.readAt));
  assert.equal(render()('Detail', 'Acknowledged').value, 'Pending');
  Object.assign(item, { status: 'ACKNOWLEDGED', acknowledgedAt: stamp(now + 2000) });
  assert.equal(render()('Detail', 'Acknowledged').value, monitor.dhaka(item.acknowledgedAt));
  assert.equal(render()('Action'), undefined);
  item.employeeUid = 'other';
  assert.equal(render()('Feedback').tone, 'error');
  assert.equal(render()('Detail'), undefined);
});

test('visible incident IDs share one live query, drop cached data, retry and release on scope change', () => {
  const { watch, listeners } = fixture();
  watch('a', ['b','a','b']);
  const first = listeners[0];
  assert.deepEqual(first.request, { path: 'companies/a/returnNotices', ids: ['a','b'] });
  const snap = { metadata: {}, docs: [{ id: 'b', data: () => ({ status: 'SENT' }) }] };
  first.emit(snap);
  assert.equal(watch('a', ['a','b']).records.get('b').status, 'SENT');
  assert.equal(listeners.length, 1);
  first.emit({ ...snap, metadata: { fromCache: true } });
  assert.equal(watch('a', ['a','b']).records, undefined);
  first.fail();
  const failed = watch('a', ['a','b']);
  assert.equal(failed.failed, true);
  failed.retry();
  watch('a', ['a','b']);
  assert.equal(first.active, false);
  listeners[1].emit(snap);
  assert.equal(watch('b', ['a','b']).records, undefined);
  watch('b', []);
  assert.equal(listeners.length, 3);
  assert.ok(listeners.every(listener => !listener.active));
});
