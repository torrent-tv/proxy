/**
 * @file Bytes become piece numbers only in `services/torrent/demand/pieces.js`.
 *
 * READS every `*.js` under `services/` and `utils/` as text, takes out
 * comments and string literals, and refuses a multiplication, division or
 * remainder with `pieceLength` (or `<object>.pieceLength`). A subtraction or a
 * comparison is not a conversion. Each refusal names file, line and text.
 * Each exemption is a file with the exact trimmed line it allows; an
 * exemption that matches no line is itself a failure.
 *
 * Not matched, and so not listed: `portionBytes` in the media domain
 * (`ContainerOrchestrator.edgesOf`, `AviContainer`), which has no torrent
 * geometry; the 16 KiB wire block of `BLOCK_BYTES`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { codeOf, jsFilesUnder } from "./helpers/source-text.js";

const OWNER = "services/torrent/demand/pieces.js";
const READINESS = "services/viewer/playback-readiness.js";

const FORECAST = "the forecast series (#255-#266) owns this conversion; remove the entry when it converts it";

/**
 * Lines that stay, each with its reason.
 *
 * @type {Array<{ file: string, line: string, reason: string }>}
 */
const EXEMPT = [
  { file: READINESS, line: "const first = Math.floor((source.source.fileOffset + piece.start) / source.source.pieceLength);", reason: FORECAST },
  { file: READINESS, line: "const last = Math.ceil((source.source.fileOffset + piece.end) / source.source.pieceLength) - 1;", reason: FORECAST },
  { file: READINESS, line: "const start = Math.max(0, pieceIndex * source.source.pieceLength - source.source.fileOffset);", reason: FORECAST },
  { file: READINESS, line: "const end = Math.min(source.source.fileLength, (pieceIndex + 1) * source.source.pieceLength - source.source.fileOffset);", reason: FORECAST },
  { file: READINESS, line: "const first = Math.floor((source.fileOffset + range.start) / source.pieceLength);", reason: FORECAST },
  { file: READINESS, line: "const last = Math.ceil((source.fileOffset + range.end) / source.pieceLength) - 1;", reason: FORECAST },
  { file: READINESS, line: "const start = Math.max(0, index * source.pieceLength - source.fileOffset);", reason: FORECAST },
  { file: READINESS, line: "const end = Math.min(source.fileLength, (index + 1) * source.pieceLength - source.fileOffset);", reason: FORECAST }
];

const CONVERSION = /[*/%]\s*(?:[\w$]+\??\.)*pieceLength\b|\b(?:[\w$]+\??\.)*pieceLength\s*[*/%](?!=)/;

/**
 * @param {string} source
 * @returns {string} Without comments, and with the text of string literals emptied.
 */
function withoutStrings(source) {
  return codeOf(source).replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""').replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

/**
 * @param {Array<{ file: string, text: string }>} sources
 * @param {Array<{ file: string, line: string }>} exemptions
 * @returns {{ refused: string[], stale: string[] }}
 */
function scan(sources, exemptions) {
  const used = new Set();
  const refused = [];
  for (const { file, text } of sources) {
    if (file === OWNER) continue;
    const original = text.split("\n");
    withoutStrings(text).split("\n").forEach((code, index) => {
      if (!CONVERSION.test(code)) return;
      const line = original[index].trim();
      const exemption = exemptions.findIndex(entry => entry.file === file && entry.line === line);
      if (exemption >= 0) used.add(exemption);
      else refused.push(`${file}:${index + 1}: ${line}`);
    });
  }
  const stale = exemptions.flatMap((entry, index) => (used.has(index) ? [] : [`${entry.file}: ${entry.line}`]));
  return { refused, stale };
}

test("the scan refuses every form of the conversion and nothing else", () => {
  const refuses = text => scan([{ file: "x.js", text }], []).refused.length === 1;
  assert.ok(refuses("const piece = index * pieceLength;"));
  assert.ok(refuses("const piece = Math.floor(byte / torrent.pieceLength);"));
  assert.ok(refuses("const into = offset % this.pieceLength;"));
  assert.ok(refuses("const end = pieceLength * (index + 1);"));
  assert.ok(refuses("const end = (index + 1) *\n pieceLength;".replace("\n", " ")));
  assert.ok(!refuses("const missing = len - piece.missing;"));
  assert.ok(!refuses("if (offset >= pieceLength) return;"));
  assert.ok(!refuses("const rest = pieceLength - offset;"));
  assert.ok(!refuses("// index * pieceLength\nconst a = 1;"));
  assert.ok(!refuses('const text = "index * pieceLength";'));
  assert.ok(!refuses("const text = `${a} index * pieceLength`;"));
});

test("the scan skips the owner and reports an exemption that matches no line as stale", () => {
  const sources = [
    { file: OWNER, text: "const a = index * pieceLength;" },
    { file: "x.js", text: "const a = index * pieceLength;\nconst b = 1;" }
  ];
  assert.deepEqual(scan(sources, [{ file: "x.js", line: "const a = index * pieceLength;" }]), { refused: [], stale: [] });
  assert.deepEqual(scan(sources, [{ file: "x.js", line: "const gone = 1;" }]).stale, ["x.js: const gone = 1;"]);
  const elsewhere = scan(sources, [{ file: "y.js", line: "const a = index * pieceLength;" }]);
  assert.deepEqual(elsewhere.refused, ["x.js:1: const a = index * pieceLength;"], "an exemption of another file allows nothing here");
});

test("no file under services or utils converts bytes to pieces outside pieces.js and the named exemptions", { todo: "AC-2" }, () => {
  const sources = [...jsFilesUnder("services"), ...jsFilesUnder("utils")].map(file => ({
    file: path.relative(process.cwd(), file).split(path.sep).join("/"),
    text: readFileSync(file, "utf8")
  }));
  assert.ok(sources.some(({ file }) => file === OWNER));
  const { refused, stale } = scan(sources, EXEMPT);
  assert.deepEqual(refused, []);
  assert.deepEqual(stale, []);
});
