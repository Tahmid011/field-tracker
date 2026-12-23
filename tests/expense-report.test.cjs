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
const types = modules['../types/expense'] = load('../types/expense');
const { blankExpense, buildExpense, switchCategory, stayNights, editExpense, reviewPending } = load('expenseForm');
const { validate } = require('../functions/expenses');
const requestId = 's'.repeat(20);
const now = new Date(today + 'T10:00:00Z');
const validateFields = fields => validate({ ...fields, version: 0, id: requestId, requestId }, now);
const route = { ...blankExpense(today), amount: '12.01', description: 'Store visit', from: ' Mirpur ',
  to: 'Uttara', transportType: 'Bus' };
const stay = { ...switchCategory(route, 'Accommodation'), title: 'Hotel One', location: 'Dhaka',
  checkIn: '2024-02-28', checkOut: '2024-03-01' };
function fixture() {
  const state = { rows: [entry], queries: 0, aggregates: 0, access: admin, user: admin, pending: new Map(), calls: [] };
  const matchingRows = filters => state.rows.filter(row => filters.every(({ field, op, value }) =>
    !field || (op === '==' ? row[field] === value : op === '>=' ? row[field] >= value : row[field] <= value)));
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
      count: () => 'count', sum: field => field,
      getAggregateFromServer: async ([path, ...filters], operations) => {
        assert.equal(path, 'expenses');
        assert.deepEqual(operations, { entries: 'count', amount: 'amountPoisha' });
        state.aggregates++;
        const rows = matchingRows(filters);
        return { data: () => ({ entries: rows.length, amount: rows.reduce((sum, row) => sum + row.amountPoisha, 0) }) };
      },
      getDocsFromServer: async ([path, ...filters]) => {
        assert.equal(path, 'expenses');
        if (++state.queries === state.failAt) throw { code: 'unavailable' };
        const last = filters.find(f => f.last)?.last;
        const size = filters.find(f => f.size).size;
        const matching = matchingRows(filters);
        const from = last ? matching.findIndex(row => row.id === last.id) + 1 : 0;
        const docs = matching.slice(from, from + size).map(row => ({ id: row.id, data: () => row }));
        return { docs, size: docs.length };
      },
    },
  };
  imports['./exportAttendance'] = load('exportAttendance', imports);
  state.api = imports['./expenses'] = load('expenses', imports);
  const { exportExpenses } = load('exportExpenses', imports);
  state.save = (days, uid = '', format = 'csv', category = '', department) => exportExpenses(state.user,
    { start: offsetDay(today, 1 - days), end: today, category, employeeUid: uid, department }, format, () => {}, () => false);
  return state;
}

const scope = { start: today, end: today, employeeUid: '', category: '' };
function mixed() {
  return [
    { ...entry, ...buildExpense(route, today).fields, id: 'route-id', employeeName: 'রহিম', version: 3 },
    { ...entry, ...buildExpense(stay, today).fields, id: 'stay-id', amountPoisha: 350025, department: 'North' },
    { ...entry, ...buildExpense({ ...switchCategory(route, 'Other'), title: 'Printing' }, today).fields,
      description: 'কাগজ, "সাদা"\nsecond line', id: 'other-id', amountPoisha: 250 },
    ...['Fuel', 'Parking', 'Meals'].map((category, i) => ({ ...entry, category, id: 'old-' + i,
      amountPoisha: 100 + i, employeeUid: 'old', employeeId: 'E-42', employeeName: 'Old', department: '' })),
  ];
}

test('all sheets reconcile integer totals and expose only relevant fields for current and historical entries', () => {
  const { tables, csv } = report.expenseTables(scope, mixed());
  const expected = [351779, 351779, 351779, 351779, 1201, 350025, 250];
  for (const [i, table] of tables.entries()) {
    assert.equal(table.widths.length, table.headings.length);
    assert.equal(table.total.length, table.headings.length);
    const rows = [...table.rows];
    const amount = table.total.findIndex(value => value?.format === 'bdt');
    assert.equal(table.total[amount].text, report.decimal(expected[i]));
    for (const row of rows) assert.equal(row.length, table.headings.length);
    if (i > 0) assert.equal(rows.reduce((sum, row) => sum + report.poisha(row[amount].text), 0), expected[i]);
    if (i === 1) assert.equal(rows.find(r => r[1] === 'EMP001')[2], 'Multiple departments');
    if (i === 2) assert.deepEqual(rows.map(row => row[0]).sort(), [...types.categories].sort());
  }
  const rows = [...csv.rows];
  assert.ok(rows.every(row => row.length === csv.headings.length));
  assert.equal(csv.total.length, csv.headings.length);
  const records = rows.filter(row => row.at(-1) === 'Submitted expense');
  assert.equal(records.length, 6);
  const field = (n, label) => records[n][csv.headings.indexOf(label)];
  assert.equal(field(0, 'From'), 'Mirpur');
  assert.equal(field(0, 'To'), 'Uttara');
  assert.equal(field(0, 'Transport type'), 'Bus');
  assert.equal(field(0, 'Version'), 3);
  assert.equal(field(0, 'Location'), '');
  assert.equal(field(1, 'From'), '');
  assert.equal(field(1, 'Hotel or accommodation'), 'Hotel One');
  assert.equal(field(1, 'Location'), 'Dhaka');
  assert.equal(field(1, 'Check-in').text, stay.checkIn);
  assert.equal(field(1, 'Check-out').text, stay.checkOut);
  assert.equal(field(1, 'Total nights'), 2);
  assert.equal(field(2, 'Expense title'), 'Printing');
  for (const n of [2, 3, 4, 5]) assert.ok(records[n].slice(9, 17).every(value => value === ''));
});

test('saved department, employee, category and date filters agree on dashboard, paged queries and exports', async () => {
  const state = fixture();
  state.rows = [...mixed(), { ...entry, id: 'foreign', companyId: 'beta' }, { ...entry, id: 'old', day: offsetDay(today, -1) }];
  const totals = await state.api.categoryTotals(admin, scope);
  assert.equal(totals.amount, 351779);
  assert.equal(totals.count, 6);
  assert.equal(state.aggregates, 6);
  const selection = { ...scope, employeeUid: 'worker', department: 'North', category: 'Accommodation' };
  assert.equal((await state.api.categoryTotals(admin, selection)).amount, 350025);
  assert.equal(state.aggregates, 7);
  assert.equal(state.queries, 0);
  assert.equal((await state.api.expensePage(admin, selection)).rows.length, 1);
  assert.equal((await state.api.categoryTotals(admin, { ...scope, department: '' })).count, 3);
  assert.equal((await state.api.categoryTotals(admin, { ...scope, department: 'Missing' })).count, 0);
  await state.save(1, 'worker', 'csv', 'Accommodation', 'North');
  assert.match(strFromU8(state.bytes), /"Filtered total".*"3500.25"/);
  assert.doesNotMatch(strFromU8(state.bytes), /route-id|old-0|other-id|foreign/);
  await assert.rejects(state.api.categoryTotals(employee, scope));
  await assert.rejects(state.api.categoryTotals({ ...admin, active: false }, scope));
  assert.equal(report.exportable({ ...scope, start: offsetDay(today, -89) }, today), true);
  for (const dates of [{ start: offsetDay(today, -90) }, { end: offsetDay(today, 1) }, { start: '2026-11-31' },
    { end: offsetDay(today, -1) }]) assert.equal(report.exportable({ ...scope, ...dates }, today), false);
});

test('Bangla CSV and XLSX preserve multiline text, neutralize formulas and format all seven worksheets', async () => {
  const state = fixture();
  state.rows = mixed();
  state.rows[0].details.from = '=HYPERLINK("x")';
  state.rows[1].details.location = '  +1';
  await state.save(1);
  const csv = strFromU8(state.bytes);
  assert.deepEqual([...state.bytes.slice(0, 3)], [239, 187, 191]);
  assert.ok(csv.includes('"কাগজ, ""সাদা""\nsecond line"'));
  assert.ok(csv.includes('"\t=HYPERLINK(""x"")"') && csv.includes('"\t  +1"'));
  await state.save(1, '', 'xlsx');
  const book = unzipSync(state.bytes);
  const styles = strFromU8(book['xl/styles.xml']);
  assert.match(styles, /style="thin"/);
  assert.match(styles, /#,##0.00&quot; BDT/);
  for (let i = 1; i <= 7; i++) {
    const xml = strFromU8(book['xl/worksheets/sheet' + i + '.xml']);
    assert.match(xml, /state="frozen"/);
    assert.match(xml, /<autoFilter ref="A2:/);
    assert.match(xml, /FieldTrack/);
    assert.doesNotMatch(xml, /<f[ >]|<hyperlink/);
    if (i === 4 || i === 5) assert.match(xml, /রহিম.*=HYPERLINK/);
    if (i >= 5) assert.doesNotMatch(xml, /old-[012]/);
  }
});

test('large mixed export reads once per page, aborts duplicate pages and preserves empty totals', async () => {
  const state = fixture();
  const rows = mixed();
  state.rows = Array.from({ length: 3001 }, (_, i) => ({ ...rows[i % rows.length], id: 'large-' + i }));
  await state.save(1, '', 'xlsx');
  assert.equal(state.queries, 13);
  const book = unzipSync(state.bytes);
  const xml = strFromU8(book['xl/worksheets/sheet4.xml']);
  assert.equal(xml.match(/large-/g).length, 3001);
  assert.ok(xml.includes('<v>' + ((351779 * 500 + 1201) / 100) + '</v>'));
  state.rows[250].id = state.rows[0].id;
  await assert.rejects(state.save(1), /changed/);
  state.rows = [];
  await state.save(1);
  assert.match(strFromU8(state.bytes), /"Company total".*"0.00"/);
});

test('expense indexes cover each combination of employee, department, category and sum queries', () => {
  const indexes = JSON.parse(readFileSync('firestore.indexes.json', 'utf8')).indexes
    .filter(i => i.collectionGroup === 'expenses' && i.queryScope === 'COLLECTION')
    .map(i => i.fields.map(f => f.fieldPath + (f.order === 'DESCENDING' ? '-' : '+')).join(' '));
  for (const uid of ['', 'employeeUid+ ']) for (const dept of ['', 'department+ ']) {
    const base = 'companyId+ ' + uid + dept;
    for (const suffix of ['day- createdAt-', 'category+ day- createdAt-', 'category+ day- createdAt- amountPoisha+']) {
      assert.ok(indexes.includes(base + suffix), base + suffix);
    }
  }
});

test('admin cards include historical totals and show structured route, stay and correction information', () => {
  const fileName = 'src/screens/ExpenseList.tsx';
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), { fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  const jsx = (type, props) => typeof type === 'function' ? type(props) : { type, props };
  const imports = {
    react: { useState: initial => [initial, () => {}], useEffect() {} },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': { View: 'View', Text: 'Text' },
    '../ui/theme': { type: {}, colors: {}, space: {}, radius: {} },
    '../ui/controls': new Proxy({}, { get: (_, name) => name }),
    '../types/expense': types, '../services/expenseReport': report,
    '../services/attendanceReport': modules['./attendanceReport'],
  };
  const ui = new Function('require', 'exports', outputText + '\nreturn { Summary, RecordCard };')(key => imports[key], {});
  const summary = report.newSummary();
  const rows = mixed();
  rows.forEach(row => report.accumulate(summary, row));
  const cards = JSON.stringify(ui.Summary({ profile: admin, filter: scope, summary }));
  for (const label of [...types.categories, 'Total expense entries', '৳3,517.79']) assert.ok(cards.includes(label));
  const detail = item => JSON.stringify(ui.RecordCard({ profile: admin, item }));
  for (const label of ['EMP001', 'Sales', 'Mirpur', 'Uttara', 'Bus', 'View correction history', 'Dhaka']) {
    assert.ok(detail(rows[0]).includes(label));
  }
  for (const label of ['Hotel One', 'Location', 'Total nights', stay.checkIn, stay.checkOut]) {
    assert.ok(detail(rows[1]).includes(label));
  }
  assert.ok(detail(rows[2]).includes('Printing'));
  assert.ok(detail(rows[3]).includes('Fuel'));
});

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
  assert.deepEqual([...workbook.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]), [
    'Report Overview', 'Employee Summary', 'Category Summary', 'All Expenses', 'Transportation', 'Accommodation', 'Other Expenses']);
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

test('only current categories on new forms, with all seven transport options and exact poisha', () => {
  assert.deepEqual(types.entryCategories, ['Transportation', 'Accommodation', 'Other']);
  assert.deepEqual(types.transportTypes, ['Bus', 'Rickshaw', 'CNG', 'Train', 'Motorcycle', 'Ride Sharing', 'Other']);
  for (const transportType of types.transportTypes) {
    const { fields } = buildExpense({ ...route, transportType }, today);
    assert.equal(fields.title, 'Mirpur → Uttara');
    assert.equal(fields.amountPoisha, 1201);
    assert.deepEqual(fields.details, { kind: 'Transportation', from: 'Mirpur', to: 'Uttara', transportType });
    assert.deepEqual(validateFields(fields), fields);
    assert.deepEqual(buildExpense(editExpense(fields), today).fields, fields);
  }
});

test('calendar night counts handle leap days, year changes, DST and invalid or reversed dates', () => {
  for (const [start, end, expected] of [
    ['2024-02-28', '2024-03-01', 2], ['2025-02-28', '2025-03-01', 1], ['2025-12-31', '2026-01-01', 1],
    ['2026-03-07', '2026-03-09', 2], ['2026-01-01', '2026-05-01', 120], ['2026-02-29', '2026-03-01', 0],
    ['2026-01-01', '2026-01-01', 0], ['2026-01-02', '2026-01-01', 0], ['', '2026-01-01', 0],
  ]) assert.equal(stayNights(start, end), expected);
  const { fields } = buildExpense(stay, today);
  assert.deepEqual(validateFields(fields), fields);
  assert.equal(fields.details.nights, 2);
  assert.equal(buildExpense({ ...editExpense(fields), checkOut: '2024-03-02' }, today).fields.details.nights, 3);
});

test('switching category removes hidden fields and keeps shared date, description and amount', () => {
  const switched = switchCategory(stay, 'Other');
  assert.equal(switched.title, '');
  assert.equal(switched.location, '');
  assert.equal(switched.checkIn, '');
  assert.equal(switchCategory(route, 'Accommodation').transportType, '');
  const { fields } = buildExpense({ ...switched, title: 'Stationery', from: 'hidden', location: 'hidden' }, today);
  assert.deepEqual(fields, { day: today, amountPoisha: 1201, category: 'Other', title: 'Stationery', merchant: '',
    description: route.description, details: { kind: 'Other' } });
  assert.deepEqual(validateFields(fields), fields);
  assert.deepEqual(buildExpense(editExpense(fields), today).fields, fields);
  assert.throws(() => validateFields({ ...fields, details: { ...fields.details, from: 'hidden' } }), { code: 'invalid-argument' });
});

test('client and callable reject incomplete, mismatched and forged expense fields', () => {
  for (const change of [{ day: '2026-12-21' }, { amount: '1.111' }, { description: '  ' }, { from: '' }, { to: ' ' },
    { transportType: '' }, { transportType: 'Car' }, { category: 'Other', title: '' }, { category: 'Parking' }]) {
    assert.ok(buildExpense({ ...route, ...change }, today).error);
  }
  for (const change of [{ title: '' }, { location: '' }, { checkIn: '2023-02-29' }, { checkOut: stay.checkIn }]) {
    assert.ok(buildExpense({ ...stay, ...change }, today).error);
  }
  const { fields } = buildExpense(stay, today);
  for (const change of [{ nights: 1 }, { nights: '2' }, { checkIn: '2024-02-30' }, { checkOut: stay.checkIn },
    { location: ' ' }, { location: 21 }, { transportType: 'Bus' }, { kind: 'Other' }]) {
    assert.throws(() => validateFields({ ...fields, details: { ...fields.details, ...change } }), { code: 'invalid-argument' });
  }
  for (const change of [{ title: 'a\nb' }, { merchant: 'unrelated' }, { details: null }, { details: [] }, { category: 'Meals' }]) {
    assert.throws(() => validateFields({ ...fields, ...change }), { code: 'invalid-argument' });
  }
});

test('historical edits preserve legacy fields, pending review reuses the ID across another lost reply', async () => {
  for (const category of types.categories) {
    const legacy = { category, title: 'Trip', day: today, description: 'Visit', amountPoisha: 1234, merchant: 'Vendor' };
    assert.deepEqual(buildExpense(editExpense(legacy), today).fields, legacy);
  }
  const state = fixture();
  state.user = employee;
  state.lost = true;
  const pending = state.api.expenseRequest({ category: 'Parking', day: today, title: 'Parking', merchant: 'Garage',
    description: 'Visit', amountPoisha: 1234 });
  await assert.rejects(state.api.sendExpense(employee, pending));
  const reviewed = buildExpense(reviewPending(await state.api.pendingExpense(employee)), today).fields;
  const replacement = { ...reviewed, id: pending.id, requestId: pending.requestId, version: 0 };
  assert.equal(replacement.category, 'Other');
  assert.equal(replacement.amountPoisha, 1234);
  await assert.rejects(state.api.sendExpense(employee, replacement));
  assert.deepEqual(await state.api.pendingExpense(employee), replacement);
  state.lost = false;
  await state.api.sendExpense(employee, await state.api.pendingExpense(employee));
  assert.deepEqual(state.calls, [pending, replacement, replacement]);
  assert.equal(await state.api.pendingExpense(employee), null);
});

test('employee form exposes the transport dropdown, stay nights, Other title and legacy editor separately', () => {
  const fileName = 'src/screens/ExpenseFormFields.tsx';
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), { fileName,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  let expanded = false, form = route;
  const jsx = (type, props) => ({ type, props });
  const imports = {
    react: { useState: () => [expanded, value => { expanded = value; }] },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Keyboard: { dismiss() {} }, View: 'View', Text: 'Text', Pressable: 'Pressable' },
    '../ui/theme': { type: {}, colors: {}, space: {}, radius: {} },
    '../ui/controls': { Detail: 'Detail', Field: 'Field', Icon: 'Icon' },
    '../types/expense': types, '../services/expenseForm': load('expenseForm'), './ExpenseList': { CategoryChips: 'Chips' },
  };
  const api = {};
  new Function('require', 'exports', outputText)(key => imports[key], api);
  function render(locked = false) {
    const nodes = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node?.props) { nodes.push(node); visit(node.props.children); }
    }
    visit(api.default({ form, locked, change: next => { form = next; } }));
    return type => nodes.filter(node => node.type === type).map(node => node.props);
  }
  const fields = () => render()('Field').map(field => field.label);
  assert.deepEqual(render()('Chips')[0].options, types.entryCategories);
  assert.ok(fields().includes('From') && fields().includes('To'));
  render()('Pressable')[0].onPress();
  const choices = render()('Pressable').slice(1);
  assert.deepEqual(choices.map(option => option.children.props.children), types.transportTypes);
  choices[2].onPress();
  assert.equal(form.transportType, 'CNG');
  assert.equal(render()('Pressable').length, 1);
  form = stay;
  assert.equal(render()('Detail')[0].value, '2');
  assert.ok(fields().includes('Location') && !fields().includes('From'));
  render()('Chips')[0].choose('Other');
  assert.ok(fields().includes('Expense title') && !fields().includes('Location'));
  assert.ok(render(true)('Field').every(field => !field.editable));
  form = editExpense(entry);
  assert.ok(fields().includes('Merchant / vendor (optional)'));
});
