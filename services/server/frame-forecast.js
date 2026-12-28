/**
 * The scope of the page's first-advancing-frame action. The scope orders
 * answers; it does not create an observation or calculate the browser's wait.
 */
function decimalOf(value) {
  if (typeof value !== "string" || value.length > String(Number.MAX_SAFE_INTEGER).length || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export function frameRequestScope(query) {
  const actionId = query?.frameAction;
  if (typeof actionId !== "string" || !actionId.startsWith("frame-") || decimalOf(actionId.slice(6)) === null) return null;
  const revision = decimalOf(query.frameRevision);
  const requestRevision = decimalOf(query.frameRequest);
  const generation = decimalOf(query.generation);
  if (revision === null || requestRevision === null || generation === null) return null;
  return { action: { id: actionId, revision }, requestRevision, generation };
}

/** A continuity forecast prices the proxy's gate only, never presentation. */
export function activeFrameReason(readiness, failed) {
  if (failed) return "output-failed";
  if (readiness?.subtitles?.unknown) return readiness.subtitles.unknown;
  if (readiness?.subtitles?.ready === false && !Number.isFinite(readiness.subtitles.finishSeconds)) {
    return "subtitle-finish-unavailable";
  }
  if (readiness?.version !== 1 || !Number.isFinite(readiness.delayStatedAtProxyMs) ||
      (readiness.ready !== true && !(Number.isFinite(readiness.delaySeconds) && readiness.delaySeconds >= 0))) {
    return readiness?.reason ?? "readiness-measurement-unavailable";
  }
  return null;
}

/** The reply refers to the actual selected source or output and no full-frame point. */
export function projectFrameForecast({ scope, sourceKey, fileIndex, phase, reason }) {
  return { endpoint: "first-advancing-audio-ready-frame", action: scope.action,
    requestRevision: scope.requestRevision, sourceKey, fileIndex, generation: scope.generation,
    phase, state: reason === null ? "available" : "unknown", reason, pointMs: null };
}
