// Flex layout: a split tree, like VS Code or Notion columns. Pure, no DOM.
//
// A node is a container { c: 'time' | 'map' | 'tasks' | 'subtasks' | 'upnext' | 'ring' | 'insights' | 'quality' }
// or a split { s: 'row' | 'col', k: [nodes], f: [fractions summing to 1] }.
// Time is always there; every other container is on when it's in the tree.
(function (root) {
  const KINDS = ['time', 'map', 'tasks', 'subtasks', 'upnext', 'ring', 'insights', 'quality'];
  // Where a container goes when it's added: [anchor, side, share of the new one].
  const SPOT = {
    map: ['time', 'below-all', 0.55], // under Time, full width
    tasks: ['map', 'right', 0.42],
    subtasks: ['tasks', 'below', 0.45],
    insights: ['time', 'right', 0.38],
    upnext: ['time', 'right', 0.34],
    ring: ['time', 'left', 0.3],
    quality: ['time', 'right', 0.3],
  };

  const leaf = (c) => ({ c });
  const clone = (n) => JSON.parse(JSON.stringify(n));
  const isLeaf = (n) => !!n && typeof n.c === 'string';

  function has(tree, c) {
    if (!tree) return false;
    if (isLeaf(tree)) return tree.c === c;
    return tree.k.some((x) => has(x, c));
  }
  function list(tree, out = []) {
    if (!tree) return out;
    if (isLeaf(tree)) out.push(tree.c);
    else tree.k.forEach((x) => list(x, out));
    return out;
  }

  // Tidy after an edit: one-child splits collapse, a split inside a split of
  // the same direction merges into it, fractions sum to 1.
  function norm(n) {
    if (!n || isLeaf(n)) return n;
    let k = [];
    let f = [];
    n.k.forEach((x, i) => {
      const y = norm(x);
      if (!y) return;
      const share = n.f && n.f[i] > 0 ? n.f[i] : 1 / n.k.length;
      if (!isLeaf(y) && y.s === n.s) y.k.forEach((z, j) => (k.push(z), f.push(share * y.f[j])));
      else k.push(y), f.push(share);
    });
    if (!k.length) return null;
    if (k.length === 1) return k[0];
    const sum = f.reduce((a, b) => a + b, 0);
    return { s: n.s, k, f: f.map((x) => x / sum) };
  }

  // Take a container out (Time too: only for moving it, see insert).
  function cut(tree, c) {
    const drop = (n) => {
      if (isLeaf(n)) return n.c === c ? null : n;
      const k = [];
      const f = [];
      n.k.forEach((x, i) => {
        const y = drop(x);
        if (y) k.push(y), f.push(n.f[i]);
      });
      return { s: n.s, k, f };
    };
    return norm(drop(clone(tree)));
  }
  function remove(tree, c) {
    if (c === 'time') return clone(tree); // Time is always on
    return cut(tree, c) || leaf('time');
  }

  // Put container c beside the target container: left / right / above / below,
  // taking `share` of the target's space (½ by default).
  function insert(tree, c, target, side, share = 0.5) {
    tree = cut(tree, c);
    if (!tree) return leaf(c);
    if (!has(tree, target)) target = c === 'time' ? list(tree)[0] : 'time';
    const dir = side === 'left' || side === 'right' ? 'row' : 'col';
    const first = side === 'left' || side === 'above';
    const put = (n) => {
      if (isLeaf(n)) {
        if (n.c !== target) return n;
        return first ? { s: dir, k: [leaf(c), n], f: [share, 1 - share] } : { s: dir, k: [n, leaf(c)], f: [1 - share, share] };
      }
      return { s: n.s, k: n.k.map(put), f: n.f.slice() };
    };
    return norm(put(tree));
  }

  // Add a container at its default spot (under Time when its anchor is off).
  function add(tree, c) {
    tree = tree ? clone(tree) : leaf('time');
    if (c === 'time' || has(tree, c) || !SPOT[c]) return tree;
    const [anchor, side, share] = SPOT[c];
    if (!has(tree, anchor)) return insert(tree, c, 'time', 'below', share);
    if (side === 'below-all') return norm({ s: 'col', k: [tree, leaf(c)], f: [1 - share, share] });
    return insert(tree, c, anchor, side, share);
  }

  function move(tree, c, target, side) {
    if (c === target || !has(tree, c) || !has(tree, target)) return clone(tree);
    return insert(tree, c, target, side, 0.5);
  }

  // Drop side from the pointer's place in the target box (0..1 each way):
  // the diagonals split it into four triangles, the nearest edge wins.
  function sideAt(x, y) {
    const dx = x - 0.5;
    const dy = y - 0.5;
    if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right';
    return dy < 0 ? 'above' : 'below';
  }

  // Resize: the gutter after child i of the split at `path` moved so child i
  // now takes fraction `a` of the pair's combined share.
  function at(tree, path) {
    let n = tree;
    for (const i of path) n = n && n.k && n.k[i];
    return n;
  }
  // j: the other child of the pair when they aren't neighbours (a pruned view, see prune).
  function resize(tree, path, i, a, j = i + 1) {
    tree = clone(tree);
    const n = at(tree, path);
    if (!n || isLeaf(n) || i < 0 || j <= i || j >= n.k.length) return tree;
    const pair = n.f[i] + n.f[j];
    const x = Math.min(Math.max(a, 0), 1);
    n.f[i] = pair * x;
    n.f[j] = pair * (1 - x);
    return tree;
  }

  // The tree with some containers left out, for showing only: a split left with
  // one child gives way to it, nothing else merges, and each split keeps where it
  // came from (p: its path in the full tree, ki: its children's indices there),
  // so a gutter dragged in the view resizes the right pair in the full tree.
  function prune(tree, gone) {
    const go = (n, path) => {
      if (isLeaf(n)) return gone.includes(n.c) && n.c !== 'time' ? null : { c: n.c };
      const k = [];
      const f = [];
      const ki = [];
      n.k.forEach((x, i) => {
        const y = go(x, [...path, i]);
        if (y) k.push(y), f.push(n.f[i]), ki.push(i);
      });
      if (!k.length) return null;
      if (k.length === 1) return k[0];
      const sum = f.reduce((a, b) => a + b, 0);
      return { s: n.s, k, f: f.map((x) => x / sum), p: path, ki };
    };
    return (tree && go(tree, [])) || leaf('time');
  }
  function even(tree, path) {
    tree = clone(tree);
    const n = at(tree, path);
    if (n && !isLeaf(n)) n.f = n.k.map(() => 1 / n.k.length);
    return tree;
  }

  const api = { KINDS, SPOT, has, list, norm, add, remove, move, insert, sideAt, resize, even, at, isLeaf, prune };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Flex = api;
})(typeof window !== 'undefined' ? window : globalThis);
