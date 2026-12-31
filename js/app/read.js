/* The Read view, which shows the blueprint as a document, and Contents on the left.
 *
 * Both follow the project's tree of groups. A group's `body` lists its parts in order: { type: 'prose', tex },
 * { type: 'heading', tex }, { type: 'nodes', list } for results (without `list`, those of the group and its
 * clusters: direct() in js/graph.js), and { type: 'group', group } for a group's id.
 *
 * Needs: shared.js, settings.js (colours), js/graph.js, js/text.js.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const {
    state, $, $$, plural, byRank, typeset, crossReference, groupTitle, breadcrumbs, letterBadge, kindName, chip,
  } = app;
  const { esc, texTitle } = window.LBText;

  /* ---------- Contents ---------- */
  const rowOf = groupId => $(`#outline .o[data-g="${groupId}"]`);

  /** The pages of Read at the top level: the chapters and, before them, the results that no chapter holds, if any. That
   *  page has the id of the whole project, and the clusters that no chapter holds are part of it. */
  function topPages() {
    const { tree } = state.project, isCluster = ({ kind }) => kind === 'cluster';
    if (!state.graph.direct(tree).length) return tree.children;
    const body = tree.body.filter(part => part.type !== 'group');
    return [{ ...tree, title: 'Outside any chapter', children: tree.children.filter(isCluster), body },
      ...tree.children.filter(child => !isCluster(child))];
  }

  function renderOutline() {
    $('#outline').innerHTML = topPages().map(group => outlineRow(group, 0)).join('');
  }

  /** One group in Contents, with the groups inside it folded away. */
  function outlineRow(group, depth) {
    const count = (group.kind === 'root' ? state.graph.direct(state.project.tree) : state.graph.nodesIn(group.id)).length;
    const inside = group.children.map(child => outlineRow(child, depth + 1)).join('');
    return `<div class="o${group.kind === 'cluster' ? ' cl' : ''}" data-g="${group.id}" ` +
      `style="--d:${depth};--c:${app.colourOfGroup(group.id)}">` +
      `<button class="orow"><span class="tw${inside ? '' : ' leaf'}"></span>` +
      (group.number ? `<b>${group.number}</b>` : '') +
      `<span class="ot">${texTitle(group.title)}</span><em>${count || ''}</em></button>` +
      (inside ? `<div class="okids" hidden>${inside}</div>` : '') + '</div>';
  }

  /** Show or hide what is inside a row. */
  function unfoldRow(row, on) {
    const inside = $('.okids', row);
    if (!inside) return;
    inside.hidden = !on;
    row.classList.toggle('exp', on);
  }
  const toggleRow = row => unfoldRow(row, $('.okids', row).hidden);

  /** Mark where the page is: the group of the chosen result, or the group that Read shows. */
  function markOutline() {
    for (const row of $$('#outline .cur')) row.classList.remove('cur');
    const shown = state.view === 'read' ? state.readGroup : null;
    const here = state.selected != null ? state.graph.nodes[state.selected].group : shown;
    if (!here) return;
    for (const id of state.graph.groupPath(here)) {
      const row = rowOf(id);
      if (!row) continue;
      if (id !== here) {
        unfoldRow(row, true);
      } else {
        row.classList.add('cur');
        row.firstChild.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  /** Mark one group, whatever is chosen. */
  function markGroup(id) {
    const row = rowOf(id);
    if (!row) return;
    for (const other of $$('#outline .cur')) other.classList.remove('cur');
    row.classList.add('cur');
  }

  /* ---------- Read ---------- */
  let cardsToFill = null;                        // watches which cards come near the screen

  /** Show the group state.readGroup, or the first chapter; without chapters, the results outside any. */
  function renderRead() {
    const pages = topPages(), chosen = state.graph.groups.get(state.readGroup);
    const start = chosen ? pages[0] : pages.find(({ kind }) => kind !== 'root') || pages[0];
    const group = chosen && chosen.kind !== 'root' ? chosen : start;
    state.readGroup = group.id;
    const around = state.graph.groupPath(group.id).slice(1, -1).map(id => state.graph.groups.get(id));
    $('#read-body').innerHTML = (around.length ? breadcrumbs(around) : '') + section(group, 1) + pager(group);

    // a chapter can hold hundreds of results: a card is filled when it comes near the screen
    if (cardsToFill) cardsToFill.disconnect();
    cardsToFill = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        fillCard(entry.target);
        cardsToFill.unobserve(entry.target);
      }
    }, { root: $('#view-read'), rootMargin: '600px' });
    for (const card of $$('#read-body .rc')) cardsToFill.observe(card);
    $('#view-read').scrollTop = 0;
    markOutline();
  }

  /** The colours changed: give Contents, and every result here and in To check, the new ones, and leave the place
   *  on the page as it is. */
  function recolour() {
    for (const row of $$('#outline .o')) row.style.setProperty('--c', app.colourOfGroup(row.dataset.g));
    for (const element of $$(':is(#read-body, #check-body) [data-n][style]')) {
      element.style.setProperty('--c', app.colourOfResult(+element.dataset.n));
    }
  }

  /** A group with everything in it. `level`: 1 for the largest heading. */
  function section(group, level) {
    const heading = 'h' + Math.min(level, 5), inside = new Map(group.children.map(child => [child.id, child]));
    const partHtml = part => {
      switch (part.type) {
        case 'prose': return `<p>${typeset(part.tex)}</p>`;
        case 'heading': return `<h6>${typeset(part.tex)}</h6>`;
        case 'nodes': return cards(part.list || state.graph.direct(group));
        default: return inside.has(part.group) ? section(inside.get(part.group), level + 1) : '';
      }
    };
    return '<section>' +
      `<${heading}>${group.number ? `<span>${group.number}</span> ` : ''}${typeset(group.title)}</${heading}>` +
      group.body.map(partHtml).join('') + '</section>';
  }

  /** Some results, in order. Supporting ones that follow each other are folded together. */
  function cards(results) {
    let html = '', supporting = [];
    const endSupporting = () => {
      if (!supporting.length) return;
      html += `<details class="support"><summary>Supporting details (${supporting.length} ` +
        `${plural(supporting.length, 'result')})</summary>${supporting.map(card).join('')}</details>`;
      supporting = [];
    };
    for (const i of results) {
      if (state.graph.tier[i] === 2) {
        supporting.push(i);
      } else {
        endSupporting();
        html += card(i);
      }
    }
    endSupporting();
    return html;
  }

  /** The card of one result. fillCard() adds its text. A click on its header selects it, so a title there
   *  has no link that leaves the page: only a cross-reference, to a result or a chapter. */
  function card(i) {
    const node = state.graph.nodes[i], group = state.graph.groups.get(node.group);
    let heading = `<span class="d-kind k-${esc(node.kind)}">${letterBadge(node)}${esc(kindName(node))}</span>` +
      `<b>${texTitle(node.title, crossReference)}</b><code>${esc(node.name)}</code>`;
    if (group.kind === 'cluster') {
      heading += '<span class="pill" title="Custom cluster this result is drawn in on the map">' +
        `${texTitle(group.title, crossReference)}</span>`;
    }
    return `<article class="rc" id="rc-${i}" data-n="${i}" style="--c:${app.colourOfResult(i)}">` +
      `<header>${heading}</header><div class="rc-body"></div></article>`;
  }

  function fillCard(element) {
    const body = $('.rc-body', element);
    if (!body.innerHTML) body.innerHTML = cardText(+element.dataset.n);
  }

  function cardText(i) {
    const node = state.graph.nodes[i], needs = [...state.graph.out[i].keys()].sort(byRank);
    let html = `<div class="math">${node.statement ? typeset(node.statement) : esc(node.doc)}</div>`;
    if (node.proof) {
      html += `<details><summary>Proof idea</summary><div class="math">${typeset(node.proof)}</div></details>`;
    }
    if (needs.length) {
      const chips = needs.slice(0, 8).map(j => chip(j));
      if (needs.length > 8) chips.push(`<a class="lk" data-n="${i}"><span>+${needs.length - 8} more</span></a>`);
      html += `<div class="uses"><span>Uses</span>${chips.join('')}</div>`;
    }
    return html;
  }

  /** Links to the groups before and after this one. */
  function pager(group) {
    const around = state.graph.groups.get(state.graph.parent.get(group.id)), { tree } = state.project;
    const siblings = around && around !== tree ? around.children : topPages();
    const k = siblings.findIndex(({ id }) => id === group.id);
    if (k < 0) return '';                        // a cluster outside any chapter: part of another page
    const link = (other, cls, text) => {
      if (!other) return '<span></span>';
      return `<a data-g="${other.id}" class="${cls}"><small>${text}</small>${groupTitle(other)}</a>`;
    };
    return '<nav class="pager">' +
      link(siblings[k - 1], 'prev', '← Previous') + link(siblings[k + 1], 'next', 'Next →') + '</nav>';
  }

  /** Show one result in Read, in the chapter or section it belongs to. */
  function readTo(i) {
    if (!$('#rc-' + i)) {
      const sections = state.graph.groupPath(state.graph.nodes[i].group)
        .filter(id => state.graph.groups.get(id).kind !== 'cluster');
      state.readGroup = sections[Math.min(2, sections.length - 1)];
      renderRead();
    }
    const element = $('#rc-' + i);
    if (!element) return;
    const fold = element.closest('details.support');
    if (fold) fold.open = true;
    fillCard(element);
    for (const other of $$('#read-body .rc.sel')) other.classList.remove('sel');
    element.classList.add('sel');
    element.scrollIntoView({ block: 'center' });
  }

  Object.assign(app, {
    renderOutline, markOutline, markGroup, unfoldRow, toggleRow,
    renderRead, recolour, readTo, fillCard,
  });
})();
