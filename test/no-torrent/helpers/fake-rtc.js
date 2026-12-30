/**
 * @file Peer connections and data channels that exist only in memory, in the form
 * `services/transport/webrtc-manager.js` and `data-channel-handler.js` read
 * them (torrent-tv/meta#574). No native peer, no network, no torrent: a check
 * moves a peer by calling what the manager registered on it.
 */

import { typeOf } from "./contract-events.js";

/** A data channel with what was sent over it and what was registered on it. */
export class FakeChannel {
  constructor(label) {
    this.label = label;
    this.isClosed = false;
    /** @type {string[]} */
    this.texts = [];
  }

  getLabel() { return this.label; }
  onMessage(callback) { this.message = callback; }
  onClosed(callback) { this.closed = callback; }
  onError() {}
  bufferedAmount() { return 0; }
  sendMessage(text) { this.texts.push(text); }
  sendMessageBinary() {}

  close() {
    if (this.isClosed) return;
    this.isClosed = true;
    this.closed?.();
  }

  /** An event of the page. */
  say(event) { this.message(JSON.stringify(event)); }

  /** The events of a type the page got. */
  events(type) { return this.texts.map((text) => JSON.parse(text)).filter((message) => typeOf(message) === type); }
}

/**
 * The `rtc` that `createWebRtcManager` takes, with every peer it made, in order.
 *
 * On a peer, `state(name)`, `candidate(text, mid)` and `answer(sdp)` call what
 * the manager registered; `channel(value)` opens a data channel from the page.
 * `refuses(sdp)` true makes `setRemoteDescription` throw, as the library does
 * for a description it cannot take.
 *
 * @param {{ refuses?: (sdp: string) => boolean }} [options]
 */
export function fakeRtc({ refuses = () => false } = {}) {
  const peers = [];
  class Peer {
    constructor(name) {
      peers.push(this);
      this.name = name;
      this.closed = 0;
      /** @type {string[]} */
      this.descriptions = [];
      /** @type {Array<[string, string]>} */
      this.added = [];
    }

    onLocalCandidate(callback) { this.candidate = callback; }
    onLocalDescription(callback) { this.answer = (sdp) => callback(sdp, "answer"); }
    onStateChange(callback) { this.state = callback; }
    onDataChannel(callback) { this.channel = callback; }
    onGatheringStateChange(callback) { this.gathering = callback; }
    onIceStateChange() {}

    setRemoteDescription(sdp) {
      if (refuses(sdp)) throw new Error("no such description");
      this.descriptions.push(sdp);
    }

    addRemoteCandidate(candidate, mid) { this.added.push([candidate, mid]); }

    close() {
      this.closed += 1;
      this.state("closed");
    }

    getSelectedCandidatePair() { return null; }
    bytesSent() { return 0; }
    bytesReceived() { return 0; }
    rtt() { return 0; }
    iceState() { return "new"; }
  }
  return { rtc: { PeerConnection: Peer }, peers, open: () => peers.filter((peer) => peer.closed === 0) };
}
