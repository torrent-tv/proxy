import { forecastOpeningWork } from "./playback-readiness.js";

/** An owner-edge observation, independent of the progress response. It is not
 * a full opening forecast: uncovered atoms remain unknown. */
export function observeOpeningWork(records, edge, emit) {
  emit({ ...edge, startupWork: forecastOpeningWork(records),
    openingWorkObservations: records.map(({ id, actionId, operationId, observation }) => ({ id, actionId, operationId, ...observation })) });
}
