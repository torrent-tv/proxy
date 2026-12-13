import { spawn } from "node:child_process";

function stopDirectChild(child) {
  const releasePipes = () => {
    // A descendant can still hold the other ends after the direct child exits.
    for (const stream of child.stdio ?? []) {
      stream?.destroy();
    }
  };
  if (child.exitCode !== null || child.signalCode !== null) {
    releasePipes();
    return;
  }
  child.once("exit", releasePipes);
  child.kill("SIGKILL");
}

/** Own disposable startup children until their process and streams close. */
export function createStartupProcessScope({ spawnChild = spawn } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const children = new Map();

  return {
    signal,
    spawn(...args) {
      signal.throwIfAborted();
      const child = spawnChild(...args);
      const closed = new Promise(resolve => {
        child.once("close", () => {
          children.delete(child);
          resolve();
        });
      });
      children.set(child, closed);
      return child;
    },
    abort() {
      if (signal.aborted) return;
      controller.abort();
      for (const child of children.keys()) {
        try {
          stopDirectChild(child);
        } catch {
          // A child can exit before the signal reaches it. Still wait for close.
        }
      }
    },
    async waitForChildren() {
      await Promise.all(children.values());
    }
  };
}
