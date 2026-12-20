const { FieldValue } = require('firebase-admin/firestore');
const { HttpsError } = require('firebase-functions/v2/https');
const { activeSession } = require('./policy');

const categories = ['Transportation', 'Fuel', 'Meals', 'Accommodation', 'Parking', 'Other'];
const dhaka = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' });
const allowed = ['id', 'requestId', 'version', 'day', 'category', 'amountPoisha', 'title', 'description', 'merchant'];
const validId = id => typeof id === 'string' && /^[A-Za-z0-9]{20}$/.test(id);
const invalid = message => { throw new HttpsError('invalid-argument', message); };
const denied = () => { throw new HttpsError('permission-denied', 'Active employee access required.'); };

function validate(data, now = new Date()) {
  if (!data || Object.keys(data).some(key => !allowed.includes(key)) || !validId(data.id) ||
      !validId(data.requestId) || !Number.isSafeInteger(data.version) || data.version < 0 ||
      (data.version === 0 && data.requestId !== data.id)) invalid('Invalid expense reference.');
  const { day, category, amountPoisha } = data;
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day || day > dhaka.format(now)) {
    invalid('Enter a valid expense date through today in Dhaka.');
  }
  if (!categories.includes(category)) invalid('Choose an expense category.');
  if (!Number.isSafeInteger(amountPoisha) || amountPoisha < 1 || amountPoisha > 9999999999) {
    invalid('Enter a positive amount up to 99,999,999.99 BDT.');
  }
  function text(key, max) {
    const value = data[key];
    if (key === 'merchant' && value === undefined) return '';
    if (typeof value !== 'string' || (!value.trim() && key !== 'merchant') || value.length > max ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) invalid('Check the expense ' + key + '.');
    return value.trim();
  }
  return { day, category, amountPoisha, title: text('title', 120), description: text('description', 1000),
    merchant: text('merchant', 120) };
}

async function submitExpense({ auth, db, request }) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in again.');
  const { uid, token } = request.auth;
  const fields = validate(request.data);
  const { id, requestId, version } = request.data;
  const user = await auth.getUser(uid);
  if (user.disabled || token.auth_time * 1000 < Date.parse(user.tokensValidAfterTime || '1970-01-01')) denied();
  const ref = db.collection('expenses').doc(id);
  const audit = ref.collection('revisions').doc(requestId);
  return db.runTransaction(async tx => {
    const [profile, current, receipt] = await tx.getAll(db.collection('users').doc(uid), ref, audit);
    const employee = profile.data();
    if (!activeSession(employee, token) || employee.role !== 'employee') denied();
    const old = current.data();
    if (old && (old.employeeUid !== uid || old.companyId !== employee.companyId)) denied();
    const result = { id, version: version + 1 };
    // Each immutable revision doubles as the receipt, even after later edits.
    if (receipt.exists) {
      const saved = receipt.data();
      if (!old || saved.version !== result.version || Object.keys(fields).some(key => saved[key] !== fields[key])) {
        throw new HttpsError('already-exists', 'Expense request was already used.');
      }
      return result;
    }
    if ((old?.version ?? 0) !== version) throw new HttpsError('aborted', 'Expense changed. Refresh before correcting.');
    const record = {
      ...fields, employeeUid: uid, companyId: employee.companyId,
      employeeName: old ? old.employeeName : employee.displayName ?? '',
      employeeId: old ? old.employeeId : employee.employeeId ?? '',
      department: old ? old.department : employee.department ?? '',
      version: result.version, createdAt: old?.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.create(audit, record);
    if (old) tx.update(ref, record);
    else tx.create(ref, record);
    return result;
  });
}

module.exports = { submitExpense, validate };
