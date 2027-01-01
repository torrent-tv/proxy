import { subtractBounds } from "./forecast-prediction-attribution.js";
import {
  actionKey, admittedContext, admittedOpening, compareKeys, compatibleFields, keyOf, ownerKey, recordKey, sameFields
} from "./forecast-prediction-index.js";
import { predictionMark } from "./forecast-prediction-record.js";

const noFrame = new Set(["cancelled", "failed", "timeout", "no-frame", "superseded"]);
const scopeFields = ["consumer", "seekId"];
const openingFields = ["generation", "attempt"];
// Neither sentinel is an admitted identifier. A null seek remains a known
// value, distinct from an absent seek.
const any = "*";
const omitted = "";
const coordinate = value => value === undefined ? omitted : value;
const scopeKey = scope => keyOf(scopeFields.map(field => scope[field] === undefined ? any : scope[field]));

function foldScope(table, scope, create, add) {
  const consumer = coordinate(scope.consumer);
  const seek = coordinate(scope.seekId);
  for (const key of [[consumer, seek], [any, seek], [consumer, any], [any, any]]) {
    const id = keyOf(key);
    let entry = table.get(id);
    if (!entry) table.set(id, entry = create());
    add(entry);
  }
}

function compatibleGroups(table, scope) {
  const groups = [];
  const keys = field => scope[field] === undefined ? [any] : [scope[field], omitted];
  for (const consumer of keys("consumer")) for (const seek of keys("seekId")) {
    const group = table.get(keyOf([consumer, seek]));
    if (group) groups.push(group);
  }
  return groups;
}

function earliest(map, value, sequence) {
  map.set(value, Math.min(map.get(value) ?? Infinity, sequence));
}

const firstTwo = map => [...map].sort((a, b) => a[1] - b[1]).slice(0, 2);
const before = (entries, sequence) => entries?.filter(entry => entry[1] < sequence) ?? [];

/** Index each typed request and opening witness once, on its own action.
 * A witness does not contain a seek: only its own admitted request supplies it. */
function frameCustody(index, owner, action) {
  return index.memo("frame-custody", [...owner, ...action], () => {
    const requests = index.get("action-request", ...owner, ...action);
    const witnesses = index.get("action-opening", ...owner, ...action);
    const claims = new Map();
    const openings = new Map();
    for (const row of requests.rows) {
      if (!admittedContext(index, owner, row, row.sequence)) continue;
      const scope = keyOf([row.consumer, row.seekId]);
      foldScope(claims, row, () => new Map(), group => earliest(group, scope, row.sequence));
    }
    for (const row of witnesses.rows) {
      if (!["send", "adopt"].includes(row.phase) || row.reason !== undefined) continue;
      const request = index.get("request-scope", ...owner, row.request).rows[0];
      if (!request || !sameFields(request, row.scope, ["page", "action", "revision", "consumer"]) ||
          !admittedContext(index, owner, request, row.sequence) ||
          !admittedOpening(index, owner, { ...row.scope, request: row.request, attempt: row.attempt }, row.sequence)) continue;
      foldScope(openings, request, () => ({ generation: new Map(), attempt: new Map() }), group => {
        earliest(group.generation, row.scope.generation, row.sequence);
        earliest(group.attempt, row.attempt, row.sequence);
      });
    }
    for (const [key, values] of claims) claims.set(key, firstTwo(values));
    for (const group of openings.values()) {
      for (const field of openingFields) group[field] = firstTwo(group[field]);
    }
    return { claims, openings, disputed: requests.disputed || witnesses.disputed };
  });
}

function scopedClaim(custody, scope, sequence) {
  const entries = before(custody.claims.get(scopeKey(scope)), sequence);
  if (!entries.length) return null;
  if (entries.length > 1) return false;
  const [consumer, seekId] = JSON.parse(entries[0][0]);
  return { consumer, seekId };
}

function frameScope(index, header, record) {
  const { scope } = header;
  if (!compatibleFields(scope, record, scopeFields)) return false;
  const custody = frameCustody(index, ownerKey(header), actionKey(scope));
  const selectedClaim = scopedClaim(custody, scope, record.sequence);
  const scopeMissing = scopeFields.some(field => scope[field] === undefined);
  const observationMissing = scopeFields.some(field => record[field] === undefined && scope[field] !== undefined);
  const openingRequired = openingFields.some(field => scope[field] !== undefined);
  if (scopeMissing && (selectedClaim === false || custody.disputed ||
      selectedClaim && !compatibleFields(selectedClaim, record, scopeFields))) return false;
  if (observationMissing) {
    // The observation's missing dimension cannot be filled merely by
    // choosing the cut's own scope among several native requests.
    const actualClaim = scopedClaim(custody, record, record.sequence);
    if (!actualClaim || custody.disputed || !compatibleFields(actualClaim, scope, scopeFields)) return false;
  }
  const exact = {
    consumer: scope.consumer ?? selectedClaim?.consumer ?? record.consumer,
    seekId: scope.seekId !== undefined ? scope.seekId :
      selectedClaim ? selectedClaim.seekId : record.seekId
  };
  const opening = custody.openings.get(scopeKey(exact));
  for (const field of openingFields) {
    const values = before(opening?.[field], record.sequence);
    if (values.length > 1 || scope[field] !== undefined &&
        (custody.disputed || values.length !== 1 || values[0][0] !== scope[field])) return false;
  }
  return !openingRequired || Boolean(opening);
}

function rememberValue(values, value) {
  if (value !== undefined && values.size < 2) values.add(value);
}

function emptyEvidence() {
  return { count: 0, confirmation: null, dispositions: new Map(), consumers: new Set(), seeks: new Set() };
}

/** A compatible scope query reads at most four aggregates. Keep distinct
 * outcome kinds and first/last rows by presence of scope fields, not every
 * observation for every calculation. At a fixed scope, admission and a
 * competing typed claim have monotonic sequence boundaries. */
function observeFrame(group, row) {
  rememberValue(group.consumers, row.consumer);
  rememberValue(group.seeks, row.seekId);
  if (row.phase === "confirmed") {
    group.count = Math.min(2, group.count + 1);
    group.confirmation = row;
    return;
  }
  const outcome = row.outcome ?? row.reason;
  const key = keyOf([outcome, row.consumer !== undefined, row.seekId !== undefined]);
  let endpoints = group.dispositions.get(key);
  if (!endpoints) group.dispositions.set(key, endpoints = { outcome, first: row, last: row });
  if (row.sequence < endpoints.first.sequence) endpoints.first = row;
  if (row.sequence > endpoints.last.sequence) endpoints.last = row;
}

function frameLifecycle(index, header) {
  const owner = ownerKey(header);
  const scope = header.scope;
  const action = actionKey(scope);
  const life = index.memo("frame-lifecycle", [...owner, ...action], () => {
    const last = index.get("action", ...owner, ...action);
    const observations = index.get("frame-observation", ...owner, ...action);
    if (last.disputed || observations.disputed) return null;
    const terminals = last.rows.filter(row => row.phase === "end");
    if (terminals.length > 1) return null;
    const groups = new Map();
    for (const row of observations.rows) {
      if (row.phase === "confirmed" || row.phase === "disposition" && noFrame.has(row.outcome ?? row.reason)) {
        foldScope(groups, row, emptyEvidence, group => observeFrame(group, row));
      }
    }
    return { terminal: terminals[0], groups };
  });
  if (!life) return null;
  const groups = compatibleGroups(life.groups, scope);
  let count = 0;
  let confirmation;
  const consumers = new Set();
  const seeks = new Set();
  const dispositions = new Set();
  for (const group of groups) {
    count += group.count;
    if (count > 1) return null;
    if (group.confirmation) confirmation = group.confirmation;
    for (const consumer of group.consumers) rememberValue(consumers, consumer);
    for (const seek of group.seeks) rememberValue(seeks, seek);
    for (const { outcome, first, last } of group.dispositions.values()) {
      if (!frameScope(index, header, first) || first !== last && !frameScope(index, header, last)) return null;
      dispositions.add(outcome);
    }
  }
  if (scope.consumer === undefined && consumers.size > 1 || scope.seekId === undefined && seeks.size > 1) return null;
  const terminal = life.terminal;
  if (terminal && compatibleFields(scope, terminal, scopeFields) && !frameScope(index, header, terminal)) return null;
  return { terminal, confirmation, dispositions };
}

export function browserOutcome(index, header, diagnose) {
  const owner = ownerKey(header);
  const scope = header.scope;
  const life = frameLifecycle(index, header);
  const absent = { frame: null, disposition: "censored", actual: null };
  if (!life) {
    diagnose("ambiguous-identity");
    return absent;
  }
  const { terminal, confirmation, dispositions } = life;
  const explicit = terminal?.outcome;
  if (!confirmation && (noFrame.has(explicit) && (!dispositions.size || dispositions.size === 1 && dispositions.has(explicit)) ||
      dispositions.size === 1 && explicit === undefined)) {
    return { ...absent, disposition: explicit ?? dispositions.values().next().value };
  }
  if (dispositions.size > 0 || confirmation && noFrame.has(explicit)) {
    diagnose("ambiguous-identity");
    return absent;
  }
  if (!confirmation) {
    if (explicit === "success") diagnose("missing-actual", recordKey(terminal));
    return absent;
  }
  if (!frameScope(index, header, confirmation) || confirmation.outcome !== undefined && confirmation.outcome !== "success") {
    diagnose("scope-mismatch", recordKey(confirmation));
    return absent;
  }
  const { frameAt, confirmedAt } = confirmation;
  if (!predictionMark(frameAt) || !predictionMark(confirmedAt) || header.captureAt >= frameAt) {
    diagnose("post-outcome-cut", recordKey(confirmation));
    return absent;
  }
  if (index.changedEpoch(owner, header.sequence, confirmation.sequence) || index.interrupted(owner, header.sequence, confirmation.sequence, false)) {
    diagnose("clock-discontinuity", recordKey(confirmation));
    return absent;
  }
  const { earliestAt, latestAt, pointAt } = header.endpoint;
  const bounds = pointAt !== undefined ? [pointAt, pointAt] : earliestAt !== undefined ? [earliestAt, latestAt] : null;
  const frame = { record: recordKey(confirmation), frameAt, confirmedAt, elapsedMs: frameAt - header.actionOriginAt,
    errorMs: bounds ? subtractBounds([frameAt, frameAt], bounds) : null };
  // Several cuts can refer to this one native confirmed observation. The
  // sequence distinguishes independently admitted scoped frames even when
  // they use one common action name/revision.
  return { frame, disposition: "completed", actual: { key: ["frame", ...owner, scope.action, scope.revision, confirmation.sequence],
    outcome: "success", records: [frame.record] } };
}

export function browserDisplay(index, header, diagnose) {
  const owner = ownerKey(header);
  const rows = index.get("display", ...owner, ...actionKey(header.scope), header.forecastRevision);
  if (rows.disputed) diagnose("ambiguous-identity");
  const groups = new Map();
  for (const row of rows.rows) {
    if (row.overlaySequence === undefined || !compatibleFields(header.scope, row, scopeFields)) {
      diagnose(row.overlaySequence === undefined ? "missing-identity" : "scope-mismatch", recordKey(row));
      continue;
    }
    const key = [header.incarnation, ...actionKey(header.scope), header.forecastRevision, row.overlaySequence];
    const token = keyOf(key);
    let group = groups.get(token);
    if (!group) groups.set(token, group = { key, records: [] });
    group.records.push(row);
    if (row.phase === "rendered" && row.deadline !== header.endpoint.pointAt) diagnose("scope-mismatch", recordKey(row));
  }
  return [...groups.values()].sort((a, b) => compareKeys(a.key, b.key)).map(group => {
    group.records.sort((a, b) => a.sequence - b.sequence);
    return group;
  });
}
