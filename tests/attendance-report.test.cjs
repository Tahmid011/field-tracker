const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const { unzipSync, strFromU8 } = require('fflate');

const admin = { uid: 'admin', companyId: 'a', role: 'admin', active: true };
const member = { uid: 'alice', companyId: 'a', role: 'employee', active: true, displayName: 'Alice', employeeId: '0023',
  department: 'Sales', designation: 'Manager' };
const bob = { ...member, uid: 'bob', displayName: 'Bob', employeeId: '0024', active: false };
const stamp = text => ({ toDate: () => new Date(text) });
const shift = { employeeUid: 'alice', companyId: 'a', day: '2026-12-20', employeeName: 'Earlier name',
  checkInAt: stamp('2026-12-20T17:45:00Z'), checkOutAt: stamp('2026-12-20T18:30:00Z'), workedSeconds: 2700 };
const modules = { fflate: require('fflate'), './attendance': { attendanceTimeZone: 'Asia/Dhaka' } };
function load(name, dependencies = modules) {
  const source = readFileSync('src/services/' + name + '.ts', 'utf8');
  const api = {};
  new Function('require', 'exports', ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(id => dependencies[id], api);
  return api;
}
const { attendanceTables, reportDays, offsetDay } = modules['./attendanceReport'] = load('attendanceReport');
const { reportBytes } = modules['./attendanceWorkbook'] = load('attendanceWorkbook');

function fixture() {
  const state = { access: admin, user: admin, roster: [member, bob], history: [shift], queries: [], picks: 0 };
  const snapshot = (row, i) => ({ id: row.uid || 'shift-' + i, get: key => row[key], data: () => row });
  const api = load('exportAttendance', {
    ...modules,
    '../config/firebase': { firebase: { db: {} } },
    './transfers': { requireTransferProfile: profile => { if (profile !== state.user) throw new Error('Session changed'); } },
    'expo-file-system': { Directory: { pickDirectoryAsync: async () => {
      state.picks++;
      state.onPick?.();
      return { createFile(name, mime) {
        state.name = name;
        state.mime = mime;
        return { write: async bytes => { state.bytes = bytes; await state.onWrite?.(); }, delete: () => { state.removed = true; } };
      } };
    } } },
    'firebase/firestore': {
      doc: (_, path, uid) => { assert.equal(path, 'users'); assert.equal(uid, admin.uid); },
      getDocFromServer: async () => snapshot(state.access),
      documentId: () => 'uid', collection: (_, path) => path,
      query: (path, ...filters) => ({ path, filters }),
      where: (field, op, value) => ({ field, op, value }), limit: size => ({ size }), startAfter: last => ({ last }),
      async getDocsFromServer({ path, filters }) {
        state.queries.push(path);
        const { size } = filters.find(item => item.size);
        const cursor = filters.find(item => item.last)?.last;
        assert.ok(filters.some(f => f.field === 'companyId' && f.op === '==' && f.value === 'a'));
        let rows = (path === 'users' ? state.roster : state.history).map(snapshot);
        for (const { field, op, value } of filters.filter(f => f.field)) {
          if (op === 'in') assert.ok(value.length <= 30);
          rows = rows.filter(row => op === 'in' ? value.includes(row.get(field)) : row.get(field) === value);
        }
        if (cursor) rows = rows.slice(rows.findIndex(row => row.id === cursor.id) + 1);
        const docs = rows.slice(0, size);
        if (state.offline) throw { code: 'unavailable' };
        return { docs, size: docs.length };
      },
    },
  });
  state.save = (days = 1, uid = '', format = 'csv', profile = admin) => api.exportAttendance(profile,
    offsetDay(shift.day, 1 - days), shift.day, uid, format, () => {}, () => !!state.cancelled);
  return state;
}

test('inclusive ranges reject impossible, reversed and 91-day dates and include leap day', () => {
  assert.deepEqual(reportDays('2024-02-28','2024-03-01'), ['2024-02-28','2024-02-29','2024-03-01']);
  for (const [start, end] of [['2025-02-29','2025-03-01'],['2026-02-01','2026-01-01'],['2026-01-01','2026-04-01']]) {
    assert.deepEqual(reportDays(start, end), []);
  }
});

for (const days of [1, 7, 30, 90]) test(days + ' days include the last date, all employees or a single employee with no records', async () => {
  const f = fixture();
  f.history.push({ ...shift, companyId: 'b', employeeName: 'Foreign' }, { ...shift, day: offsetDay(shift.day, -days) });
  await f.save(days);
  const csv = strFromU8(f.bytes);
  assert.ok(f.name.endsWith('.csv'));
  assert.equal(f.mime, 'text/csv');
  assert.equal(f.queries.filter(q => q === 'attendance').length, Math.ceil(days / 30));
  assert.equal(csv.trim().split('\r\n').length, 2 * days + 2);
  assert.match(csv, /Earlier name.*2026-12-20 23:45:00.*2026-12-21 00:30:00.*00:45:00/);
  assert.doesNotMatch(csv, /Foreign|Absent/);
  await f.save(days, 'bob', 'xlsx');
  const book = unzipSync(f.bytes);
  const sheet = strFromU8(book['xl/worksheets/sheet3.xml']);
  assert.ok(f.name.endsWith('.xlsx'));
  assert.equal(sheet.match(/>No record</g).length, days);
  assert.doesNotMatch(sheet, /Alice|Earlier name|Foreign/);
  assert.match(sheet, /Bob/);
  assert.match(sheet, /autoFilter/);
  const workbook = strFromU8(book['xl/workbook.xml']);
  for (const name of ['Report Overview','Employee Summary','Attendance Details']) assert.ok(workbook.includes(name));
});

test('multi-page reads preserve every employee and every record across equal day values', async () => {
  const f = fixture();
  f.roster = Array.from({ length: 251 }, (_, i) => ({ ...member, uid: 'u' + i }));
  f.history = f.roster.map(p => ({ ...shift, employeeUid: p.uid }));
  await f.save();
  assert.deepEqual(f.queries, ['users','users','attendance','attendance']);
  assert.match(strFromU8(f.bytes), /188:15:00.*251 checked out/);
});

test('open shifts, historical employees and disabled employees are distinct from missing days', () => {
  const tables = attendanceTables([shift.day], [member, bob], [shift, { ...shift,
    employeeUid: 'removed', employeeName: 'Historical', checkOutAt: null, workedSeconds: null }]);
  assert.deepEqual([...tables[2].rows].map(row => row[8]), ['Checked out','No record','In progress']);
  assert.equal(tables[1].total[7].value, 2700 / 86400);
});

test('CSV escapes quotes, delimiters and dangerous operators, XLSX always emits literal employee text', async () => {
  const fields = ['=1+2', '  +1', '-1', '@SUM(1)', '\t@x', '\r=1', '＝1', '"><f>1</f>, বাংলাদেশ'];
  const build = () => attendanceTables([shift.day], fields.map((displayName, i) => ({ ...member, uid: String(i), displayName })), []);
  const csv = strFromU8(await reportBytes(build(), 'csv', () => {}));
  for (const field of fields.slice(0,-1)) assert.ok(csv.includes('"\t' + field + '"'));
  assert.ok(csv.includes('"""><f>1</f>, বাংলাদেশ"'));
  const book = unzipSync(await reportBytes(build(), 'xlsx', () => {}));
  const sheet = strFromU8(book['xl/worksheets/sheet3.xml']);
  assert.match(sheet, /inlineStr/);
  assert.match(sheet, /&lt;f&gt;1/);
  assert.doesNotMatch(sheet, /<f[ >]/);
});

test('employee role, server revocation, offline, account change and revoked access during picker prevent file creation', async () => {
  for (const setup of [
    f => { f.access = member; }, f => { f.offline = true; },
    f => { f.onPick = () => { f.user = member; }; }, f => { f.onPick = () => { f.cancelled = true; }; },
    f => { f.onPick = () => { f.access = { ...admin, active: false }; }; },
    f => { f.onPick = () => { f.access = { ...admin, companyId: 'b' }; }; },
  ]) {
    const f = fixture();
    setup(f);
    await assert.rejects(f.save());
    assert.equal(f.name, undefined);
  }
  const f = fixture();
  await assert.rejects(f.save(1, '', 'csv', member), /Admin/);
  await assert.rejects(f.save(91));
  await assert.rejects(f.save(1, 'not-in-company'));
  assert.equal(f.picks, 0);
});

test('picker cancellation and failed save never report success', async () => {
  const f = fixture();
  f.onPick = () => { throw new Error('Picker cancelled'); };
  assert.equal(await f.save(), null);
  f.onPick = null;
  f.onWrite = () => { throw new Error('Out of space'); };
  await assert.rejects(f.save(), /could not be saved/);
  assert.equal(f.removed, true);
});
