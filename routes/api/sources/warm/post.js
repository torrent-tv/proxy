import { replyProblem } from "../../../../services/server/http-responses.js";

/** Compatibility acknowledgement: source preparation is owned by present viewers. */
export async function handleApiSourceWarmPost(req, reply, { sourceRegistry, viewers }) {
  const sourceKey = typeof req.params.sourceKey === "string" ? req.params.sourceKey.trim() : "";
  if (!sourceKey) return replyProblem(reply, 400, { detail: "sourceKey is required." });
  if (!sourceRegistry.get(sourceKey)) return replyProblem(reply, 404, { detail: "Source key was not found." });
  const started = (viewers?.forSource(sourceKey).length ?? 0) > 0;
  return reply.send({ started, swarm: started, edges: false, fill: false });
}
