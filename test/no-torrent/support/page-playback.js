/**
 * @file A page that plays a film over one link (torrent-tv/meta#263): what it asks for and when, and how long its
 * picture stops. Written from what the specification says of the page, to judge the wait a forecast states. Plain
 * values only; nothing here reaches a torrent.
 */

/**
 * How long playback stops, in all, when it starts after `waitSeconds`.
 *
 * - Each track is one stream: it asks for its next piece once the one before is in the page, and for no piece that
 *   begins at or beyond the position plus the limit. Until playback starts, and while it stops, the position stands.
 * - The page holds media from the first position on, so its next piece is the one at the end of that media. The piece that
 *   ends at the position is never asked for: it is not among `tracks`.
 * - A piece comes once it is asked for, is ready (made, and its source here) and the link is free. The link brings one
 *   piece at a time, the one that could come first; a piece that is not ready does not keep the link.
 * - The picture stops where a piece of any track is not in the page yet, and goes on when it is.
 *
 * @param {object} page
 * @param {number} page.waitSeconds
 * @param {number} page.limitSeconds - The forward limit.
 * @param {Array<Array<{ distance: number, readyAt: number, linkSeconds: number }>>} page.tracks - What each track
 *   lacks, in media order: how far after the first position it begins, when it is ready, its time alone on the link.
 * @returns {number} Seconds.
 */
export function stopSecondsOf({ waitSeconds, limitSeconds, tracks }) {
  const streams = tracks.map(pieces => ({ pieces, next: 0, inPageAt: 0 }));
  const lacking = new Map();
  for (const { distance } of tracks.flat()) lacking.set(distance, (lacking.get(distance) ?? 0) + 1);
  const edges = [...lacking.keys()].sort((one, other) => one - other);
  const arrivedAt = new Map(edges.map(edge => [edge, 0]));
  // When playback goes past each edge, for the edges whose pieces have all come.
  const passedAt = [];
  const timeOf = distance => {
    // The last edge not after the distance.
    let edge = -1;
    for (let above = edges.length; above - edge > 1;) {
      const middle = (edge + above) >> 1;
      if (edges[middle] <= distance) edge = middle;
      else above = middle;
    }
    if (edge < 0) return waitSeconds + distance;
    return edge < passedAt.length ? passedAt[edge] + distance - edges[edge] : null;
  };
  let linkFreeAt = 0;
  for (let left = tracks.flat().length; left > 0; left -= 1) {
    const [first] = streams.filter(({ pieces, next }) => next < pieces.length).map(stream => {
      const piece = stream.pieces[stream.next];
      const inReachAt = piece.distance < limitSeconds ? 0 : timeOf(piece.distance - limitSeconds);
      return { stream, piece, inReachAt, couldComeAt: Math.max(stream.inPageAt, inReachAt ?? 0, piece.readyAt) };
    // A piece in reach only after a stop that another stream's piece ends comes after that piece.
    }).filter(({ inReachAt }) => inReachAt !== null)
      .sort((one, other) => one.couldComeAt - other.couldComeAt || one.piece.distance - other.piece.distance);
    const { stream, piece } = first;
    linkFreeAt = Math.max(linkFreeAt, first.couldComeAt) + piece.linkSeconds;
    stream.inPageAt = linkFreeAt;
    stream.next += 1;
    arrivedAt.set(piece.distance, Math.max(arrivedAt.get(piece.distance), linkFreeAt));
    lacking.set(piece.distance, lacking.get(piece.distance) - 1);
    while (passedAt.length < edges.length && lacking.get(edges[passedAt.length]) === 0) {
      const edge = edges[passedAt.length];
      const before = passedAt.length === 0 ? waitSeconds + edge
        : passedAt.at(-1) + edge - edges[passedAt.length - 1];
      passedAt.push(Math.max(before, arrivedAt.get(edge)));
    }
  }
  return edges.length === 0 ? 0 : passedAt.at(-1) - edges.at(-1) - waitSeconds;
}

/**
 * When a track's pieces still to make are made, `[piece, seconds]` in film order. The track has one encoder at a time. A run
 * opens its input and then makes its pieces: the live ones first, each once what is left of its opening is over, then new
 * ones of up to `piecesARun` pieces, each opening when its turn comes.
 *
 * @param {object} track
 * @param {number[]} track.missing - The pieces to make, in film order.
 * @param {Array<{ pieces: number, openingSeconds: number }>} [track.live] - The live runs that make the first of them, in
 *   film order: how many each makes, and what is left of its opening now.
 * @param {number} track.openSeconds
 * @param {number} track.piecesARun - Infinity for a run fed packet by packet.
 * @param {number} track.secondsAPiece - To make one.
 * @returns {Array<[number, number]>}
 */
export function madeByRuns({ missing, live = [], openSeconds, piecesARun, secondsAPiece }) {
  const made = [];
  let turn = 0;
  const make = count => {
    for (const piece of missing.slice(made.length, made.length + count)) {
      turn += secondsAPiece;
      made.push([piece, turn]);
    }
  };
  for (const { pieces, openingSeconds } of live) {
    turn = Math.max(turn, openingSeconds);
    make(pieces);
  }
  while (made.length < missing.length) {
    turn += openSeconds;
    make(piecesARun);
  }
  return made;
}
