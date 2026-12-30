// Fails the file of a check whose Fastify app answered an error that is no problem (RFC 9457, torrent-tv/meta#574,
// AC 6). `refuse-torrent.cjs` loads it, so it is in force in the process of every test file: Fastify publishes each app
// it makes on the channel `fastify.initialization`, whoever makes it.
//
// It sees the answers Fastify makes with a request; an answer a check's own fake reply holds is judged by
// `helpers/problem-answers.js` (`checkedReply`).
const { subscribe } = require("node:diagnostics_channel");

/** Whether a plain error fails the file. */
const IS_REFUSED = true;

const PROBLEM = /^application\/problem\+json(;|$)/;

/** The answers seen, each `METHOD path status content-type`. */
const plain = [];

/** The plain errors seen so far, which then no longer fail the file. */
exports.takePlainErrors = () => plain.splice(0);

subscribe("fastify.initialization", ({ fastify }) => {
  fastify.addHook("onResponse", (request, reply, done) => {
    const contentType = String(reply.getHeader("content-type") ?? reply.raw.getHeader("content-type") ?? "");
    if (reply.statusCode >= 400 && !PROBLEM.test(contentType)) {
      plain.push(`${request.method} ${request.url.split("?", 1)[0]} ${reply.statusCode} ${contentType || "without a content type"}`);
    }
    done();
  });
});

process.on("exit", () => {
  if (!IS_REFUSED || plain.length === 0) return;
  process.exitCode = 1;
  process.stderr.write(`errors answered without a problem body:\n${[...new Set(plain)].join("\n")}\n`);
});
