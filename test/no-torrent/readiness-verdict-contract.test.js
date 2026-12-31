import assert from "node:assert/strict";
import { test } from "node:test";
import { validateActualTrace } from "../../contract/actual-trace.js";

const evaluated = { version: 2, producer: "browser", incarnation: "page-a", page: "page-a",
  action: "frame-a", revision: 1, seekId: null, request: "request-a", sequence: 2, at: 100,
  event: "readiness-observation", phase: "evaluated", ready: false };

test("readiness evaluation accepts an optional bounded opaque page verdict only at evaluation", () => {
  for (const verdict of ["fatal", "late-veto", "a".repeat(128)]) {
    assert.equal(validateActualTrace({ ...evaluated, verdict }), null, verdict);
  }
  assert.equal(validateActualTrace(evaluated), null, "older observations may omit a verdict");
  for (const verdict of ["", "a".repeat(129), "https://private.example/path", "/media/private.mp4", "two words", 1, null, { value: "fatal" }]) {
    assert.ok(validateActualTrace({ ...evaluated, verdict })?.reason, JSON.stringify(verdict));
  }
  for (const phase of ["requested", "received", "scheduled", "woken", "released", "ended"]) {
    const otherPhase = { ...evaluated, phase };
    assert.equal(validateActualTrace(otherPhase), null, phase);
    assert.ok(validateActualTrace({ ...otherPhase, verdict: "fatal" })?.reason, phase);
  }
});
