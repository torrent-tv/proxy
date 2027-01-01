/**
 * @file The input the proxy hands to the start forecast, captured at the `predict` boundary of a real viewer's scene
 * (torrent-tv/meta#539), with a recorder of the leaves `predict` reads.
 *
 * `predict-recorder.cjs` is registered before the scene (and with it `playback-readiness.js`) is loaded, so this
 * module imports the scene dynamically. A check that imports this module must not import, by a static import, a
 * module that loads `playback-readiness.js` first.
 */

import "./predict-recorder.cjs";

const { waitingViewerScene } = await import("./forecast-state-scene.js");

/** A deep copy of an input: plain objects, arrays and maps are copied; functions and class instances are shared. */
export function copyOf(value) {
  if (value instanceof Map) return new Map([...value].map(([key, inner]) => [key, copyOf(inner)]));
  if (Array.isArray(value)) return value.map(copyOf);
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, copyOf(inner)]));
  }
  return value;
}

/**
 * The leaves of an input as `{ path, notation, value }`: `path` the steps from the root, `notation` the same path as the
 * design writes it (`requestDemand.report.open[].attempt`: `[]` for an array index). A map, a function and a class
 * instance are one leaf each.
 */
export function leavesOf(value, path = [], notation = "") {
  const leaves = [];
  const walk = (inner, steps, text) => {
    if (Array.isArray(inner)) {
      inner.forEach((item, index) => walk(item, [...steps, index], `${text}[]`));
    } else if (inner !== null && typeof inner === "object" && Object.getPrototypeOf(inner) === Object.prototype) {
      for (const [key, item] of Object.entries(inner)) walk(item, [...steps, key], text === "" ? key : `${text}.${key}`);
    } else {
      leaves.push({ path: steps, notation: text, value: inner });
    }
  };
  walk(value, path, notation);
  return leaves;
}

/** Another copy of `input` with the leaf at `path` changed to a value that differs and keeps its kind. */
export function changedAt(input, path) {
  const next = copyOf(input);
  let holder = next;
  for (const step of path.slice(0, -1)) holder = holder[step];
  const last = path.at(-1);
  const value = holder[last];
  holder[last] = typeof value === "number" ? value + 1_000 : typeof value === "boolean" ? !value
    : typeof value === "string" ? `${value}-changed` : 1_000;
  return next;
}

/**
 * `input` with its plain objects and arrays wrapped so that each property read is added to `reads`, as the leaf notation
 * of `leavesOf` (`requestDemand.report.open[].attempt`). Maps and class instances are not wrapped.
 */
export function recording(input, reads) {
  const plain = value => Array.isArray(value) || (value !== null && typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype);
  const wrap = (value, notation) => {
    if (!plain(value)) return value;
    return new Proxy(value, {
      get(target, key, receiver) {
        const inner = Reflect.get(target, key, receiver);
        if (typeof key === "symbol") return inner;
        const index = Array.isArray(target) && /^\d+$/.test(key);
        const next = index ? `${notation}[]` : notation === "" ? key : `${notation}.${key}`;
        if (!index || typeof inner !== "function") reads.add(next);
        return wrap(inner, next);
      }
    });
  };
  return wrap(input, "");
}

/**
 * A waiting viewer's scene whose every forecast call is captured. `calls` holds each input `predict` was called with,
 * in order; `predict(input)` calls the real forecast on a copy.
 */
export function capturedScene(t, facts) {
  const calls = [];
  let real = null;
  globalThis.__predictSeen = (forecast, input, observation) => { real = forecast; calls.push(input); return forecast(input, observation); };
  t.after(() => { delete globalThis.__predictSeen; });
  const scene = waitingViewerScene(t, facts);
  return { scene, calls, predict: input => real(input) };
}
