import { closeLogFile, closeRepeatCounts, logger } from "../../utils/logger.js";

const WORKER_ENDED = "torrent-worker-ended";
// RFC 6455 §7.4.1: unexpected condition prevented the connection from continuing.
const TUNNEL_ERROR = 1011;

/** Coordinate process shutdown and expose the failure to the liveness routes. */
export function createProxyShutdown({ disconnectTunnel, closeResources, exit }) {
  let cause;
  let completion;

  function reportTunnelFailure(error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`Tunnel shutdown failed: ${message}`);
  }

  async function finish({ signal, healthReason }) {
    let failed = false;
    try {
      if (healthReason) {
        await disconnectTunnel(TUNNEL_ERROR, healthReason);
      } else {
        logger.warn(`Received ${signal}, shutting down...`);
        // Start the graceful close, but let local cleanup finish if the peer stalls.
        void Promise.resolve(disconnectTunnel()).catch(reportTunnelFailure);
      }
    } catch (error) {
      failed = true;
      reportTunnelFailure(error);
    }

    try {
      await closeResources();
    } catch (error) {
      failed = true;
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`Shutdown failed: ${message}`);
    }
    // The counts of held-back lines live only in the logger's table; after the resources, whose closing may log.
    closeRepeatCounts();
    // The file is an asynchronous stream: `exit` ends the process, so the closing lines are finished first.
    await closeLogFile();
    exit(failed || healthReason ? 1 : 0);
  }

  function start(nextCause) {
    if (!completion) {
      // Latch the first cause before starting any cleanup, which can reenter.
      cause = nextCause;
      completion = Promise.resolve().then(() => finish(cause));
      if (cause.healthReason) {
        logger.error(`torrent-worker: thread ended on its own with code ${cause.code}; shutting down (${cause.healthReason}).`);
      }
    }
    return completion;
  }

  return {
    getHealthReason: () => cause?.healthReason ?? null,
    isShuttingDown: () => cause !== undefined,
    onWorkerEnded: code => start({ code, healthReason: WORKER_ENDED }),
    shutdown: signal => start({ signal })
  };
}

/** Cancel startup measurements and close any application that startup returns. */
export function createServerStartupCleanup({ startupProcesses }) {
  let startup;
  let managed = false;
  let closing;

  async function closeStartup() {
    startupProcesses.abort();
    let started;
    try {
      started = await startup;
    } catch (error) {
      if (error !== startupProcesses.signal.reason) throw error;
    } finally {
      await startupProcesses.waitForChildren();
    }
    if (managed) await started?.app.close();
  }

  return {
    track(startupPromise) {
      startup = startupPromise;
    },
    onManagedStartup() {
      managed = true;
    },
    close() {
      return closing ??= closeStartup();
    }
  };
}

/** Force active HTTP responses closed only when the proxy is unavailable. */
export function installFatalHttpClose(app, getHealthReason) {
  app.addHook("preClose", async () => {
    // Fastify marks itself closing before preClose and drains connections
    // before onClose. A held response could otherwise prevent resource cleanup.
    if (getHealthReason?.()) {
      app.server.closeAllConnections();
    }
  });
}
