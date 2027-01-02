// Checks test-double disposition in committed proxy no-torrent test blobs (#629).
// Usage: node scripts/check-test-doubles.mjs <base> <head>
// Exit 0: clean, 1: missing or invalid justification, 2: invalid check input.
import { spawnSync } from 'node:child_process';
import { unmarkedReplacements } from './test-double-sites.mjs';
import { registryChecker, registryPath, RegistryViolation } from './test-double-registry.mjs';

const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DIFF_HEADER = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([ADMT]|R\d{1,3})$/;
const REGULAR = new Set(['100644', '100755']);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
// Escape controls and '[' (part of the legacy GitHub workflow command prefix).
const data = (value) => JSON.stringify(value).replace(/[\u005b\u007f-\u009f\u2028\u2029]/g,
  (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
const requireVersion2 = true;
const checkedPath = (path) => /^test\/no-torrent\/.+\.(?:js|mjs)$/.test(path);
const ownerPath = (path) => /^test\/no-torrent\/.+\.(?:js|mjs|cjs)$/.test(path);

function gitBytes(...args) {
  const r = spawnSync('git', ['--no-replace-objects', ...args], {
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    maxBuffer: 1 << 28,
  });
  if (r.error || r.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${data(r.error?.message ?? r.stderr.toString().trim())}`);
  }
  return r.stdout;
}

const git = (...args) => utf8.decode(gitBytes(...args));

function revision(input) {
  if (!input || input.startsWith('-')) throw new Error('expected two commit revisions');
  const id = git('rev-parse', '--verify', '--end-of-options', `${input}^{commit}`).trimEnd();
  if (!OID.test(id)) throw new Error('Git returned an invalid commit ID');
  return id;
}

function introduced(base, head) {
  const commits = [];
  let parent = base;
  const history = git('rev-list', '--topo-order', '--reverse', '--parents', `${base}..${head}`, '--').trimEnd();
  for (const row of history ? history.split('\n') : []) {
    const [commit, actualParent, ...others] = row.split(' ');
    if (!OID.test(commit) || actualParent !== parent || others.length) {
      throw new Error('base and head must bound a linear history with no introduced merge commits');
    }
    commits.push([parent, commit]);
    parent = commit;
  }
  if (parent !== head) throw new Error('base must be an ancestor of head');
  return commits;
}

function* changes(parent, commit) {
  const raw = git('diff-tree', '--no-commit-id', '-r', '--raw', '--no-abbrev', '-z', '-M',
    '--no-ext-diff', '--no-textconv', '--no-relative', '--ignore-submodules=none', parent, commit, '--');
  if (!raw) return;
  const fields = raw.split('\0');
  if (fields.pop() !== '') throw new Error('unterminated Git diff record');
  for (let i = 0; i < fields.length;) {
    const match = fields[i++].match(DIFF_HEADER);
    if (!match) throw new Error('invalid Git diff header');
    const [, oldMode, newMode, oldId, newId, status] = match;
    const from = fields[i++];
    const to = status.startsWith('R') ? fields[i++] : from;
    if (!from || !to || !OID.test(oldId) || !OID.test(newId)) throw new Error('invalid Git diff record');
    const before = status !== 'A' && checkedPath(from) ? { path: from, mode: oldMode, id: oldId } : null;
    const after = status !== 'D' && checkedPath(to) ? { path: to, mode: newMode, id: newId } : null;
    yield { before, after, rename: status === 'R100' && oldId === newId && oldMode === newMode ? [from, to] : null };
  }
}

const registryName = Buffer.from(registryPath);
const registryPrefix = Buffer.from(registryPath + '/');
function present(raw) {
  for (let start = 0; start < raw.length;) {
    const end = raw.indexOf(0, start), tab = raw.indexOf(9, start);
    if (end < 0 || tab < 0 || tab >= end) throw new Error('invalid Git tree record');
    const path = raw.subarray(tab + 1, end);
    if (path.equals(registryName) || path.subarray(0, registryPrefix.length).equals(registryPrefix)) return true;
    start = end + 1;
  }
  return false;
}
function tree(bytes) {
  const files = new Map();
  const raw = utf8.decode(bytes);
  if (!raw) return files;
  const records = raw.split('\0');
  if (records.pop() !== '') throw new Error('unterminated Git tree record');
  for (const record of records) {
    const match = record.match(/^(\d{6}) (?:blob|commit|tree) ([0-9a-f]+)\t([\s\S]+)$/);
    if (!match || !OID.test(match[2]) || files.has(match[3])) throw new Error('invalid Git tree entry');
    const [, mode, id, path] = match;
    files.set(path, { mode, id, path });
  }
  return files;
}

function read({ path, mode, id }, maxBytes) {
  if (!REGULAR.has(mode)) throw new Error(`${data(path)}: expected a regular file, got Git mode ${mode}`);
  if (maxBytes === undefined) {
    if (git('cat-file', '-t', id).trimEnd() !== 'blob') throw new Error(`${data(path)}: expected a Git blob`);
    return git('cat-file', 'blob', id);
  }
  // The batch header reports the object's actual type and size along with its
  // bytes. Verify the framing and cap stdout before decoding the source.
  const r = spawnSync('git', ['--no-replace-objects', 'cat-file', '--batch'], {
    input: id + '\n', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }, maxBuffer: maxBytes + 1024,
  });
  if (r.error || r.status !== 0) throw new Error(`${data(path)}: cannot read bounded Git blob: ${data(r.error?.message ?? r.stderr.toString().trim())}`);
  const end = r.stdout.indexOf(10);
  const header = end < 0 ? [] : r.stdout.subarray(0, end).toString('ascii').split(' ');
  const size = Number(header[2]);
  if (header.length !== 3 || header[0] !== id || header[1] !== 'blob' || !/^\d+$/.test(header[2])
      || !Number.isSafeInteger(size) || size < 0 || size > maxBytes
      || r.stdout.length !== end + size + 2 || r.stdout.at(-1) !== 10) {
    throw new Error(`${data(path)}: invalid or oversized Git blob`);
  }
  try {
    return utf8.decode(r.stdout.subarray(end + 1, end + 1 + size));
  } catch {
    throw new Error(`${data(path)}: invalid UTF-8 Git blob`);
  }
}

function sites({ path, mode, id }) {
  if (!REGULAR.has(mode)) throw new Error(`${data(path)}: expected a regular file, got Git mode ${mode}`);

  try {
    return unmarkedReplacements(read({ path, mode, id }));
  } catch (error) {
    const location = Number.isInteger(error.loc?.line) && error.loc.line >= 1
      && Number.isInteger(error.loc?.column) && error.loc.column >= 0
      ? `:${error.loc.line}:${error.loc.column + 1}` : '';
    throw new Error(`${data(path)}${location}: cannot inspect blob ${id}: ${data(error.message)}`);
  }
}

function committedAuditTree(commit) {
  if (revision(commit) !== commit) throw new Error('audit provenance must name the exact committed source');
  return tree(gitBytes('ls-tree', '-r', '-z', '--full-tree', commit, '--'));
}

function check(base, head) {
  let violations = 0;
  let trees = new Map();
  const cachedTree = (commit) => {
    if (!trees.has(commit)) {
      const raw = gitBytes('ls-tree', '-r', '-z', '--full-tree', commit, '--');
      trees.set(commit, { raw, present: present(raw) });
    }
    return trees.get(commit);
  };
  const registry = registryChecker({ tree: (commit) => {
    const entry = cachedTree(commit);
    return entry.files ??= tree(entry.raw);
  }, read, checkedPath, ownerPath, data, auditTree: committedAuditTree, requireVersion2 });
  for (const [parent, commit] of introduced(base, head)) {
    const beforeTree = cachedTree(parent), afterTree = cachedTree(commit);
    const edits = [...changes(parent, commit)];
    if (requireVersion2 || beforeTree.present || afterTree.present) {
      registry(parent, commit, new Map(edits.flatMap(({ rename }) => rename ? [rename] : [])));
    } else {
      for (const { before, after } of edits) {
        if (!after) continue;
        const legacy = new Map();
        for (const { fingerprint } of before ? sites(before) : []) {
          legacy.set(fingerprint, (legacy.get(fingerprint) ?? 0) + 1);
        }
        for (const { line, column, fingerprint } of sites(after)) {
          const allowance = legacy.get(fingerprint) ?? 0;
          if (allowance) {
            legacy.set(fingerprint, allowance - 1);
          } else {
            console.error(`${data(after.path)}:${line}:${column}: missing or invalid test-double justification (${commit})`);
            violations++;
          }
        }
      }
    }
    trees = new Map([[commit, afterTree]]);
  }
  return violations;
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 2) throw new Error('usage: node scripts/check-test-doubles.mjs <base> <head> | --derive-index <commit>');
  if (args[0] === '--derive-index') {
    const registry = registryChecker({ tree: commit => tree(gitBytes('ls-tree', '-r', '-z', '--full-tree', commit, '--')), read, checkedPath, ownerPath, data });
    console.log(JSON.stringify(registry.deriveIndex(revision(args[1])), null, 2));
  } else if (check(...args.map(revision))) process.exitCode = 1;
  else console.log('test doubles: all new or changed detected replacements carry a justification');
} catch (error) {
  console.error(`check-test-doubles: ${error.message}`);
  process.exitCode = error instanceof RegistryViolation ? 1 : 2;
}
