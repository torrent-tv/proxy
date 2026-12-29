// Deterministic cross-producer fixture for actual-event consumers. All clocks
// are intentionally unrelated, and shared operation ids are reused after exit.
export function actualTraceStream() {
  const streams = [];
  function stream(producer, incarnation, at, events) {
    const rows = [{ event: "stream", phase: "begin" }, ...events, { event: "stream", phase: "end" }];
    rows.forEach((row, index) => streams.push({ version: 2, producer, incarnation, at: at + index, sequence: index + 1,
      ...(index === rows.length - 1 ? { highWater: rows.length } : {}), ...row }));
  }
  const action = (page, originAt) => ({ event: "action", page, action: "frame-1", revision: 1, originAt });
  for (const [page, at] of [["page-a", 15], ["page-b", 80001]]) {
    stream("browser", page, at, [
      { ...action(page, at), phase: "begin", kind: "seek" },
      { ...action(page, at), phase: "end", kind: "seek", outcome: page === "page-a" ? "cancelled" : "success" }
    ]);
  }
  for (const [owner, at, pages] of [["worker-a", 900000, ["page-a", "page-b"]], ["worker-b", 0, ["page-a"]]]) {
    const job = { event: "job", job: "op-1", process: "W1", resource: "source-1" };
    const dep = page => ({ event: "dependency", jobOwner: owner, job: "op-1", page, action: "frame-1" });
    stream("worker", owner, at, [
      { ...job, phase: "start" },
      ...pages.map(page => ({ ...dep(page), phase: "attach" })),
      ...(pages.length > 1 ? [{ ...dep("page-a"), phase: "detach" }] : []),
      { ...job, phase: "end", outcome: "success" },
      ...pages.slice(pages.length > 1 ? 1 : 0).map(page => ({ ...dep(page), phase: "satisfy" }))
    ]);
  }
  return streams;
}
