/**
 * @file A map over integer keys that keeps them in order.
 *
 * A treap: a search tree whose nodes also hold random priorities, the least one
 * at the top. The priorities do not depend on the keys, so the tree stays
 * `O(log n)` deep in expectation whatever order a file brings its keys in. A
 * sorted array would move its later entries on every insertion in the middle.
 */

/**
 * @template V
 */
export class OrderedMap {
  #root = null;

  /**
   * @param {number} key - An integer.
   * @param {V} value - Replaces the one held under `key`.
   * @returns {void}
   */
  set(key, value) {
    const [below, rest] = split(this.#root, key);
    const [, above] = split(rest, key + 1);
    const node = { key, value, priority: Math.random(), left: null, right: null };
    this.#root = join(join(below, node), above);
  }

  /**
   * @param {number} key
   * @returns {void}
   */
  delete(key) {
    const [below, rest] = split(this.#root, key);
    const [, above] = split(rest, key + 1);
    this.#root = join(below, above);
  }

  /**
   * @param {number} key
   * @returns {[number, V] | null} The entry of the greatest key not above `key`.
   */
  floor(key) {
    let found = null;
    let node = this.#root;
    while (node) {
      if (node.key <= key) {
        found = node;
        node = node.right;
      } else {
        node = node.left;
      }
    }
    return found && [found.key, found.value];
  }

  /**
   * @param {number} key
   * @returns {[number, V] | null} The entry of the least key above `key`.
   */
  higher(key) {
    let found = null;
    let node = this.#root;
    while (node) {
      if (node.key > key) {
        found = node;
        node = node.left;
      } else {
        node = node.right;
      }
    }
    return found && [found.key, found.value];
  }
}

/**
 * @param {object | null} node
 * @param {number} key
 * @returns {[object | null, object | null]} The keys below `key`, and the rest.
 */
function split(node, key) {
  if (!node) {
    return [null, null];
  }
  if (node.key < key) {
    const [below, rest] = split(node.right, key);
    node.right = below;
    return [node, rest];
  }
  const [below, rest] = split(node.left, key);
  node.left = rest;
  return [below, node];
}

/**
 * @param {object | null} below - Every key of it is below every key of `above`.
 * @param {object | null} above
 * @returns {object | null}
 */
function join(below, above) {
  if (!below || !above) {
    return below ?? above;
  }
  if (below.priority < above.priority) {
    below.right = join(below.right, above);
    return below;
  }
  above.left = join(below, above.left);
  return above;
}
