/** Subscribe before checking; pending source declarations have no elapsed deadline. */
export function waitForPlan({ read, subscribe, signal, openingOperation, retries }) {
  return new Promise((resolve, reject) => {
    let done = false, running = false, changed = false, unsubscribe;
    let attempted = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      unsubscribe?.();
      signal?.removeEventListener("abort", aborted);
      if (!error) {
        retries?.settle("success");
        openingOperation?.finish("success");
      } else if (signal?.aborted || error.name === "AbortError" || error.code === "SOURCE_FORGOTTEN") {
        openingOperation?.finish("cancelled", "stale-result", "discard");
      } else {
        retries?.settle("failed", "invalid-result");
        openingOperation?.finish("failed", "invalid-result");
      }
      // A queued notification which did not enter another real read earns no dispatch.
      retries?.cancel();
      if (error) reject(error); else resolve(value);
    };
    const aborted = () => finish(new DOMException("Playback preparation was cancelled.", "AbortError"));
    const pump = async () => {
      if (done || running) return;
      running = true;
      try {
        do {
          changed = false;
          if (retries) {
            if (attempted) retries.dispatch("resource-changed");
            attempted = true;
          }
          const plan = await read();
          if (!plan.pending) finish(null, plan);
          else if (!done) {
            retries?.settle("pending", "pending-result");
            openingOperation?.mark("suspend", { reason: "pending-result" });
          }
        } while (changed && !done);
      } catch (error) { finish(error); }
      finally {
        running = false;
        if (changed && !done) void pump();
      }
    };
    signal?.addEventListener("abort", aborted, { once: true });
    if (signal?.aborted) { aborted(); return; }
    try {
      unsubscribe = subscribe(result => {
        if (result?.kind === "cancelled") {
          if (result.reason === "source-forgotten") {
            const error = new Error("Playback source was forgotten.");
            error.code = "SOURCE_FORGOTTEN";
            finish(error);
          } else aborted();
          return;
        }
        if (!changed && attempted && !done) retries?.wake("resource-changed");
        changed = true;
        void pump();
      });
      if (done) unsubscribe?.();
      else void pump();
    } catch (error) { finish(error); }
  });
}
