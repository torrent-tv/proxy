import { spawn } from "node:child_process";
import { ffprobeRecord } from "./container/ffprobe-record.js";
import { FFPROBE_FORMATS } from "./ffprobe-formats.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { Statement } from "../../utils/own-words.js";

/** ffprobe's refusal of a format that is not listed (`avformat_open_input`), in words of the proxy; null for any other error. */
function formatRefusal(diagnostics) {
  const found = /^\[(.*) @ [^\]]*\] Format not on whitelist /m.exec(diagnostics);
  if (!found) return null;
  // The name is written to the log and to the answer, so only FFmpeg's own letters are taken.
  const format = /^[a-z0-9_,]+$/.test(found[1]) ? `of format "${found[1]}"` : "of another format";
  return `the file's bytes are ${format}, which is none of the picture and sound formats this proxy reads`;
}

/** FFmpeg's line of a body that ended before the length its server stated (`libavformat/http.c`). */
const BYTES_IN_PART = /Stream ends prematurely at \d+, should be \d+/;

/**
 * The error of an ffprobe that did not answer with its records alone. Three ends are statements of the file: a format that
 * is not listed, `Invalid data found when processing input` after the address, and errors printed by a reading that
 * reached the end (exit 0); what ffprobe printed is for the log. Bytes that came only in part win over all three. Any
 * other end says nothing of the file: its error is unexpected.
 */
function probeError({ url, code, killedBy, diagnostics }) {
  const printed = diagnostics.trim();
  if (!killedBy && !BYTES_IN_PART.test(printed)) {
    const refusal = formatRefusal(diagnostics);
    if (refusal) return new Statement(refusal);
    const ofTheData = `${url}: Invalid data found when processing input`;
    if (code === 0 || printed.split("\n").some((line) => line.trimEnd() === ofTheData)) {
      logger.warn(`ffprobe could not read ${escapeLogLine(url)} (exit ${code}): ${escapeLogLine(printed)}`);
      return new Statement("ffprobe could not read the file.");
    }
  }
  return new Error(`ffprobe did not read the file (${killedBy ?? code}): ${printed}`);
}

/**
 * Read only the strict available-byte endpoint; missing reads abort through ProbeRequests.
 * `ffprobeBin` is the binary chosen once at startup (`ffprobe-selection.js`); this function never chooses one.
 */
export function probePackets({ url, statement, signal, onRecord = () => {}, ffprobeBin, spawnProcess = spawn, openingOperation, probeTraceId }) {
  if (typeof ffprobeBin !== "string" || ffprobeBin === "") throw new TypeError("probePackets needs the ffprobe binary chosen at startup.");
  if (!["streams", "packets"].includes(statement)) throw new TypeError("Unknown ffprobe statement.");
  if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("Probe cancelled."));
  onRecord({ kind: "scan-start" });
  const entries = statement === "streams"
    ? "stream=index,codec_type,codec_name,width,height,sample_rate,channels,bits_per_sample,bits_per_raw_sample,r_frame_rate,avg_frame_rate,has_b_frames,start_time,duration,extradata,extradata_size:stream_tags=language,title:stream_disposition=default,forced:stream_side_data=:format=format_name,start_time,duration"
    : "packet=stream_index,pts_time,dts_time,duration_time,pos,size,flags,data_hash:packet_side_data=";
  const args = ["-v", "error", ...(statement === "streams" ? ["-show_streams", "-show_format", "-show_data"] : ["-show_packets", "-show_data_hash", "sha256"]),
    "-show_entries", entries, "-of", "compact=p=1:nk=0:escape=c",
    "-format_whitelist", FFPROBE_FORMATS.join(","),
    ...(probeTraceId ? ["-headers", `X-Ttv-Probe-Trace: ${probeTraceId}\r\n`] : []), "-i", url];
  return new Promise((resolve, reject) => {
    const records = [];
    // The pieces of the line whose end has not come.
    let openLine = [], diagnostics = "", failure = null;
    let accepted = 0;
    const child = spawnProcess(ffprobeBin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    openingOperation?.mark("milestone", { mark: "service-start" });
    const aborted = () => { failure = signal.reason ?? new Error("Probe cancelled."); child.kill(); };
    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) aborted();
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    const accept = line => {
      if (!line || failure) return;
      const record = ffprobeRecord(line);
      onRecord(record);
      if (openingOperation && record.kind === (statement === "streams" ? "stream" : "packet")) accepted++;
      if (statement === "streams") records.push(record);
    };
    child.stdout.on("data", chunk => {
      if (failure) return;
      try {
        let start = 0, newline;
        while ((newline = chunk.indexOf("\n", start)) >= 0) {
          openLine.push(chunk.slice(start, newline));
          accept(openLine.join(""));
          openLine = [];
          start = newline + 1;
        }
        if (start < chunk.length) openLine.push(chunk.slice(start));
      } catch (error) { failure = error; child.kill(); }
    });
    child.stderr.on("data", chunk => { diagnostics = (diagnostics + chunk).slice(-8192); });
    child.once("error", error => { failure = error; });
    child.once("close", (code, killedBy) => {
      signal?.removeEventListener("abort", aborted);
      try {
        if (!failure) accept(openLine.join(""));
        if (!failure && code === 0 && !diagnostics.trim()) onRecord({ kind: "scan-end" });
      }
      catch (error) { failure = error; }
      openingOperation?.mark("milestone", { mark: "service-end" });
      if (openingOperation) {
        const unit = statement === "streams" ? "items" : "packets";
        if (!failure && code === 0 && !diagnostics.trim()) {
          openingOperation.work(unit, "measured", { total: accepted, done: accepted, remaining: 0 });
        } else if (accepted) openingOperation.work(unit, "measured", { done: accepted, reason: "workload-unknown" });
      }
      if (failure) reject(failure);
      else if (code !== 0 || diagnostics.trim()) reject(probeError({ url, code, killedBy, diagnostics }));
      else resolve(records);
    });
  });
}
