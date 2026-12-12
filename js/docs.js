/* docs.html, in the download and on the website, which tools/docs_html.py makes from docs/*.md: shows one document
 * at a time, the one that holds what the address points to, typesets the maths with KaTeX, and searches the
 * documents. Without this script the page shows every document, with the maths as LaTeX source, and no search box.
 *
 * Search looks in each document's text before its first h2 or h3, and in each h2 and h3 section with the text under
 * it; the document's title counts as part of each of its sections. Every word typed must occur, in any case and with
 * or without accents. Sections whose heading holds more of the
 * words come first, then the order of the page. Opening a result shows its section, with the words marked, as a new
 * step in the browser's history, and puts the words into the address, as docs.html?q=words#section, so that the
 * address opens with the same search. Back and Forward show what the address then says. The documents are
 * LeanBrowse's own, but what is found is put on the page as text all the same, never as HTML.
 *
 * Needs: KaTeX (vendor/katex), loaded before it.
 */
(function () {
  'use strict';
  const documents = [...document.querySelectorAll('article.doc')];
  const entries = [...document.querySelectorAll('.doc-list > ul > li')];
  const site = document.title.split(' · ').pop();
  // in search, a cell, an item or a paragraph ends a word, even where the HTML puts no space after it
  const BLOCK = 'p, li, td, th, pre, dt, dd, summary, h4, h5, h6, blockquote, div';
  const sections = readSections();                 // before KaTeX: a formula is searched as its LaTeX

  const LEAST = 2;                                 // characters typed before search begins
  const MOST = 50;                                 // results listed
  const AROUND = 160;                              // characters of a snippet
  const PAUSE = 300;                               // ms of no typing before the address takes the search
  const WIDEST = 560;                              // px: the list's width, where the window has room
  const MARGIN = 24;                               // px kept between the list and the window's edges
  const area = document.querySelector('.doc-search');
  const box = document.getElementById('doc-search');
  const list = document.getElementById('doc-results');
  const none = document.getElementById('doc-search-none');
  let found = [];                                  // the sections listed, best first
  let active = -1;                                 // the one chosen with ↑ and ↓, or -1
  let pending = 0;                                 // the address's update, waiting for typing to pause
  let shownHref = '';                              // the address that the page shows

  for (const formula of document.querySelectorAll('.doc .math')) {
    katex.render(formula.textContent, formula,
      { displayMode: formula.classList.contains('display'), throwOnError: false });
  }

  /** The id that the address names, or '' (an address may be typed by hand: #%E0 is no id). */
  function idInAddress() {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch (e) {
      return '';
    }
  }

  /** Show the document that holds the element the address names, the first one if none, and scroll to it. */
  function show() {
    const id = idInAddress();
    const target = id ? document.getElementById(id) : null;
    const shown = (target && target.closest('article.doc')) || documents[0];
    for (const article of documents) article.hidden = article !== shown;
    for (const entry of entries) {
      const current = entry.dataset.doc === shown.id;
      entry.classList.toggle('current', current);
      if (current) entry.firstElementChild.setAttribute('aria-current', 'page');
      else entry.firstElementChild.removeAttribute('aria-current');
    }
    document.title = `${shown.dataset.title} · ${site}`;
    if (target && target !== shown) target.scrollIntoView();
    else window.scrollTo(0, 0);
  }

  /** The address has changed, by a link, Back or Forward: show what it names, and its search. A link within the page
   * brings both a hashchange and a popstate: the second has nothing left to do. */
  function follow() {
    if (location.href === shownHref) return;
    shownHref = location.href;
    show();
    fromAddress();
  }

  /* ---------- search: the sections, and finding words in them ---------- */

  /** The sections of the documents, in the order of the page: { id, title, heading, head, nodes, text, folded }. */
  function readSections() {
    const all = [];
    for (const article of documents) {
      const title = article.dataset.title;
      const h1 = article.querySelector('h1');
      let section = { id: article.id, title, heading: h1 ? h1.textContent : title, head: h1, nodes: [] };
      for (const child of article.children) {
        if (child.matches('h2, h3')) {
          all.push(section);
          section = { id: child.id, title, heading: child.textContent, head: child, nodes: [] };
        } else if (child !== h1) {
          section.nodes.push(child);
        }
      }
      all.push(section);
    }
    for (const section of all) {
      section.text = textOf(section.nodes);
      section.folded = { heading: fold(section.heading), all: fold(`${section.title} ${section.heading} ${section.text}`) };
    }
    return all;
  }

  /** The text of `nodes`, with one space between blocks and none twice. */
  function textOf(nodes) {
    let text = '';
    let block = null;
    for (const node of nodes) {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let piece = walker.nextNode(); piece; piece = walker.nextNode()) {
        const here = piece.parentElement.closest(BLOCK);
        if (here !== block) text += ' ';
        text += piece.data;
        block = here;
      }
    }
    return text.replace(/\s+/g, ' ').trim();
  }

  /** `text` without case and accents. */
  function fold(text) {
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  }

  /** The words of a query, folded; none for one made only of accents. */
  function wordsOf(query) {
    return fold(query).split(/\s+/).filter(Boolean);
  }

  /** The places in `text` of each word of `words` (of two letters or more), merged: [[start, end]], in order. */
  function places(text, words) {
    let folded = '';
    const at = [];                                 // where each character of `folded` comes from in `text`
    for (let i = 0; i < text.length; i++) {
      const plain = fold(text[i]);
      for (let k = 0; k < plain.length; k++) at.push(i);
      folded += plain;
    }
    at.push(text.length);
    const spans = [];
    for (const word of words.filter(word => word.length >= 2)) {
      for (let i = folded.indexOf(word); i !== -1; i = folded.indexOf(word, i + word.length)) {
        spans.push([at[i], at[i + word.length]]);
      }
    }
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
      else merged.push(span.slice());
    }
    return merged;
  }

  /** `text` as nodes, with each word of `words` in a <mark class="doc-hit">: text, never HTML. */
  function marked(text, words) {
    const nodes = document.createDocumentFragment();
    let done = 0;
    for (const [start, end] of places(text, words)) {
      const mark = document.createElement('mark');
      mark.className = 'doc-hit';
      mark.textContent = text.slice(start, end);
      nodes.append(text.slice(done, start), mark);
      done = end;
    }
    nodes.append(text.slice(done));
    return nodes;
  }

  /** The sections in which every word occurs: those whose heading holds more of them first, then in page order. */
  function find(words) {
    const hits = [];
    sections.forEach((section, order) => {
      if (words.every(word => section.folded.all.includes(word))) {
        hits.push({ section, order, score: words.filter(word => section.folded.heading.includes(word)).length });
      }
    });
    return hits.sort((a, b) => b.score - a.score || a.order - b.order).map(hit => hit.section);
  }

  /** A short piece of a section's text, around the first of the words in it, which it always holds. */
  function snippet(section, words) {
    const text = section.text;
    const first = places(text, words)[0] || [0, 0];
    let start = Math.max(0, first[0] - AROUND / 3);
    const space = text.indexOf(' ', start);
    if (start > 0 && space !== -1 && space < first[0]) start = space + 1;         // from the start of a word
    let end = Math.max(first[1], Math.min(text.length, start + AROUND));
    const before = text.lastIndexOf(' ', end);
    if (end < text.length && before >= first[1]) end = before;                    // to the end of a word
    return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }

  /** The section that `id` names: a section's heading, or a document's own title; else undefined. */
  function sectionNamed(id) {
    const target = id ? document.getElementById(id) : null;
    const article = target && target.tagName === 'H1' ? target.closest('article.doc') : null;
    return sections.find(section => section.id === id || (article && section.id === article.id));
  }

  /* ---------- search: the box, its list, and the address ---------- */

  /** Find what the box asks for, and list it; under two characters, or with no word, nothing. */
  function compute() {
    const query = box.value.trim();
    const words = wordsOf(query);
    found = query.length >= LEAST && words.length ? find(words) : [];
    list.replaceChildren(...found.slice(0, MOST).map((section, i) => {
      const option = document.createElement('li');
      option.id = `doc-result-${i}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      const title = document.createElement('span');
      title.className = 'doc-result-title';
      title.append(marked(section.heading === section.title ? section.heading
        : `${section.title} › ${section.heading}`, words));
      const text = document.createElement('span');
      text.className = 'doc-result-text';
      text.append(marked(snippet(section, words), words));
      option.append(title, text);
      return option;
    }));
    active = -1;
    none.textContent = `No section matches “${query}”.`;
  }

  /** As the reader types: list what is found, take the marks away, and put the search in the address soon. */
  function update() {
    unmark();
    compute();
    open(true);
    clearTimeout(pending);
    pending = setTimeout(() => replaceAddress(box.value.trim()), PAUSE);
  }

  /** Show the list, or the line that says nothing matches: only while the box has the focus and asks for something.
   * Closed, no result stays chosen. */
  function open(wanted) {
    const asked = wanted && document.activeElement === box && box.value.trim().length >= LEAST
      && wordsOf(box.value).length > 0;
    list.hidden = !(asked && found.length);
    none.hidden = !(asked && !found.length);
    box.setAttribute('aria-expanded', String(!list.hidden));
    if (list.hidden || active === -1) choose(-1);
    place();
  }

  /** Put the list, or the line that says nothing matches, beneath the box and inside the window: from where the box
   * starts if it has room, else so that it ends where the box ends, and never nearer an edge than MARGIN. The box
   * sits at the right of the download's bar, but between the name and the links in the website's. */
  function place() {
    const shown = list.hidden ? none : list;
    if (shown.hidden) return;
    const at = area.getBoundingClientRect();
    const width = Math.min(WIDEST, innerWidth - 2 * MARGIN);
    const from = at.left + width <= innerWidth - MARGIN ? at.left : at.right - width;
    const left = Math.max(MARGIN, Math.min(from, innerWidth - MARGIN - width));
    shown.style.width = `${width}px`;
    shown.style.left = `${left - at.left}px`;
    shown.style.right = 'auto';
  }

  /** Make the result `i` the one chosen with the keys; -1 for none. */
  function choose(i) {
    const options = [...list.children];
    active = options.length && i !== -1 ? (i + options.length) % options.length : -1;
    options.forEach((option, k) => option.setAttribute('aria-selected', String(k === active)));
    if (active === -1) {
      box.removeAttribute('aria-activedescendant');
    } else {
      box.setAttribute('aria-activedescendant', options[active].id);
      options[active].scrollIntoView({ block: 'nearest' });
    }
  }

  /** Open a result: a new step in the history, to its document and heading, with the words marked there. */
  function go(i) {
    const section = found[i];
    if (!section) return;
    const query = box.value.trim();
    clearTimeout(pending);
    open(false);
    const address = addressWith(query, `#${section.id}`);
    try {
      if (new URL(address, location.href).href !== location.href) history.pushState(null, '', address);
      shownHref = location.href;
      show();
    } catch (e) {
      location.hash = section.id;                  // a browser that keeps the address as it is
    }
    markSection(section, wordsOf(query));
  }

  /** The address of this page with the search `query` (none if '') and the part after # `hash`. */
  function addressWith(query, hash) {
    return (query ? `?q=${encodeURIComponent(query)}` : location.pathname.split('/').pop() || 'docs.html') + hash;
  }

  /** Put the search into the address, as the same step of the history. */
  function replaceAddress(query) {
    clearTimeout(pending);
    try {
      history.replaceState(null, '', addressWith(query, location.hash));
      shownHref = location.href;
    } catch (e) {
      // Safari allows some 100 changes of the address in 10 seconds: the search works all the same
    }
  }

  /** Make the box and the marks say what the address says: its search, and the section it names, which is returned. */
  function fromAddress() {
    clearTimeout(pending);
    const query = new URLSearchParams(location.search).get('q') || '';
    box.value = query;
    compute();
    open(false);
    unmark();
    const section = sectionNamed(idInAddress());
    if (query && section) markSection(section, wordsOf(query));
    return section;
  }

  /** Mark the words in a section, its heading included, but not inside typeset maths. */
  function markSection(section, words) {
    unmark();
    for (const node of [section.head, ...section.nodes].filter(Boolean)) {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const pieces = [];
      for (let piece = walker.nextNode(); piece; piece = walker.nextNode()) {
        if (!piece.parentElement.closest('.katex')) pieces.push(piece);
      }
      for (const piece of pieces) {
        if (places(piece.data, words).length) piece.replaceWith(marked(piece.data, words));
      }
    }
  }

  /** Take the marks out of the documents. */
  function unmark() {
    for (const mark of document.querySelectorAll('.doc-body mark.doc-hit')) {
      const parent = mark.parentNode;
      mark.replaceWith(mark.textContent);
      parent.normalize();
    }
  }

  /** Close the list, empty the box, take the marks and the search away. */
  function clear() {
    box.value = '';
    compute();
    open(false);
    unmark();
    replaceAddress('');
  }

  box.addEventListener('input', update);
  box.addEventListener('focus', () => open(true));
  box.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;                 // a word being put together, as in an IME
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(true);
      if (list.hidden) return;
      if (active === -1) choose(event.key === 'ArrowDown' ? 0 : list.children.length - 1);
      else choose(active + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(active === -1 ? 0 : active);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      clear();
    }
  });
  list.addEventListener('mousedown', event => event.preventDefault());       // the box keeps the focus
  list.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (option) go([...list.children].indexOf(option));
  });
  window.addEventListener('resize', place);
  area.addEventListener('focusout', event => {
    if (!area.contains(event.relatedTarget)) open(false);
  });
  // "/" goes to the box (with Shift where a keyboard needs it for "/"), and so do Ctrl K and ⌘ K; not while one types
  // in a field
  document.addEventListener('keydown', event => {
    const typing = event.target.closest && event.target.closest('input, textarea, select, [contenteditable]');
    const slash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey;
    const k = event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
    if ((slash || k) && !typing && !event.isComposing) {
      event.preventDefault();
      box.focus();
      box.select();
    }
  });

  area.hidden = false;
  window.addEventListener('hashchange', follow);
  window.addEventListener('popstate', follow);
  shownHref = location.href;
  show();
  // an address with a search but no section of it opens the list, in the box, where a click elsewhere or Esc closes it
  if (!fromAddress() && box.value) box.focus();
})();
