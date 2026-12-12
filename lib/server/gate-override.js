// Lumen server: "Blocked: approve anyway with a reason". When checks block approving a lifecycle stage (computed facts
// in the workflow's gate today; other checks can reuse this), a person can still approve it by giving a reason, which
// is recorded on the stage as `gateOverride = { by, at, reason, blocked }`. Anything that clears a stage's approval
// clears the override with it.

const OVERRIDE_REASON_MAX = 300;

// Whether an approval may go ahead, given what blocks it (`blockers`: [{ text }]) and the reason sent with the request.
// Returns { ok: true } when nothing blocks; { ok: true, override } when something blocks and a reason was given;
// otherwise { status, error, data } for the route to send (409 with `gateBlocked` and the blockers, or 400 when the
// reason is too long).
function passGate(blockers, { reason, by }) {
  if (!blockers.length) return { ok: true };
  const text = typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
  if (text.length > OVERRIDE_REASON_MAX) return { status: 400, error: `Keep the reason to ${OVERRIDE_REASON_MAX} characters or fewer.` };
  if (!text) {
    return { status: 409, error: `Approval is blocked: ${blockers.map((b) => b.text).join('; ')}. Give a reason to approve anyway.`, data: { gateBlocked: true, blockers } };
  }
  return { ok: true, override: { by, at: Date.now(), reason: text, blocked: blockers.map((b) => b.text) } };
}

// Record the outcome of passGate on the stage being approved: the override, or none when nothing blocked it.
function recordGate(stage, result) {
  if (result.override) stage.gateOverride = result.override;
  else delete stage.gateOverride;
}

function clearGateOverride(stage) {
  delete stage.gateOverride;
}

module.exports = { OVERRIDE_REASON_MAX, clearGateOverride, passGate, recordGate };
