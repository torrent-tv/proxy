// Exact committed source ownership and cleanup-on-touch for #629.
// Syntax and source identity are machine-checkable; necessity and removal of
// arbitrary manual doubles remain the independent reviewer's responsibility.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseExpressionAt } from 'acorn';
import { replacementSites } from './test-double-sites.mjs';

const MAX_BLOB = 16 * 1024 * 1024;
const MAX_OWNERS = 16384;
const MAX_LOCATORS = 128;
const MAX_FILES = 16384;
const MAX_LEADS = 16384;
const MAX_AUDIT_TREES = 512;
const MAX_AUDIT_TREE_ENTRIES = 1024 * 1024;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ID = /^[a-z0-9][a-z0-9.-]{0,79}$/;
const MODES = new Set(['100644', '100755']);
const CLASSES = new Set(['unmapped', 'registered-pending', 'registered-verified']);
const HASH = /^[0-9a-f]{64}$/;
const RETAIN = 'verified-retain';
const STATUSES = new Set([RETAIN, 'candidate-remove-or-narrow', 'unresolved']);
const REASONS = new Set([
  'unsafe-external', 'uncontrolled-nondeterminism', 'unreachable-fault',
  'unavailable-dependency', 'measured-cost',
]);
export const registryPath = 'test-double-registry.json';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonblank = (v) => typeof v === 'string' && v.trim().length > 0;
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const keys = (v, fields) => object(v) && Object.keys(v).length === fields.length
  && fields.every((field) => Object.hasOwn(v, field));
const validHash = (v) => typeof v === 'string' && HASH.test(v);
const validPath = (v) => typeof v === 'string' && !/[\\\u0000-\u001f\u007f-\u009f]/.test(v)
  && v.split('/').every((part) => part && part !== '.' && part !== '..');

export class RegistryViolation extends Error {}
const invalid = (message) => { throw new Error(message); };
const violation = (message) => { throw new RegistryViolation(message); };

const validId = (v) => typeof v === 'string' && ID.test(v);
const validOid = (v) => typeof v === 'string' && OID.test(v);
function locator(l) {
  if (!keys(l, ['path', 'anchor', 'bytes', 'sha256']) || !validPath(l.path)
    || typeof l.anchor !== 'string' || !integer(Buffer.byteLength(l.anchor), 1, 4096)
    || Buffer.from(l.anchor).toString('utf8') !== l.anchor
    || !integer(l.bytes, Buffer.byteLength(l.anchor), 262144) || !validHash(l.sha256)) invalid('invalid registry source locator');
}
function idList(list, min = 0) {
  return Array.isArray(list) && integer(list.length, min, MAX_LOCATORS)
    && list.every(validId) && new Set(list).size === list.length;
}
function sourceAnchors(source, allowEmpty) {
  if (!validPath(source.path) || !validOid(source.blob) || !Array.isArray(source.anchors)
    || !integer(source.anchors.length, allowEmpty ? 0 : 1, MAX_LOCATORS)) invalid('invalid audit source anchor scope');
  for (const l of source.anchors) {
    locator(l);
    if (l.path !== source.path) invalid('audit source anchor path differs from scope');
  }
  if (new Set(source.anchors.map(l => JSON.stringify([l.anchor, l.bytes, l.sha256]))).size !== source.anchors.length)
    invalid('duplicate audit source anchor');
}
function pendingSchema(files) {
  if (!Array.isArray(files) || files.length > MAX_FILES) invalid('invalid pending file index size');
  const paths = new Set(), ids = new Set(), claims = new Set();
  for (const file of files) {
    if (!keys(file, ['path', 'blob', 'mode', 'direct', 'leads']) || !validPath(file.path)
      || paths.has(file.path) || !(file.blob === null && file.mode === null || validOid(file.blob) && MODES.has(file.mode))
      || !Array.isArray(file.direct) || file.direct.length > MAX_OWNERS
      || !Array.isArray(file.leads) || file.leads.length > MAX_LEADS) invalid('invalid or duplicate pending file index path/blob/mode');
    paths.add(file.path);
    const groups = new Set();
    for (const g of file.direct) {
      if (!keys(g, ['classification', 'fingerprint', 'count']) || !CLASSES.has(g.classification)
        || !validHash(g.fingerprint) || !integer(g.count, 1, Number.MAX_SAFE_INTEGER)) invalid('invalid direct index group');
      const key = JSON.stringify([g.classification, g.fingerprint]);
      if (groups.has(key)) invalid('duplicate direct index group');
      groups.add(key);
    }
    for (const lead of file.leads) {
      if (!keys(lead, ['id', 'class', 'provenance', 'owners', 'disposition']) || !validId(lead.id)
        || ids.has(lead.id) || !['candidate', 'unresolved', 'review-lead'].includes(lead.class)
        || !idList(lead.owners)) invalid('invalid or duplicate audit lead identity');
      ids.add(lead.id);
      if (ids.size > MAX_LEADS) invalid('audit lead limit exceeded');
      const p = lead.provenance;
      if (!keys(p, ['commit', 'blob', 'path', 'report', 'key', 'anchors']) || !validOid(p.commit)
        || typeof p.report !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p.report) || !nonblank(p.key)) invalid('invalid audit provenance');
      sourceAnchors(p, lead.class === 'review-lead');
      const claim = JSON.stringify([p.commit, p.blob, p.path, p.report, p.key, lead.class]);
      if (claims.has(claim)) invalid('duplicate audit provenance');
      claims.add(claim);
      if (lead.disposition === null) continue;
      const d = lead.disposition;
      if (!keys(d, ['blob', 'items']) || !(d.blob === null || validOid(d.blob))
        || !Array.isArray(d.items) || !integer(d.items.length, 1, MAX_LOCATORS)) invalid('invalid audit lead disposition');
      const items = new Set();
      for (const item of d.items) {
        if (!object(item) || !validId(item.id) || items.has(item.id)) invalid('invalid or duplicate audit disposition item');
        items.add(item.id);
        if (item.kind === 'mapped') {
          if (!keys(item, ['id', 'kind', 'owners']) || !idList(item.owners, 1)) invalid('invalid mapped audit owner disposition');
          continue;
        }
        const fields = ['id', 'kind', 'evidence', 'source'];
        if (item.kind === 'removed' || item.kind === 'retained-manual') fields.push('collaborator', 'preserves');
        if (item.kind === 'retained-manual') fields.push('reason');
        if (!['removed', 'nonreplacement', 'retained-manual'].includes(item.kind) || !keys(item, fields) || !nonblank(item.evidence)
          || (fields.includes('collaborator') && (!nonblank(item.collaborator) || !nonblank(item.preserves)))
          || (fields.includes('reason') && !REASONS.has(item.reason))) invalid('invalid audit disposition reason or rationale');
        if (!keys(item.source, ['path', 'blob', 'anchors'])) invalid('invalid audit disposition source');
        sourceAnchors(item.source, item.kind !== 'retained-manual' && lead.class === 'review-lead');
      }
    }
  }
}

function parseRegistry(source) {
  if (Buffer.byteLength(source) > MAX_BLOB) invalid('registry exceeds 16 MiB');
  let value, ast;
  try {
    value = JSON.parse(source);
    // JSON.parse alone silently accepts duplicate keys, including escaped keys.
    ast = parseExpressionAt(source, 0, { ecmaVersion: 'latest' });
  } catch {
    invalid('invalid registry JSON');
  }
  const nodes = [ast];
  while (nodes.length) {
    const node = nodes.pop();
    if (node.type === 'ObjectExpression') {
      const names = new Set();
      for (const property of node.properties) {
        const name = property.key.value;
        if (names.has(name)) invalid('duplicate registry JSON key');
        names.add(name);
        nodes.push(property.value);
      }
    } else if (node.type === 'ArrayExpression') {
      for (const element of node.elements) nodes.push(element);
    }
  }
  if (!(value?.version === 1 && keys(value, ['version', 'owners'])
    || value?.version === 2 && keys(value, ['version', 'owners', 'pendingFiles']))
    || !Array.isArray(value.owners) || value.owners.length > MAX_OWNERS) invalid('invalid registry schema/version');
  const ids = new Set();
  for (const row of value.owners) {
    const fields = ['id', 'status', 'owner', 'components', 'sites', 'collaborator'];
    if (!object(row) || !STATUSES.has(row.status)) invalid('invalid registry owner status');
    const retained = row.status === RETAIN;
    fields.push(...(retained ? ['reason', 'evidence', 'preserves'] : ['note']));
    if (!keys(row, fields) || typeof row.id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(row.id)
      || ids.has(row.id) || !nonblank(row.collaborator)
      || (retained ? !REASONS.has(row.reason) || !nonblank(row.evidence) || !nonblank(row.preserves) : !nonblank(row.note))) {
      invalid('invalid or duplicate registry owner identity/rationale');
    }
    ids.add(row.id);
    for (const list of [row.owner, row.components]) {
      if (!Array.isArray(list) || !integer(list.length, 1, MAX_LOCATORS)) invalid('invalid registry locator count');
      for (const l of list) locator(l);
    }
    if (!Array.isArray(row.sites) || row.sites.length > MAX_LOCATORS) invalid('invalid registry direct groups');
    const groups = new Set();
    for (const site of row.sites) {
      if (!keys(site, ['owner', 'fingerprint', 'count']) || !integer(site.owner, 0, row.owner.length - 1)
        || !validHash(site.fingerprint) || !integer(site.count, 1, Number.MAX_SAFE_INTEGER)) invalid('invalid registry direct group');
      const key = JSON.stringify([site.owner, site.fingerprint]);
      if (groups.has(key)) invalid('duplicate registry direct group');
      groups.add(key);
    }
  }
  if (value.version === 2) pendingSchema(value.pendingFiles);
  return value;
}

const add = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};
const count = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
const sameCounts = (a, b) => a.size === b.size && [...a].every(([key, n]) => b.get(key) === n);
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

function byteSites(source) {
  const sites = replacementSites(source);
  // AST positions are UTF-16; walk the sorted endpoints once rather than
  // repeatedly encoding the entire prefix of a large source file.
  const offsets = [...new Set(sites.flatMap(({ start, end }) => [start, end]))].sort((a, b) => a - b);
  const positions = new Map();
  let previous = 0, bytes = 0;
  for (const offset of offsets) {
    bytes += Buffer.byteLength(source.slice(previous, offset));
    positions.set(offset, bytes);
    previous = offset;
  }
  return sites.map((site) => ({ ...site, start: positions.get(site.start), end: positions.get(site.end),
    fingerprint: digest(site.fingerprint) }));
}

export function registryChecker({ tree, read, checkedPath, data, auditTree = tree, requireVersion2 = false,
  ownerPath = (path) => checkedPath(path) || /^tools\/.+\.test\.(?:js|mjs)$/.test(path) }) {
  const blobs = new Map();
  const parsed = new Map();
  const anchors = new Map();
  const snapshots = new Map();
  const retired = new Set();
  const auditTrees = new Map();
  let auditTreeEntries = 0;
  function historicalTree(commit) {
    if (!auditTrees.has(commit)) {
      if (auditTrees.size >= MAX_AUDIT_TREES) invalid('audit provenance commit limit exceeded');
      const files = auditTree(commit);
      auditTreeEntries += files.size;
      if (auditTreeEntries > MAX_AUDIT_TREE_ENTRIES) invalid('audit provenance tree entry limit exceeded');
      auditTrees.set(commit, files);
    }
    return auditTrees.get(commit);
  }

  let cachedBytes = 0, searchedBytes = 0;
  function blob(entry) {
    if (!['100644', '100755'].includes(entry.mode)) invalid(`${data(entry.path)}: expected a regular file, got Git mode ${entry.mode}`);
    if (!blobs.has(entry.id)) {
      const source = read(entry, MAX_BLOB);
      const bytes = Buffer.from(source);
      cachedBytes += bytes.length;
      if (cachedBytes > 256 * 1024 * 1024) invalid('registry source cache exceeds 256 MiB');
      blobs.set(entry.id, { source, bytes });
    }
    return blobs.get(entry.id);
  }

  function resolve(files, locator, path = locator.path) {
    const entry = files.get(path);
    if (!entry) return null;
    const { bytes } = blob(entry);
    const key = JSON.stringify([entry.id, locator.anchor, locator.bytes]);
    if (!anchors.has(key)) {
      searchedBytes += bytes.length;
      if (searchedBytes > 4 * 1024 * 1024 * 1024) invalid('registry anchor search exceeds 4 GiB total source bytes');
      const start = bytes.indexOf(locator.anchor);
      if (start < 0) anchors.set(key, null);
      else if (bytes.indexOf(locator.anchor, start + 1) >= 0) anchors.set(key, false);
      else {
        const end = start + locator.bytes;
        anchors.set(key, end <= bytes.length ? { start, end, sha256: digest(bytes.subarray(start, end)) } : null);
      }
    }
    const span = anchors.get(key);
    return span && span.sha256 === locator.sha256 ? { ...span, path } : span === false ? false : null;
  }

  function snapshot(commit, exportOnly = false) {
    if (snapshots.has(commit)) return snapshots.get(commit);
    const files = tree(commit);
    const registry = files.get(registryPath);
    if (!registry && [...files.keys()].some((path) => path.startsWith(registryPath + '/'))) invalid('registry must be a regular file');
    const rows = new Map(), ownership = new Map(), unmapped = [];
    const document = registry ? parseRegistry(blob(registry).source) : { version: 0, owners: [] };
    if (registry) {
      for (const row of document.owners) {
        const locate = (locators, isOwner) => {
          const seen = new Set();
          return locators.map((l, index) => {
            if (isOwner && !ownerPath(l.path)) invalid('registry owner outside test scope');
            const span = resolve(files, l);
            if (!span) violation(`${row.id} ${data(l.path)}: ${span === false ? 'ambiguous' : 'missing or stale'} source locator`);
            const key = JSON.stringify([span.path, span.start, span.end]);
            if (seen.has(key)) violation(`${row.id}: duplicate source locator`);
            seen.add(key);
            if (isOwner) add(ownership, l.path, { ...span, row, index, actual: new Map() });
            return span;
          });
        };
        const owner = locate(row.owner, true);
        const components = locate(row.components, false);
        rows.set(row.id, { row, owner, components, direct: [] });
      }
    }
    for (const spans of ownership.values()) {
      spans.sort((a, b) => a.start - b.start);
      for (let i = 1; i < spans.length; i++) if (overlaps(spans[i - 1], spans[i])) violation('overlapping registry ownership');
    }
    for (const [path, entry] of files) {
      if (!checkedPath(path)) continue;
      const { source } = blob(entry);
      if (!parsed.has(entry.id)) {
        try {
          parsed.set(entry.id, byteSites(source));
        } catch (error) {
          const loc = error.loc ? `:${error.loc.line}:${error.loc.column + 1}` : '';
          invalid(`${data(path)}${loc}: cannot inspect blob ${entry.id}: ${data(error.message)}`);
        }
      }
      const spans = ownership.get(path) ?? [];
      let i = 0;
      for (const site of parsed.get(entry.id)) {
        while (i < spans.length && spans[i].end <= site.start) i++;
        const span = spans[i];
        if (span && overlaps(span, site)) {
          if (site.start < span.start || site.end > span.end) violation(`${data(path)}:${site.line}:${site.column}: replacement crosses registry owner boundary`);
          count(span.actual, site.fingerprint);
          rows.get(span.row.id).direct.push({ ...site, path });
        } else unmapped.push({ ...site, path });
      }
    }
    for (const spans of ownership.values()) {
      for (const span of spans) {
        const expected = new Map(span.row.sites.filter((s) => s.owner === span.index).map((s) => [s.fingerprint, s.count]));
        if (!sameCounts(expected, span.actual)) violation(`${span.row.id} ${data(span.path)}: registry direct group/cardinality mismatch`);
      }
    }
    const result = { files, rows, ownership, unmapped, present: Boolean(registry), version: document.version,
      derived: derive(files, rows, unmapped), index: new Map(), leads: new Map() };
    if (document.version === 2 && !exportOnly) validateIndex(result, document.pendingFiles);
    snapshots.set(commit, result);
    return result;
  }

  function derive(files, rows, unmapped) {
    const byPath = new Map();
    const file = path => {
      if (!byPath.has(path)) byPath.set(path, { path, blob: files.get(path).id, mode: files.get(path).mode,
        groups: new Map(), pending: new Set() });
      return byPath.get(path);
    };
    const direct = (site, classification) => {
      count(file(site.path).groups, JSON.stringify([classification, site.fingerprint]));
    };
    for (const site of unmapped) direct(site, 'unmapped');
    for (const [id, info] of rows) {
      const verified = info.row.status === RETAIN;
      for (const site of info.direct) direct(site, verified ? 'registered-verified' : 'registered-pending');
      if (!verified) for (const span of info.owner) file(span.path).pending.add(id);
    }
    for (const row of byPath.values()) {
      row.direct = [...row.groups].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, n]) => {
        const [classification, fingerprint] = JSON.parse(key);
        return { classification, fingerprint, count: n };
      });
    }
    return byPath;
  }
  const outstanding = lead => lead.disposition === null || lead.disposition.items.some(item => item.kind === 'retained-manual');
  const pendingDirect = row => row?.direct.some(g => g.classification !== 'registered-verified');
  function validateIndex(state, pendingFiles) {
    for (const row of pendingFiles) {
      const path = row.path, entry = state.files.get(path), derived = state.derived.get(path);
      if (!ownerPath(path) && !checkedPath(path)) invalid('pending file index outside trusted test scope');
      if (row.blob === null) {
        if (entry || row.direct.length || !row.leads.length || row.leads.some(outstanding)) violation('invalid deleted-file tombstone or pending disposition');
      } else if (!entry || row.blob !== entry.id || row.mode !== entry.mode) violation('pending file index committed blob/mode identity mismatch');
      const groups = new Map(row.direct.map(g => [JSON.stringify([g.classification, g.fingerprint]), g.count]));
      if (!sameCounts(derived?.groups ?? new Map(), groups)) violation('derived direct group classification/cardinality mismatch');
      if (!derived && !row.leads.length) violation('unneeded empty pending file index row');
      state.index.set(path, row);
      for (const lead of row.leads) state.leads.set(lead.id, { path, lead });
    }
    for (const path of state.derived.keys()) if (!state.index.has(path)) violation('missing derived pending file index row');
  }
  function validateEvidence(state, path, source) {
    if (source.path !== path || state.files.get(path)?.id !== source.blob
      || !MODES.has(state.files.get(path)?.mode)) violation('audit source blob/path identity mismatch');
    if (!source.anchors.every(l => resolve(state.files, l))) violation('stale or ambiguous audit source anchor');
  }
  function pendingTransition(before, after, oldPath, newPath) {
    const unchanged = path => {
      const a = before.files.get(path), b = after.files.get(newPath(path));
      return Boolean(a && b && a.id === b.id && a.mode === b.mode);
    };
    const obligations = new Set([...before.derived].filter(([, r]) => r.pending.size || pendingDirect(r)).map(([path]) => path));
    for (const { path, lead } of before.leads.values()) if (outstanding(lead)) obligations.add(path);
    for (const path of obligations) {
      if (unchanged(path)) continue;
      const current = after.derived.get(newPath(path));
      if (pendingDirect(current) || current?.pending.size) violation(`${data(path)}: touched pending file requires verified retention or removal`);
      for (const id of before.derived.get(path)?.pending ?? []) {
        if (after.rows.has(id) && after.rows.get(id).row.status !== RETAIN)
          violation(`${id}: touched pending registered owner requires verified retention or removal`);
      }
    }
    // New pending owners cannot adopt a changed file while upgrading or onboarding.
    for (const [path, row] of after.derived) if (row.pending.size && !unchanged(oldPath(path)))
      violation(`${data(path)}: pending owner onboarding requires unchanged parent file`);

    for (const [id, prior] of before.leads) {
      const next = after.leads.get(id);
      if (!next) violation(`${id}: audit lead cannot disappear`);
      const { lead } = next;
      if (next.path !== newPath(prior.path)
        || !isDeepStrictEqual(prior.lead.provenance, lead.provenance)
        || prior.lead.class !== lead.class || !isDeepStrictEqual(prior.lead.owners, lead.owners))
        violation(`${id}: immutable audit provenance or identity changed`);
      if (prior.lead.disposition && !lead.disposition) violation(`${id}: audit disposition downgraded`);
      const touched = !unchanged(prior.path), active = outstanding(prior.lead);
      const changed = !isDeepStrictEqual(prior.lead.disposition, lead.disposition);
      // A previously closed finding is historical; it doesn't impose a new file obligation.
      if (active && touched && (!changed || !lead.disposition))
        violation(`${id}: touched pending audit lead requires current disposition`);
      if (changed) reviewDisposition(prior.path, next.path, lead, before, after);
    }
    for (const [id, { path, lead }] of after.leads) {
      if (before.leads.has(id)) continue;
      const parentPath = oldPath(path);
      if (!unchanged(parentPath)) violation(`${id}: audit onboarding requires unchanged parent file`);
      const p = lead.provenance;
      validateEvidence({ files: historicalTree(p.commit) }, p.path, p);
      for (const owner of lead.owners) {
        if (!after.rows.get(owner)?.owner.some(span => span.path === path))
          violation(`${id}: audit lead mapping has no actual registered owner at indexed path`);
      }
      if (lead.disposition) reviewDisposition(parentPath, path, lead, before, after);
    }
  }
  function reviewDisposition(priorPath, path, lead, before, after) {
    const d = lead.disposition;
    if (!d || d.blob !== (after.files.get(path)?.id ?? null)) violation('audit disposition review blob differs from actual current file');
    const verified = new Set();
    for (const item of d.items) {
      if (item.kind === 'mapped') {
        if (d.blob === null) violation('deleted file cannot have current mapped audit disposition');
        for (const id of item.owners) {
          const owner = after.rows.get(id);
          if (owner?.row.status !== RETAIN || !owner.owner.some(span => span.path === path))
            violation('audit disposition requires actual verified owner at indexed path');
          verified.add(id);
        }
      } else if (item.kind === 'removed') {
        validateEvidence(before, priorPath, item.source);
        if (item.source.anchors.length ? item.source.anchors.every(l => resolve(after.files, l, path))
          : item.source.blob === d.blob) violation('claimed removal has unchanged old source anchor');
      } else {
        if (d.blob === null) violation('deleted file requires removed audit disposition');
        validateEvidence(after, path, item.source);
      }
    }
    for (const id of lead.owners) {
      if (after.rows.has(id) && !verified.has(id)) violation('linked audit owner must be verified and mapped in disposition');
      if (!after.rows.has(id) && !d.items.some(item => item.kind === 'removed')) violation('removed linked audit owner needs removal evidence');
    }
  }

  function transition(parent, commit, renames) {
    const before = snapshot(parent), after = snapshot(commit);
    if (requireVersion2 && after.version !== 2) violation('fixed profile requires version 2 pending file index');
    if (!after.present) violation('test-double registry removed');
    if (before.version === 2 && after.version !== 2) violation('pending file index version downgrade');
    function previouslyCovered(span) {
      const spans = before.ownership.get(span.path) ?? [];
      // Disjoint sorted spans: binary search for first one that ends after
      // this start, then test overlap. Avoid cross-products in shared files.
      let lo = 0, hi = spans.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (spans[mid].end <= span.start) lo = mid + 1;
        else hi = mid;
      }
      return lo < spans.length && overlaps(spans[lo], span);
    }
    const backwards = new Map([...renames].map(([from, to]) => [to, from]));
    const oldPath = (path) => backwards.get(path) ?? path;
    const newPath = (path) => renames.get(path) ?? path;
    const siteKey = (path, fingerprint) => JSON.stringify([path, fingerprint]);
    const allowances = new Map();
    for (const s of before.unmapped) count(allowances, siteKey(s.path, s.fingerprint));
    const consume = (site) => {
      const key = siteKey(oldPath(site.path), site.fingerprint), n = allowances.get(key) ?? 0;
      if (!n) return false;
      allowances.set(key, n - 1);
      return true;
    };
    const mapsEqual = (old, current) => {
      if (old.length !== current.length) return false;
      const expected = new Set(old.map((l) => JSON.stringify([newPath(l.path), l.anchor, l.bytes, l.sha256])));
      return current.every((l) => expected.has(JSON.stringify([l.path, l.anchor, l.bytes, l.sha256])));
    };
    for (const [id, prior] of before.rows) {
      const current = after.rows.get(id);
      const ownerChanged = prior.row.owner.some((l) => !resolve(after.files, l, newPath(l.path)));
      if (!current) {
        if (!ownerChanged) violation(`${id}: registry-only removal; actual owner source unchanged`);
        retired.add(id);
        console.log(`${id}: removed registry owner with changed source; independent removal review required`);
        continue;
      }
      const touched = ownerChanged
        || prior.row.components.some((l) => !resolve(after.files, l, newPath(l.path)))
        || !mapsEqual(prior.row.owner, current.row.owner)
        || !mapsEqual(prior.row.components, current.row.components)
        || !sameCounts(siteCounts(prior.direct, newPath), siteCounts(current.direct));
      if (current.row.status !== RETAIN && (touched || prior.row.status === RETAIN)) {
        violation(`${id}: relevant registered source/mapping changed or retention downgraded; remove or verify retention`);
      }
    }
    for (const [id, current] of after.rows) {
      if (before.rows.has(id)) continue;
      if (retired.has(id)) violation(`${id}: recycled registry identity`);
      if (current.row.status === RETAIN) continue;
      const unchanged = [...current.row.owner, ...current.row.components].every((l) => resolve(before.files, l, oldPath(l.path)));
      const covered = current.row.owner.some((l) => {
        const span = resolve(before.files, l, oldPath(l.path));
        return span && previouslyCovered(span);
      });
      if (!unchanged || covered || !current.direct.every(consume)) {
        violation(`${id}: pending onboarding is not exact previously unregistered parent source`);
      }
    }
    for (const site of after.unmapped) {
      if (!consume(site)) violation(`${data(site.path)}:${site.line}:${site.column}: new or changed unmapped replacement`);
      console.log(`${data(site.path)}:${site.line}:${site.column}: legacy-unmapped pending ${site.fingerprint}`);
    }
    for (const { row } of after.rows.values()) {
      if (row.status !== RETAIN) console.log(`${row.id}: ${row.status} pending ${row.owner.map((l) => data(l.path)).join(', ')}`);
    }
    if (after.version === 2) pendingTransition(before, after, oldPath, newPath);
    // Only adjacent immutable snapshots are needed for the transitions.
    snapshots.delete(parent);
  }

  function siteCounts(sites, path = (value) => value) {
    const counts = new Map();
    for (const site of sites) count(counts, JSON.stringify([path(site.path), site.fingerprint]));
    return counts;
  }

  transition.deriveIndex = commit => [...snapshot(commit, true).derived.values()]
    .sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map(({ path, blob, mode, direct }) => ({ path, blob, mode, direct }));
  return transition;
}
