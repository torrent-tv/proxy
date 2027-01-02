import { Selections } from "webtorrent/lib/selections.js";

import { DemandRegister } from "../../../services/torrent/demand/DemandRegister.js";
import { SwarmSelection } from "../../../services/torrent/download/SwarmSelection.js";
import { deadlineOfMapZone, levelOfMapZone, priorityOfMapZone } from "../../../services/torrent/map-zones.js";

/**
 * The order in which the swarm is told to fetch the zones of a published map of one file: the real `SwarmSelection` over the
 * real `DemandRegister`, asked for its first class again each time every piece of the last one has arrived.
 *
 * @param {Array<object>} zones - The zones of the map, each stated as the torrent thread states it.
 * @param {number} pieceLength
 * @returns {(range: [number, number]) => number} The first class, counted from 0, by which all of a byte range has arrived.
 */
export function fetchRounds(zones, pieceLength) {
  const register = new DemandRegister();
  zones.forEach((zone, at) => register.state({ claimant: `map:${at}`, fileIndex: 0, byteStart: zone.byteStart, byteEnd: zone.byteEnd,
    urgency: levelOfMapZone(zone), priority: priorityOfMapZone(zone), deadlineAt: deadlineOfMapZone(zone) }));
  const arrived = new Set();
  const selections = new Selections();
  /* test-double: {"collaborator":"the WebTorrent torrent that SwarmSelection instructs","reason":"unsafe-external","evidence":"a real torrent never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"the library's own interval list holds what is selected, and a piece is present once it has arrived"} */
  const torrent = {
    pieceLength, files: [{ offset: 0, length: zones.reduce((end, zone) => Math.max(end, zone.byteEnd + 1), 0) }], _selections: selections,
    bitfield: { get: piece => arrived.has(piece) },
    select: (from, to, priority) => selections.insert({ from, to, priority, offset: 0, isStreamSelection: false }),
    deselect: (from, to) => selections.remove({ from, to, isStreamSelection: false })
  };
  const selection = new SwarmSelection({ torrent, register, findStore: () => null });
  const roundOf = new Map();
  for (let round = 0; ; round++) {
    selection.reconcile();
    const first = selection.statedRanges().filter(range => range.priority === 1);
    if (first.length === 0) break;
    for (const { from, to } of first) {
      // A selection spans pieces that came with an earlier class; those keep it.
      for (let piece = from; piece <= to; piece++) {
        if (!arrived.has(piece)) { arrived.add(piece); roundOf.set(piece, round); }
      }
    }
  }
  return ([start, end]) => {
    let last = 0;
    for (let piece = Math.floor(start / pieceLength); piece <= Math.floor(end / pieceLength); piece++) {
      last = Math.max(last, roundOf.get(piece) ?? Number.POSITIVE_INFINITY);
    }
    return last;
  };
}
