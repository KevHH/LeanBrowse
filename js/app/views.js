/* The two views that are drawn on a canvas.
 *
 *   MapView     groups as boxes that open and close, with the results inside them
 *   FocusView   one result with what it needs and what uses it; or every chain between two results
 *
 * Both work in the same steps: decide which boxes to show and how big they are, let js/layout.js place them,
 * then put them on the canvas. The box of result 12 has the id 'n12'; the box of a group has the group's id.
 *
 * Needs: shared.js, settings.js (colours), canvas.js, js/graph.js, js/layout.js, js/text.js; once the page runs,
 * also what app.js, which loads after it, puts on `app` (select, focus, focusView).
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, setPressed, busy, plural, label, nameHtml, byRank, letterBadge } = app;
  const { esc, texTitle, unchecked } = window.LBText;
  const { layout } = window.LBLayout;

  /* ---------- the box of one result ---------- */
  const LONGEST_LABEL = 36;
  const SCALE = { small: 0.8, large: 1.35, huge: 1.8 };      // the display hint `size`
  const scaleOf = node => SCALE[node.size] || 1;

  function boxLabel(node) {
    const text = label(node);
    return text.length > LONGEST_LABEL ? text.slice(0, LONGEST_LABEL - 1) + '…' : text;
  }

  /** The label as HTML. A title is typeset whole, for cutting it short could break a formula: the stylesheet
   *  cuts what does not fit. */
  const boxLabelHtml = node => (node.title ? nameHtml(node) : esc(boxLabel(node)));

  let ruler = null;                              // measures text in the font of the boxes
  function textWidth(text) {
    if (!ruler) {
      ruler = document.createElement('canvas').getContext('2d');
      ruler.font = '500 12.5px ' + getComputedStyle(document.documentElement).getPropertyValue('--mono');
    }
    return ruler.measureText(text).width;
  }

  /** How big a result's box is. shape: { height, padding, narrowest, widest }, one for each view. */
  function resultBoxSize(node, shape) {
    const mark = node.recursive || node.unchecked ? 14 : 0;
    const width = textWidth(boxLabel(node)) + shape.padding + mark, scale = scaleOf(node);
    return {
      w: Math.round(Math.min(shape.widest, Math.max(shape.narrowest, width)) * scale),
      h: Math.round(shape.height * scale),
    };
  }

  /** The box itself. `more`: HTML that follows the label. */
  function resultBox(i, more) {
    const node = state.graph.nodes[i], box = document.createElement('button');
    box.className = `nd k-${node.kind} t${state.graph.tier[i]}${node.isPrivate ? ' private' : ''}` +
      (node.hasSorry ? ' sorry' : '');
    box.dataset.n = i;
    box.style.setProperty('--s', scaleOf(node));
    box.innerHTML = `${letterBadge(node)}<span>${boxLabelHtml(node)}</span>${recursionMark(node)}${more || ''}`;
    return box;
  }

  function recursionMark(node) {
    if (node.unchecked) return `<i class="rec risk" title="${esc(unchecked[node.unchecked])}">↻</i>`;
    return node.recursive ? '<i class="rec" title="Recursive: it uses itself">↻</i>' : '';
  }

  /** Put a box where the layout wants it: { x, y, w, h }. */
  function placeBox(element, { x, y, w, h }) {
    element.style.transform = `translate(${x}px,${y}px)`;
    element.style.width = w + 'px';
    element.style.height = h + 'px';
  }

  /* ---------- Map ---------- */
  const MAP_RESULT = { height: 30, padding: 44, narrowest: 74, widest: 310 };
  const CLOSED_GROUP = { w: 232, h: 78 };
  const TITLE_BAR = 34, PADDING = 14;            // around what is inside an open group

  const MANY = 300;                              // boxes: with more, they are drawn without an animation

  class MapView {
    constructor(host) {
      this.canvas = new app.Canvas(host);
      this.open = new Set();                     // ids of the open groups
      this.flow = 'AUTO';                        // which way the arrows run: 'AUTO', 'RIGHT' or 'DOWN'
      this.needsFit = true;                      // the next drawing is fitted to the screen, without animation
      this.layouts = new Map();                  // group id → the layout of what is inside it, while it is valid
      this.drawing = null;                       // what is drawn, as layOutGroup() returned it
      this.boxes = new Map();                    // box id → { x, y, w, h, depth, item }: places in the drawing
      this.elements = new Map();                 // box id → its element

      host.addEventListener('click', event => this.click(event.target));
      host.addEventListener('dblclick', event => {
        const result = event.target.closest('.nd');
        if (result) app.focus(+result.dataset.n);
      });
      host.addEventListener('mouseover', event => {
        const box = event.target.closest('.nd, .grp:not(.open)');
        if (box) this.lightUpLinks(box.dataset.n !== undefined ? 'n' + box.dataset.n : box.dataset.g);
      });
      host.addEventListener('mouseout', event => {
        if (!event.target.closest('.nd, .grp')) return;
        for (const path of this.canvas.edges.querySelectorAll('path.hot')) path.classList.remove('hot');
      });
    }

    click(target) {
      const result = target.closest('.nd'), group = target.closest('.grp');
      if (result) app.select(+result.dataset.n);
      else if (!group) app.select(null);
      else if (target.closest('.gh, .grp:not(.open)')) this.toggle(group.dataset.g);
    }

    /** The mouse is over a box: show which links are its own. */
    lightUpLinks(id) {
      const own = this.canvas.edges.querySelectorAll(`path[data-s="${id}"],path[data-t="${id}"]`);
      for (const path of own) path.classList.add('hot');
    }

    /** A project was opened, or read again: start again, with everything closed but a lone chapter. */
    reset() {
      const root = state.graph.project.tree;
      this.open = new Set([root.id]);
      const chapters = root.children.filter(group => state.graph.nodesIn(group.id).length);
      if (chapters.length === 1) this.open.add(chapters[0].id);       // the only box there is
      this.needsFit = true;
      this.layouts.clear();
      for (const element of this.elements.values()) element.remove();
      this.elements.clear();
      this.boxes.clear();
    }

    /* ----- opening and closing groups ----- */
    /** Open every group down to a depth: 1 shows chapters, 2 sections. */
    setDepth(depth) {
      this.open = new Set([state.graph.project.tree.id]);
      for (const [id, level] of state.graph.depth) {
        if (level > 0 && level < depth) this.open.add(id);
      }
      this.needsFit = true;
      return this.render();
    }

    /** Open or close one group. Its corner stays where it is on the screen; then a group that opens is moved into
     *  view, if need be. */
    async toggle(id) {
      const canvas = this.canvas, before = this.boxes.get(id), opens = !this.open.has(id);
      const anchor = before &&
        { id, x: before.x * canvas.zoom + canvas.left, y: before.y * canvas.zoom + canvas.top };
      if (opens) this.open.add(id);
      else this.open.delete(id);
      await this.render(anchor);
      const after = this.boxes.get(id);
      if (opens && after) canvas.animate(() => canvas.keepInView(after));
    }

    /** Open whatever hides a result (given by its number) or a group (by its id), and put it in the middle. The whole
     *  project has no box: all of the map is shown. */
    async reveal(target) {
      const isResult = typeof target === 'number';
      const around = state.graph.groupPath(isResult ? state.graph.nodes[target].group : target);
      for (const id of isResult ? around : around.slice(0, -1)) this.open.add(id);
      await this.render();
      const box = this.boxes.get(isResult ? 'n' + target : target);
      if (box) this.canvas.animate(() => this.canvas.show(box, isResult ? 0.85 : 0));
      else if (target === around[0]) this.canvas.animate(() => this.canvas.fit());       // the whole project
    }

    /** Change the way the arrows run, and return the new one. */
    turn() {
      this.flow = { AUTO: 'RIGHT', RIGHT: 'DOWN', DOWN: 'AUTO' }[this.flow];
      this.needsFit = true;
      this.render();
      return this.flow;
    }

    /** The colours changed: repaint every box, without moving any. */
    recolour() {
      for (const element of this.elements.values()) delete element.dataset.sig;
      return this.render();
    }

    /* ----- drawing ----- */
    /** Draw the map. `anchor`: a box { id, x, y } to keep at that place on the screen. */
    async render(anchor) {
      const number = this.latest = (this.latest || 0) + 1;
      const shown = state.graph.view(state.level);
      busy(true);
      const drawing = await this.layOutGroup(state.graph.project.tree, shown);
      busy(false);
      if (number !== this.latest) return;        // a newer drawing was started meanwhile
      this.drawing = drawing;
      const note = $('#map-straight');           // the top level's: an open group's box has its own (.gn)
      note.textContent = STRAIGHT;
      note.hidden = !drawing.straight;
      this.boxes = new Map();
      const links = [];
      this.placeInside(drawing, 0, 0, 1, links);
      if (this.needsFit) {
        this.paint(shown, links, anchor);
        this.needsFit = !this.canvas.fit();
      } else {
        this.canvas.animate(() => this.paint(shown, links, anchor));
      }
    }

    /** Place what is inside a group; first, what is inside the open groups in it. `shown`: the visible results and
     *  links, from js/graph.js. Returns what js/layout.js returns, { w, h, pos, routes, dir, straight }, with the
     *  items placed: { id, w, h, node } for a result and { id, w, h, group } for a group, with the drawing `inside`
     *  if it is open. */
    async layOutGroup(group, shown) {
      const items = [];
      for (const child of group.children) {
        if (!countIn(child, shown)) continue;
        if (this.open.has(child.id)) {
          const inside = await this.layOutGroup(child, shown);
          const w = Math.max(inside.w + 2 * PADDING, 200), h = inside.h + TITLE_BAR + 2 * PADDING;
          items.push({ id: child.id, w, h, group: child, inside });
        } else {
          items.push({ id: child.id, ...CLOSED_GROUP, group: child });
        }
      }
      for (const i of group.nodes) {
        if (shown.mask[i]) items.push({ id: 'n' + i, ...resultBoxSize(state.graph.nodes[i], MAP_RESULT), node: i });
      }

      const sizes = items.map(item => `${item.id}:${item.w}x${item.h}`);
      const signature = [this.flow, shown.key, ...sizes].join('|');
      let placed = this.layouts.get(group.id);
      if (!placed || placed.signature !== signature) {
        placed = await this.layOutItems(items, state.graph.mapEdges(shown).get(group.id) || []);
        placed.signature = signature;
        this.layouts.set(group.id, placed);
      }
      return { ...placed, items };
    }

    layOutItems(items, links) {
      const ids = new Set(items.map(item => item.id));
      const drawn = links.filter(link => ids.has(link.s) && ids.has(link.t));
      const onlyResults = items.every(item => item.node !== undefined);
      // groups are stacked downwards; results run from left to right, because their labels are wide
      const automatic = onlyResults ? 'RIGHT' : 'DOWN';
      return layout(items, drawn, this.flow === 'AUTO' ? automatic : this.flow, onlyResults);
    }

    /** Turn places inside a group into places in the whole drawing, where the inside of that group starts at
     *  left, top. Fills this.boxes and adds to `links`. */
    placeInside({ items, pos, routes }, left, top, depth, links) {
      for (const item of items) {
        const x = left + pos.get(item.id).x, y = top + pos.get(item.id).y;
        this.boxes.set(item.id, { x, y, w: item.w, h: item.h, depth, item });
        if (item.inside) this.placeInside(item.inside, x + PADDING, y + TITLE_BAR + PADDING, depth + 1, links);
      }
      for (const link of routes) {
        links.push({ ...link, pts: link.pts.map(point => ({ x: point.x + left, y: point.y + top })) });
      }
    }

    /** Make the canvas show this.boxes and the links. Boxes that were there before are kept: they can move. */
    paint(shown, links, anchor) {
      const canvas = this.canvas;
      canvas.resize(this.drawing.w, this.drawing.h);
      canvas.host.classList.toggle('many', this.boxes.size > MANY);
      for (const [id, box] of this.boxes) {
        const { node, group } = box.item;
        let element = this.elements.get(id);
        if (!element) {
          element = group ? groupBox(group) : resultBox(node);
          this.elements.set(id, element);
          canvas.items.appendChild(element);
        }
        element.style.setProperty('--c', group ? app.colourOfGroup(group.id) : app.colourOfResult(node));
        if (group) this.updateGroupBox(element, box, shown);
        placeBox(element, box);
      }
      for (const [id, element] of this.elements) {
        if (this.boxes.has(id)) continue;
        element.remove();
        this.elements.delete(id);
      }
      app.drawLinks(canvas, links);
      if (anchor && this.boxes.has(anchor.id)) {
        const box = this.boxes.get(anchor.id);
        canvas.left = anchor.x - box.x * canvas.zoom;
        canvas.top = anchor.y - box.y * canvas.zoom;
        canvas.apply();
      }
      this.mark();
    }

    updateGroupBox(element, { item: { group, inside }, depth }, shown) {
      const count = countIn(group, shown);
      element.classList.toggle('open', !!inside);
      element.style.zIndex = inside ? depth : 60;
      $('.gc', element).textContent = count;
      $('.gn', element).hidden = !(inside && inside.straight);
      if (!inside && element.dataset.sig !== shown.key) {
        $('.gm', element).innerHTML = groupSummary(group, count, shown);
        element.dataset.sig = shown.key;         // what the summary is about: see recolour()
      }
    }

    /* ----- the chosen result ----- */
    /** Mark the chosen result, and draw its links on top: to results, or to the closed groups that hold them. */
    mark() {
      const canvas = this.canvas, i = state.selected;
      for (const element of canvas.items.querySelectorAll('.sel, .rel-needs, .rel-used')) {
        element.classList.remove('sel', 'rel-needs', 'rel-used');
      }
      for (const badge of canvas.items.querySelectorAll('.badge')) badge.remove();
      canvas.overlay.innerHTML = '';
      const chosen = i == null ? undefined : this.boxes.get('n' + i);
      canvas.host.classList.toggle('has-sel', !!chosen);
      if (!chosen) return;
      this.elements.get('n' + i).classList.add('sel');
      const shown = state.graph.view(state.level);
      const needs = this.linesTo(shown.out[i], j => shown.declared[i].has(j));
      const used = this.linesTo(shown.in[i], j => shown.declared[j].has(i));
      const lines = this.markRelated('needs', needs, box => curve(box, chosen))
        .concat(this.markRelated('used', used, box => curve(chosen, box)));
      // The lines meet at one point. Those that only the author wrote come first, so that their larger, hollow
      // heads never cover the filled heads of real ones.
      lines.sort((a, b) => b.isDeclared - a.isDeclared);
      canvas.overlay.innerHTML = lines.map(line => line.svg).join('');
    }

    /** One line for each box that holds some of these results: box id → { n, declared }, as in canvas.js.
     *  isDeclared: whether only the author wrote the link to a result. */
    linesTo(results, isDeclared) {
      const lines = new Map();
      for (const i of results) {
        const id = this.visibleBoxOf(i);
        if (!id) continue;
        if (!lines.has(id)) lines.set(id, { n: 0, declared: 0 });
        lines.get(id).n++;
        if (isDeclared(i)) lines.get(id).declared++;
      }
      return lines;
    }

    /** Mark the boxes that these lines lead to, and return the lines as [{ svg, isDeclared }]. relation: 'needs' or
     *  'used'. */
    markRelated(relation, lines, pathTo) {
      return [...lines].map(([id, line]) => {
        const element = this.elements.get(id), box = this.boxes.get(id);
        const badge = `<span class="badge ${relation}">${app.linkCount(line)}</span>`;
        element.classList.add('rel-' + relation);
        if (box.item.group) element.insertAdjacentHTML('beforeend', badge);
        const svg = app.linePath(this.canvas, relation, line, pathTo(box));
        return { svg, isDeclared: line.declared === line.n };
      });
    }

    /** The id of a result's own box, or of the closed group that hides it. */
    visibleBoxOf(i) {
      if (this.boxes.has('n' + i)) return 'n' + i;
      const isClosed = id => this.boxes.has(id) && !this.boxes.get(id).item.inside;
      return state.graph.groupPath(state.graph.nodes[i].group).find(isClosed);
    }
  }

  // What a drawing says when js/layout.js drew some of its links straight. Only a crafted project needs that.
  const STRAIGHT = 'Too many long lines to route: they are drawn straight.';

  /** How many of the results in a group are visible. */
  const countIn = (group, shown) => state.graph.nodesIn(group.id).filter(i => shown.mask[i]).length;

  /** A group's box: its title bar, and the place for the summary that shows while it is closed. The title bar
   *  also has the note above, for when the group is open. */
  function groupBox(group) {
    const box = document.createElement('div');
    box.className = 'grp' + (group.kind === 'cluster' ? ' cl' : '');
    box.dataset.g = group.id;
    box.tabIndex = 0;
    box.innerHTML = '<button class="gh" tabindex="-1"><span class="caret"></span>' +
      (group.number ? `<b>${group.number}</b>` : '') +
      `<span class="gt"></span><span class="gn" title="${STRAIGHT}" hidden>${STRAIGHT}</span>` +
      '<span class="gc"></span></button><div class="gm"></div>';
    $('.gt', box).innerHTML = texTitle(group.title);  // without links: the title bar is a button
    return box;
  }

  /** What a closed group says about itself: how many results are shown in it (`count`), not finished and main,
   *  and how many parts (the groups right inside it); and a strip with a piece for each kind, or for each state of
   *  progress when the colours show that. */
  function groupSummary(group, count, shown) {
    const kinds = {}, stages = {};              // kind or state of progress → how many results
    let unfinished = 0, main = 0;
    for (const i of state.graph.nodesIn(group.id)) {
      if (!shown.mask[i]) continue;
      const { kind, hasSorry } = state.graph.nodes[i], stage = state.graph.progress[i];
      kinds[kind] = (kinds[kind] || 0) + 1;
      stages[stage] = (stages[stage] || 0) + 1;
      if (hasSorry) unfinished++;
      if (state.graph.tier[i] === 0) main++;          // as “Main results” counts them: the hint counts too
    }
    // one line, cut short if need be: the most important first
    const parts = group.children.length, text = [`${count} ${plural(count, 'result')}`];
    if (unfinished) text.push(`<b class="unfinished">${unfinished} not finished</b>`);
    if (main) text.push(`${main} main`);
    if (parts) text.push(`${parts} ${plural(parts, 'part')}`);
    const strip = app.showsProgress() ? progressStrip(stages) : kindStrip(kinds);
    return `<span>${text.join(' · ')}</span><div class="kb">${strip}</div>`;
  }

  function kindStrip(kinds) {
    return Object.entries(kinds).map(([kind, n]) => {
      const colour = app.showsKinds() ? `;--c:${app.colourOfKind(kind)}` : '';
      return `<i class="k-${esc(kind)}" style="flex:${n}${colour}" title="${n} ${esc(kind)}"></i>`;
    }).join('');
  }

  function progressStrip(stages) {
    return Object.keys(app.PROGRESS).filter(stage => stages[stage]).map(stage => {
      const n = stages[stage], colour = app.colourOfProgress(stage);
      return `<i style="flex:${n};--c:${colour}" title="${n} ${app.PROGRESS[stage].word}"></i>`;
    }).join('');
  }

  /** A curved SVG path from one box to another. It joins their sides when the second is well to the right,
   *  else the bottom of the upper one and the top of the lower one. */
  function curve(from, to) {
    const fromX = from.x + from.w / 2, fromY = from.y + from.h / 2;
    const toX = to.x + to.w / 2, toY = to.y + to.h / 2;
    if (Math.abs(toX - fromX) > Math.abs(toY - fromY) && to.x > from.x + from.w) {
      const start = from.x + from.w, bend = Math.max(40, Math.abs(to.x - start) * 0.45);
      return `M${start},${fromY}C${start + bend},${fromY} ${to.x - bend},${toY} ${to.x},${toY}`;
    }
    const down = to.y >= from.y;
    const start = down ? from.y + from.h : from.y, end = down ? to.y : to.y + to.h;
    const bend = Math.max(40, Math.abs(end - start) * 0.45) * (down ? 1 : -1);
    return `M${fromX},${start}C${fromX},${start + bend} ${toX},${end - bend} ${toX},${end}`;
  }

  /* ---------- Focus ---------- */
  const FOCUS_RESULT = { height: 46, padding: 60, narrowest: 120, widest: 330 };
  // Focus draws every direct neighbour, then each further ring whole while all stay within MOST_IN_FOCUS:
  // more are slow to lay out and hard to read. MOST_NEIGHBOURS only guards against a result that thousands
  // use: the busiest in the public projects has 280 neighbours, and Chromium takes from 0.4 s to draw 1,000,
  // with no links among them, to 5 s, with 11,000.
  const MOST_IN_FOCUS = 240;
  const MOST_NEIGHBOURS = 1000;

  class FocusView {
    constructor(host) {
      this.canvas = new app.Canvas(host);
      this.needs = 1;                            // how many steps to follow what the result needs
      this.usedBy = 1;                           // and what uses it
      this.pathTo = null;                        // or a second result: show the chains between the two instead
      this.info = null;                          // what is drawn: { shown, total }, or { none: true } for no chain
      this.items = [];                           // the boxes, as given to js/layout.js
      this.drawing = null;                       // what it returned
      this.kept = null;                          // a place() for the next drawing, in place of fitting it

      host.addEventListener('click', event => {
        const result = event.target.closest('.nd');
        if (!result) return;
        this.pathTo = null;
        app.select(+result.dataset.n);
      });
    }

    /** Where the chosen result is on the screen, as { x, y, zoom }, or null when it is not drawn. */
    place() {
      const { zoom, left, top } = this.canvas;
      const box = this.info && this.drawing && this.drawing.pos.get('n' + state.selected);
      return box ? { x: box.x * zoom + left, y: box.y * zoom + top, zoom } : null;
    }

    async render() {
      const canvas = this.canvas, number = this.latest = (this.latest || 0) + 1, { kept } = this;
      this.kept = null;
      canvas.items.innerHTML = '';
      canvas.edges.innerHTML = '';
      canvas.overlay.innerHTML = '';
      this.info = null;
      if (state.selected == null) return;
      const shown = state.graph.view(state.level);
      const results = this.pathTo == null ? this.neighbourhood(shown) : this.chains(shown);
      if (!results) return;

      const links = linksAmong(results, shown, state.selected);
      const items = [...results].sort(byRank)
        .map(i => ({ id: 'n' + i, node: i, ...resultBoxSize(state.graph.nodes[i], FOCUS_RESULT) }));
      busy(true);
      const drawing = await layout(items, links, 'RIGHT', false);
      busy(false);
      if (number !== this.latest) return;        // a newer drawing was started meanwhile
      this.items = items;
      this.drawing = drawing;
      this.paint(kept);
    }

    /** The results near the chosen one: its direct neighbours, up to MOST_NEIGHBOURS, and the rings further out
     *  that fit whole. A ring further out is left out whole, never in part, so that what is shown is no arbitrary
     *  choice; only the direct neighbours of a result with very many are cut. */
    neighbourhood(shown) {
      const { graph, selected } = state;
      const distance = graph.cone(shown, selected, 'needs', this.needs);   // result → how many steps away
      for (const [i, steps] of graph.cone(shown, selected, 'usedBy', this.usedBy)) {
        if (!distance.has(i) || steps < distance.get(i)) distance.set(i, steps);     // in a cycle, the nearer
      }
      const [self, direct = [], ...further] = ringsOf(distance);
      const results = new Set([...self, ...direct.slice(0, MOST_NEIGHBOURS)]);
      for (const ring of further) {
        if (results.size + ring.length > MOST_IN_FOCUS) break;
        for (const i of ring) results.add(i);
      }
      this.info = { shown: results.size, total: distance.size };
      return results;
    }

    /** The results on the chains between the chosen one and this.pathTo, or null if there is none. */
    chains(shown) {
      const { graph, selected } = state;
      const between = graph.between(shown, selected, this.pathTo) || graph.between(shown, this.pathTo, selected);
      if (!between) {
        this.info = { none: true };
        return null;
      }
      this.info = { shown: between.length, total: between.length };
      return new Set(between);
    }

    paint(kept) {
      const { canvas, drawing } = this;
      const placeOf = item => ({ ...drawing.pos.get(item.id), w: item.w, h: item.h });
      canvas.resize(drawing.w, drawing.h);
      for (const item of this.items) {
        const group = state.graph.groups.get(state.graph.nodes[item.node].group);
        const number = group.number ? group.number + ' ' : '';
        const box = resultBox(item.node, `<small>${number}${texTitle(group.title)}</small>`);
        box.classList.add('wide');
        box.classList.toggle('r-self', item.node === state.selected);
        box.classList.toggle('r-other', item.node === this.pathTo);
        box.style.setProperty('--c', app.colourOfResult(item.node));
        placeBox(box, placeOf(item));
        canvas.items.appendChild(box);
      }
      app.drawLinks(canvas, drawing.routes);

      if (kept) {
        const { x, y } = drawing.pos.get('n' + state.selected), { zoom } = kept;
        Object.assign(canvas, { zoom, left: kept.x - x * zoom, top: kept.y - y * zoom });
        canvas.apply();
        return;
      }
      canvas.fit(1);
      if (canvas.zoom < 0.72) {                  // too small to read: show the part around the chosen result
        canvas.zoom = 0.72;
        canvas.show(placeOf(this.items.find(item => item.node === state.selected)), 0.72);
        canvas.useTheRoom();
      }
    }
  }

  /** Results by how many steps away they are: rings[d] lists those d steps away, what is needed first. */
  function ringsOf(distance) {
    const rings = [];
    for (const [i, steps] of distance) {
      if (!rings[steps]) rings[steps] = [];
      rings[steps].push(i);
    }
    return rings;
  }

  /** The links between some results, for the layout. They run from what is needed to what uses it. A link of the
   *  `centre` result is never marked implied: “Simplify links” hides none of them, as on the map, where the overlay
   *  keeps all of the chosen result's links. */
  function linksAmong(results, shown, centre) {
    const links = [];
    for (const i of results) {
      for (const j of shown.out[i]) {
        if (!results.has(j)) continue;
        const isCentre = i === centre || j === centre;
        const declared = shown.declared[i].has(j) ? 1 : 0, implied = !isCentre && shown.implied[i].has(j) ? 1 : 0;
        links.push({ s: 'n' + j, t: 'n' + i, n: 1, declared, implied, via: shown.via[i].has(j) });
      }
    }
    return links;
  }

  /** Draw Focus, with the line above it that says what it shows. */
  async function renderFocus() {
    const focus = app.focusView;
    await focus.render();
    $('#focus-empty').hidden = state.selected != null;
    setPressed('#needs-depth button', button => +button.dataset.d === focus.needs);
    setPressed('#used-depth button', button => +button.dataset.d === focus.usedBy);
    $('#focus-depths').hidden = focus.pathTo != null;
    const message = $('#focus-msg');
    message.hidden = state.selected == null || !focus.info;
    if (message.hidden) return;
    message.innerHTML = focus.pathTo == null ? neighbourhoodMessage(focus.info) : chainMessage(focus);
    if (!focus.info.none && focus.drawing && focus.drawing.straight) {
      message.insertAdjacentText('afterbegin', STRAIGHT + ' ');
    }
  }

  function neighbourhoodMessage({ shown, total }) {
    if (shown === total) return `${shown} ${plural(shown, 'result')} shown. Click any of them to move there.`;
    return `Showing the nearest ${shown} of ${total} results. Choose fewer steps for a complete picture.`;
  }

  function chainMessage({ info, pathTo }) {
    const name = i => `<b>${nameHtml(state.graph.nodes[i])}</b>`;
    const text = info.none ? 'Neither result depends on the other, so there is no chain between them.'
      : `Every chain of links between ${name(state.selected)} and ${name(pathTo)}: ${info.shown} results.`;
    return text + ' <a data-act="unpath">Back to neighbourhood</a>';
  }

  Object.assign(app, { MapView, FocusView, renderFocus, resultBox });
})();
