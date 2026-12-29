#!/usr/bin/env node
/**
 * @file CLI entry point for the torrent-tv proxy.
 *
 * Parses command-line arguments, starts the local HTTP server, opens a
 * persistent WebSocket tunnel to the registry server. The proxy's name and base
 * URL travel in the tunnel's headers, and on a server's identity challenge the
 * proxy proves its key over the same connection. Liveness is tracked via the
 * tunnel connection: each reconnect sends the proxy's state and endpoint again.
 */

// FIRST, and it must stay first: it sets how many blocking calls this process
// can have in flight, and a module's imports are evaluated before its body, so
// anything imported above it would get the default pool. See the file itself
// for the measurement that made it necessary.
import "./thread-pool.js";
import { Command } from "commander";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import ffmpegStatic from "ffmpeg-static";
import nodeDataChannel from "node-datachannel";
import { startProxyServer } from "../server.js";
import { ffprobeCandidates, selectFfprobe } from "../services/media/ffprobe-selection.js";
import { createProxyShutdown, createServerStartupCleanup } from "../services/server/proxy-shutdown.js";
import { createStartupProcessScope } from "../services/server/startup-process-scope.js";
import { createTunnelClient } from "../services/transport/tunnel-client.js";
import { createWebRtcManager } from "../services/transport/webrtc-manager.js";
import { BodyRoom } from "../services/transport/body-room.js";
import { createDataChannelHandler } from "../services/transport/data-channel-handler.js";
import { dumpsToRemove, pruneCoreDumps } from "../services/storage/core-dumps.js";
import { availableMemory, availableMemoryBytes, freeHeapBytes } from "../services/storage/machine-memory.js";
import { Diagnostics } from "../services/storage/Diagnostics.js";
import { adoptOrphanRingFiles, createPacketWitness, pruneWitnessCaptures } from "../services/transport/packet-witness.js";
import { createUsrsctpStateReader } from "../services/transport/usrsctp-state.js";
import { startMemoryReport } from "../services/storage/memory-report.js";
import { fragmentBufferCollection } from "../services/torrent/worker/client.js";
import { collectHealthMetrics } from "../services/transport/health-collector.js";
import { LOAD_REFRESH_MS, ProxyStateReporter } from "../services/transport/proxy-state.js";
import { createPortMapper } from "../services/transport/port-mapper.js";
import { loadProxyKey } from "../services/identity/proxy-key.js";
import { PROXY_ROOT } from "../services/encode/LocalObservations.js";
import { classifyNat } from "../services/transport/nat-classifier.js";
import { DEFAULT_SEGMENT_FORMAT_ID, SEGMENT_FORMAT_IDS } from "../services/encode/segment-formats/index.js";
import { logToFile, logger } from "../utils/logger.js";

const require = createRequire(import.meta.url);
const { version: PROXY_VERSION } = require("../package.json");

// Last-resort process guard. This proxy runs UNTRUSTED torrents through
// WebTorrent, which can throw ASYNCHRONOUSLY on a malformed source — e.g. a
// v2-only / hybrid magnet crashes `arr2hex(parsedTorrent.infoHash)` deep inside
// `Torrent._onTorrentId` (undefined v1 infohash), in a microtask that bypasses
// the client "error" event. Without this, one bad torrent takes down the whole
// node and every viewer on it, and the addon restarts in a crash loop. Log the
// full stack and keep serving: the offending session fails on its own; everyone
// else is unaffected. (The add path also pre-validates the infohash, so this is
// a backstop for anything not caught there.)
process.on("uncaughtException", (error) => {
  logger.error(`uncaughtException (kept alive): ${error?.stack ?? error}`);
});
process.on("unhandledRejection", (reason) => {
  logger.error(`unhandledRejection (kept alive): ${reason instanceof Error ? reason.stack : String(reason)}`);
});

const program = new Command();

const HELP_EXAMPLES = `
Examples:
  torrent-tv-proxy --server-url http://localhost:8080
  torrent-tv-proxy --server-url http://localhost:8080 --host 0.0.0.0 --port 9090
  torrent-tv-proxy --server-url http://localhost:8080 --public-base-url https://proxy.example.com
  torrent-tv-proxy --server-url http://localhost:8080 --ffmpeg-bin /usr/local/bin/ffmpeg
  torrent-tv-proxy --server-url http://localhost:8080 --no-transcode-audio

Notes:
  - --help prints this message and exits with code 0.
  - Video transcode is available automatically for per-session fallback when requested by client API.
`;

if (process.argv.includes("help")) {
  process.argv = [process.argv[0], process.argv[1], "--help"];
}

program
  .name("torrent-proxy-client")
  .description("Expose torrent files over HTTP stream endpoints for browser playback.")
  .requiredOption("--server-url <url>", "Registry server base URL")
  .option("--public-base-url <url>", "Direct URL advertised to browser clients")
  .option("--host <host>", "Local bind host", "127.0.0.1")
  .option("--port <port>", "Local HTTP port", "9090")
  .option("--strict-port", "Fail startup if the requested local HTTP port is unavailable")
  .option("--id <id>", "Refused: the id comes from the key file")
  .option("--no-transcode-audio", "Disable optional HLS AAC audio transcoding")
  .option("--no-port-mapping", "Disable automatic UPnP/NAT-PMP port mapping")
  .option("--delivery-sink", "Serve /api/delivery-sink, a torrent-free byte stream for delivery testing")
  .option("--pin-preset <name>", "Encode every software picture at this libx264 preset only, for runs that must be compared at one quality (off by default)")
  .option("--heap-snapshots", "Write a heap snapshot of a thread whose memory reaches a new high-water; each one stops that thread while it is written (off by default)")
  .option("--profile-start <seconds>", "Profile the CPU of the main thread and the torrent thread for this many seconds from the first source opened, written beside the state (off by default)")
  .option(
    "--send-chunk-bytes <bytes>",
    "Size of one data-channel message when sending a response body (0 = whatever the body read hands over, ~64KB). For measuring whether the delivery wedge depends on that size."
  )
  .option(
    "--usrsctp-state",
    "Read usrsctp's association state with gdb when a wedge is declared. OFF by default: gdb attaches to THIS process and stops every thread of it while it works."
  )
  .option("--memory-bytes <bytes>", "Per-torrent budget for pieces kept in memory before spilling to disk (default: derived from the memory available when the torrent opens, shared equally between open torrents)")
  .option("--budget <kind>", "How much of this machine the proxy may take: adaptive (default), share or fixed")
  .option("--budget-share <fraction>", "With --budget share: the fraction of what is free, 0..1")
  .option("--budget-bytes <bytes>", "With --budget fixed: the ceiling, per resource")
  .option("--min-memory-bytes <bytes>", "Least memory this proxy should have, whatever the policy says")
  .option("--min-disk-bytes <bytes>", "Least disk this proxy should have, whatever the policy says")
  .option("--ffmpeg-bin <path>", "Path to ffmpeg binary")
  .option(
    "--state-dir <path>",
    "Where to keep this installation's id, what this host has measured about itself, and diagnostic dumps (default: the installed proxy's own directory; pass an empty value to keep nothing)"
  )
  .option(
    "--log-file <path>",
    "Also write the log to this file, so a crash or an update does not take it with them"
  )
  .option(
    "--segment-format <format>",
    `HLS output container: ${SEGMENT_FORMAT_IDS.join(" | ")}`,
    DEFAULT_SEGMENT_FORMAT_ID
  )
  .option("--token <token>", "Token sent in the headers of the tunnel connection", "")
  .addHelpText("after", HELP_EXAMPLES);

program.parse(process.argv);
const options = program.opts();

const localPort = Number(options.port);
if (!Number.isInteger(localPort) || localPort <= 0 || localPort > 65535) {
  logger.error("Invalid --port value.");
  process.exit(1);
}

const serverUrl = String(options.serverUrl).replace(/\/+$/, "");
const bindHost = String(options.host);
const explicitBaseUrl = options.publicBaseUrl
  ? String(options.publicBaseUrl).replace(/\/+$/, "")
  : "";
// THE STATE DIRECTORY, resolved once: the one named, the installed proxy's own
// directory when none is named, or "" when the operator passes an empty value
// (nothing is kept). Every consumer below is handed this value and none reads
// the option again.
const stateDir = options.stateDir === undefined ? PROXY_ROOT : String(options.stateDir);
if (stateDir) {
  try {
    mkdirSync(stateDir, { recursive: true });
  } catch (error) {
    logger.warn(`Could not create the state directory ${stateDir}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
if (options.id !== undefined) {
  const keyFile = stateDir ? path.join(stateDir, "identity-key.pem") : "the state directory `identity-key.pem`";
  logger.error(`--id is refused: the proxy id comes from its key file, ${keyFile}.`);
  process.exit(1);
}
const proxyKey = loadProxyKey({ stateDir });
const clientId = proxyKey.id;
const token = String(options.token ?? "");
const transcodeAudio = options.transcodeAudio !== false;
const portMappingEnabled = options.portMapping !== false;
// WHAT THE OPERATOR HAS SAID WE MAY TAKE, and the only numbers in this proxy
// that are chosen rather than derived — because they are chosen by the person
// whose machine it is. The default is the measured one: what is free now, plus
// what we already hold, less what everything that is not us has been seen to
// need. `share` and `fixed` are the owner naming a number instead; the floors
// are the owner saying "below this it is not worth running".
//
// One policy, applied to every resource. Memory and disk are divided apart
// because they cannot pay for each other, but by ONE owner, because the
// claimants trade across them: pieces that do not fit in memory are spilled to
// disk, so what memory is given decides how much disk is needed.
const budgetFloors = {};
if (Number.isFinite(Number(options.minMemoryBytes))) {
  budgetFloors.memory = Number(options.minMemoryBytes);
}
const budgetPolicy = {
  kind: ["adaptive", "share", "fixed"].includes(String(options.budget)) ? String(options.budget) : "adaptive",
  share: Number(options.budgetShare),
  bytes: Number(options.budgetBytes),
  floors: budgetFloors,
  // Named apart from the per-resource floors because the disk is one resource
  // per DEVICE and the operator names one figure for all of them.
  diskFloorBytes: Number.isFinite(Number(options.minDiskBytes)) ? Number(options.minDiskBytes) : 0
};

// Per-torrent memory budget for resident pieces. Pieces past it spill to disk
// rather than being lost, so a small value costs read latency, never data.
const memoryBytes =
  options.memoryBytes !== undefined && Number.isFinite(Number(options.memoryBytes)) && Number(options.memoryBytes) > 0
    ? Number(options.memoryBytes)
    : undefined;
const bundledFfmpegBin = typeof ffmpegStatic === "string" ? ffmpegStatic : "";
const ffmpegBin = options.ffmpegBin ? String(options.ffmpegBin) : bundledFfmpegBin || "ffmpeg";

/**
 * The path of the ffprobe binary bundled by `@ffprobe-installer/ffprobe`, or null when
 * the package cannot be loaded on this platform.
 *
 * @returns {string | null}
 */
function bundledFfprobeBin() {
  try {
    const { path } = require("@ffprobe-installer/ffprobe");
    return typeof path === "string" && path !== "" ? path : null;
  } catch {
    return null;
  }
}

// How long one run of a candidate ffprobe (`-version`, `-sections`) may take before it is
// killed and the candidate does not qualify. CHOSEN, not measured: both print at once.
const FFPROBE_RUN_LIMIT_MS = 10_000;

/**
 * Run `binary args` and resolve what it printed; reject when it cannot be started.
 *
 * @param {string} binary
 * @param {string[]} args
 * @returns {Promise<{ status: number | null, signal: string | null, stdout: string, stderr: string }>}
 */
function runProcess(binary, args, timeout = FFPROBE_RUN_LIMIT_MS) {
  return new Promise((resolve, reject) => {
    const child = startupProcesses.spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, timeout });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

/**
 * Verify that the ffmpeg binary is reachable and exits cleanly.
 * Throws with a descriptive message when the check fails.
 *
 * @returns {Promise<void>}
 */
async function assertFfmpegAvailability() {
  let probe;
  try {
    probe = await runProcess(ffmpegBin, ["-version"], 5000);
  } catch (error) {
    startupProcesses.signal.throwIfAborted();
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Audio transcode is enabled, but ffmpeg is unavailable (${ffmpegBin}): ${message}`);
  }
  startupProcesses.signal.throwIfAborted();
  if (probe.status !== 0) {
    const outcome = probe.signal ? `signal ${probe.signal}` : `exit code ${probe.status}`;
    throw new Error(
      `Audio transcode is enabled, but ffmpeg check failed (${ffmpegBin}, ${outcome}).`
    );
  }
}

/** @type {number} */
let actualPort = localPort;

/** @type {ReturnType<typeof createTunnelClient> | null} */
let tunnelClient = null;

/** @type {ReturnType<typeof createPortMapper> | null} */
let portMapper = null;

/** @type {ReturnType<typeof createPortMapper> | null} UDP mapping for the WebRTC port. */
let udpPortMapper = null;

/** @type {ReturnType<typeof createWebRtcManager> | null} */
let webRtcManager = null;
/**
 * The packet witness, so shutdown can stop the ring it owns.
 *
 * @type {ReturnType<typeof createPacketWitness> | null}
 */
let packetWitness = null;

/** @type {ReturnType<typeof createUsrsctpStateReader> | null} */
let usrsctpStateReader = null;

/** @type {ReturnType<typeof createDataChannelHandler> | null} */
let dataChannelHandler = null;

/** @type {import("../services/transport/nat-classifier.js").NatClassification | null} Latest NAT classification (for WebRTC port prediction). */
let natInfo = null;


const startupProcesses = createStartupProcessScope();
const serverStartupCleanup = createServerStartupCleanup({ startupProcesses });
const proxyShutdown = createProxyShutdown({
  disconnectTunnel(code, reason) {
    const client = tunnelClient;
    tunnelClient = null;
    return client?.disconnect(code, reason);
  },
  async closeResources() {
    // Remove the router port mappings before exiting (lease expiry is the
    // backstop if this is skipped on a hard kill).
    if (portMapper) {
      await portMapper.stop();
      portMapper = null;
    }
    if (udpPortMapper) {
      await udpPortMapper.stop();
      udpPortMapper = null;
    }
    // Close WebRTC sessions and release the shared UDP mux listener socket.
    if (webRtcManager) {
      try { webRtcManager.dispose(); } catch { /* ignore */ }
      webRtcManager = null;
    }
    // Stop the packet ring and remove its scratch files. `process.exit` below
    // does not take child processes with it, so without this a proxy restarted
    // outside a container leaves one tcpdump running per restart.
    if (packetWitness) {
      try { await packetWitness.dispose(); } catch { /* ignore */ }
      packetWitness = null;
    }
    await serverStartupCleanup.close();
  },
  exit: code => process.exit(code)
});

// WHAT THE EVIDENCE WEIGHS, and what it may weigh. Core dumps, heap snapshots
// and packet captures were each bounded by a COUNT and none by a size — two
// dumps and five snapshots came to 3.2 GB on the addon host. One object, built
// here where the collectors are, registered with the owner of the disk inside
// the server and consulted by each collector before it writes.
const diagnostics = new Diagnostics({
  logger,
  kinds: [
    { name: "core dumps", directory: () => stateDir, matches: (name) => name.startsWith("core.") },
    {
      name: "heap snapshots",
      directory: () => stateDir,
      matches: (name) => name.endsWith(".heapsnapshot")
    },
    {
      name: "packet captures",
      directory: () => stateDir,
      matches: (name) => name.startsWith("packet-witness")
    }
  ]
});

/**
 * What this proxy says about itself to the server, which chooses proxies by
 * it: the machine's load and free memory, its room for one more encode, and
 * the films it holds. Filled in once the server parts exist; before that it
 * says only the machine.
 *
 * @type {() => Promise<{ metrics: object, holds: object[] }>}
 */
let describeSelf = async () => ({ metrics: {}, holds: [] });

// The state goes to the server when it changes rather than when it is asked
// for (torrent-tv/meta#36). The load average has no event, so it is looked at
// on the cadence the kernel recomputes it.
const stateReporter = new ProxyStateReporter({
  describe: () => describeSelf(),
  send: (state) => tunnelClient?.sendState(state)
});

async function probeStartupBinaries() {
  if (transcodeAudio) {
    await assertFfmpegAvailability();
  }
  // Chosen once, here, by what each candidate can do; a host with none that qualifies
  // stops with FfprobeUnavailableError (one logged line) instead of refusing every probe.
  return selectFfprobe({
    candidates: ffprobeCandidates({ bundledBinary: bundledFfprobeBin() }),
    run: runProcess,
    logger,
    signal: startupProcesses.signal
  });
}

async function startProxy() {
  logToFile(options.logFile);
  const probes = probeStartupBinaries();
  serverStartupCleanup.track(probes);
  const ffprobe = await probes;
  if (proxyShutdown.isShuttingDown()) {
    return;
  }
  logger.info(`ffprobe: using ${ffprobe.source} ${ffprobe.binary} (version ${ffprobe.version}), which names section stream_side_data`);
  // One for the process: the HTTP server and the data channels take bodies from the same free memory.
  const bodyRoom = new BodyRoom({ freeBytes: availableMemoryBytes, heapBytes: freeHeapBytes, logger });
  const serverStartup = startProxyServer({
    host: bindHost,
    port: localPort,
    bodyRoom,
    strictPort: options.strictPort === true,
    transcodeAudio,
    ffmpegBin,
    ffprobeBin: ffprobe.binary,
    startupProcesses,
    memoryBytes,
    segmentFormat: options.segmentFormat,
    stateDir,
    diagnostics,
    budgetPolicy,
    logFile: options.logFile ?? "",
    getHealthReason: proxyShutdown.getHealthReason,
    isShuttingDown: proxyShutdown.isShuttingDown,
    onManagedStartup: serverStartupCleanup.onManagedStartup,
    onWorkerEnded: proxyShutdown.onWorkerEnded,
    deliverySink: options.deliverySink === true,
    profileStartSeconds: Number(options.profileStart) || 0,
    heapSnapshots: options.heapSnapshots === true,
    pinnedPreset: typeof options.pinPreset === "string" && options.pinPreset.trim() ? options.pinPreset.trim() : null,
    // Late-bound the same way `webRtcManager` is below: the torrent pool is
    // built inside `startProxyServer`, before `dataChannelHandler` — the
    // thing that actually owns a channel to push down — exists.
    onSubtitleCues: (event) => dataChannelHandler?.publishSubtitleCues(event),
    // Late-bound for the same reason: what the connections carry beyond the
    // film is counted by the data-channel handler, built further down.
    onStateChanged: () => void stateReporter.changed(),
    onChaptersChanged: (event) => dataChannelHandler?.publishChaptersChanged(event),
    onViewingAdvice: (event) => dataChannelHandler?.publishViewingAdvice(event),
    onSessionGone: (event) => dataChannelHandler?.publishSessionGone(event),
    // Asked by a request of a data channel, so the handler is there; one that came past it has no id to ask about.
    isRequestOpen: (requestId) => dataChannelHandler?.isRequestOpen(requestId) ?? true
  });
  serverStartupCleanup.track(serverStartup);
  const started = await serverStartup;
  if (!started || proxyShutdown.isShuttingDown()) {
    return;
  }
  actualPort = started.port;
  describeSelf = async () => {
    // Which films this proxy holds: a viewer sent to a proxy that is
    // downloading their film costs it the encode and nothing else, while the
    // same viewer sent anywhere else starts the download from nothing. Asked
    // of the worker, so a film this proxy let go of is not claimed.
    let holds = [];
    try {
      holds = (await started.torrentPool?.heldTorrents?.()) ?? [];
    } catch {
      // silent-ok: a proxy that cannot say what it holds is scored on its
      // machine alone, which is what every proxy was scored on until now.
    }
    // WHETHER THIS MACHINE HAS ROOM FOR ONE MORE ENCODE (roadmap item 97,
    // step 14): what holds a place on it now, and the speed that leaves every
    // output at. The load average cannot say this — an encoder admitted a
    // moment ago has not raised it yet.
    const encode = started.outputParts?.admission?.headroom?.() ?? null;
    // The uptime is left out: it changes every second, nothing chooses by it,
    // and it would make every description differ from the last.
    const { uptime: _uptime, ...machine } = collectHealthMetrics({ availableMemory });
    // The largest torrent taken now: the server sends a viewer to a proxy that takes theirs.
    const { bodyBytes, values } = bodyRoom.largest();
    return {
      metrics: {
        ...machine,
        takesBodyBytes: bodyBytes,
        takesValues: values,
        ...(encode ? { encodeSpeedX: encode.encodeSpeedX, encodeOccupiedCostSec: encode.occupiedCostSec } : {})
      },
      holds
    };
  };
  setInterval(() => void stateReporter.changed(), LOAD_REFRESH_MS).unref();
  const directBaseUrl = explicitBaseUrl || `http://${bindHost}:${actualPort}`;

  // A native fault writes the whole address space out — 4.18 GB each on the
  // field host, and four of them nearly filled a 235 GB disk. Keep the newest
  // two, which are the evidence for the fault still open, and drop the rest.
  void pruneCoreDumps(stateDir);
  // Same policy for the packet captures the send-queue witness writes.
  packetWitness = createPacketWitness({
    logger,
    dir: stateDir,
    port: actualPort,
    // Evidence takes room from the product, so a capture is asked for rather
    // than taken. Refused, it is a line and not a silence.
    mayKeep: (bytes) => diagnostics.mayKeep({ what: "a packet capture", bytes }),
    // Which of the kept captures go is the storage component's rule, the same
    // one core dumps are pruned by.
    chooseRemovals: dumpsToRemove
  });
  // A process that was KILLED mid-session leaves the ring's last seconds
  // behind, and those seconds contain whatever ended it. Keep them under a name
  // the pruner recognises BEFORE anything starts a new ring over them.
  void adoptOrphanRingFiles(packetWitness.dir).then(() => pruneWitnessCaptures(packetWitness.dir, dumpsToRemove));

  // Reads usrsctp's own association state via gdb the moment a wedge is
  // declared (roadmap item 11) — no source rebuild, the module ships
  // unstripped. A host without gdb just never gets a reading, the same way a
  // host without tcpdump never gets a packet capture.
  // OFF UNLESS ASKED FOR, and the reason is a field incident rather than
  // caution. On 2026-09-05 a delivery probe declared a wedge that lasted half a
  // second and cleared itself; the reading it triggered attached gdb to this
  // process, which stopped all eighty of its threads. The log ended mid-second,
  // /healthz stopped answering, and the viewer waited a minute and was told the
  // proxy had sent no video. The fifteen-second guard could not fire — it is a
  // timer inside the process gdb had stopped — and killing gdb left the main
  // thread deadlocked for good, so only restarting the addon recovered it.
  //
  // A means of diagnosis may not stop the product. This one attaches to a live
  // process and is triggered by a verdict with a known history of false
  // positives, so it is a thing to switch on deliberately while watching, not
  // something that arms itself.
  usrsctpStateReader = options.usrsctpState === true
    ? createUsrsctpStateReader({ logger })
    : null;

  // What this process holds, once a minute. The kernel killed the proxy on
  // 2026-08-28 at 2.4 GB resident and the log had never said a word about
  // memory, so the growth that ended in that kill has no shape in any record we
  // keep. RSS is the figure the OOM killer reads, so RSS is the figure to say.
  // The disk path is where pieces spill and torrent data lands. A budget for
  // memory alone is half a budget: a store that behaves about RAM can still
  // fill the card an addon host boots from, and neither limit was measured
  // before (roadmap item 2).
  startMemoryReport({
    logger,
    // A snapshot weighs about what the heap weighs. Asked for, not taken.
    mayKeep: (bytes) => diagnostics.mayKeep({ what: "a heap snapshot", bytes }),
    // The other half of the piece-buffer question. Shared memory lives until
    // BOTH isolates let go, so the worker's own count answers only its side;
    // read here, on the same line as the process figures the growth shows up
    // in and at the same instant as them.
    readExtra: () => {
      const fragments = fragmentBufferCollection();
      const pieces = fragments.seen === 0
        ? ""
        : `piece buffers handed here ${fragments.seen} seen, ${fragments.collected} collected, ` +
          `${fragments.seen - fragments.collected} still alive`;
      return [pieces, `binary packet indexes ${started.mediaMemory.packetIndexBytes()} bytes`].filter(Boolean).join("; ");
    },
    // Once a minute cannot see what kills this process. Both out-of-memory
    // kills of 2026-09-02 happened inside a single gap of the old cadence: the
    // last line before the first said 602 MB and the kernel measured 1.72 GB
    // 34 seconds later, and before the second it said 1171 MB and the kernel
    // measured 1.86 GB nine seconds later. The figure is read every second
    // now and written when it has moved by a step worth a line, so a rise of a
    // gigabyte is a curve instead of one number and then a death. Every /proc
    // read stayed behind the decision to write, so a quiet second costs one
    // call to `process.memoryUsage()`.
    intervalMs: 1_000,
    diskPath: os.tmpdir(),
    // WHERE A SNAPSHOT SURVIVES THE PROCESS IT IS ABOUT, and how many are kept
    // — the same answer the torrent worker already had. This scope had neither:
    // snapshots went to the temporary directory, which the container recreates
    // on every restart, and all of them were kept. Fifty-four were written on
    // 2026-09-07 and every one was gone by the time the process that wrote them
    // died of a heap it had never been possible to look at.
    snapshotDir: stateDir || undefined,
    heapSnapshots: options.heapSnapshots === true,
  });

  logger.info(`Starting @torrent-tv/proxy v${PROXY_VERSION}`);
  logger.info(`Local stream endpoint: http://${bindHost}:${actualPort}/stream`);
  logger.info(`Advertised direct URL: ${directBaseUrl}`);
  if (transcodeAudio) {
    logger.info(`Optional HLS audio transcode is enabled (ffmpeg: ${ffmpegBin}).`);
  }

  // All WebRTC sessions are multiplexed onto this single UDP port (same number
  // as the HTTP port, different protocol) via a persistent ICE UDP mux listener
  // in the WebRTC manager. One port → one UPnP mapping → one reachable endpoint.
  const webrtcUdpPort = actualPort;

  // Try to open the local port on the home router (UPnP/NAT-PMP) so the proxy
  // is reachable from the internet without manual port forwarding. Best-effort
  // and fire-and-forget: failure is normal (router without UPnP) and must not
  // delay the tunnel connect, so we do not await it.
  if (portMappingEnabled) {
    portMapper = createPortMapper({ port: actualPort, protocol: "TCP" });
    void portMapper
      .start()
      .then(() => {
        // Mapping may finish after the tunnel is already connected; report the
        // endpoint now. If the tunnel is not open yet, onConnect re-sends it.
        const endpoint = portMapper?.getMappedEndpoint();
        if (endpoint) {
          tunnelClient?.sendEndpoint(endpoint);
        }
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`Port mapping failed to start: ${message}`);
      });

    // Also map the single WebRTC UDP port. Not reported to the server: the
    // browser discovers the endpoint via ICE (srflx) candidates, not the TCP
    // dial-back probe.
    udpPortMapper = createPortMapper({
      port: webrtcUdpPort,
      protocol: "UDP",
      description: "torrent-tv proxy (WebRTC)"
    });
    void udpPortMapper.start().catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`UDP port mapping failed to start: ${message}`);
    });
  } else {
    logger.info("Automatic port mapping is disabled (--no-port-mapping).");
  }

  // Classify the home NAT (diagnostic + decides whether WebRTC will need port
  // prediction for remote viewers). Best-effort, fire-and-forget — STUN probes
  // never block startup.
  void classifyNat()
    .then((nat) => {
      // Stored for WebRTC port prediction (webRtcManager reads it per session).
      natInfo = nat;
      if (nat.klass === "endpoint-independent") {
        logger.info(
          `nat: endpoint-independent (cone) — external UDP port stable across STUN servers (${nat.externalIp}); fixed-port WebRTC mapping is sufficient, no port prediction needed`
        );
      } else if (nat.klass === "symmetric") {
        logger.warn(
          `nat: SYMMETRIC — external UDP port varies per destination (delta ${nat.portDelta}); WebRTC offers predicted ports (base+delta*k) — covers sequential/predictable symmetric NAT, not fully random`
        );
      } else {
        logger.info("nat: classification inconclusive (STUN probes failed); continuing");
      }
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`nat classification failed: ${message}`);
    });

  // Create tunnel + WebRTC manager.
  // The tunnel forwards WebRTC signals between browser (via server) and this proxy.
  // The WebRTC manager handles the actual peer connection and data channel.
  //
  // We use a late-binding ref so both objects can reference each other without
  // running into the TDZ (tunnelClient is declared above; webRtcManager is the
  // module-scoped `let` above so the closure in createTunnelClient — and the
  // shutdown handler — can reach it after initialisation).

  tunnelClient = createTunnelClient({
    serverUrl,
    proxyId: clientId,
    identity: proxyKey,
    token,
    baseUrl: directBaseUrl,
    onSignal(sessionId, signal, openingRoute) {
      webRtcManager?.handleSignal(sessionId, signal, openingRoute);
    },
    // Whether this host could sustain a file it has only been told about. The
    // same arithmetic the first offer uses, against this host's own startup
    // benchmarks — no torrent, no bytes, no ffmpeg — so the browser can ask
    // every proxy in the pool and be sent to one that will work instead of
    // being shown an error on the one it happened to land on.
    onCanServeRequest(mediaInfo) {
      return started?.outputParts?.quality?.predictOfferedHeights?.(mediaInfo) ?? null;
    },
    onConnect() {
      // A new connection — a reconnect, or a move to another server instance —
      // has not heard this proxy's state: send it whether or not it changed.
      void stateReporter.resend();
      // Re-report the mapped endpoint on every (re)connect — the server's
      // in-memory reachability state resets on restart, and the mapping may
      // have completed before this connection existed.
      const endpoint = portMapper?.getMappedEndpoint();
      if (endpoint) {
        tunnelClient?.sendEndpoint(endpoint);
      }
    },
    logger
  });

  dataChannelHandler = createDataChannelHandler({
    proxyPort: actualPort,
    proxyId: clientId,
    logger,
    bodyRoom,
    // Who wants pushed subtitle cues for a file, by name. Late-bound like the
    // rest: the registry lives on the manager, built inside `startProxyServer`
    // with this handler already in hand. The transport gets opaque ids and
    // never learns what a viewer is.
    viewersWantingCues: (sourceKey, fileIndex) =>
      started?.outputParts?.viewers?.wantingCues?.(sourceKey, fileIndex) ?? [],
    // Lets a stuck send queue ask the transport what it is doing. Late-bound:
    // the manager is created below, with this handler already in hand.
    getTransportSnapshot: (sessionId) => webRtcManager?.getTransportSnapshot(sessionId) ?? null,
    // Records the wire when a queue stays wedged — how the rare one-way
    // transmit death (roadmap item 10, 2026-08-24) gets its evidence.
    witness: packetWitness,
    usrsctpState: usrsctpStateReader,
    // How large one data-channel message is. The wedge of 2026-09-12 arrived
    // mid-message, and whether it depends on this size is the one thing no
    // reading has settled — so it is measured rather than reasoned about.
    sendChunkBytes: Number.parseInt(options.sendChunkBytes ?? "0", 10) || 0,
    // Presence, from the one thing that knows it. Late-bound for the same
    // reason as the transport snapshot above: the manager is built inside
    // `startProxyServer`, with this handler already in hand.
    // Its first message on a connection names a viewer. That is also the one place the page is
    // told the advice of each picture it is on (`viewerNamed`): `present()` is called by routes as well and sends nothing (torrent-tv/meta#539).
    onViewerPresent: (consumerId) => {
      try {
        const parts = started?.outputParts;
        const viewer = parts?.viewers?.present?.(consumerId);
        if (viewer) parts.viewerRequests?.viewerNamed?.(viewer);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`could not name viewer ${consumerId}: ${message}`);
      }
    },
    onViewerGone: (consumerId, because) => {
      started?.viewerStores?.viewerHasGone(consumerId);
      void started?.outputParts?.lifecycle?.viewerHasGone?.(consumerId, because)
        ?.catch?.((error) => {
          const message = error instanceof Error ? error.message : String(error);
          logger.warn(`could not let go of viewer ${consumerId}: ${message}`);
        });
    },
    // A viewer's page found the server not listing this proxy: the tunnel
    // client checks it. `tunnelClient` is cleared at shutdown, so a hint that
    // arrives then does nothing.
    onTunnelUnseen: (tag) => tunnelClient?.verify(tag),
    onStoreEvent: (connection, event) => started?.viewerStores?.receive(connection, event),
    onStoreClosed: (connection) => started?.viewerStores?.disconnected(connection),
    onRequestCancelled: (viewerId, requestId) =>
      started?.outputParts?.viewers?.get(viewerId)?.assignments.requestCancelled(requestId),
    onLinkSample: (viewerId, sample) => started?.viewerIntents?.linkSample(viewerId, sample),
    closeConnection: (sessionId) => webRtcManager?.closeSession(sessionId)
  });

  webRtcManager = createWebRtcManager({
    openingTrace: started.openingTrace,
    rtc: nodeDataChannel,
    // Single UDP port (UPnP-mapped above) shared by all sessions via a
    // persistent ICE UDP mux listener, so the WebRTC path is reachable from the
    // internet on one fixed port.
    udpPort: webrtcUdpPort,
    // Latest NAT classification — enables symmetric-NAT port prediction.
    getNatInfo: () => natInfo,
    sendSignal(sessionId, signal) {
      tunnelClient?.sendSignal(sessionId, signal);
    },
    onDataChannel(sessionId, channel) {
      dataChannelHandler.handleChannel(sessionId, channel);
    },
    logger
  });

  tunnelClient.connect();
}

process.on("SIGINT", () => {
  void proxyShutdown.shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void proxyShutdown.shutdown("SIGTERM");
});

try {
  await startProxy();
} catch (error) {
  if (!proxyShutdown.isShuttingDown()) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(message);
    process.exit(1);
  }
}
