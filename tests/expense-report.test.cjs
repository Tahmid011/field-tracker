const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const { unzipSync, strFromU8 } = require('fflate');

const today = '2026-12-20';
const admin = { uid: 'a', companyId: 'alpha', role: 'admin', active: true };
const employee = { ...admin, role: 'employee', uid: 'worker' };
const time = { toDate: () => new Date('2026-12-20T18:01:02Z') };
const entry = { employeeUid: employee.uid, employeeName: 'Rahim', employeeId: 'EMP001', companyId: 'alpha', department: 'Sales',
  title: '=SUM(1,2)', description: ' @unsafe "text"', merchant: '+bank', day: today, amountPoisha: 1010,
  category: 'Fuel', createdAt: time, updatedAt: time, id: 'reference-1', version: 1 };
const modules = { fflate: require('fflate'), './attendance': { attendanceTimeZone: 'Asia/Dhaka', attendanceDay: () => today } };
function load(name, imports = modules) {
  const target = {};
  const { outputText } = ts.transpileModule(readFileSync('src/services/' + name + '.ts', 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  new Function('require', 'exports', outputText)(key => imports[key], target);
  return target;
}
const { offsetDay } = modules['./attendanceReport'] = load('attendanceReport');
modules['./attendanceWorkbook'] = load('attendanceWorkbook');
const report = modules['./expenseReport'] = load('expenseReport');
function fixture() {
  const state = { rows: [entry], queries: 0, access: admin, user: admin, pending: new Map(), calls: [] };
  const imports = {
    ...modules,
    '../config/firebase': { firebase: { db: {}, functions: {} } },
    './transfers': {
      requireTransferProfile: p => { if (p !== state.user) throw new Error('Session changed'); },
      singleTransfer: (_, fn) => fn(), waitForTransfer: async () => {},
    },
    '@react-native-async-storage/async-storage': { __esModule: true, default: {
      getItem: k => state.pending.get(k), setItem: (k, v) => state.pending.set(k, v), removeItem: k => state.pending.delete(k),
    } },
    'firebase/functions': { httpsCallable: () => async request => {
      state.calls.push(request);
      if (state.lost) throw { code: 'functions/unavailable' };
      return { data: { id: request.id, version: request.version + 1 } };
    } },
    'expo-file-system': { Directory: { pickDirectoryAsync: async () => {
      state.onPick?.();
      return { createFile(name) { state.name = name; return { write: bytes => { state.bytes = bytes; } }; } };
    } } },
    'firebase/firestore': {
      collection: (_, path) => path, doc: () => ({ id: 'r'.repeat(20) }),
      getDocFromServer: async () => ({ get: key => state.access[key] }),
      limit: size => ({ size }), orderBy: () => ({}), startAfter: last => ({ last }),
      where: (field, op, value) => ({ field, op, value }), query: (path, ...filters) => [path, ...filters].flat(),
      getDocsFromServer: async ([path, ...filters]) => {
        assert.equal(path, 'expenses');
        if (++state.queries === state.failAt) throw { code: 'unavailable' };
        const last = filters.find(f => f.last)?.last;
        const size = filters.find(f => f.size).size;
        const matching = state.rows.filter(row => filters.every(({ field, op, value }) =>
          !field || (op === '==' ? row[field] === value : op === '>=' ? row[field] >= value : row[field] <= value)));
        const from = last ? matching.findIndex(row => row.id === last.id) + 1 : 0;
        const docs = matching.slice(from, from + size).map(row => ({ id: row.id, data: () => row }));
        return { docs, size: docs.length };
      },
    },
  };
  imports['./exportAttendance'] = load('exportAttendance', imports);
  state.api = imports['./expenses'] = load('expenses', imports);
  const { exportExpenses } = load('exportExpenses', imports);
  state.save = (days, uid = '', format = 'csv', category = '') => exportExpenses(state.user,
    { start: offsetDay(today, 1 - days), end: today, category, employeeUid: uid }, format, () => {}, () => false);
  return state;
}

test('BDT parsing and summaries use integer poisha', () => {
  for (const input of ['0', '0.00', '1e3', '-1', '1.111', '10.', '100000000', 'NaN']) assert.equal(report.poisha(input), 0);
  assert.equal(report.poisha('0.01'), 1);
  assert.equal(report.poisha('42.5'), 4250);
  const totals = report.newSummary();
  for (const amount of ['0.10', '0.20', '1245.99']) report.accumulate(totals, { ...entry, amountPoisha: report.poisha(amount) });
  assert.equal(totals.count, 3);
  assert.equal(totals.days.get(today).amount, 124629);
  assert.equal(totals.employees.get('worker').amount, 124629);
  assert.equal(totals.categories.get('Fuel').amount, 124629);
  assert.equal(report.taka(totals.amount), '৳1,246.29');
});

for (const days of [1, 7, 30, 90]) test(days + ' days, category and employee scope, CSV totals and branded XLSX', async () => {
  const state = fixture();
  state.rows.push({ ...entry, id: 'first-day', day: offsetDay(today, 1 - days), amountPoisha: 20 },
    { ...entry, id: 'too-old', day: offsetDay(today, -days) },
    { ...entry, id: 'other-company', companyId: 'beta' },
    { ...entry, id: 'other-worker', employeeUid: 'second', employeeName: 'Karim', category: 'Meals' });
  await state.save(days);
  const csv = strFromU8(state.bytes);
  assert.match(csv, /"Company total".*"20.40"/);
  assert.match(csv, /"Employee total","Rahim".*"10.30"/);
  assert.match(csv, /"Category total".*"Meals".*"10.10"/);
  assert.ok(csv.includes('"\t=SUM(1,2)"') && csv.includes('"\t @unsafe ""text"""') && csv.includes('"\t+bank"'));
  assert.doesNotMatch(csv, /too-old|other-company/);
  await state.save(days, '', 'csv', 'Meals');
  assert.doesNotMatch(strFromU8(state.bytes), /Rahim/);
  await state.save(days, 'worker', 'xlsx');
  const files = unzipSync(state.bytes);
  const workbook = strFromU8(files['xl/workbook.xml']);
  for (const sheet of ['Report Overview', 'Employee Summary', 'Category Summary', 'Expense Details']) assert.ok(workbook.includes(sheet));
  const details = strFromU8(files['xl/worksheets/sheet4.xml']);
  assert.match(details, /first-day/);
  assert.match(details, /<v>10.3<\/v>/);
  assert.match(details, /inlineStr.*=SUM/);
  assert.doesNotMatch(details, /<f>|other-company|other-worker|too-old/);
  assert.match(strFromU8(files['xl/styles.xml']), /FFC2410C/);
  assert.match(csv, /2026-12-21 00:01:02/);
});

test('all 501 tied rows, offline second page, revoked picker and invalid export window', async () => {
  const state = fixture();
  state.rows = Array.from({ length: 501 }, (_, i) => ({ ...entry, id: 'item-' + i }));
  await state.save(1);
  assert.equal(state.queries, 3);
  assert.equal(strFromU8(state.bytes).match(/item-/g).length, 501);
  state.bytes = null;
  state.failAt = 5;
  await assert.rejects(state.save(1));
  await assert.rejects(state.save(91));
  state.onPick = () => { state.access = { ...admin, active: false }; };
  await assert.rejects(state.save(1));
  state.user = employee;
  await assert.rejects(state.save(1));
  assert.equal(state.bytes, null);
});

test('lost reply keeps the exact request isolated until confirmation', async () => {
  const state = fixture();
  state.user = employee;
  state.lost = true;
  const request = state.api.expenseRequest({ title: 'Lunch', merchant: '', description: 'Meal', category: 'Meals', day: today, amountPoisha: 10 });
  await assert.rejects(state.api.sendExpense(employee, request));
  state.user = admin;
  assert.equal(await state.api.pendingExpense(admin), null);
  state.user = employee;
  state.lost = false;
  await state.api.sendExpense(employee, await state.api.pendingExpense(employee));
  assert.deepEqual(state.calls, [request, request]);
  assert.equal(await state.api.pendingExpense(employee), null);
});
