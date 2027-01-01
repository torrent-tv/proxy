// A seam for a check that needs the input the proxy hands to the start forecast (torrent-tv/meta#539). `forecastPlaybackContinuity` is
// reached through a literal inside the manager's wiring, so a composed manager cannot be asked for it; this hook, registered by a
// check BEFORE it imports the manager, rewrites the one export of `services/viewer/playback-readiness.js` so that every call goes
// through `globalThis.__predictSeen(predict, input, observation)` when set, and straight to the real forecast when not.
// The earlier one-argument export has no observation.
// Only the text of that one module changes in the check's own process; no file of the proxy is touched.
const { registerHooks } = require("node:module");

const PARAMETERS = ["input", "input, observation"];
const declaration = parameters => `export function forecastPlaybackContinuity(${parameters}) {`;

/* test-double: {"collaborator":"forecastPlaybackContinuity, the ViewerRequests predictor","reason":"unreachable-fault","evidence":"wireOutputs constructs ViewerRequests with a private host literal whose predict is the imported forecast; neither its options nor its returned parts expose that port. Valid input has no control to fail just one post-kept-check prediction or selected support scenario.","preserves":"The real composed manager and forecast, with every input and optional observation forwarded unchanged on non-substituted calls."} */
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/services/viewer/playback-readiness.js")) return loaded;
    const source = String(loaded.source);
    const parameters = PARAMETERS.find(parameters => source.includes(declaration(parameters)));
    if (!parameters) throw new Error("predict-recorder: the forecast's export is not where this seam expects it");
    return { ...loaded, source: source.replace(declaration(parameters),
      `${declaration(parameters)}
  return globalThis.__predictSeen
    ? globalThis.__predictSeen(realForecastPlaybackContinuity, ${parameters})
    : realForecastPlaybackContinuity(${parameters});
}
function realForecastPlaybackContinuity(${parameters}) {`) };
  }
});
