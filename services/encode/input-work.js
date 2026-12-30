/** Request and physical copies have different lifetimes. A held part can outlive both. */
export function inputWork(observe, output, segment, copyService) {
  const file = output.file;
  if (!file || !observe) return;
  const start = (boundary, resource, fileIndex = file.fileIndex, sourceKey = file.sourceKey) => {
    const work = observe(sourceKey, "work", { boundary, resource, segment, fileIndex, outputId: output.id,
      viewerFileIndex: file.fileIndex });
    if (work?.job) return work;
  };
  const request = start(output.spec?.carries === "audio-only" ? "P8.a" : "P8.v", "input");
  if (!request) return;
  function child(process, resource, fileIndex, sourceKey) {
    const work = start(process, resource, fileIndex, sourceKey);
    work?.relate("envelope", request);
    return work;
  }
  return {
    request,
    child,
    memory(bytes, source, from, existing = false) {
      const work = child("Memory", "input-memory", source?.fileIndex, source?.sourceKey);
      if (!work) return;
      const claim = work.job;
      const edge = (phase, owner = work, reason) => owner.write("work-claim", {
        claim, resource: "input-memory", kind: "memory", phase, amount: bytes, unit: "bytes", ...(reason ? { reason } : {})
      });
      edge(existing ? "held" : "requested");
      return {
        claim,
        grant: () => edge("granted"),
        reuse: owner => edge("reused", owner),
        withdraw: owner => edge("withdrawn", owner, "stopped"),
        demand(owner, phase, ranges) {
          for (const [first, last] of ranges) {
            work.range(phase, "file", source.fileIndex, first, last + 1, { demand: owner.job });
          }
        },
        residence(phase) { work.range(phase, "file", source.fileIndex, from, from + bytes); },
        refuse() { edge("refused", work, "capacity"); work.end("failed", "capacity"); },
        release() { edge("released"); work.end(); }
      };
    },
    copy(source, ranges, deferred) {
      const work = child(deferred ? "Stretch" : "Header", copyService, source.fileIndex, source.sourceKey);
      if (!work) return;
      const kind = deferred ? "stretch-copy" : "header-copy";
      const total = ranges.reduce((sum, [from, end]) => sum + end - from + 1, 0);
      work.member("join", "competing");
      const at = work.now();
      work.observation(kind, { sampleEnd: at, unit: "bytes", total, done: 0, remaining: total, calibration: "copy-boundary" });
      for (const [from, end] of ranges) work.range("demand-add", "file", source.fileIndex, from, end + 1, { demand: work.job });
      return {
        work,
        residence(phase) {
          for (const [from, end] of ranges) work.range(phase, "file", source.fileIndex, from, end + 1);
        },
        finish(ok) {
          // The reader answers a batch, not its progress or when it spent CPU,
          // waited on storage, or queued behind another request.
          if (ok) {
            work.observation(kind, { unit: "bytes", total, done: total, remaining: 0, calibration: "copy-boundary" });
          }
          work.observation(kind, { reason: "not-observed" });
          for (const [from, end] of ranges) {
            work.range("demand-remove", "file", source.fileIndex, from, end + 1, { demand: work.job });
          }
          work.member("leave", "competing");
          work.end(ok ? "success" : "failed");
        }
      };
    }
  };
}
