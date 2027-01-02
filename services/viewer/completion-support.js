/**
 * @file The support of the first required fragments' completion, enumerated
 * over joint windows of service observations (torrent-tv/meta#263).
 *
 * The forecast names the services the completion of the first required
 * fragments rests on: the page's processing of what its queue holds up to the
 * last of them, the link's delivery before the latest of those fragments enters
 * the page, and every other service that begins before the link's last choice up
 * to the last of them (a planned arrival begins when it is first asked for). A
 * page report is a cut
 * of both histories: what finished on the page before it was sent and what
 * finished on the proxy before it was received lie on one side, so the two
 * clocks are never compared. A joint window is the shortest run of intervals
 * between cuts in which every one of those services finished an observation,
 * and windows share no interval. Each window is one scenario of equal
 * probability: the same forecast on the same input with that window's rates,
 * stopped after the first required fragments, the rates read by the owners' own
 * summaries. No distribution family is chosen, rates
 * of different windows are never combined and no completed wait is an input.
 *
 * A service with no observation that shares a window with the others is named
 * and gives no number. Pure: the forecast's input and the owners' observations
 * in, the support out; no clock and no log.
 */

import { usedFragmentsOf } from "./browser-processing.js";
import { completionPointUnderRelativeLoss, forecastRate, rateSummaryOf } from "./playback-readiness.js";
import { sourceService } from "./ViewerPlaybackState.js";

const EVENT = "first-required-fragments-processed";

/**
 * @typedef {object} Cut - One page report.
 * @property {number} clockEpoch - The page clock's.
 * @property {number} sentAt - On the page's clock, in milliseconds.
 * @property {number} receivedAt - On the proxy's clock, in milliseconds.
 */

/** @typedef {{ clockEpoch: number, sentFrom: number, sentTo: number, receivedFrom: number, receivedTo: number }} Window */

/** Whether an observation finished in the interval `(from, to]` of its clock. */
function finishedIn(window, clock, finishedAt) {
  return clock === "page" ? finishedAt > window.sentFrom && finishedAt <= window.sentTo
    : finishedAt > window.receivedFrom && finishedAt <= window.receivedTo;
}

/** The stretch between two cuts. */
function between(from, to) {
  return { clockEpoch: to.clockEpoch, sentFrom: from.sentAt, sentTo: to.sentAt, receivedFrom: from.receivedAt,
    receivedTo: to.receivedAt };
}

/**
 * The joint windows of some services, taken from the newest cut backwards.
 *
 * @param {Cut[]} cuts - Oldest first.
 * @param {Array<{ clock: "page" | "proxy", finishedAt: number[] }>} services
 * @returns {Window[]}
 */
export function jointWindowsOf(cuts, services) {
  const windows = [];
  let to = cuts.length - 1;
  for (let from = to - 1; from >= 0; from -= 1) {
    if (cuts[from].clockEpoch !== cuts[to].clockEpoch) {
      to = from;
      continue;
    }
    const window = between(cuts[from], cuts[to]);
    if (services.every(({ clock, finishedAt }) => finishedAt.some(at => finishedIn(window, clock, at)))) {
      windows.push(window);
      to = from;
    }
  }
  return windows;
}

/**
 * The answer a support gives: its point under relative loss and, from the
 * support alone, its uncertainty.
 *
 * @param {Array<{ window: object | null, completionSeconds: number, probability: number }>} support
 * @returns {object}
 */
export function completionOf(support) {
  const point = completionPointUnderRelativeLoss(support);
  const seconds = support.map(entry => entry.completionSeconds);
  // Undefined at a point of 0, and one observation shows no spread.
  const expectedRelativeError = point.pointSeconds > 0 && support.length > 1
    ? support.reduce((sum, { completionSeconds, probability }) =>
      sum + probability * Math.abs(point.pointSeconds - completionSeconds) / completionSeconds, 0)
    : null;
  return { event: EVENT, ...point,
    uncertainty: { leastSeconds: Math.min(...seconds), mostSeconds: Math.max(...seconds), expectedRelativeError },
    support, unsupported: [] };
}

/** The answer with no number: the services that have no support. */
function unsupportedAnswer(unsupported) {
  return { event: EVENT, pointSeconds: null, immediateProbability: null, supportCount: 0, uncertainty: null,
    support: [], unsupported };
}

/** Why a forecast gives no completion: its own reason and the term it named. */
function refusalOf(forecast) {
  const named = ["unavailableRun", "unavailableResource", "unavailableSource", "unavailableDemand"]
    .filter(field => forecast[field] !== undefined);
  return { reason: forecast.reason, ...Object.fromEntries(named.map(field => [field, forecast[field]])) };
}

/**
 * What the owners hold that can match a service: when each observation
 * finished, on which clock, and the observation.
 *
 * @param {object} input
 * @param {object} observations
 * @returns {{ link: object, encoding: Map<string, object>, processing: Map<string, object>,
 *   download: Map<string, object> }} The link's are its finished media transfers, `transfers`, or while there is none
 *   its samples.
 */
function heldOf(input, observations) {
  // A link reading of an earlier page clock is of another page; the transfers kept are of the current one alone.
  const epoch = observations.cuts.at(-1)?.clockEpoch;
  const transfers = (input.linkTransfers ?? []).filter(transfer => !transfer.open);
  const link = { clock: "page", transfers, samples: transfers.length > 0
    ? transfers.map(reading => ({ finishedAt: reading.endedAt, reading }))
    : observations.link
      .filter(reading => reading.capture && (epoch === undefined || reading.capture.clockEpoch === epoch))
      .map(reading => ({ finishedAt: reading.capture.completedAt, reading })) };
  const encoding = new Map([...observations.tracks].map(([track, readings]) =>
    [track, { clock: "proxy", samples: readings.map(reading => ({ finishedAt: reading.at, reading })) }]));
  const download = new Map([...observations.sources].map(([source, { delivered, free }]) =>
    [source, { clock: "proxy", samples: [...delivered, ...free].map(reading => ({ finishedAt: reading.at, reading })) }]));
  // The fragments the page's processing is measured from, a fragment loaded twice left out of every window.
  const processing = new Map(input.tracks.map((track, index) => [track.id ?? index, { clock: "page",
    samples: usedFragmentsOf(track.fragmentService, track.browserAppends).map(({ sample }) =>
      ({ finishedAt: track.fragmentService.snapshotAt - sample.eventAgesMs.bufferingEnd, reading: sample })) }]));
  return { link, encoding, processing, download };
}

/** The observations that match a service, or null where no owner keeps a sample of it. */
function matchingOf(service, held) {
  // A price, where no reading of the track covers the interval.
  if (service.term !== undefined) return null;
  switch (service.service) {
    case "delivery": return held.link;
    case "encoding": return held.encoding.get(service.track) ?? null;
    case "page-processing": return held.processing.get(service.track) ?? null;
    case "download": return held.download.get(service.source) ?? null;
    // A run's opening, an input copy and a planned arrival.
    default: return null;
  }
}

/** The services with no observation in `window`, each with why. */
function unsupportedIn(services, held, window) {
  return services.flatMap(service => {
    if (service.reason !== undefined) return [{ ...service }];
    const matching = matchingOf(service, held);
    if (!matching || matching.samples.length === 0) return [{ ...service, reason: "no-matching-sample" }];
    if (window && matching.samples.some(({ finishedAt }) => finishedIn(window, matching.clock, finishedAt))) return [];
    return [{ ...service, reason: "no-shared-window" }];
  });
}

/**
 * The forecast's input with the rates of one window's observations. An encoder,
 * download or link rate with no observation in the window keeps the input's
 * value: a scenario that rests on it is refused. The link is priced from the
 * window's media transfers, or every finished one when the window has none, an
 * open one never; while none is finished, from the window's link samples. A track's page samples are the
 * window's alone, none when it has none there: the page's rate is one over every
 * track, so a sample of another time would change the rate of the others. The
 * forecast stops after the first required fragments, which is all a scenario is
 * read for.
 */
function scenarioOf(input, observations, held, window) {
  const within = matching => matching?.samples
    .filter(({ finishedAt }) => finishedIn(window, matching.clock, finishedAt)).map(({ reading }) => reading) ?? [];
  const summaryWithin = readings => rateSummaryOf((readings ?? []).filter(reading => finishedIn(window, "proxy", reading.at)));
  const link = within(held.link);
  const { transfers } = held.link;
  return { ...input,
    stopAfter: "first-required-fragments",
    ...(transfers.length > 0 ? {} : { linkReadings: rateSummaryOf(link) ?? input.linkReadings }),
    ...(input.linkTransfers ? { linkTransfers: transfers.length > 0 && link.length > 0 ? link : transfers } : {}),
    sources: input.sources.map(source => {
      const own = observations.sources.get(source.serviceKey ?? source.id);
      const summary = sourceService(summaryWithin(own?.free), summaryWithin(own?.delivered),
        rates => forecastRate(rates, input.now, 0, "time"));
      return summary ? { ...source, downloadRateReadings: summary, tailRateReadings: summary } : source;
    }),
    tracks: input.tracks.map((track, index) => {
      const id = track.id ?? index;
      const readings = rateSummaryOf(within(held.encoding.get(id)));
      return { ...track, ...(readings ? { readings } : {}),
        ...(track.fragmentService ? { fragmentService: { ...track.fragmentService,
          media: { ...track.fragmentService.media, samples: within(held.processing.get(id)) } } } : {}) };
    })
  };
}

/**
 * The support of the completion `predicted` states, one scenario per joint
 * window of the services it rests on.
 *
 * @param {object} params
 * @param {object} params.input - What `predicted` was made from.
 * @param {object} params.predicted - The fresh `predict(input)`.
 * @param {{ cuts: Cut[], tracks: Map<string, object[]>, sources: Map<string, { delivered: object[], free: object[] }>,
 *   link: object[] }} params.observations - Each track's encoder readings, each download service's readings and the
 *   link's, as their owners hold them.
 * @param {(input: object) => object} params.predict - The forecast, run on each scenario.
 * @param {() => Promise<unknown>} params.turn - A turn of the event loop, awaited before each scenario.
 * @param {(windows: number) => boolean} [params.due] - Asked once, before the first scenario's turn, with the number
 *   of joint windows: whether the scenarios are to run. Not asked where none is needed.
 * @param {() => boolean} [params.current] - Asked after each turn: whether the support is still wanted.
 * @returns {Promise<object | null>} Null when the scenarios are not to run or it is no longer wanted.
 */
export async function completionSupportOf({ input, predicted, observations, predict, turn, due = () => true,
  current = () => true }) {
  const services = predicted.firstRequiredServices;
  const held = () => completionOf([{ window: null, completionSeconds: 0, probability: 1 }]);
  // Both mean the fragments are held, whatever the services do.
  if (predicted.reason === "client-buffer-covers-end") return held();
  if (!services) return unsupportedAnswer([refusalOf(predicted)]);
  if (services.length === 0 && predicted.firstRequiredSegmentsSeconds === 0) return held();
  const owned = heldOf(input, observations);
  const { cuts } = observations;
  const kept = cuts.length > 1 ? between(cuts[0], cuts.at(-1)) : null;
  const without = unsupportedIn(services, owned, kept);
  if (without.length > 0) return unsupportedAnswer(without);
  if (!Number.isFinite(predicted.firstRequiredSegmentsSeconds)) return unsupportedAnswer([refusalOf(predicted)]);
  const windows = jointWindowsOf(cuts, services.map(service => {
    const { clock, samples } = matchingOf(service, owned);
    return { clock, finishedAt: samples.map(({ finishedAt }) => finishedAt) };
  }));
  if (!due(windows.length)) return null;
  const support = [];
  for (const window of windows) {
    await turn();
    if (!current()) return null;
    const scenario = predict(scenarioOf(input, observations, owned, window));
    const { clockEpoch, sentFrom, sentTo } = window;
    const named = { clockEpoch, sentFrom, sentTo };
    // A scenario left out would take its outcome out of the distribution: one without support leaves none.
    const missing = unsupportedIn(scenario.firstRequiredServices ?? [], owned, window);
    if (missing.length === 0 && !Number.isFinite(scenario.firstRequiredSegmentsSeconds)) missing.push(refusalOf(scenario));
    if (missing.length > 0) return unsupportedAnswer(missing.map(entry => ({ ...entry, window: named })));
    support.push({ window: named, completionSeconds: scenario.firstRequiredSegmentsSeconds,
      probability: 1 / windows.length });
  }
  return completionOf(support);
}
