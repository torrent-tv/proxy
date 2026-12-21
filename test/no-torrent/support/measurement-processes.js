/**
 * @file The ffmpeg processes of an audio startup measurement, as a check
 * states them: a runner that records each process it is asked for and a clock
 * the check moves. No program is started.
 */

import { EventEmitter } from "node:events";
import { Writable } from "node:stream";

/**
 * A runner with the signature of `child_process.spawn` and the clock a
 * measurement reads, in milliseconds.
 *
 * @returns {{ spawn: Function, now: () => number, clock: { at: number }, children: object[] }}
 */
export function measurementProcesses() {
  const clock = { at: 0 };
  const children = [];
  const spawn = (program, args, options = {}) => {
    const child = new EventEmitter();
    const received = [];
    child.program = program;
    child.args = args;
    child.options = options;
    child.pid = 4242 + children.length;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = new Writable({ write(chunk, _encoding, done) { received.push(Buffer.from(chunk)); done(); } });
    child.stdinFinished = new Promise(resolve => child.stdin.on("finish", resolve));
    child.received = () => Buffer.concat(received);
    child.killed = false;
    let closed = false;
    const close = (code, signal) => {
      if (closed) return;
      closed = true;
      child.emit("exit", code, signal);
      child.emit("close", code, signal);
    };
    // A killed process closes after the call, as a real one does.
    child.kill = () => { child.killed = true; process.nextTick(() => close(null, "SIGTERM")); return true; };
    /**
     * The process prints its media time and its benchmark, and exits.
     *
     * @param {{ atMs: number, outTimeUs?: number | null, rtime?: string | null, code?: number }} ending
     */
    child.finish = ({ atMs, outTimeUs = 4_000_000, rtime = "0.050", code = 0 }) => {
      clock.at = atMs;
      if (outTimeUs !== null) child.stdout.emit("data", Buffer.from(`out_time_us=${outTimeUs}\nprogress=end\n`));
      if (rtime !== null) child.stderr.emit("data", Buffer.from(`bench: utime=0.040s stime=0.004s rtime=${rtime}s\n`));
      close(code, null);
    };
    /** The program cannot be started, as `spawn` reports it. */
    child.failToStart = () => {
      child.emit("error", Object.assign(new Error(`spawn ${program} ENOENT`), { code: "ENOENT" }));
      close(-2, null);
    };
    options.signal?.addEventListener("abort", () => {
      child.emit("error", Object.assign(new Error("The operation was aborted"), { name: "AbortError", code: "ABORT_ERR" }));
      close(null, "SIGTERM");
    }, { once: true });
    children.push(child);
    return child;
  };
  return { spawn, now: () => clock.at, clock, children };
}
