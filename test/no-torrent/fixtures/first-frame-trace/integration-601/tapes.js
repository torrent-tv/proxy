import { action, actionFacts, record, stream, proxyOwner } from "../inventory/tapes.js";

export const versions = { proxy: "2.123.2", contract: "0.18.1", server: "0.79.7", addon: null };

// Each tape is a closed synthetic capture of the published observation contract.
// Browser and proxy clocks are unrelated. Sequence numbers are assigned after
// deletions so a missing operation is not merely a missing transport record.
export function scene({ kind = "open", subtitle = "off", frame = "valid", includeRead = true,
  includePublish = true, includeOrigin = true, includeAck = true, families = ["readiness", "subtitle", "frame", "display"] } = {}) {
  const seekId = kind === "seek" ? "seek-1" : null;
  const selected = action(kind, { route: "hls", audio: "none", subtitles: subtitle, ...(seekId ? { seek: "unbuffered", targetSeconds: 12 } : {}) });
  const scope = { page: selected.page, action: selected.action, revision: 1, seekId, consumer: selected.page };
  const b = [], p = [];
  const observation = (target, family, at, phase, fields) => {
    if (families.includes(family)) target.push(record(at, family + "-observation", { ...scope, phase, ...fields }));
  };
  const br = (family, at, phase, fields = {}) => observation(b, family, at, phase, fields);
  const pr = (family, at, phase, fields = {}) => observation(p, family, at, phase, fields);
  const request = (at, id) => {
    b.push(record(at, "identity", { page: scope.page, action: scope.action, revision: 1, seekId, request: id }));
    br("readiness", at, "requested", { request: id, requestedAt: at });
  };
  const gate = seekId ? "seek" : "start";
  br("frame", 3, "intent", { startedAt: 2, targetSeconds: seekId ? 12 : 0, prepared: false, reportRequired: !!seekId });
  if (seekId) {
    br("frame", 4, "hold", { owner: "seek", state: "taken", targetSeconds: 12 });
    br("frame", 5, "report-scheduled", { targetSeconds: 12, reportRequired: true, dueAt: 6 });
    br("frame", 6, "report-dispatched", { targetSeconds: 12, reportRequired: true });
    if (includeAck) br("frame", 7, "report-acknowledged", { targetSeconds: 12, reportRequired: true });
  }
  br("subtitle", 8, "selection", subtitle === "off" ? { outcome: "none" } : { outcome: "chosen", track: 2, selection: "browser-selection" });
  request(9, "first");
  request(10, "concurrent");
  br("display", 11, "rendered", { forecastRevision: 7, overlaySequence: 4, deadline: 2011, rawSeconds: 2,
    label: "2 seconds until playback", visible: true, paintObserved: false });
  br("readiness", 13, "received", { request: "first", requestedAt: 9, receivedAt: 13 });
  br("readiness", 13, "evaluated", { request: "first", gate, verdict: "wait", evaluatedAt: 13 });
  br("readiness", 14, "scheduled", { gate, reason: "stated-delay", dueAt: 15 });
  br("readiness", 15, "woken", { gate, reason: "media-arrived" });
  br("readiness", 16, "received", { request: "concurrent", requestedAt: 10, receivedAt: 16 });
  request(17, "reused");
  br("readiness", 18, "received", { request: "reused", requestedAt: 17, receivedAt: 18 });
  br("readiness", 18, "evaluated", { request: "reused", gate, verdict: "wait", evaluatedAt: 18 });
  // A kept forecast remains not ready. An independently computed result releases.
  request(19, "fresh");
  br("readiness", 19, "received", { request: "fresh", requestedAt: 19, receivedAt: 19 });
  br("readiness", 19, "evaluated", { request: "fresh", gate, verdict: "ready", evaluatedAt: 19 });
  br("readiness", 19, "released", { request: "fresh", gate, outcome: "released" });
  if (seekId) br("frame", 20, "hold", { owner: "seek", state: "released", targetSeconds: 12 });
  if (subtitle !== "off") br("subtitle", 21, "installed", { track: 2, selection: "browser-selection", cueCount: 0 });
  br("frame", 22, "permission", { state: "granted" });
  br("frame", 23, "play", { state: "called" });
  br("frame", 24, "playing");
  const sample = { mediaTime: 12, presentedFrames: 20, audioRequirement: "absent", ranges: [[11, 13]],
    paused: false, seeking: false, holds: [], videoCovered: true };
  br("frame", 25, "callback", sample);
  if (frame !== "no-candidate") br("frame", 25, "candidate", { ...sample, frameAt: 25 });
  br("display", 26, "cleared", { forecastRevision: 7, overlaySequence: 4, deadline: 2011, reason: "hidden", visible: false, paintObserved: false });
  br("display", 26, "unshown", { forecastRevision: 8, overlaySequence: 4, deadline: 2011, reason: "no-number", visible: false, paintObserved: false });
  br("frame", 28, "callback", { ...sample, mediaTime: frame === "repeat" ? 12 : 12.04, presentedFrames: frame === "repeat" ? 20 : 21 });
  if (frame !== "no-confirmation") br("frame", 28, "confirmed", { frameAt: 25, confirmedAt: 28, mediaTime: 12, presentedFrames: 20 });
  const terminal = actionFacts(selected, b, "success", 25);
  for (const row of terminal.slice(-2)) row.observedAt = 28;

  pr("readiness", 905, "running", { request: "concurrent", result: "origin" });
  if (includeOrigin) pr("readiness", 910, "computed", { request: "first", result: "origin", serviceStart: 902, serviceEnd: 909, ready: false, delayOrigin: 910, delaySeconds: 2 });
  pr("readiness", 920, "retained", { request: "reused", result: "origin", ready: false, delayOrigin: 920, delaySeconds: 1.99 });
  pr("readiness", 921, "computed", { request: "fresh", result: "fresh-result", serviceStart: 920, serviceEnd: 921, ready: true });
  if (subtitle !== "off") {
    const fields = { request: "first", track: 2, selection: "proxy-selection" };
    pr("subtitle", 921, "list", { ...fields, packets: 3, packetIds: [1, 2], ranges: [[40, 50]], rangeCount: 2, truncated: true });
    pr("subtitle", 922, "missing", { ...fields, ranges: [[60, 70]] });
    if (includeRead) pr("subtitle", 930, "read", { ...fields, packets: 1, packetIds: [3], serviceStart: 923, serviceEnd: 929 });
    if (includePublish) pr("subtitle", 935, "published", { ...fields, cues: 1, cueRevision: 2 });
  }
  const capture = incarnation => ({ format: "typed-v2", mode: "stream", owners: [{ incarnation }] });
  return { scenario: { version: 1, producerVersions: { ...versions }, captures: { browser: capture(scope.page), proxy: capture(proxyOwner) }, actions: [selected] },
    browser: stream("browser", scope.page, terminal, 1, 50), proxy: stream("proxy", proxyOwner, p, 900, 950) };
}
