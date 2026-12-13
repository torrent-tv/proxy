// The memory lines tell V8 heap pages, V8's own figures and live handles apart
// (openspec/changes/heap-page-census, torrent-tv/meta#477). Pure text in, text out: this file
// imports only memory-report.js, so it cannot reach a torrent. The namespace import keeps a
// missing export a failing case ("is not a function") instead of a failure to load the file.
import test from "node:test";
import assert from "node:assert/strict";

import * as memoryReport from "../../services/storage/memory-report.js";

const KIB = 1024;
const MIB = 1024 * KIB;
const TODO = { todo: "AC-heap-page-census" };
const PAGE = 262144;

function header(start, size, permissions, name = "") {
  const end = start + size;
  return `${start.toString(16)}-${end.toString(16)} ${permissions} 00000000 00:00 0 ${name}`.trimEnd();
}

function mapping(start, size, rssKb, name = "") {
  return `${header(start, size, "rw-p", name)}\nSize:  ${size / KIB} kB\nRss:   ${rssKb} kB\nPss:   ${rssKb} kB\n`;
}

const heapStatistics = {
  total_physical_size: 100 * MIB,
  total_heap_size: 120 * MIB,
  malloced_memory: 5 * MIB,
  peak_malloced_memory: 9 * MIB,
  number_of_native_contexts: 3,
  number_of_detached_contexts: 1
};

function space(name, bytes) {
  return { space_name: name, physical_space_size: bytes };
}

// The spaces named after the named ones (new_large_object_space, code_large_object_space) come first, so a
// match on the end of a name instead of the whole name finds the wrong space.
const heapSpaces = [
  space("code_large_object_space", 1 * MIB),
  space("new_large_object_space", 4 * MIB),
  space("read_only_space", 1 * MIB),
  space("new_space", 8 * MIB),
  space("old_space", 60 * MIB),
  space("code_space", 4 * MIB),
  space("shared_space", 0),
  space("map_space", 2 * MIB),
  space("large_object_space", 20 * MIB)
];

const V8_CLAUSE =
  "v8=[physical 100MiB, committed 120MiB, malloced 5MiB (peak 9MiB), contexts 3 (1 detached), " +
  "old 60MiB, new 8MiB, code 4MiB, large 20MiB, other 8MiB]";

const usage = {
  rss: 300 * MIB,
  heapUsed: 50 * MIB,
  heapTotal: 80 * MIB,
  external: 10 * MIB,
  arrayBuffers: 6 * MIB
};

const mappings = {
  heapBytes: 1 * MIB,
  largeBytes: 0,
  largeCount: 0,
  largestBytes: 0,
  smallBytes: 90 * MIB,
  smallCount: 400,
  fileBytes: 30 * MIB,
  pageSizedCount: 300,
  pageSizedBytes: 70 * MIB
};

function threadLine(extra = {}) {
  return memoryReport.describeMemory({
    scope: "thread",
    label: "torrent worker",
    process: usage,
    stores: [],
    ...extra
  });
}

function processLine(extra = {}) {
  return memoryReport.describeMemory({ process: usage, stores: [], mappings, anonymousBytes: 200 * MIB, ...extra });
}

test("summariseMappings counts the 256 KiB mappings among the small anonymous ones", TODO, () => {
  const text =
    mapping(0x7f0000000000, PAGE, 256) +
    mapping(0x7f0000100000, PAGE, 128) +
    mapping(0x7f0000200000, 65536, 64);
  const summary = memoryReport.summariseMappings(text);
  assert.equal(summary.smallCount, 3);
  assert.equal(summary.pageSizedCount, 2);
  assert.equal(summary.pageSizedBytes, 384 * KIB);
});

test("summariseMappings leaves out 256 KiB file mappings, [heap], idle and large mappings", TODO, () => {
  const text =
    mapping(0x7f0000000000, PAGE, 256, "/usr/lib/libfoo.so") +
    mapping(0x7f0000100000, PAGE, 256, "[heap]") +
    mapping(0x7f0000200000, PAGE, 0) +
    mapping(0x7f0000300000, PAGE, 2048) +
    mapping(0x7f0000400000, PAGE, 4096) +
    mapping(0x7f0000500000, PAGE, 100) +
    mapping(0x7f0000600000, 4 * MIB, 512);
  const summary = memoryReport.summariseMappings(text);
  assert.equal(summary.pageSizedCount, 1, "only the anonymous, resident, under 2 MiB one of 262144 bytes");
  assert.equal(summary.pageSizedBytes, 100 * KIB);
  assert.equal(summary.smallCount, 2, "the 4 MiB-sized mapping with 512 kB resident is small, not page-sized");
});

test("summariseMappings measures the size from the header, not from the resident memory", TODO, () => {
  // Rss of exactly 256 kB in a 1 MiB mapping is not a page; a 262144-byte mapping with 4 kB is.
  const text = mapping(0x7f0000000000, 1 * MIB, 256) + mapping(0x7f0000200000, PAGE, 4);
  const summary = memoryReport.summariseMappings(text);
  assert.equal(summary.smallCount, 2);
  assert.equal(summary.pageSizedCount, 1);
  assert.equal(summary.pageSizedBytes, 4 * KIB);
});

test("summariseMappings of nothing has no page-sized mappings", TODO, () => {
  for (const text of ["", null, undefined]) {
    const summary = memoryReport.summariseMappings(text);
    assert.equal(summary.pageSizedCount, 0);
    assert.equal(summary.pageSizedBytes, 0);
  }
});

test("the process line follows the mappings clause with small256KiB=count/MiB", TODO, () => {
  const line = processLine();
  assert.ok(
    line.includes("files 30MiB] small256KiB=300/70MiB; "),
    `small256KiB sits right after the closing bracket of mappings=[…]: ${line}`
  );
});

test("the spec scenario reads small256KiB=2/0MiB", TODO, () => {
  const summary = memoryReport.summariseMappings(
    mapping(0x7f0000000000, PAGE, 256) + mapping(0x7f0000100000, PAGE, 128) + mapping(0x7f0000200000, 65536, 64)
  );
  const line = processLine({ mappings: summary });
  assert.ok(line.includes("] small256KiB=2/0MiB;"), line);
});

test("without mappings the process line has no small256KiB term", TODO, () => {
  const line = memoryReport.describeMemory({ process: usage, stores: [], mappings: null, v8: { heap: heapStatistics, spaces: heapSpaces } });
  assert.doesNotMatch(line, /small256KiB/);
  assert.match(line, /v8=\[/, "the v8 clause does not depend on the mappings");
});

test("describeV8 puts each figure in its place and sums the unnamed spaces into other", TODO, () => {
  assert.equal(memoryReport.describeV8({ heap: heapStatistics, spaces: heapSpaces }), V8_CLAUSE);
});

test("describeV8 counts a space missing from the list as 0", TODO, () => {
  const text = memoryReport.describeV8({ heap: heapStatistics, spaces: [space("old_space", 60 * MIB)] });
  assert.equal(
    text,
    "v8=[physical 100MiB, committed 120MiB, malloced 5MiB (peak 9MiB), contexts 3 (1 detached), " +
      "old 60MiB, new 0MiB, code 0MiB, large 0MiB, other 0MiB]"
  );
  assert.doesNotMatch(text, /NaN|undefined/);
  assert.doesNotMatch(
    memoryReport.describeV8({ heap: heapStatistics, spaces: [] }),
    /NaN|undefined/
  );
});

test("describeV8 prints counts as integers and sizes through mebibytes", TODO, () => {
  const text = memoryReport.describeV8({
    heap: { ...heapStatistics, number_of_native_contexts: 12, number_of_detached_contexts: 0, total_physical_size: 1.6 * MIB },
    spaces: heapSpaces
  });
  assert.ok(text.includes("physical 2MiB,"), text);
  assert.ok(text.includes("contexts 12 (0 detached),"), text);
});

test("describeV8 takes the shapes v8 returns in this process", TODO, async () => {
  const { default: v8 } = await import("node:v8");
  const text = memoryReport.describeV8({ heap: v8.getHeapStatistics(), spaces: v8.getHeapSpaceStatistics() });
  assert.match(
    text,
    /^v8=\[physical \d+MiB, committed \d+MiB, malloced \d+MiB \(peak \d+MiB\), contexts \d+ \(\d+ detached\), old \d+MiB, new \d+MiB, code \d+MiB, large \d+MiB, other \d+MiB\]$/
  );
});

test("describeHandles counts by type, by count descending and then by name", TODO, () => {
  assert.equal(
    memoryReport.describeHandles(["Timeout", "TCPSocketWrap", "Timeout", "FSReqCallback"]),
    "handles=[Timeout 2, FSReqCallback 1, TCPSocketWrap 1]"
  );
});

test("describeHandles breaks a tie by name whatever the input order", TODO, () => {
  const expected = "handles=[B 2, A 1, C 1, D 1]";
  assert.equal(memoryReport.describeHandles(["D", "C", "B", "A", "B"]), expected);
  assert.equal(memoryReport.describeHandles(["B", "A", "B", "C", "D"]), expected);
  assert.equal(memoryReport.describeHandles(["A", "B", "C", "D", "B"]), expected);
});

test("describeHandles of none is handles=[]", TODO, () => {
  assert.equal(memoryReport.describeHandles([]), "handles=[]");
});

test("a thread's line carries v8 and handles right after arrayBuffers", TODO, () => {
  const line = threadLine({
    v8: { heap: heapStatistics, spaces: heapSpaces },
    handles: ["Timeout", "Timeout", "TCPSocketWrap"]
  });
  assert.equal(
    line,
    `memory (torrent worker): heap=50MiB/80MiB external=10MiB arrayBuffers=6MiB ${V8_CLAUSE} ` +
      "handles=[Timeout 2, TCPSocketWrap 1]; no torrent stores"
  );
});

test("a thread's line with extra keeps both clauses before the stores and the extra", TODO, () => {
  const line = threadLine({ v8: { heap: heapStatistics, spaces: heapSpaces }, handles: [], extra: "peers 0" });
  assert.equal(
    line,
    `memory (torrent worker): heap=50MiB/80MiB external=10MiB arrayBuffers=6MiB ${V8_CLAUSE} ` +
      "handles=[]; no torrent stores; peers 0"
  );
});

test("a thread's line has no small256KiB term even when mappings are passed", TODO, () => {
  const line = threadLine({ mappings, v8: { heap: heapStatistics, spaces: heapSpaces } });
  assert.doesNotMatch(line, /small256KiB|mappings=/);
});

test("the process line carries v8 and handles between arrayBuffers and anon", TODO, () => {
  const line = processLine({
    v8: { heap: heapStatistics, spaces: heapSpaces },
    handles: ["Timeout"]
  });
  assert.ok(
    line.startsWith(
      `memory: rss=300MiB heap=50MiB/80MiB external=10MiB arrayBuffers=6MiB ${V8_CLAUSE} handles=[Timeout 1] anon=200MiB mappings=[`
    ),
    line
  );
  assert.ok(line.includes("files 30MiB] small256KiB=300/70MiB; no torrent stores; "), line);
});

test("handles alone follow arrayBuffers when v8 is absent", TODO, () => {
  assert.ok(threadLine({ handles: ["Timeout"] }).includes("arrayBuffers=6MiB handles=[Timeout 1]; no torrent stores"));
  assert.doesNotMatch(threadLine({ handles: ["Timeout"] }), /v8=/);
});

test("v8 alone follows arrayBuffers when handles are absent", TODO, () => {
  const line = threadLine({ v8: { heap: heapStatistics, spaces: heapSpaces } });
  assert.ok(line.includes(`arrayBuffers=6MiB ${V8_CLAUSE}; no torrent stores`), line);
  assert.doesNotMatch(line, /handles=/);
});

test("absent inputs leave both lines exactly as before", TODO, () => {
  assert.equal(
    threadLine(),
    "memory (torrent worker): heap=50MiB/80MiB external=10MiB arrayBuffers=6MiB; no torrent stores"
  );
  const line = processLine();
  assert.doesNotMatch(line, /v8=|handles=/);
  assert.ok(
    line.startsWith("memory: rss=300MiB heap=50MiB/80MiB external=10MiB arrayBuffers=6MiB anon=200MiB mappings=["),
    line
  );
  assert.ok(line.includes("files 30MiB] small256KiB=300/70MiB; no torrent stores; "), line);
});
