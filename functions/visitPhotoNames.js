const dhaka = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function component(value, limit) {
  if (typeof value !== 'string') return '';
  // Keep vowel signs and other combining marks in names such as Bangla.
  const clean = value.normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}-]/gu, '')
    .replace(/^[\p{M}-]+/u, '');
  return Array.from(clean).slice(0, limit).join('').replace(/-+$/, '');
}

// Visit IDs are validated Firestore IDs. Never truncate their unique suffix.
function visitPhotoNames(visitId, visit, date) {
  const parts = Object.fromEntries(dhaka.formatToParts(date).map(({ type, value }) => [type, value]));
  const { year, month, day, hour, minute, second } = parts;
  const stamp = [year, month, day].join('-') + '_' + [hour, minute, second].join('-');
  // Preserve provisioned IDs in full. Bound legacy Unicode fields for byte-limited filesystems.
  const employee = typeof visit.employeeId === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(visit.employeeId)
    ? visit.employeeId : component(visit.employeeId, 16) || component(visit.employeeUid, 16) || 'Employee';
  const store = component(visit.storeName, 32) || 'Store';
  return visit.photoTypes.map((type, index) => {
    const extension = type === 'image/png' ? '.png' : '.jpg';
    return [stamp, employee, store, visitId, String(index + 1).padStart(2, '0')].join('_') + extension;
  });
}

module.exports = { visitPhotoNames };
