/* Measures a drawing made by js/layout.js. For people changing LeanBrowse; the page does not load it.
 *
 *   LBMeasure(layouts) → { edges, boxes, crossings, visualCrossings, length, ink, bends, through, against,
 *                          overlaps, slanted }
 *     layouts  [{ dir, boxes: [{ x, y, w, h }], routes: [[{ x, y }, …], …] }]   one entry per box laid out
 *
 * Counts are taken from the layout's own output, box by box, and added up. Used by the layout tests in
 * tools/tests.html. Needs no other file.
 *   crossings        every pair of straight pieces of two different lines that cross at a point inside both:
 *                    two lines that cross twice count twice
 *   visualCrossings  the same, counting lines drawn on top of one another once (what the eye sees); only level
 *                    against upright pieces: slanted pieces are not counted
 *   length, ink      total line length; ink counts level or upright pieces drawn on top of one another once,
 *                    and slanted pieces in full
 *   bends            corners in the lines
 *   through          line pieces that pass through a box, more than 1.5 inside its edges: exact for level and
 *                    upright pieces, while a slanted piece is taken as the rectangle it spans
 *   against          lines whose end lies before their start in the direction the arrows run
 *   overlaps         pairs of boxes that overlap
 *   slanted          line pieces that are neither level nor upright
 *
 * In reading order: the lines as straight pieces, what is counted from them, and LBMeasure at the end.
 */
(() => {
  'use strict';
  const EPS = 0.5;                                 // smaller differences are not visible

  const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  const isLevel = ({ p, q }) => Math.abs(p.y - q.y) <= EPS;
  const isUpright = ({ p, q }) => Math.abs(p.x - q.x) <= EPS;
  const isSlanted = piece => !isLevel(piece) && !isUpright(piece);
  const sum = numbers => numbers.reduce((total, number) => total + number, 0);

  /** How many pairs of entries of a list satisfy `test`. */
  function countPairs(list, test) {
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) if (test(list[i], list[j])) count++;
    }
    return count;
  }

  /* ---------------------------------------------------------------- lines */

  /** Twice the area of the triangle p q r, negative when it turns the other way. */
  const turn = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  /** The corners of a line: without points that repeat one, or lie on a straight run. */
  function corners(route) {
    const points = route.filter((point, i) => i === 0 || distance(point, route[i - 1]) > EPS);
    for (let i = points.length - 2; i > 0; i--) {
      if (Math.abs(turn(points[i - 1], points[i], points[i + 1])) < EPS) points.splice(i, 1);
    }
    return points;
  }

  /** The straight pieces of a line, from p to q. */
  const piecesOf = (points, line) => points.slice(1).map((q, i) => ({ p: points[i], q, line }));

  /** Whether two pieces of different lines cross at a point inside both. */
  function cross(a, b) {
    if (a.line === b.line) return false;
    const areOnBothSides = (s, t) => (s > EPS && t < -EPS) || (s < -EPS && t > EPS);
    return areOnBothSides(turn(a.p, a.q, b.p), turn(a.p, a.q, b.q)) &&
      areOnBothSides(turn(b.p, b.q, a.p), turn(b.p, b.q, a.q));
  }

  /** Whether a line ends before it starts, in the direction the arrows run. */
  function runsAgainst(points, dir) {
    const start = points[0], end = points[points.length - 1];
    return dir === 'DOWN' ? end.y < start.y - EPS : end.x < start.x - EPS;
  }

  /* ---------------------------------------------------------------- boxes */

  const overlap = (a, b) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS &&
    a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;

  function passesThrough({ p, q }, box) {
    return Math.max(p.x, q.x) > box.x + 1.5 && Math.min(p.x, q.x) < box.x + box.w - 1.5 &&
      Math.max(p.y, q.y) > box.y + 1.5 && Math.min(p.y, q.y) < box.y + box.h - 1.5;
  }

  /* ---------------------------------------------------------------- what the eye sees: overlaid pieces as one */

  /** Level or upright pieces as { at, from, to }, where pieces that lie on top of one another are joined.
   *  across: 'y' for level pieces and 'x' for upright ones; along: the other. */
  function joinOverlaid(pieces, across, along) {
    const byPlace = new Map();
    for (const { p, q } of pieces) {
      const at = Math.round(p[across] * 2) / 2;
      if (!byPlace.has(at)) byPlace.set(at, []);
      byPlace.get(at).push({ at, from: Math.min(p[along], q[along]), to: Math.max(p[along], q[along]) });
    }
    const joined = [];
    for (const runs of byPlace.values()) {
      runs.sort((a, b) => a.from - b.from || a.to - b.to);
      let current = null;
      for (const run of runs) {
        if (current && run.from <= current.to + EPS) current.to = Math.max(current.to, run.to);
        else joined.push(current = run);
      }
    }
    return joined;
  }

  const seenToCross = (level, upright) => upright.at > level.from + EPS && upright.at < level.to - EPS &&
    level.at > upright.from + EPS && level.at < upright.to - EPS;

  /* ---------------------------------------------------------------- all counts */

  function measure({ dir, boxes, routes }) {
    const lines = routes.map(corners);
    const pieces = lines.flatMap(piecesOf);
    const lengthOf = list => sum(list.map(({ p, q }) => distance(p, q)));
    const level = joinOverlaid(pieces.filter(isLevel), 'y', 'x');
    const upright = joinOverlaid(pieces.filter(piece => isUpright(piece) && !isLevel(piece)), 'x', 'y');
    const slanted = pieces.filter(isSlanted);
    return {
      edges: lines.length,
      boxes: boxes.length,
      crossings: countPairs(pieces, cross),
      visualCrossings: sum(level.map(l => upright.filter(u => seenToCross(l, u)).length)),
      length: lengthOf(pieces),
      ink: sum(level.concat(upright).map(run => run.to - run.from)) + lengthOf(slanted),
      bends: sum(lines.map(points => Math.max(0, points.length - 2))),
      through: pieces.filter(piece => boxes.some(box => passesThrough(piece, box))).length,
      against: lines.filter(points => runsAgainst(points, dir)).length,
      overlaps: countPairs(boxes, overlap),
      slanted: slanted.length,
    };
  }

  window.LBMeasure = layouts => {
    const total = measure({ boxes: [], routes: [] });        // every count at zero
    for (const layout of layouts) {
      const counts = measure(layout);
      for (const name in total) total[name] += counts[name];
    }
    total.length = Math.round(total.length);
    total.ink = Math.round(total.ink);
    return total;
  };
})();
