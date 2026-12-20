// A seam for a check that needs the input the proxy hands to the start forecast (torrent-tv/meta#539). `predictPlaybackReadiness` is
// reached through a literal inside the manager's wiring, so a composed manager cannot be asked for it; this hook, registered by a
// check BEFORE it imports the manager, rewrites the one export of `services/viewer/playback-readiness.js` so that every call goes
// through `globalThis.__predictSeen(predict, input)` when a check has set that function, and straight to the real forecast when not.
// Only the text of that one module changes in the check's own process; no file of the proxy is touched.
const { registerHooks } = require("node:module");

const MARK = "export function predictPlaybackReadiness(input = {}) {";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/services/viewer/playback-readiness.js")) return loaded;
    const source = String(loaded.source);
    if (!source.includes(MARK)) throw new Error("predict-recorder: the forecast's export is not where this seam expects it");
    return { ...loaded, source: source.replace(MARK,
      `export function predictPlaybackReadiness(input = {}) {
  return globalThis.__predictSeen ? globalThis.__predictSeen(realPredictPlaybackReadiness, input) : realPredictPlaybackReadiness(input);
}
function realPredictPlaybackReadiness(input = {}) {`) };
  }
});
