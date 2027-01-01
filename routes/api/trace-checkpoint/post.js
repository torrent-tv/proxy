import { readCaptureCheckpointReceipt } from "../../../contract/envelope.js";
import { actualTraceRecordKey } from "../../../contract/actual-trace.js";
import { parseCaptureJson, readCaptureControlBody } from "../../../utils/trace-capture-control.js";

import { replyProblem } from "../../../services/server/http-responses.js";

const PATH = "/api/trace-checkpoint";
const deny = reply => replyProblem(reply.header("cache-control", "no-store"), 404);

export async function installTraceCheckpointRoute(app, { traceCaptureControl }) {
  await app.register(async scope => {
    scope.removeContentTypeParser("application/json");
    scope.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
      done(null, parseCaptureJson(body) ?? null);
    });
    scope.setErrorHandler((_error, _request, reply) => deny(reply));
    scope.post(PATH, { bodyLimit: 2048 }, async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (request.url !== PATH || !/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? "") ||
          Object.keys(request.headers).some(key => key.startsWith("x-ttv-wait-") || key.startsWith("x-ttv-actual-") || key.startsWith("x-ttv-opening-"))) return deny(reply);
      const body = readCaptureControlBody(request.body);
      if (!body) return deny(reply);
      const abort = new AbortController();
      const cancel = () => abort.abort();
      request.raw.once("aborted", cancel);
      reply.raw.once("close", cancel);
      try {
        const receipt = readCaptureCheckpointReceipt(await traceCaptureControl.checkpoint(body, { signal: abort.signal }));
        if (abort.signal.aborted || !receipt) return deny(reply);
        const { worker: _worker, proxy: _proxy, ...echo } = receipt;
        if (actualTraceRecordKey(echo) !== actualTraceRecordKey(body.request)) return deny(reply);
        return reply.send(receipt);
      } catch { return deny(reply); }
      finally {
        request.raw.removeListener("aborted", cancel);
        reply.raw.removeListener("close", cancel);
      }
    });
  });
}
