/* The reader's place in the page, kept while the open project is read again: what is open, how far each view is
 * scrolled, and what has the keyboard focus.
 *
 * Reading again makes every view anew, and gives results and groups new numbers. So a place is written down in what
 * mostly stays the same: the keys of results, the titles of groups, and the words of what can be folded. What is no
 * longer in the project is left out.
 *
 * Needs: shared.js; once the page runs, also mapView and focusView, read.js and app.js (setView, showControls).
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$ } = app;

  // a result by its edit.key: the id of an instance without a name holds its line, where another can stand then
  const keyOf = i => (i == null ? null : state.graph.nodes[i].edit.key);
  const numberOf = key => state.graph.nodes.findIndex(({ edit }) => edit.key === key);
  const cardOf = key => $('#rc-' + numberOf(key));

  const pathNumbers = new Map();                 // a path of titles → its number, as text, from readersPlace() on

  /** The groups of a graph by the kinds and titles of the groups around them, and their own: → ids. Each path has a
   *  number, made from that of the path above it: written out, each group would hold all the titles around it. */
  function groupsByTitles({ groups, parent }) {
    const numbers = new Map(), alike = new Map();
    for (const [id, { kind, title }] of groups) {           // a group comes after the one around it
      const around = numbers.get(parent.get(id)), path = `${around}\n${kind} ${title}`;
      if (around !== undefined && !pathNumbers.has(path)) pathNumbers.set(path, String(pathNumbers.size));
      const number = around === undefined ? '' : pathNumbers.get(path);          // the project itself has none
      numbers.set(id, number);
      if (alike.has(number)) alike.get(number).push(id); else alike.set(number, [id]);
    }
    return alike;
  }

  /** What tells groups with the same titles apart: their results, and a label that only one of them has. → which of
   *  `ids` it belongs to. */
  function marksOf({ groups, nodes, nodesIn }, ids) {
    const marks = new Map(), shared = new Set();
    ids.forEach((id, k) => {
      const { label } = groups.get(id);
      for (const i of nodesIn(id)) marks.set(nodes[i].id, k);
      if (!label) return;
      if (marks.has('\n' + label)) shared.add('\n' + label);
      marks.set('\n' + label, k);
    });
    for (const mark of shared) marks.delete(mark);
    return marks;
  }

  /** What to call each group: its id → its titles, and which of those with the same titles it is. `before`: the graph
   *  that the page showed until now. Of groups with the same titles, one has the name of that which held most of its
   *  results, or had its label, as one may have come or gone before it. The others take the names that are left, in
   *  their order. */
  function groupNames(before) {
    const names = new Map(), earlier = before ? groupsByTitles(before) : new Map();
    const nameOf = (titles, k) => (k ? `${titles}\n${k + 1}` : titles);
    for (const [titles, ids] of groupsByTitles(state.graph)) {
      const then = earlier.get(titles) || [];
      if (!before || (ids.length === 1 && then.length < 2)) {
        ids.forEach((id, k) => names.set(id, nameOf(titles, k)));
        continue;
      }
      const marksThen = marksOf(before, then), counts = ids.map(() => new Map());
      for (const [mark, n] of marksOf(state.graph, ids)) {
        const k = marksThen.get(mark);
        if (k !== undefined) counts[n].set(k, (counts[n].get(k) || 0) + 1);
      }
      const pairs = counts.flatMap((shared, n) => [...shared].map(([k, count]) => ({ id: ids[n], k, count })));
      const taken = new Set();
      for (const { id, k } of pairs.sort((a, b) => b.count - a.count)) {
        if (names.has(id) || taken.has(k)) continue;
        names.set(id, nameOf(titles, k));
        taken.add(k);
      }
      const left = then.map((_, k) => k).filter(k => !taken.has(k));
      ids.filter(id => !names.has(id)).forEach((id, n) =>
        names.set(id, n < left.length ? nameOf(titles, left[n]) : `${titles}\nnew ${n + 1}`));
    }
    return names;
  }

  /* ---------- folds ---------- */
  const withoutCounts = text => text.replace(/\b\d[\d,]*\b/g, '');

  /** What to call a fold in the details panel: the heading before it, and its own words and those of the folds and
   *  the library name around it, without the counts in them. */
  function foldName(fold) {
    const before = $$('#detail-body h3').filter(heading =>
      heading.compareDocumentPosition(fold) === Node.DOCUMENT_POSITION_FOLLOWING).pop();
    const words = [before ? before.textContent : ''];
    for (let around = fold; around; around = around.parentElement.closest('details, li')) {
      words.push(around.firstElementChild.textContent);
    }
    return withoutCounts(words.join('\n'));
  }

  /** Open and close the folds of the details panel as they were. Some are filled only once they are open, a moment
   *  later, and have folds inside. */
  async function returnFolds(folds) {
    const done = new Set();
    for (;;) {
      const fresh = $$('#detail-body details').filter(fold => !done.has(fold));
      if (!fresh.length) return;
      for (const fold of fresh) {
        done.add(fold);
        fold.open = folds.get(foldName(fold)) ?? fold.open;
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  /* ---------- the keyboard focus ---------- */
  const REMADE = ['#outline', '#map', '#read-body', '#check-body', '#detail-body'];     // the parts that are made anew
  const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';
  // links with no address: CLICKS in app.js says what they do. A library name without one (.lx) does nothing
  const LINKS = 'a:is([data-n], [data-g], [data-act]):not([href], .lx)';

  /** Tab goes only to links with an address, unless told otherwise. This is done when Tab is pressed, not when links are
   *  made: that is in many places, and can be thousands at once. */
  function linksForTab() {
    for (const link of $$(LINKS + ':not([tabindex])')) {
      link.tabIndex = 0;
      link.setAttribute('role', 'link');
    }
  }

  /** Follow the link that has the focus, if it is one of those; returns whether it is. */
  function followLink() {
    const link = document.activeElement, part = link.closest(REMADE.join());
    if (!link.matches(LINKS)) return false;
    link.click();
    if (part && !link.isConnected) {             // its part of the page was made anew: Tab goes on from the start of it
      part.tabIndex = -1;
      part.focus({ preventScroll: true });
    }
    return true;
  }

  /** What to call the result or group that something is about, or null. */
  function aboutOf(element, names) {
    const host = element && element.closest('[data-n], [data-g]');
    return host && (host.dataset.n === undefined ? names.get(host.dataset.g) : keyOf(+host.dataset.n));
  }

  /** What to call something in those parts that can have the focus. */
  function focusName(element, names) {
    const { act, f, h, copy } = element.dataset, about = aboutOf(element, names);
    const card = cardInCheck(element);
    const fold = element.localName === 'summary' && !card ? withoutCounts(element.textContent) : null;
    return JSON.stringify([element.localName, act, f, h, copy, element.getAttribute('href'), about, fold, card]);
  }

  /** What has the focus, as { part, name, k, from, to }: the kth of that name, and the text selected in it. */
  function focused(names) {
    const element = document.activeElement, part = REMADE.find(selector => element.closest(selector));
    if (!part) return null;
    const name = focusName(element, names);
    const k = $$(FOCUSABLE, $(part)).filter(other => focusName(other, names) === name).indexOf(element);
    return { part, name, k, from: element.selectionStart, to: element.selectionEnd };
  }

  function returnFocus({ part, name, k, from, to }, before) {
    if (document.activeElement !== document.body) return;                  // the reader has gone on
    const names = groupNames(before);
    linksForTab();
    const element = $$(FOCUSABLE, $(part)).filter(other => focusName(other, names) === name)[k];
    if (!element) return;
    element.focus({ preventScroll: true });
    if (from != null) element.setSelectionRange(from, to);
  }

  /* ---------- the whole place ---------- */
  function readersPlace() {
    pathNumbers.clear();
    const names = groupNames(), { canvas, open, needsFit } = app.mapView;
    return {
      graph: state.graph,
      level: state.level,
      pathTo: keyOf(app.focusView.pathTo),
      groups: new Set(names.values()),
      open: new Set([...open].map(id => names.get(id))),
      unfolded: new Set($$('#outline .o.exp').map(row => names.get(row.dataset.g))),
      map: needsFit ? null : { zoom: canvas.zoom, left: canvas.left, top: canvas.top },
      focus: state.view === 'focus' ? app.focusView.place() : null,
      read: placeInRead(names),
      check: placeInCheck(),
      folds: new Map($$('#detail-body details').map(fold => [foldName(fold), fold.open])),
      details: $('#detail').scrollTop,
      focused: focused(names),
      found: $('#palette').hidden ? null : aboutOf($('#palette li.on'), names),
    };
  }

  function placeInRead(names) {
    const top = $('#view-read').getBoundingClientRect().top, cards = $$('#read-body .rc');
    const id = card => keyOf(+card.dataset.n);
    return {
      group: names.get(state.readGroup),
      scrolled: $('#view-read').scrollTop,
      filled: cards.filter(card => $('.rc-body', card).innerHTML).map(id),
      unfolded: cards.filter(card => card.closest('details.support[open]')).map(id),
      proofs: cards.filter(card => $('.rc-body > details[open]', card)).map(id),
      isMarked: cards.some(card => card.matches('.sel')),
      // the cards from the first that shows, and how far each is below the top of the view
      below: cards.map(card => ({ id: id(card), box: card.getBoundingClientRect() }))
        .filter(({ box }) => box.bottom > top).map(({ id: result, box }) => ({ id: result, y: box.top - top })),
    };
  }

  /* ---------- To check ---------- */
  /** What to call the card there that something is in, unless it is that of a result; '' outside such a card. */
  function cardInCheck(element) {
    const card = element.closest('[data-module], [data-untagged], [data-file]');
    return card ? JSON.stringify(card.dataset) : '';
  }

  const checkCards = () => $$('#check-body :is(.nd, .module, .untagged, .by-file > summary)')
    .map(element => ({ id: cardInCheck(element) || keyOf(+element.dataset.n), element }));

  /** How far it is scrolled, what is folded, and how far the cards from the first that shows are below the
   *  top of the view. */
  function placeInCheck() {
    const top = $('#view-check').getBoundingClientRect().top;
    const cards = checkCards().map(({ id, element }) => ({ id, element, box: element.getBoundingClientRect() }));
    return {
      isShown: state.view === 'check',
      folds: new Map($$('#check-body details').map(fold => [cardInCheck(fold), fold.open])),
      below: cards.filter(({ box }) => box.bottom > top).map(({ id, box }) => ({ id, y: box.top - top })),
      scrolled: $('#view-check').scrollTop,
    };
  }

  function returnInCheck({ isShown, folds, below, scrolled }) {
    if (!isShown) return;
    const view = $('#view-check'), cards = new Map(checkCards().map(({ id, element }) => [id, element]));
    for (const fold of $$('#check-body details')) fold.open = folds.get(cardInCheck(fold)) ?? fold.open;
    view.scrollTop = scrolled;
    const first = scrolled && below.find(({ id }) => cards.has(id));
    if (!first) return;
    view.scrollTop += cards.get(first.id).getBoundingClientRect().top - view.getBoundingClientRect().top - first.y;
  }

  /** Bring the page back to a place, once the project is on it. */
  async function returnTo(place) {
    const { source, selected } = state, { groups, open, unfolded, map, read, folds, details } = place;
    const names = groupNames(place.graph);
    app.searchAgain(item => aboutOf(item, names) === place.found);
    for (const [id, name] of names) {
      if (open.has(name)) app.mapView.open.add(id);
      else if (groups.has(name)) app.mapView.open.delete(id);
      if (unfolded.has(name)) app.unfoldRow($(`#outline [data-g="${id}"]`), true);
      if (name === read.group) state.readGroup = id;             // that of the whole project is ''
    }
    if (map) {
      app.mapView.needsFit = false;
      Object.assign(app.mapView.canvas, map);
    }
    const pathTo = numberOf(place.pathTo);
    app.focusView.pathTo = pathTo < 0 ? null : pathTo;
    app.focusView.kept = place.focus;
    const isDrawn = state.view === 'read' ? returnInRead(read) : app.setView(state.view, true);
    if (state.view === 'check') returnInCheck(place.check);
    const areUnfolded = returnFolds(folds);
    $('#detail').scrollTop = details;
    await areUnfolded;
    await isDrawn;
    if (state.source !== source) return;
    if (place.focused) returnFocus(place.focused, place.graph);
    if (state.selected === selected && !$('#detail').scrollTop) $('#detail').scrollTop = details;         // what was filled late made room for it
  }

  /** Not with setView(), which would go to the chosen result. A card is empty, and short, until it is near the
   *  screen: those that were filled are filled first, or there would be no such place to scroll to. */
  function returnInRead({ scrolled, filled, unfolded, proofs, isMarked, below }) {
    app.showControls();
    app.renderRead();
    const each = (ids, change) => ids.map(cardOf).filter(Boolean).forEach(change);
    each(filled, app.fillCard);
    each(proofs, card => { for (const proof of $$('.rc-body > details', card)) proof.open = true; });
    each(unfolded, card => {
      const fold = card.closest('details.support');
      if (fold) fold.open = true;
    });
    if (isMarked) each([keyOf(state.selected)], card => card.classList.add('sel'));
    const view = $('#view-read'), first = below.find(({ id }) => cardOf(id));
    view.scrollTop = scrolled;
    if (!first) return;
    const y = cardOf(first.id).getBoundingClientRect().top - view.getBoundingClientRect().top;
    view.scrollTop += y - first.y;
  }

  Object.assign(app, { readersPlace, returnTo, linksForTab, followLink });
})();
