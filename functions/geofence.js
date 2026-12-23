const { classify, precisionMode } = require('./geofenceGeometry');

const staleMs = 480000;
const minInterval = 240000;

// Stored timestamps are converted to milliseconds at the transaction boundary.
// All downstream decisions must consult this lease, even if no further event arrives.
function effectiveStatus(state, now = Date.now()) {
  if (!state || state.status === 'NOT_TRACKING') return 'NOT_TRACKING';
  if (state.status === 'UNASSIGNED') return 'UNASSIGNED';
  // An older evaluator could confirm approximate fixes. Wait for fresh evidence.
  if (!['legacy', 'unmarked', 'precise6'].includes(state.precisionMode)) return 'UNKNOWN';
  return now >= state.sampleAt && now < state.validUntil ? state.status : 'UNKNOWN';
}

function sampleDecision(previous, zones, fix, now) {
  const { sampleAt, fixAt, expiresAt } = fix;
  // The original sensor time and server acceptance time must BOTH advance.
  if (previous && (sampleAt <= previous.sampleAt || fixAt <= previous.fixAt)) return null;
  const validUntil = Math.min(sampleAt + staleMs, fixAt + staleMs, expiresAt);
  const fresh = [sampleAt, fixAt, expiresAt].every(Number.isFinite) && now >= sampleAt && now < validUntil &&
    fixAt >= sampleAt - 60000 && fixAt <= sampleAt + 10000;
  const mode = precisionMode(fix);
  let status = !zones.length ? 'UNASSIGNED' : fresh ? classify(zones, fix) : 'UNKNOWN';
  let pendingAt = null;
  if (status === 'EXTERIOR') {
    const continuous = previous && previous.precisionMode === mode && effectiveStatus(previous, sampleAt) !== 'UNKNOWN' &&
      sampleAt - previous.sampleAt < staleMs && fixAt - previous.fixAt < staleMs;
    if (continuous && previous.status === 'OUTSIDE') {
      status = 'OUTSIDE';
    } else if (continuous && previous.status === 'PENDING_EXIT' &&
        sampleAt - previous.sampleAt >= minInterval && fixAt - previous.fixAt >= minInterval) {
      status = 'OUTSIDE';
    } else {
      status = 'PENDING_EXIT';
      pendingAt = sampleAt;
    }
  }
  return { status, precisionMode: mode, sampleAt, fixAt, validUntil: fresh ? validUntil : sampleAt, pendingAt };
}

module.exports = { effectiveStatus, sampleDecision };
