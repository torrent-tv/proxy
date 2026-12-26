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
  const edges = [...new Set(tracks.flat().map(({ distance }) => distance))].sort((one, other) => one - other);
  const lacking = new Map(edges.map(edge => [edge, tracks.flat().filter(({ distance }) => distance === edge).length]));
  const arrivedAt = new Map(edges.map(edge => [edge, 0]));
  // When playback goes past each edge, for the edges whose pieces have all come.
  const passedAt = [];
  const timeOf = distance => {
    const edge = edges.findLastIndex(value => value <= distance);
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
