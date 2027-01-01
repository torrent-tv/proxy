import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { settle } from "./helpers/wait.js";

const token = Buffer.alloc(32, 73).toString("base64url"); // deterministic fake-only operator credential
const otherToken = Buffer.alloc(32, 11).toString("base64url");
const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
const page = "page-a";
const scope = { action: "frame-a", revision: 0, consumer: "viewer-a", generation: 0, seekId: null, request: 0 };
const uuid = n => `50325dd2-fc14-4a63-84e8-${n.toString(16).padStart(12, "0")}`;
const request = (n, phase = "sample") => ({ capture, checkpoint: uuid(n), page, phase, ...(phase === "sample" ? { scope: { ...scope } } : {}) });
const auth = (req = request(1, "start"), value = token) => ({ token: value, request: req });
const digest = value => createHash("sha256").update(Buffer.from(value, "base64url")).digest("hex");
const workerRef = { owner: "worker-checkpoint-a", sequence: 17, epoch: "1798811243.5" };
const proxyRef = { owner: "proxy-checkpoint-a", sequence: 31, epoch: "1798811230.25" };
const receipt = req => ({ ...req, worker: { ...workerRef }, proxy: { ...proxyRef } });
const CHECK = { timeout: 5000 };

async function scene(t, { files = fs, initialState = "active", disabled = false } = {}) {
  const dir = await fs.mkdtemp(join(tmpdir(), "ttv-checkpoint-control-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const path = join(dir, "trace-capture-arm.json");
  const clock = { wall: 1_798_812_400_000, monotone: 5000 };
  const state = { generation: 1, state: initialState, workerOwner: initialState === "active" ? workerRef.owner : null };
  const calls = [];
  let demand = { live: true };
  let hold;
  let override;
  const waitTrace = {
    checkpointLifecycle: () => Object.freeze({ proxyOwner: proxyRef.owner, ...state }),
    checkpointDemandOf: (requestedPage, requestedScope) => {
      if (requestedPage !== page || JSON.stringify(requestedScope) !== JSON.stringify(scope) || !demand.live) return;
      const exact = demand;
      return () => demand === exact && exact.live;
    },
    captureCheckpoint: async (req, options) => {
      calls.push({ request: structuredClone(req), options });
      assert.equal(options.isCurrent(), true, "local capability and exact scope current before IPC");
      if (state.state === "unobserved") { state.state = "active"; state.workerOwner = workerRef.owner; state.generation++; }
      if (hold) await hold;
      return override ? override(req) : receipt(req);
    }
  };
  const { createTraceCaptureControl } = await import("../../utils/trace-capture-control.js");
  const control = createTraceCaptureControl({ stateDir: disabled ? undefined : dir, waitTrace,
    now: () => clock.wall, monotonicNow: () => clock.monotone, fs: files });
  t.after(() => control.close());
  const arm = (patch = {}) => ({ version: 1, page, capture, tokenSha256: digest(token), expiresAt: clock.wall + 300_000, ...patch });
  const write = async (value = arm(), mode = 0o600) => {
    await fs.writeFile(path, typeof value === "string" ? value : JSON.stringify(value), { mode });
    await fs.chmod(path, mode);
  };
  const post = (body, options) => control.checkpoint(body, options);
  const deny = async body => {
    assert.equal(await post(body), undefined, "no receipt on denial");
    clock.monotone += 1000;
  };
  const present = async () => { try { await fs.lstat(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
  return { dir, path, clock, state, calls, control, arm, write, post, deny, present, waitTrace,
    replaceDemand: () => { demand = { live: true }; }, retireDemand: () => { demand.live = false; },
    hold: promise => { hold = promise; }, reply: fn => { override = fn; } };
}

test("operator arm is absent by default and malformed or unauthorized claims leave exact valid arm untouched", CHECK, async t => {
  const s = await scene(t);
  await s.deny(auth());
  assert.deepEqual(s.calls, []);
  await s.write();
  const original = await fs.readFile(s.path, "utf8");
  for (const body of [auth(request(1, "start"), otherToken), auth(request(1, "start"), token + "="), auth(request(1, "start"), "not-valid"),
    auth({ ...request(1, "start"), page: "page-other" }), auth({ ...request(1, "start"), capture: uuid(22) }),
    auth(request(1)), auth(request(1, "end")), { ...auth(), extra: true }, { token }, null]) {
    await s.deny(body);
    assert.equal(await fs.readFile(s.path, "utf8"), original);
  }
  assert.deepEqual(s.calls, []);
  assert.deepEqual(await s.post(auth()), receipt(request(1, "start")));
  assert.equal(await s.present(), false, "one-use file consumed after validated claim");
  assert.equal(s.calls.length, 1);
  assert.equal(JSON.stringify(s.calls[0].request).includes(token), false);
  await s.deny(auth());
  assert.deepEqual(await s.post(auth(request(2, "end"))), receipt(request(2, "end")));
  await s.deny(auth(request(3, "start")));
  assert.equal(s.calls.length, 2);
  const disabled = await scene(t, { disabled: true });
  await disabled.write();
  await disabled.deny(auth());
  assert.equal(await disabled.present(), true);
  assert.deepEqual(disabled.calls, []);
});

test("arm refuses malformed metadata, oversized, duplicate JSON and nonprivate filesystem objects without consuming", CHECK, async t => {
  const s = await scene(t);
  for (const bad of [s.arm({ version: 2 }), s.arm({ tokenSha256: digest(token).toUpperCase() }), s.arm({ expiresAt: s.clock.wall }),
    s.arm({ expiresAt: s.clock.wall + 600_001 }), s.arm({ expiresAt: String(s.clock.wall + 1) }), s.arm({ extra: 1 }),
    s.arm({ page: "magnet:secret" }), s.arm({ capture: "not-uuid" }), "x".repeat(1025),
    JSON.stringify(s.arm()).replace('"version":1', '"version":2,"version":1')]) {
    await s.write(bad);
    await s.deny(auth());
    assert.equal(await s.present(), true);
  }
  for (const mode of [0o644, 0o660, 0o400, 0o700]) {
    await s.write(s.arm(), mode);
    await s.deny(auth());
    assert.equal(await s.present(), true);
    await fs.chmod(s.path, 0o600); // restore fixture write access only after the refusal assertions
  }
  await fs.unlink(s.path);
  const target = join(s.dir, "target");
  await fs.writeFile(target, JSON.stringify(s.arm()), { mode: 0o600 });
  await fs.symlink(target, s.path);
  await s.deny(auth());
  assert.ok((await fs.lstat(s.path)).isSymbolicLink());
  await fs.unlink(s.path);
  await fs.link(target, s.path);
  await s.deny(auth());
  assert.equal((await fs.stat(target)).nlink, 2);
  assert.deepEqual(s.calls, []);
  // Controlled descriptor fstat observations: no privileged chown, device or FIFO creation.
  for (const kind of ["foreign-uid", "nonregular", "growing"]) {
    let read = 0;
    const files = { ...fs, async open(path, flags, ...rest) {
      if (path.endsWith("trace-capture-arm.json")) {
        assert.ok(flags & constants.O_NOFOLLOW);
        assert.ok(flags & constants.O_NONBLOCK);
      }
      const handle = await fs.open(path, flags, ...rest);
      return new Proxy(handle, { get(target, prop) {
        if (prop === "stat" && path.endsWith("trace-capture-arm.json")) return async (...args) => {
          const info = await target.stat(...args);
          read++;
          if (kind === "foreign-uid") Object.defineProperty(info, "uid", { value: Number(info.uid) + 1 });
          if (kind === "nonregular") info.isFile = () => false;
          if (kind === "growing" && read > 1) Object.defineProperty(info, "size", { value: Number(info.size) + 1 });
          return info;
        };
        const value = target[prop]; return typeof value === "function" ? value.bind(target) : value;
      } });
    } };
    const fake = await scene(t, { files });
    await fake.write();
    await fake.deny(auth());
    assert.equal(await fake.present(), true, kind);
    assert.deepEqual(fake.calls, []);
  }
});

test("a replaced arm inode or failed consume never grants a lease or deletes an unexpected file", CHECK, async t => {
  for (const failure of ["replace", "unlink"]) {
    let movedTo;
    let displaced;
    const replacement = "unexpected-file-content";
    const files = { ...fs,
      async rename(from, to) {
        if (from.endsWith("trace-capture-arm.json")) {
          movedTo = to;
          if (failure === "replace") {
            displaced = from + ".test-saved";
            await fs.rename(from, displaced);
            await fs.writeFile(from, replacement, { mode: 0o600 });
          }
        }
        return fs.rename(from, to);
      },
      async unlink(path) {
        if (failure === "unlink" && path === movedTo) throw new Error("fake refusal");
        return fs.unlink(path);
      }
    };
    const s = await scene(t, { files });
    await s.write();
    await s.deny(auth());
    assert.ok(movedTo, "consume must first move the opened inode into exclusive private holder");
    assert.deepEqual(s.calls, []);
    if (failure === "replace") {
      assert.equal(await fs.readFile(movedTo, "utf8"), replacement, "unexpected occupant is preserved, never unlinked");
      assert.equal(await fs.readFile(displaced, "utf8"), JSON.stringify(s.arm()));
    }
    assert.ok((await fs.stat(movedTo)).isFile());
    await s.deny(auth(request(3, "start")));
    assert.deepEqual(s.calls, []);
  }
});

test("current one-use lease is bounded to exact start/sample/end, in-flight slot, nonce count and original expiry", CHECK, async t => {
  const s = await scene(t, { initialState: "unobserved" });
  await s.write();
  assert.deepEqual(await s.post(auth()), receipt(request(1, "start")), "first real worker begin may establish initial owner");
  await s.write();
  await s.deny(auth(request(2, "start")));
  assert.equal(await s.present(), true, "second arm cannot replace active lease");
  await s.deny(auth(request(2), otherToken));
  await s.deny(auth({ ...request(2), scope: { ...scope, request: "0" } }));
  let release;
  s.hold(new Promise(resolve => { release = resolve; }));
  const pending = s.post(auth(request(2)));
  await settle();
  assert.equal(s.calls.length, 2);
  await s.deny(auth(request(3)));
  s.hold(undefined);
  release();
  assert.deepEqual(await pending, receipt(request(2)));
  await s.deny(auth(request(2)), "nonce replay");
  assert.equal(s.calls.length, 2);
  for (let n = 3; n < 64; n++) assert.deepEqual(await s.post(auth(request(n))), receipt(request(n)));
  assert.deepEqual(await s.post(auth(request(64, "end"))), receipt(request(64, "end")));
  assert.equal(s.calls.length, 64);
  // The pending second file is a new operator claim; it cannot reauthorize a sample.
  await s.deny(auth(request(65)));
  assert.equal(await s.present(), true);
  const expired = await scene(t);
  await expired.write(expired.arm({ expiresAt: expired.clock.wall + 1000 }));
  assert.ok(await expired.post(auth()));
  expired.clock.wall += 999;
  assert.ok(await expired.post(auth(request(2))));
  expired.clock.wall += 1;
  await expired.deny(auth(request(3, "end")));
  assert.equal(expired.calls.length, 2, "activity does not extend original expiry");
});

test("stale demand, worker reset, cancellation and incorrect receipt cannot publish or reuse an old lease", CHECK, async t => {
  for (const kind of ["source-aba", "owner-aba", "abort", "close", "bad-receipt", "unavailable"]) {
    const s = await scene(t);
    await s.write(); assert.ok(await s.post(auth()));
    const abort = new AbortController();
    let release;
    s.hold(new Promise(resolve => { release = resolve; }));
    const pending = s.post(auth(request(2)), { signal: abort.signal });
    await settle();
    assert.equal(s.calls.length, 2, kind);
    const current = s.calls.at(-1).options.isCurrent;
    if (kind === "source-aba") s.replaceDemand();
    if (kind === "owner-aba") { s.state.workerOwner = "worker-b"; s.state.generation++; s.state.workerOwner = workerRef.owner; s.state.generation++; }
    if (kind === "abort") abort.abort();
    if (kind === "close") s.control.close();
    if (kind === "bad-receipt") s.reply(req => ({ ...receipt(req), checkpoint: uuid(99) }));
    if (kind === "unavailable") s.reply(() => undefined);
    if (["source-aba", "owner-aba", "abort", "close"].includes(kind)) assert.equal(current(), false, kind);
    s.hold(undefined); release();
    assert.equal(await pending, undefined, kind);
    await s.deny(auth(request(3, "end")));
    assert.equal(s.calls.length, 2, `${kind}: failed transaction aborts lease`);
  }
  const s = await scene(t);
  await s.write(); assert.ok(await s.post(auth()));
  s.retireDemand();
  await s.deny(auth(request(2)));
  assert.equal(s.calls.length, 1, "no diagnostic admission creates new viewer demand");
  assert.deepEqual(await s.post(auth(request(3, "end"))), receipt(request(3, "end")), "end remains page-level after normal viewer retirement");
});
