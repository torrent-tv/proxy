import { viewer } from "./tapes.js";

export function subtitleGate({ pendingAtMediaReady = false, unknownAtMediaReady = false, foreignTrack = false, missingReceipt = false, veto = false } = {}) {
  const v = viewer("r6-subtitle-gate", { setup: { route: "hls", subtitles: "required" } });
  const { page, action, revision, consumer, seekId } = v.scope, scope = { page, action, revision, consumer, seekId };
  const proxy = [], owner = "r6-subtitle-proxy";
  const p = (at, event, fields) => { const row = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields }; proxy.push(row); return row; };
  p(900, "stream", { phase: "begin" });
  v.write(101, "identity", { ...scope, file: 0 });
  const choice = v.write(102, "subtitle-observation", { ...scope, phase: "selection", track: 2, fileIndex: 0, selection: "native-browser-choice", outcome: "chosen" });
  const response = (at, id, ready, subtitleState, track = 2, receive = true) => {
    v.write(at, "identity", { ...scope, request: id });
    v.write(at, "readiness-observation", { ...scope, phase: "requested", request: id, requestedAt: at });
    const computed = p(900 + at, "readiness-observation", { ...scope, phase: "computed", request: id, result: `result-${id}`,
      serviceStart: 899 + at, serviceEnd: 900 + at, ready, subtitle: { state: subtitleState, track, selection: "native-proxy-choice" } });
    const accepted = receive ? v.write(at + 1, "readiness-observation", { ...scope, phase: "received", request: id, requestedAt: at, receivedAt: at + 1, outcome: "accepted" }) : null;
    const evaluated = v.write(at + 2, "readiness-observation", { ...scope, phase: "evaluated", request: id, gate: "start",
      verdict: ready && subtitleState === "ready" ? "ready" : "wait", reason: ready ? subtitleState === "ready" ? "trajectory-safe-now" : "subtitles-pending" : "minimum-safe-delay", evaluatedAt: at + 2 });
    return { computed, accepted, evaluated };
  };
  const first = response(105, "first", false, "unknown");
  const available = response(110, "available", false, "ready", foreignTrack ? 3 : 2, !missingReceipt);
  const ready = response(115, "ready", true, unknownAtMediaReady ? "unknown" : pendingAtMediaReady || veto ? "pending" : "ready", foreignTrack ? 3 : 2);
  if (veto) v.write(118, "subtitle-observation", { ...scope, phase: "veto", request: "ready", track: 2, selection: "native-browser-choice", reason: "subtitles-pending" });
  if (!unknownAtMediaReady && !pendingAtMediaReady && !veto) v.write(119, "readiness-observation", { ...scope, phase: "released", request: "ready", gate: "start", outcome: "released" });
  v.end(150, "success"); v.close(); p(1100, "stream", { phase: "end", highWater: proxy.length + 1 });
  return { v, rows: [...v.rows, ...proxy], choice, first, available, ready };
}
