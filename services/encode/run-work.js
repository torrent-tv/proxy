// Scope a reading to the actual run identities, not only the output names
// seen at each end. An untraced competitor still changes the generation.
export class EncoderWorkScope {
  #active = new Set();
  #retiring = new Set();
  #edges = 0;

  join(member) {
    this.#active.add(member);
    this.#edges += 1;
  }

  leave(member) {
    this.#active.delete(member);
    this.#edges += 1;
  }

  retire(member) {
    this.#retiring.add(member);
    this.#edges += 1;
  }

  exited(member) {
    if (this.#retiring.delete(member)) this.#edges += 1;
  }

  coherent(member, running) {
    if (!running || this.#retiring.size || running.length !== this.#active.size) return null;
    const counts = new Map();
    for (const address of running) counts.set(address, (counts.get(address) ?? 0) + 1);
    for (const other of this.#active) {
      const count = counts.get(other.address);
      if (!count || !other.traced) return null;
      counts.set(other.address, count - 1);
    }
    // This run measures its own inactive time separately. Only competitors'
    // edges invalidate its rate over the otherwise unchanged scope.
    return this.#edges - member.edges;
  }
}

// Read the commanded codec for the muxer's reference track (sound for an
// audio-only output, otherwise picture). Copy takes that selected input's
// codec, not the default track on the viewer's base file.
const VIDEO_ENCODERS = new Set(["libx264", "h264_nvenc", "h264_qsv", "h264_v4l2m2m", "h264_vaapi"]);
const CODECS = new Set(["aac", "ac3", "eac3", "opus", "vorbis", "flac", "mp1", "mp2", "mp3", "pcm", "dts",
  "alac", "truehd", "h264", "hevc", "av1", "vp8", "vp9", "mpeg1video", "mpeg2video", "mpeg4",
  "mjpeg", "ffv1", "theora", "jpeg2000"]);

export function selectedEncoding(session, args, input, host) {
  const audio = session.spec.carries === "audio-only";
  const type = audio ? "audio" : "video";
  const option = args.lastIndexOf(audio ? "-c:a" : "-c:v");
  const command = option < 0 ? undefined : args[option + 1];
  if (!command) return { codec: "unknown", configuration: "unknown" };
  if (command !== "copy") {
    return {
      path: "encode", codec: VIDEO_ENCODERS.has(command) ? "h264" : CODECS.has(command) ? command : "unknown",
      configuration: command === "aac" || command === "libx264" ? "software" :
        VIDEO_ENCODERS.has(command) ? command : "unknown"
    };
  }
  const track = input.original
    ? input.sources.find(source => source.input.selections.some(selection => selection.track.type === type))
      ?.input.selections.find(selection => selection.track.type === type)?.track
    : input.tracks?.find(item => item.track.type === type)?.track;
  const codecOf = audio ? host.audioCodecName : host.videoCodecName;
  const codec = track?.codec || codecOf?.(track?.codecId) || track?.codecId;
  return { path: "copy", codec: CODECS.has(codec) ? codec : "unknown", configuration: "copy" };
}

/** Proxy-side run boundaries. FFmpeg exposes no decoder-ready instant. */
export function observeRun(work, address, encoding, scope, runningOutputs, stopped) {
  const member = { address, traced: Boolean(work), edges: 0 };
  const blockers = new Map();
  let active = false;
  let exited = false;
  let idleFrom;
  let blockedMs = 0;
  let inputReadGeneration = 0;
  let firstOutput;
  function memberEdge(join) {
    if (active === join) return;
    active = join;
    if (join) scope.join(member);
    else scope.leave(member);
    member.edges += 1;
    work?.member(join ? "join" : "leave");
  }
  function beginBlocker(key, reason, job, inputRead = false) {
    const at = job?.started ?? work?.now();
    const first = blockers.size === 0;
    blockers.set(key, { at, reason, job, inputRead });
    if (first && !exited) {
      idleFrom = at;
      work?.suspend(reason);
      memberEdge(false);
    }
  }
  function closeBlocker(entry, outcome = "success", reason = entry.reason, sampleEnd = work?.now()) {
    (entry.inputRead ? entry.job : work)?.observation("processing", { sampleStart: entry.at, sampleEnd, reason: entry.reason });
    entry.job?.end(outcome, reason);
  }
  function endBlocker(key, outcome, reason) {
    const entry = blockers.get(key);
    if (!entry) return;
    const at = work?.now();
    blockers.delete(key);
    closeBlocker(entry, outcome, reason, at);
    if (blockers.size || exited) return;
    if (work) blockedMs += Math.max(0, at - idleFrom);
    idleFrom = undefined;
    work?.resume();
    memberEdge(true);
  }
  const metadata = work?.output ? { output: work.output, ...encoding } : {};
  memberEdge(true);
  return {
    job: work?.job,
    owner: work?.owner,
    capture(running) {
      if (!work) return;
      const idle = idleFrom === undefined ? 0 : Math.max(0, work.now() - idleFrom);
      return { competitors: scope.coherent(member, running === undefined ? runningOutputs?.() : running), idle: blockedMs + idle,
        inputReadGeneration, pendingInputRead: [...blockers.values()].some(entry => entry.inputRead) };
    },
    opening() {
      if (!work || firstOutput !== undefined) return;
      firstOutput = work.now();
      work.observation("open", { sampleEnd: firstOutput, reason: "device-unavailable" });
    },
    derivedOpen(seconds, source) {
      if (firstOutput === undefined) return;
      // This residual is computed using earlier calibration and a first
      // output bracket. It is not an observed interval of decoder activity.
      work.observation("open", { sampleEnd: firstOutput, unit: "ms", done: seconds * 1000,
        provenance: "derived", calibration: `residual-${source}`, ...metadata });
    },
    block(reason) {
      if (blockers.has(reason)) return;
      beginBlocker(reason, reason, work?.child("Stopped", reason));
      if (reason === "stopped") {
        scope.retire(member);
        member.edges += 1;
        stopped?.();
      }
    },
    unblock(reason) {
      endBlocker(reason);
    },
    originalInputWait(fileIndex) {
      if (!work || exited) return;
      // One blocker per unresolved HTTP read, with the same aggregate idle
      // membership as the run's other blockers. This is not a RunClock edge.
      const reader = work.child("Stopped", "starved", "encode-input-read");
      if (fileIndex !== undefined) reader.link("file", fileIndex);
      inputReadGeneration += 1;
      beginBlocker(reader.job, "starved", reader, true);
      return (outcome, reason) => endBlocker(reader.job, outcome, reason);
    },
    progress(total, done) {
      if (!work || !Number.isFinite(total) || !(done >= 0 && done <= total)) return;
      // A safe closure proves a prefix of a finite commanded stretch. This
      // instantaneous quantity is not the service of the latest slice.
      const at = work.now();
      work.write("quantity", { unit: "seconds", total, done, remaining: total - done,
        provenance: "measured", activeMs: 0, sampleStart: at, sampleEnd: at });
    },
    reading(reading, start, end) {
      if (!work) return;
      const { captureStartedAtMonotonic: sampleStart, captureCompletedAtMonotonic: sampleEnd, workSeconds } = reading;
      if (start?.competitors == null || start.competitors !== end?.competitors) {
        work.observation("processing", { sampleStart, sampleEnd, reason: "not-observed" });
        return;
      }
      // An outstanding HTTP read blocks that reader, not necessarily every
      // decoder thread. Do not turn the proxy membership gap into CPU time.
      if (start.pendingInputRead || end.pendingInputRead || start.inputReadGeneration !== end.inputReadGeneration) {
        work.observation("processing", { sampleStart, sampleEnd, reason: "device-unavailable" });
        return;
      }
      const sampleBlockedMs = end.idle - start.idle;
      const spanMs = sampleEnd - sampleStart;
      if (sampleBlockedMs < 0 || sampleBlockedMs > spanMs) {
        work.observation("processing", { sampleStart, sampleEnd, reason: "invalid-interval" });
        return;
      }
      const adjusted = !reading.fromClosedPiece;
      work.observation("processing", { sampleStart, sampleEnd, unit: "seconds", done: workSeconds,
        ...(adjusted ? { provenance: "derived" } : { activeMs: spanMs - sampleBlockedMs }),
        blockedMs: sampleBlockedMs, calibration: adjusted ? "audio-open-adjusted" : "closed-pieces", ...metadata });
    },
    exited() {
      exited = true;
      memberEdge(false);
      scope.exited(member);
    },
    finish(outcome, reason) {
      if (work && firstOutput === undefined) work.observation("open", { reason: reason ?? "device-unavailable" });
      this.exited();
      for (const entry of blockers.values()) {
        if (entry.inputRead) closeBlocker(entry, "cancelled", "stopped");
        else closeBlocker(entry);
      }
      blockers.clear();
      work?.end(outcome, reason);
    }
  };
}
