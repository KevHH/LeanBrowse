/* The surface that Map and Focus draw on, and the links drawn on it.
 *
 * A canvas holds one drawing, in three layers that move together: links (SVG), boxes (ordinary HTML elements)
 * and, on top, the links of the chosen result (SVG). Boxes and links have places in the drawing, counted from
 * its top left corner. The zoom and the place of that corner decide where they appear on the screen.
 *
 * Needs: shared.js.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;

  const TOOLBAR = 58;                            // room for the buttons at the top and bottom of a canvas
  const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

  class Canvas {
    /** host: the element that shows the drawing. */
    constructor(host) {
      this.host = host;
      this.zoom = 1;                             // the zoom
      this.left = 0;                             // where the drawing's corner is: pixels from the host's corner
      this.top = 0;
      this.width = 0;                            // the size of the drawing, without zoom
      this.height = 0;
      this.dragged = false;                      // the click that follows is the end of a drag
      this.fingers = new Map();                  // on a touch screen: pointer id → where that finger is

      host.innerHTML = layers(host.id);
      this.world = host.firstChild;
      this.edges = this.world.querySelector('.edges g');
      this.items = this.world.querySelector('.items');
      this.overlay = this.world.querySelector('.overlay g');

      this.followPinch();
      this.followDrag();
      this.followWheel();
      this.followSize();
    }

    /* ----- moving it by hand ----- */
    /** Pinch with two fingers to zoom. */
    followPinch() {
      const { host, fingers } = this;
      const place = event => fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const lift = event => fingers.delete(event.pointerId);
      let gap = 0;                               // between the two fingers, when they last moved

      host.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.pointerType !== 'touch') return;
        place(event);
        if (fingers.size === 2) gap = spread(fingers).gap;
      });
      host.addEventListener('pointermove', event => {
        if (fingers.has(event.pointerId)) place(event);
        if (fingers.size !== 2) return;
        const now = spread(fingers);
        this.zoomAt(now.x, now.y, now.gap / gap);
        gap = now.gap;
        this.dragged = true;
      });
      host.addEventListener('pointerup', lift);
      host.addEventListener('pointercancel', lift);
    }

    /** Drag with the mouse or one finger to move the drawing. */
    followDrag() {
      const { host } = this;
      let drag = null;                           // where the drag started, and where the drawing was then

      host.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        drag = null;
        if (this.fingers.size === 2) return;     // a pinch
        const { clientX, clientY, pointerId } = event;
        drag = { x: clientX, y: clientY, left: this.left, top: this.top, pointerId, moved: false };
        this.dragged = false;
      });
      host.addEventListener('pointermove', event => {
        if (!event.buttons) drag = null;         // the button was let go outside the canvas
        if (!drag || this.fingers.size === 2) return;
        const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < 5) return;    // still a click
          drag.moved = true;
          this.dragged = true;
          host.setPointerCapture(drag.pointerId);
          host.classList.add('panning');
        }
        this.left = drag.left + dx;
        this.top = drag.top + dy;
        this.apply();
      });
      const stop = () => {
        if (drag && drag.moved) host.classList.remove('panning');
        drag = null;
      };
      host.addEventListener('pointerup', stop);
      host.addEventListener('pointercancel', stop);

      // The click at the end of a drag is stopped here, before the views and the page see it.
      host.addEventListener('click', event => {
        if (!this.dragged) return;
        event.stopPropagation();
        event.preventDefault();
        this.dragged = false;
      }, true);
    }

    followWheel() {
      this.host.addEventListener('wheel', event => {
        event.preventDefault();
        const speed = event.ctrlKey ? 0.012 : 0.0016;       // a pinch on a trackpad comes as a wheel with Ctrl
        this.zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * speed));
      }, { passive: false });
    }

    /** When a panel opens or the window changes size, keep the same spot in the middle. */
    followSize() {
      const { host } = this;
      let width, height;
      new ResizeObserver(() => {
        if (!host.clientWidth) return;           // hidden: there is nothing to keep
        if (width) {
          this.left += (host.clientWidth - width) / 2;
          this.top += (host.clientHeight - height) / 2;
          this.apply();
        }
        width = host.clientWidth;
        height = host.clientHeight;
      }).observe(host);

      // Tab can lead to a box that is off the screen. The browser does not scroll the canvas (overflow: clip in
      // css/app.css), so the drawing is moved.
      host.addEventListener('keyup', ({ key, target }) => {
        if (key !== 'Tab' || !target.matches('.nd, .grp')) return;
        const box = target.getBoundingClientRect(), corner = host.getBoundingClientRect();
        this.left += shiftInto(box.left - corner.left, box.width, 24, host.clientWidth - 24);
        this.top += shiftInto(box.top - corner.top, box.height, TOOLBAR, host.clientHeight - 24);
        this.apply();
      });
    }

    /* ----- moving it from the program ----- */
    /** Put the zoom and the place of the drawing into effect. */
    apply() {
      this.world.style.transform = `translate(${this.left}px,${this.top}px) scale(${this.zoom})`;
      // for the stylesheet: from far away it hides small text and enlarges the titles of closed boxes; below zoom
      // 0.8, --inv enlarges the text in the title bars of open groups, up to 3.2 times
      this.host.dataset.lod = distanceAt(this.zoom);
      this.host.style.setProperty('--inv', clamp(0.8 / this.zoom, 1, 3.2).toFixed(3));
    }

    /** Zoom by a factor, keeping one point of the screen where it is. */
    zoomAt(clientX, clientY, factor) {
      const corner = this.host.getBoundingClientRect();
      this.zoomAround(clientX - corner.left, clientY - corner.top, factor);
    }
    zoomBy(factor) {
      this.zoomAround(this.host.clientWidth / 2, this.host.clientHeight / 2, factor);
    }
    zoomAround(x, y, factor) {
      const zoom = clamp(this.zoom * factor, 0.06, 2.5);
      this.left = x - (x - this.left) * (zoom / this.zoom);
      this.top = y - (y - this.top) * (zoom / this.zoom);
      this.zoom = zoom;
      this.apply();
    }

    resize(width, height) {
      this.width = width;
      this.height = height;
      for (const svg of this.world.querySelectorAll('svg')) {
        svg.setAttribute('width', Math.max(1, width));
        svg.setAttribute('height', Math.max(1, height));
      }
    }

    /** Show the whole drawing. Returns false when that cannot be done: the canvas is hidden, or nothing is drawn. */
    fit(maxZoom) {
      const { clientWidth, clientHeight } = this.host;
      if (!this.width || !clientWidth) return false;
      const roomX = clientWidth - 2 * 28, roomY = clientHeight - 2 * TOOLBAR;
      this.zoom = Math.min(maxZoom || 1.1, roomX / this.width, roomY / this.height);
      this.left = (clientWidth - this.width * this.zoom) / 2;
      this.top = Math.max(TOOLBAR, (clientHeight - this.height * this.zoom) / 2);
      this.apply();
      return true;
    }

    /** Put one box in the middle. Zoom in if it would be smaller than `minZoom`, and out if it does not fit. */
    show(box, minZoom) {
      const { clientWidth, clientHeight } = this.host;
      const fitting = Math.min((clientWidth - 80) / box.w, (clientHeight - 80) / box.h);
      this.zoom = Math.min(Math.max(this.zoom, minZoom || 0), Math.max(0.08, fitting), 1.3);
      this.left = clientWidth / 2 - (box.x + box.w / 2) * this.zoom;
      this.top = clientHeight / 2 - (box.y + box.h / 2) * this.zoom;
      this.apply();
    }

    /** Move the drawing so that no side of the screen stays empty while the drawing goes on past the other side. */
    useTheRoom() {
      const { clientWidth, clientHeight } = this.host;
      this.left = startOf(this.left, this.width * this.zoom, 28, clientWidth - 28);
      this.top = startOf(this.top, this.height * this.zoom, TOOLBAR, clientHeight - TOOLBAR);
      this.apply();
    }

    /** Move the drawing just enough to have a whole box on the screen. Zoom out only if the box cannot fit. */
    keepInView(box) {
      const margin = 24, { clientWidth, clientHeight } = this.host;
      const roomX = clientWidth - 2 * margin, roomY = clientHeight - TOOLBAR - margin;
      if (box.w * this.zoom > roomX || box.h * this.zoom > roomY) {
        this.zoom = Math.max(0.45, Math.min(this.zoom, roomX / box.w, roomY / box.h));
      }
      this.left += shiftInto(box.x * this.zoom + this.left, box.w * this.zoom, margin, clientWidth - margin);
      this.top += shiftInto(box.y * this.zoom + this.top, box.h * this.zoom, TOOLBAR, clientHeight - margin);
      this.apply();
    }

    /** Do something to the drawing, and let the stylesheet animate what moves. */
    animate(change) {
      this.host.classList.add('anim');
      change();
      clearTimeout(this.animation);
      this.animation = setTimeout(() => this.host.classList.remove('anim'), 380);
    }
  }

  function layers(id) {
    return '<div class="world">' +
      `<svg class="edges"><defs>${arrowheads(id, 'link', 9)}</defs><g></g></svg>` +
      '<div class="items"></div>' +
      `<svg class="overlay"><defs>${arrowheads(id, 'needs', 10)}${arrowheads(id, 'used', 10)}</defs><g></g></svg>` +
      '</div>';
  }

  /** How far away the drawing is: 'far' below a zoom of 0.34, where results hide their labels, and boxes their
   *  counts and the words of their summaries but not their titles, which are enlarged while closed (css/app.css). */
  const distanceAt = zoom => (zoom < 0.34 ? 'far' : 'near');

  /** Two fingers: the point between them, and how far apart they are. */
  function spread(fingers) {
    const [a, b] = [...fingers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }

  /** How far to move a stretch to have it between `from` and `to`. One that is too long starts at `from`. */
  function shiftInto(start, length, from, to) {
    if (length > to - from || start < from) return from - start;
    return start + length > to ? to - (start + length) : 0;
  }

  /** Where a drawing of this length starts: in the middle if it fits from `from` to `to`, or else as near to `start`
   *  as leaves neither end empty. */
  function startOf(start, length, from, to) {
    return length <= to - from ? (from + to - length) / 2 : clamp(start, to - length, from);
  }

  /* ---------- links ----------
   * A line on a canvas is { s, t, n, declared, implied, via, pts }: it runs from box s to box t along the points
   * pts, and stands for n links. `declared` of them only the author wrote: the code does not show them. `implied`
   * of them follow from longer chains: “Simplify links” hides a line if that is so for all. `via`, in Focus only:
   * the link exists only through results that are hidden.
   * A line for nothing but declared links has a hollow head and is dotted. Two boxes that use each other have their
   * two lines in one place: if the code shows either link, both are solid (`isSolid`). */
  const isDeclared = line => line.declared === line.n;
  const isDotted = line => isDeclared(line) && !line.isSolid;
  const isImplied = line => line.implied === line.n;

  /** Draw all lines. Those that may be hidden come first and then the dotted ones, so that they cover no other. */
  function drawLinks(canvas, lines) {
    const inCode = new Set(lines.filter(line => !isDeclared(line)).map(line => line.s + '>' + line.t));
    const all = lines.map(line => ({ ...line, isSolid: inCode.has(line.t + '>' + line.s) }));
    const height = line => (isImplied(line) ? 0 : isDotted(line) ? 1 : 2);
    const ordered = all.sort((a, b) => height(a) - height(b));
    canvas.edges.innerHTML = ordered.map(line => {
      const width = isDotted(line) ? 2.6 : 1.1 + Math.min(4, Math.log2(line.n) * 0.75);
      return linePath(canvas, 'link', line, roundedPath(line.pts, 7),
        `data-s="${line.s}" data-t="${line.t}" style="stroke-width:${width.toFixed(2)}"`);
    }).join('') + countLabels(lines);
  }

  /** A line as SVG, with its arrowhead. colour: 'link', or 'needs' or 'used' for links of the chosen result. */
  function linePath(canvas, colour, line, path, attributes) {
    const classes = [colour];
    if (isDotted(line)) classes.push('dotted');
    else if (line.via) classes.push('via');
    if (isImplied(line)) classes.push('implied');
    return `<path class="${classes.join(' ')}" d="${path}" ${attributes || ''} ` +
      `marker-end="url(#${arrowheadId(canvas.host.id, colour, isDeclared(line))})"/>`;
  }

  const arrowheadId = (canvasId, colour, isHollow) => `arrow-${colour}${isHollow ? '-hollow' : ''}-${canvasId}`;

  /** The two arrowheads of a colour, for lines to refer to: filled, and a larger hollow one for declared links. */
  function arrowheads(canvasId, colour, size) {
    const arrowhead = (isHollow, width) =>
      `<marker id="${arrowheadId(canvasId, colour, isHollow)}" markerWidth="${width}" markerHeight="${width}" ` +
      'viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" orient="auto">' +
      `<path d="M0,1 L9,5 L0,9 z" class="arrowhead ${colour}${isHollow ? ' hollow' : ''}"/></marker>`;
    return arrowhead(false, size) + arrowhead(true, size + 3);
  }

  /** How many links a line stands for: “7”, or “7+2” if only the author wrote two of the nine. */
  function linkCount({ n, declared }) {
    return declared && declared < n ? `${n - declared}+${declared}` : String(n);
  }

  /** The SVG path along some points, with rounded corners. */
  function roundedPath(points, radius) {
    const last = points.length - 1;
    let path = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < last; i++) {
      const a = points[i - 1], corner = points[i], b = points[i + 1];
      const lengthA = Math.hypot(corner.x - a.x, corner.y - a.y);
      const lengthB = Math.hypot(b.x - corner.x, b.y - corner.y);
      const r = Math.min(radius, lengthA / 2, lengthB / 2);
      if (r < 1) {
        path += `L${corner.x},${corner.y}`;
        continue;
      }
      // the curve starts r before the corner and ends r after it
      const startX = corner.x - (corner.x - a.x) / lengthA * r, startY = corner.y - (corner.y - a.y) / lengthA * r;
      const endX = corner.x + (b.x - corner.x) / lengthB * r, endY = corner.y + (b.y - corner.y) / lengthB * r;
      path += `L${startX},${startY}Q${corner.x},${corner.y} ${endX},${endY}`;
    }
    return path + `L${points[last].x},${points[last].y}`;
  }

  // Where along its line a count may stand, the best place first. Two boxes that use each other have their two
  // lines in one place, so each of the two counts stands near the arrowhead it belongs to.
  const IN_THE_MIDDLE = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
  const NEAR_THE_END = [0.72, 0.64, 0.8, 0.56, 0.86];

  /** The numbers on lines that stand for several links. Each takes the first place that no earlier one covers;
   *  the largest come first. */
  function countLabels(lines) {
    const drawn = new Set(lines.map(line => line.s + '>' + line.t));
    const placed = [];
    const apart = (a, b) => a.x + a.w + 2 <= b.x || a.y + a.h + 1 <= b.y;       // a is left of b, or above it
    const isFree = box => placed.every(other => apart(box, other) || apart(other, box));

    return lines.filter(line => line.n > 1).sort((a, b) => b.n - a.n).map(line => {
      const w = linkCount(line).length * 6.4 + 4, h = 12;      // about the size of the text
      const boxAround = point => ({ x: point.x - w / 2, y: point.y - h / 2, w, h });
      const places = drawn.has(line.t + '>' + line.s) ? NEAR_THE_END : IN_THE_MIDDLE;
      const points = places.map(fraction => pointAlong(line.pts, fraction));
      const point = points.find(p => isFree(boxAround(p))) || points[0];
      placed.push(boxAround(point));
      const implied = isImplied(line) ? ' class="implied"' : '';      // hidden with its line
      return `<text${implied} x="${point.x.toFixed(1)}" y="${(point.y + 4).toFixed(1)}">${linkCount(line)}</text>`;
    }).join('');
  }

  /** The point at a fraction of the way along a line. */
  function pointAlong(points, fraction) {
    const lengths = points.slice(1).map((p, k) => Math.hypot(p.x - points[k].x, p.y - points[k].y));
    let rest = lengths.reduce((sum, length) => sum + length, 0) * fraction;
    for (let k = 0; k < lengths.length; k++) {
      if (rest <= lengths[k] || k === lengths.length - 1) {
        const from = points[k], to = points[k + 1];
        const part = lengths[k] ? Math.min(1, rest / lengths[k]) : 0;
        return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      }
      rest -= lengths[k];
    }
    return points[0];
  }

  Object.assign(app, { Canvas, drawLinks, linePath, linkCount });
})();
