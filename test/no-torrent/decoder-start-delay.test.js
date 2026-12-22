import test from "node:test";
import assert from "node:assert/strict";

// The module of the change `decoder-start-delay` does not exist yet: it is read inside each test, so that a missing module
// fails the todo tests of AC-46 for their reason and not the whole file.
const delayOf = async track => (await import("../../services/encode/decoder-start-delay.js")).decoderStartDelaySamples(track);

// The field film's WAVEFORMATEX extra data: 18 bytes, decode_flags (UInt16LE at byte 14) 0x00e0.
const extra = flags => {
  const bytes = Buffer.alloc(18);
  bytes.writeUInt16LE(0x18, 0);
  bytes.writeUInt16LE(0x03, 2);
  bytes.writeUInt16LE(flags, 14);
  return bytes;
};
const wmaPro = (samplingFrequency, flags = 0xe0) => ({ type: "audio", codecId: "wmapro", samplingFrequency,
  codecPrivateB64: extra(flags).toString("base64") });

test("the field film's WMA Pro track, 48000 Hz and decode_flags 0x00e0, drops two frames of 2048 samples", async () => {
  const fieldBytes = Buffer.from("180003000000000000000000" + "0000e0000000", "hex");
  assert.deepEqual(extra(0xe0), fieldBytes, "the builder writes the field's 18 bytes");
  assert.equal(await delayOf(wmaPro(48000)), 4096);
});

test("the frame length follows the sample rate: 44100 gives 4096, 22050 gives 2048, 16000 gives 1024, 96000 gives 8192", async () => {
  for (const [rate, samples] of [[44100, 4096], [22050, 2048], [16000, 1024], [96000, 8192]]) {
    assert.equal(await delayOf(wmaPro(rate)), samples, `${rate} Hz`);
  }
});

test("the frame length changes at each bound of the sample rate", async () => {
  for (const [rate, samples] of [[8000, 1024], [16000, 1024], [16001, 2048], [22050, 2048], [22051, 4096],
    [48000, 4096], [48001, 8192], [96000, 8192], [96001, 16384], [192000, 16384]]) {
    assert.equal(await delayOf(wmaPro(rate)), samples, `${rate} Hz`);
  }
});

test("the decode flags move the frame length by their bits 1 and 2 at 48000 Hz: 0x02, 0x04 and 0x06 give 8192, 2048 and 1024", async () => {
  for (const [flags, samples] of [[0x02, 8192], [0x04, 2048], [0x06, 1024]]) {
    assert.equal(await delayOf(wmaPro(48000, flags)), samples, `flags ${flags}`);
  }
});

test("only bits 1 and 2 of the decode flags count: the other bits change nothing", async () => {
  for (const flags of [0x00, 0x01, 0x08, 0xe0, 0xf9, 0xfff9]) {
    assert.equal(await delayOf(wmaPro(48000, flags)), 4096, `flags ${flags.toString(16)}`);
  }
  for (const [flags, samples] of [[0xe2, 8192], [0x0a, 8192], [0xff06, 1024], [0x07, 1024], [0x0f, 1024], [0x0e, 1024],
    [0x03, 8192], [0x0c, 2048], [0x15, 2048]]) {
    assert.equal(await delayOf(wmaPro(48000, flags)), samples, `flags ${flags.toString(16)}`);
  }
});

test("another codec has no delay, whatever its private data", async () => {
  for (const codecId of ["wmav2", "wmav1", "wmalossless", "aac", "ac3", "", undefined]) {
    assert.equal(await delayOf({ ...wmaPro(48000), codecId }), 0, String(codecId));
  }
  assert.equal(await delayOf(undefined), 0, "no track");
  assert.equal(await delayOf(null), 0, "a null track");
});

test("private data of fewer than 18 bytes or absent have no delay; 18 bytes is the least that has one", async () => {
  const base = wmaPro(48000);
  for (const [name, codecPrivateB64] of [["17 bytes", extra(0xe0).subarray(0, 17).toString("base64")], ["empty", ""],
    ["absent", undefined], ["null", null]]) {
    assert.equal(await delayOf({ ...base, codecPrivateB64 }), 0, name);
  }
  assert.equal(await delayOf({ ...base, codecPrivateB64: extra(0xe0).toString("base64") }), 4096, "18 bytes");
  assert.equal(await delayOf({ ...base, codecPrivateB64: Buffer.concat([extra(0xe0), Buffer.from([1, 2, 3])]).toString("base64") }), 4096,
    "21 bytes: the flags are still at byte 14");
});

test("a sample rate that is not a positive finite number has no delay", async () => {
  for (const rate of [0, -48000, Number.NaN, Number.POSITIVE_INFINITY, undefined, null]) {
    assert.equal(await delayOf({ ...wmaPro(48000), samplingFrequency: rate }), 0, String(rate));
  }
});
