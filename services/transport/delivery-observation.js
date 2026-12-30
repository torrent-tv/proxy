/** Native frame attempts, reader progress and low-water observations. No send policy. */
import { isOpeningId } from "../../contract/envelope.js";
import { deliveryOutcome, observeDelivery } from "../../utils/delivery-observation.js";

export function deliveryTraffic(method, path) {
  if (path === "/api/client-logs") return "trace-upload";
  if (path === "/stream") return "media";
  if (path.startsWith("/transcode/")) return path.endsWith(".m3u8") ? "playlist" :
    /\/init[^/]*\.[a-z0-9]+$/.test(path) ? "init" : "media";
  if (method === "GET" && /^\/api\/transcode-sessions\/[^/]+\/progress$/.test(path)) return "progress";
  return "control";
}

export function nativeDelivery(port, context, generation, wire, association, lane, traffic) {
  if (!port?.deliveryForwarding || !isOpeningId(wire) || traffic === "trace-upload") return undefined;
  const { request, ...captured } = context;
  const scope = Object.freeze({ ...captured, generation });
  const fields = { request, wire, association, lane, traffic };
  const observation = observeDelivery(port, scope, fields);
  const op = crypto.randomUUID();
  const counters = new Map();
  let frame = 0;
  let reads = 0;
  let bodyBytes = 0;
  let attempted = 0;
  let admitted = 0;
  let received = 0;
  let arrivals = 0;
  let drainWaits = 0;
  let admissionUnknown = false;
  let haveBody = false;
  let finished = false;
  const powerOfTwo = value => Number.isInteger(Math.log2(value));
  function mark(kind, phase, details) {
    return observation.mark("Drain", op, kind, phase, { direction: "down", ...details });
  }
  function counter(layer, mark, bytes, extra, direction = "down") {
    let counter = counters.get(layer);
    if (counter === undefined) {
      counter = crypto.randomUUID();
      counters.set(layer, counter);
    }
    observation.write("delivery-counter", { direction, op, counter, layer, mark, bytes, ...extra });
  }
  function application(mark, backlogBytes) {
    const extra = Number.isSafeInteger(backlogBytes) && backlogBytes >= 0 ? { backlogBytes } : {};
    counter("application-attempted", mark, attempted, extra);
    counter("application-admitted", mark, admitted, admissionUnknown ? { ...extra, reason: "unobserved" } : extra);
  }
  return {
    observation, op, mark,
    now: observation.now,
    intake(size, empty) {
      mark("request-intake", "receive", { direction: "up" });
      received = size;
      counter("application-received", "first", received, {}, "up");
      if (empty) counter("application-received", "terminal", received, { totalBytes: received }, "up");
    },
    receive(size, done) {
      received += size;
      if (powerOfTwo(++arrivals) || done) counter("application-received", done ? "terminal" : "sample",
        received, done ? { totalBytes: received } : {}, "up");
    },
    beginWait() {
      // Preserve measured cumulative counters and sampled intervals, not a
      // per-chunk trace of the library's queue.
      if (!powerOfTwo(++drainWaits)) return undefined;
      const startedAt = observation.now();
      const op = crypto.randomUUID();
      observation.mark("Drain", op, "backpressure", "block", { direction: "down", startedAt, reason: "library-backpressure" });
      return () => observation.mark("Drain", op, "low-water", "release", {
        direction: "down", startedAt, endedAt: observation.now(), reason: "low-water"
      });
    },
    startBody() {
      haveBody = true;
      counter("body-read", "first", bodyBytes);
    },
    read(value, done, startedAt) {
      const endedAt = observation.now();
      if (value !== undefined) bodyBytes += value.length;
      if (powerOfTwo(++reads) || done) {
        observation.operation("Drain", "reader-wait", { direction: "down" })("end",
          { startedAt, endedAt, outcome: "success", ...(value === undefined ? {} : { sizeBytes: value.length }) });
        counter("body-read", done ? "last" : "sample", bodyBytes, done ? { totalBytes: bodyBytes } : {});
      }
    },
    sendControl(envelope, status, backlog, send) {
      // The CloudEvent answers the body request but has its own encoded
      // message ID and byte epoch. It is carried on the same native lane.
      const control = crypto.randomUUID();
      const size = Buffer.byteLength(envelope.text);
      const fields = { direction: "down", op: control, traffic: "control", wire: envelope.id };
      const attempted = crypto.randomUUID();
      const admitted = crypto.randomUUID();
      const write = (layer, counter, mark, bytes, details) =>
        observation.write("delivery-counter", { ...fields, layer, counter, mark, bytes, ...details });
      write("application-attempted", attempted, "first", 0);
      write("application-admitted", admitted, "first", 0);
      const header = { frameKind: "header", sizeBytes: size };
      mark("native-send", "dispatch", header);
      let result;
      try {
        result = send();
        return result;
      } finally {
        const backlogBytes = backlog();
        const extra = Number.isSafeInteger(backlogBytes) && backlogBytes >= 0 ? { backlogBytes } : {};
        write("application-attempted", attempted, "last", size, extra);
        write("application-admitted", admitted, "last", result === true ? size : 0,
          result === true ? extra : { ...extra, reason: "unobserved" });
        if (result === true) mark("native-send", "observe", { ...header, status });
        else mark("native-ambiguous", "observe", { sizeBytes: size, reason: "unobserved" });
      }
    },
    send(size, backlog, send, done) {
      if (frame++ === 0) application("first");
      attempted += size;
      const sampled = powerOfTwo(frame) || done;
      const body = { frameKind: "body", sizeBytes: size };
      if (sampled) {
        // The matching attempted prefix belongs to the dispatch. A receipt
        // can bracket this edge, not a later native return.
        counter("application-attempted", "sample", attempted);
        if (done) mark("done-marker", "dispatch");
        else mark("native-send", "dispatch", body);
      }
      const accountReturn = () => {
        const backlogBytes = backlog();
        counter("application-admitted", "sample", admitted, {
          ...(Number.isSafeInteger(backlogBytes) && backlogBytes >= 0 ? { backlogBytes } : {}),
          ...(admissionUnknown ? { reason: "unobserved" } : {})
        });
      };
      let result;
      try {
        result = send();
      } catch (error) {
        admissionUnknown = true;
        if (sampled) accountReturn();
        mark("native-ambiguous", "discard", { ...deliveryOutcome("failed", "transport-lost"), sizeBytes: size });
        throw error;
      }
      if (result === true) admitted += size;
      else admissionUnknown = true;
      if (sampled) {
        accountReturn();
        if (result !== true) mark("native-ambiguous", "observe", { sizeBytes: size, reason: "unobserved" });
        else if (!done) mark("native-send", "observe", body);
      }
      if (done) {
        mark("done-marker", result === true ? "end" : "discard", result === true ?
          { outcome: "success" } : deliveryOutcome("failed", "unobserved"));
        finished = true;
      }
      return result;
    },
    end(aborted) {
      if (aborted) {
        if (haveBody) counter("body-read", "terminal", bodyBytes, { reason: "aborted" });
        mark("transfer-cancelled", "discard", deliveryOutcome("cancelled", "aborted"));
      }
      if (!finished && !aborted) mark("done-marker", "discard", deliveryOutcome("failed", "missing-bound"));
      if (frame !== 0) application("terminal");
    }
  };
}
