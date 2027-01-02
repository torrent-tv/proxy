// The deliberately narrow node:test detector from the #629 design.
import { parse, parseExpressionAt } from 'acorn';
import { analyze } from 'eslint-scope';

const FIELDS = ['collaborator', 'reason', 'evidence', 'preserves'];
const REASONS = new Set([
  'unsafe-external', 'uncontrolled-nondeterminism', 'unreachable-fault',
  'unavailable-dependency', 'measured-cost',
]);
const TEST_IMPORTS = new Set(['default', 'test', 'it']);
const ACCESSORS = new Set(['method', 'getter', 'setter']);
const POSITIONS = new Set(['start', 'end', 'range', 'loc']);

const inlineFunction = (node) => node?.type === 'FunctionExpression' || node?.type === 'ArrowFunctionExpression';
const member = (node) => node?.type === 'MemberExpression' && !node.computed && !node.optional
  && node.property.type === 'Identifier';
const reassigned = (variable) => variable.references.some((reference) => reference.isWrite());

function importedName(variable) {
  const [def] = variable.defs;
  if (def?.type !== 'ImportBinding' || def.parent.source.value !== 'node:test') return;
  if (variable.defs.length !== 1 || reassigned(variable)) return;
  if (def.node.type === 'ImportDefaultSpecifier') return 'default';
  if (def.node.type === 'ImportSpecifier') return def.node.imported.name ?? def.node.imported.value;
}

function callbackArgument(args) {
  const [name, options, callback] = args;
  if (name?.type === 'SpreadElement') return;
  if (inlineFunction(name)) return name;
  if (name?.type === 'ClassExpression') return;
  // An object in the first slot is options, not a test name.
  if (name?.type === 'ObjectExpression' || name?.type === 'ArrayExpression'
      || name?.type === 'NewExpression' || (name?.type === 'Literal' && name.regex)) return options;
  if (options?.type === 'SpreadElement' || options?.type === 'ClassExpression') return;
  return inlineFunction(options) ? options : callback;
}

function markerValid(comment, source, start) {
  if (comment?.type !== 'Block' || !/^\s*$/.test(source.slice(comment.end, start))) return false;
  const text = comment.value.trim();
  if (!text.startsWith('test-double:')) return false;
  const json = text.slice('test-double:'.length).trim();
  try {
    const value = JSON.parse(json);
    if (!value || Array.isArray(value) || typeof value !== 'object'
        || Object.keys(value).length !== FIELDS.length
        || !FIELDS.every((key) => Object.hasOwn(value, key) && typeof value[key] === 'string' && value[key].trim())
        || !REASONS.has(value.reason)) return false;
    // JSON.parse collapses duplicate keys. Count the original properties too.
    return parseExpressionAt(json, 0, { ecmaVersion: 'latest' }).properties.length === FIELDS.length;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return false;
  }
}

function fingerprint(call, taggedValues) {
  return JSON.stringify(call, function (key, value) {
    if (POSITIONS.has(key)) return;
    if (key === 'raw' && (this.type === 'Literal' || Object.hasOwn(this, 'cooked') && !taggedValues.has(this))) return;
    if (key === 'directive') return value === 'use strict' ? value : undefined;
    if (typeof value === 'bigint') return { bigint: String(value) };
    if (typeof value === 'number' && !Number.isFinite(value)) return { number: String(value) };
    if (key === 'regex' && this.type === 'Literal') {
      return { pattern: value.pattern, flags: [...value.flags].sort().join('') };
    }
    return value;
  });
}

export function replacementSites(source) {
  const comments = [];
  const ast = parse(source, {
    ecmaVersion: 'latest', sourceType: 'module', locations: true, ranges: true, onComment: comments,
  });
  const scopes = analyze(ast, { ecmaVersion: 2026, sourceType: 'module' });
  const bindings = new WeakMap();
  const imports = new WeakMap();
  for (const scope of scopes.scopes) {
    for (const variable of scope.variables) {
      const imported = importedName(variable);
      if (imported) imports.set(variable, imported);
    }
    for (const { identifier, resolved } of scope.references) {
      if (resolved) bindings.set(identifier, resolved);
    }
  }

  const calls = [];
  const callbacks = new WeakSet();
  const taggedValues = new WeakSet();
  const stack = [ast];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'CallExpression' && !node.optional) {
      calls.push(node);
      if (TEST_IMPORTS.has(imports.get(bindings.get(node.callee)))) {
        const callback = callbackArgument(node.arguments);
        if (inlineFunction(callback)) callbacks.add(callback);
      }
    }
    if (node.type === 'TaggedTemplateExpression') {
      for (const part of node.quasi.quasis) taggedValues.add(part.value);
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const element of child) if (element?.type) stack.push(element);
      } else if (child?.type) {
        stack.push(child);
      }
    }
  }

  const trackers = new WeakMap();
  function isTracker(node) {
    if (node?.type === 'Identifier') return imports.get(bindings.get(node)) === 'mock';
    if (!member(node) || node.property.name !== 'mock' || node.object.type !== 'Identifier') return false;
    const variable = bindings.get(node.object);
    if (!variable) return false;
    if (!trackers.has(variable)) {
      const [def] = variable.defs;
      trackers.set(variable, variable.defs.length === 1 && def.type === 'Parameter'
        && callbacks.has(def.node) && def.name === def.node.params[0]
        && !reassigned(variable));
    }
    return trackers.get(variable);
  }

  const sites = [];
  let comment = 0;
  for (const call of calls.sort((a, b) => a.start - b.start)) {
    const { callee, arguments: args } = call;
    if (!member(callee)) continue;
    const method = callee.property.name;
    if (method === 'enable') {
      const timers = callee.object;
      if (!member(timers) || timers.property.name !== 'timers' || !isTracker(timers.object)) continue;
    } else {
      if (method !== 'module' && !(ACCESSORS.has(method) && inlineFunction(args[2])
          && args[0].type !== 'SpreadElement' && args[1].type !== 'SpreadElement')) continue;
      if (!isTracker(callee.object)) continue;
    }
    while (comment < comments.length && comments[comment].end <= call.start) comment++;
    const { line, column } = call.loc.start;
    sites.push({ line, column: column + 1, start: call.start, end: call.end,
      fingerprint: fingerprint(call, taggedValues), markerValid: markerValid(comments[comment - 1], source, call.start) });
  }
  return sites;
}

export function unmarkedReplacements(source) {
  return replacementSites(source).filter((site) => !site.markerValid)
    .map(({ line, column, fingerprint }) => ({ line, column, fingerprint }));
}
