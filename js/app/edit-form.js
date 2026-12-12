/* Editing a result in the details panel: only when tools/serve.py serves the page, with --allow-edit.
 *
 * A change goes through four steps:
 *   1. “Edit…” opens a form with the result's text and display hints       openForm, editSection
 *   2. “Stage” checks what was changed, and puts it in state.staged        stage
 *   3. “Review and apply” shows which lines of which files will change     reviewPanel
 *   4. “Apply” sends the new text to tools/serve.py, which writes it       applyStaged
 * js/edit.js knows how a change becomes text in a file; `node.edit` says where each piece of text is.
 *
 * Needs: shared.js, open.js, details.js, js/edit.js, js/text.js.
 * Offers: what it puts on `app`, listed at the end.
 */
(function () {
  'use strict';
  const app = window.LeanBrowse;
  const { state, $, $$, busy, toast, plural, label } = app;
  const { esc } = window.LBText;
  const Edit = window.LBEdit;

  /* ---------- the text in the files ---------- */
  const fileTexts = () => new Map(state.source.files.map(file => [file.path, file.text]));
  const textAt = ({ file, span: [start, end] }) => fileTexts().get(file).slice(start, end);

  /** A field as it is written in its file, % comments and all; null when it is not written yet. */
  function fieldInFile(node, field) {
    const place = node.edit && node.edit.fields[field];
    if (!place) return null;
    const text = textAt(place), isString = place.span[2] === 'string';
    return isString ? text.replace(/\\(["\\])/g, '$1') : text.trim();
  }

  const stagedChanges = node => (state.staged.get(node.id) || {}).changes || {};

  // One tag can stand for several results: `attribute [blueprint …] a b` without a label is a tag for a and for
  // b. Its title, statement and proof belong to both; hints and the docstring are each declaration's own.
  const TAG_FIELDS = ['title', 'statement', 'proof'];

  /** The other results with the same tag. */
  function sharingTag(node) {
    const placeOf = ({ edit }) => edit && edit.tag && edit.tag.file + '@' + edit.tag.span[0];
    return state.graph.nodes.filter(other => other !== node && placeOf(other) && placeOf(other) === placeOf(node));
  }

  /* ---------- 1. the form ---------- */
  const canEdit = node => state.id === 'served' && state.server.editable && node.edit;

  /** Open the form of a result, given by its id; null closes the form. */
  function openForm(id) {
    state.editing = id;
    state.typed = {};
    state.editError = '';
    app.renderDetails();
  }
  const closeForm = () => openForm(null);

  // The panel is drawn again for many reasons, such as another colour: what was typed must survive that.
  $('#detail-body').addEventListener('input', ({ target }) => {
    state.typed[target.dataset.f || target.dataset.h] = target.value;
  });

  const editButton = node =>
    (canEdit(node) && state.editing !== node.id ? '<button data-act="edit">Edit…</button>' : '');

  /** What the details panel says about editing a result: the form, or that changes are waiting. */
  function editSection(node) {
    if (canEdit(node) && state.editing === node.id) return form(node);
    const isStaged = state.staged.has(node.id);
    return isStaged ? '<p class="note">This result has staged changes, not yet written.</p>' : '';
  }

  function form(node) {
    const buttons = errorNote() + '<div class="d-actions"><button data-act="stage">Stage</button>' +
      '<button data-act="cancel-edit">Cancel</button></div>';
    const tagFields = textField(node, 'title', 'Title') + textField(node, 'statement', 'Statement') +
      textField(node, 'proof', 'Proof idea');
    const rest = Edit.ownDeclaration(node)
      ? textField(node, 'doc', 'Docstring <small>(Lean shows it on hover)</small>') + hintFields(node) + buttons +
        '<p class="none">Staged changes are written together by “Apply”, after you have seen them. ' +
        'Nothing is written before that.</p>'
      : '<p class="note">A library declaration: it is not in this project, so only its tag can be edited here, ' +
        `not display hints or a docstring.</p>${buttons}`;
    return `<section class="edit"><h3>Edit</h3>${sharingNote(node)}${tagFields}${rest}</section>`;
  }

  const errorNote = () => (state.editError ? `<p class="note warn">${esc(state.editError)}</p>` : '');

  function sharingNote(node) {
    const others = sharingTag(node).map(label).join(', ');
    if (!others) return '';
    return `<p class="note">One tag stands for this result and for ${esc(others)}: ` +
      'its title, statement and proof are theirs too, so a change to them here changes those results as well. ' +
      'Display hints and the docstring are this result’s own.</p>';
  }

  /** The box for one piece of text. data-f is the name of its field in js/edit.js. */
  function textField(node, field, title) {
    if (field === 'proof' && node.edit.proofFromDocs) {
      return '<p class="none">The proof idea comes from doc comments inside the proof; ' +
        'edit it in the Lean source.</p>';
    }
    const isInFile = !!node.edit.fields[field], value = esc(shownText(node, field));
    const input = isOneLine(node, field) ? `<input data-f="${field}" value="${value}">`
      : `<textarea data-f="${field}" rows="4">${value}</textarea>`;
    const isNew = field === 'doc' ? 'none yet: it will be added above the declaration'
      : 'not in the tag yet: it will be added';
    return `<label>${title}${isInFile ? '' : ` <small>(${isNew})</small>`}${input}</label>`;
  }

  function isOneLine(node, field) {
    const place = node.edit.fields[field];
    return field === 'title' || (!!place && !textAt(place).includes('\n'));
  }

  /** What was typed in a field, else what is staged for it, else what is in the file. */
  const shownText = (node, field) =>
    state.typed[field] ?? stagedChanges(node)[field] ?? fieldInFile(node, field) ?? '';

  /** Cluster, size, supporting and main. data-h is the name of the hint. */
  function hintFields(node) {
    const own = { ...Edit.ownHints(node), ...stagedChanges(node).hints }, shown = { ...own, ...state.typed };
    const value = hint => shown[hint] || '';
    const input = hint => `<input data-h="${hint}" value="${esc(value(hint))}">`;
    const choice = (hint, options) => {
      const items = Object.entries(options).map(([option, text]) =>
        `<option value="${option}"${value(hint) === option ? ' selected' : ''}>${text}</option>`);
      return `<select data-h="${hint}">${items.join('')}</select>`;
    };
    return '<fieldset><legend>Display hints</legend>' +
      `<label>Cluster${input('cluster')}</label>` +
      `<label>Size${choice('size', { '': 'normal', small: 'small', large: 'large', huge: 'huge' })}</label>` +
      `<label>Supporting detail, with the reason${input('supporting')}</label>` +
      `<label>Main result${choice('main', { '': 'by the rule', yes: 'yes', no: 'no' })}</label>` +
      inheritedHints(node, own) + '</fieldset>';
  }

  /** Hints that the result has from its section, namespace or mutual block. */
  function inheritedHints(node, own) {
    const all = node.edit.hints.all || {};
    const inherited = Edit.HINT_KEYS.filter(hint => all[hint] !== undefined && own[hint] === undefined)
      .map(hint => `${hint} = ${Edit.hintText(hint, all[hint])}`).join(', ');
    if (!inherited) return '';
    return `<p class="note">From its section, namespace or mutual block: ${esc(inherited)}. ` +
      'A value here overrides it for this result only.</p>';
  }

  /* ---------- 2. staging ---------- */
  /** Check what was changed in the form of result i, and keep it for “Apply”. */
  function stage(i) {
    const node = state.graph.nodes[i], changes = changedInForm(node);
    try {
      Edit.regions(node, changes, fileTexts());
    } catch (e) {
      state.editError = e.message;
      return app.renderDetails();
    }
    keepChanges(node, changes);
    for (const other of sharingTag(node)) keepChanges(other, withTagFields(other, node, changes));
    closeForm();
  }

  function keepChanges(node, changes) {
    if (Object.keys(changes).length) state.staged.set(node.id, { changes, label: label(node) });
    else state.staged.delete(node.id);
  }

  /** What is staged for a result after `changes` to another one with the same tag: the tag's fields are the same. */
  function withTagFields(node, changedNode, changes) {
    const result = { ...stagedChanges(node) };
    for (const field of TAG_FIELDS) {
      if (field === 'proof' && (node.edit.proofFromDocs || changedNode.edit.proofFromDocs)) continue;
      if (field in changes) result[field] = changes[field];
      else delete result[field];
    }
    return result;
  }

  function changedInForm(node) {
    const body = $('#detail-body'), changes = {};
    for (const input of $$('[data-f]', body)) {
      const { f: field } = input.dataset;
      if (input.value !== (fieldInFile(node, field) || '')) changes[field] = input.value;
    }
    const own = Edit.ownHints(node), hints = {};
    for (const input of $$('[data-h]', body)) {
      hints[input.dataset.h] = input.value.trim();
    }
    if (Object.keys(hints).some(hint => hints[hint] !== (own[hint] || ''))) changes.hints = hints;
    return changes;
  }

  function discardStaged() {
    state.staged.clear();
    state.reviewing = false;
    closeForm();
  }

  /** The bar at the top of the details panel while changes are waiting. */
  function stagedBar() {
    const { staged } = state;
    if (!staged.size || state.id !== 'served') return '';
    return `<div class="staged"><b>${staged.size} ${plural(staged.size, 'result')} with staged changes</b> ` +
      `<span>${[...staged.values()].map(change => esc(change.label)).join(', ')}</span>` +
      '<div class="d-actions"><button data-act="review">Review and apply</button>' +
      '<button data-act="discard">Discard</button></div></div>';
  }

  /* ---------- 3. reviewing ---------- */
  function review(on) {
    state.reviewing = on;
    if (on) state.editError = '';
    app.renderDetails();
  }

  /** What all staged changes do to the files: path → [old text, new text]. Throws if they do not fit together. */
  function changedFiles() {
    const files = fileTexts(), regions = [];
    for (const [id, { changes, label: name }] of state.staged) {
      const i = state.graph.idIndex.get(id);
      if (i === undefined) throw new Error('A result with staged changes is gone: discard them.');
      regions.push(...Edit.regions(state.graph.nodes[i], changes, files, name));
    }
    const changed = Edit.apply(files, regions);
    return new Map([...changed].map(([path, text]) => [path, [files.get(path), text]]));
  }

  function reviewPanel() {
    let files;
    try {
      files = changedFiles();
    } catch (e) {
      return `${stagedBar()}<p class="note warn">${esc(e.message)}</p>`;
    }
    const changes = [...files].map(([path, [before, after]]) => `<section class="diff">` +
      `<h3><code>${esc(path)}</code></h3>${Edit.diff(before, after).map(changedLines).join('')}</section>`);
    return '<div class="welcome"><div class="eyebrow">Review</div>' +
      `<h2>${files.size} ${plural(files.size, 'file')} will change</h2>` +
      '<p class="lede">Lines starting red are replaced by the green ones. Nothing has been written yet. ' +
      'Git is the undo: commit before you apply if you want an easy way back.</p>' +
      changes.join('') + errorNote() +
      '<div class="d-actions"><button data-act="apply">Apply</button><button data-act="unreview">Back</button>' +
      '<button data-act="discard">Discard all</button></div></div>';
  }

  function changedLines(block) {
    return `<div class="hunk"><span class="src">line ${block.line}</span>` +
      block.old.map(line => `<pre class="del">${esc(line)}</pre>`).join('') +
      block.new.map(line => `<pre class="add">${esc(line)}</pre>`).join('') + '</div>';
  }

  /* ---------- 4. applying ---------- */
  async function applyStaged() {
    let written;
    try {
      written = await writeFiles(changedFiles());
    } catch (e) {
      state.editError = e.message;
      app.renderDetails();
      return;
    }
    state.staged.clear();
    state.reviewing = false;
    state.editError = '';
    toast(`Wrote ${written.length} ${plural(written.length, 'file')}. Reading the project again.`);
    await app.openServed(true);
  }

  /** Have tools/serve.py write files: path → [old text, new text]. Returns their names. */
  async function writeFiles(files) {
    // `expected` is the text the page read: tools/serve.py refuses an edit if the file no longer begins with it,
    // and keeps any text added at its end since then (start and end are not read there)
    const edits = [...files].map(([path, [before, after]]) =>
      ({ path, start: 0, end: before.length, expected: before, text: after }));
    let response, answer;
    busy(true);
    try {
      response = await fetch('api/edits', {
        method: 'POST',
        headers: { 'X-LeanBrowse-Token': state.server.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ edits }),
      });
      answer = await response.json();
    } catch (e) {
      throw new Error('The server did not answer: ' + e.message);
    } finally {
      busy(false);
    }
    if (response.ok) return answer.written;
    const where = answer.path ? answer.path + ': ' : '';
    const written = Array.isArray(answer.written) && answer.written.length
      ? ` Written before that: ${answer.written.join(', ')}. Reload the page to read the files again.`
      : ' Nothing was written.';
    throw new Error(`${where}${answer.error || response.status}.${written}`);
  }

  Object.assign(app, {
    editButton, editSection, stagedBar, reviewPanel,
    openForm, closeForm, stage, review, discardStaged, applyStaged,
  });
})();
