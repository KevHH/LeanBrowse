/* LeanBrowse layout: parts of the graph with no link between them.
 *
 *   LBLayout.components(items, edges) → [{ items, edges }]
 *     Split into connected parts, each keeping its items and edges in the order given. A link from a box to
 *     itself, or with an end that is not among the items, joins nothing and is left out.
 *
 *   LBLayout.pack(parts, S) → { w, h, at }
 *     parts  [{ w, h, single }] drawings of parts; single: one box with no link
 *     at     the top-left corner given to each part, in the order of parts
 *
 * Each part is drawn on its own. Their drawings are then put side by side in rows, like books on shelves
 * (shelf packing), so that the whole comes close to a given shape. It is no step of its own: js/layout.js uses
 * it around the five.
 *
 * Needs: nothing.
 */
(function () {
  'use strict';
  const LB = window.LBLayout = window.LBLayout || {};

  /** Union-find: every box points towards the first box of its part. */
  LB.components = function (items, edges) {
    const indexOf = new Map(items.map((item, i) => [item.id, i]));
    const first = items.map((item, i) => i);
    const find = i => {
      while (first[i] !== i) i = first[i] = first[first[i]];
      return i;
    };
    const real = edges.filter(e => e.s !== e.t && indexOf.has(e.s) && indexOf.has(e.t));
    for (const e of real) {
      const a = find(indexOf.get(e.s));
      const b = find(indexOf.get(e.t));
      first[Math.max(a, b)] = Math.min(a, b);
    }
    const parts = new Map();
    items.forEach((item, i) => {
      if (!parts.has(find(i))) parts.set(find(i), { items: [], edges: [] });
      parts.get(find(i)).items.push(item);
    });
    for (const e of real) parts.get(find(indexOf.get(e.s))).edges.push(e);
    return [...parts.values()];
  };

  /**
   * Parts with links come first, largest first. Single boxes follow in the order given, stacked in columns
   * where a row is tall enough, so that they fill space instead of adding rows.
   */
  LB.pack = function (parts, S) {
    if (parts.length === 1) return { w: parts[0].w, h: parts[0].h, at: [{ x: 0, y: 0 }] };
    const isSingle = i => !!parts[i].single;
    const area = i => parts[i].w * parts[i].h;
    const numbers = parts.map((part, i) => i);
    const linked = numbers.filter(i => !isSingle(i)).sort((a, b) => area(b) - area(a) || a - b);
    const order = [...linked, ...numbers.filter(isSingle)];

    let total = 0;
    let widest = 0;
    for (const part of parts) {
      total += (part.w + S.comp) * (part.h + S.comp);
      widest = Math.max(widest, part.w);
    }
    const maxWidth = Math.max(widest, Math.sqrt(total * S.aspect));

    const at = [];
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let width = 0;
    let column = null;                             // of single boxes, being filled: { x, w, y }
    for (const i of order) {
      const { w, h, single } = parts[i];
      const fitsBelow = single && column && column.y + h <= y + rowHeight && w <= column.w + 0.5;
      if (fitsBelow) {
        at[i] = { x: column.x, y: column.y };
        column.y += h + S.comp;
        continue;
      }
      if (x > 0 && x + w > maxWidth) {             // start a new row
        x = 0;
        y += rowHeight + S.comp;
        rowHeight = 0;
      }
      at[i] = { x, y };
      column = single ? { x, w, y: y + h + S.comp } : null;
      rowHeight = Math.max(rowHeight, h);
      width = Math.max(width, x + w);
      x += w + S.comp;
    }
    return { w: width, h: y + rowHeight, at };
  };
})();
