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
    const text = textAt(place).replace(/\r\n?/g, '\n'), isString = place.span[2] === 'string';       // as in a textarea
    return isString ? Edit.unquote(text) : text.trim();
  }

  /** The result with this edit.key, or undefined if it is not in the project now. */
  const resultOf = key => state.graph.nodes.find(({ edit }) => edit.key === key);

  const stagedChanges = node => (state.staged.get(node.edit.key) || {}).changes || {};

  // One tag can stand for several results: `attribute [blueprint …] a b` without a label is a tag for a and for
  // b. Its title, statement and proof belong to both; hints and the docstring are each declaration's own.
  const TAG_FIELDS = ['title', 'statement', 'proof'];

  /** The other results with the same tag. */
  function sharingTag(node) {
    const placeOf = ({ edit }) => edit && edit.tag && edit.tag.file + '@' + edit.tag.span[0];
    return state.graph.nodes.filter(other => other !== node && placeOf(other) && placeOf(other) === placeOf(node));
  }

  /* ---------- 1. the form ---------- */
  const canEdit = node => app.isServed() && state.server.editable && node.edit;

  /** Whether the open form, if there is one, holds text that is not staged. */
  const isTyped = ({ editing, typed }) => !!editing && Object.keys(typed).length > 0;

  /** Open the form of a result, given by its edit.key; null closes the form. */
  function openForm(key) {
    if (key && isTyped(state)) {
      const other = resultOf(state.editing);
      const name = other ? `“${label(other)}”` : 'A result that is not in the project now';
      if (!confirm(`${name} has text that you typed and did not stage. Open this form and drop that text?`)) return;
    }
    state.editing = key;
    state.typed = {};
    state.isTypedOvertaken = false;
    state.editError = '';
    app.renderDetails();
  }
  const closeForm = () => openForm(null);

  // The panel is drawn again for many reasons, such as another colour: what was typed must survive that.
  $('#detail-body').addEventListener('input', ({ target }) => {
    state.typed[target.dataset.f || target.dataset.h] = target.value;
  });

  const editButton = node =>
    (canEdit(node) && state.editing !== node.edit.key ? '<button data-act="edit">Edit…</button>' : '');

  /** What the details panel says about editing a result: the form, or that changes are waiting. */
  function editSection(node) {
    if (canEdit(node) && state.editing === node.edit.key) return form(node);
    const isStaged = state.staged.has(node.edit.key);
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
      : '<p class="note">This is a library declaration. It is not in this project, so only its tag can be edited here, ' +
        `not display hints or a docstring.</p>${buttons}`;
    return `<section class="edit"><h3>Edit</h3>${overtakenNote(node)}${sharingNote(node)}${tagFields}${rest}</section>`;
  }

  function overtakenNote(node) {
    const isOvertaken = state.isTypedOvertaken || (state.staged.get(node.edit.key) || {}).isOvertaken;
    return !isOvertaken ? '' : '<p class="note warn">What you edited here has changed in the file since. ' +
      'The Lean source below shows the file as it is now. Applying your edit replaces that change.</p>';
  }

  const errorNote = () => (state.editError ? `<p class="note warn">${esc(state.editError)}</p>` : '');

  function sharingNote(node) {
    const others = sharingTag(node).map(label).join(', ');
    if (!others) return '';
    return `<p class="note">One tag stands for this result and for ${esc(others)}. ` +
      'Its title, statement and proof are theirs too, so a change to them here changes those results as well. ' +
      'Display hints and the docstring are this result’s own.</p>';
  }

  /** The box for one piece of text. data-f is the name of its field in js/edit.js. */
  function textField(node, field, title) {
    const isElsewhere = field === 'proof' && node.edit.proofFromDocs;
    if (isElsewhere && !shownText(node, field)) {
      return '<p class="none">The proof idea comes from doc comments inside the proof. ' +
        'Edit it in the Lean source.</p>';
    }
    const isInFile = !!node.edit.fields[field], value = esc(shownText(node, field));
    const input = isOneLine(node, field) ? `<input data-f="${field}" value="${value}">`
      : `<textarea data-f="${field}" rows="4">\n${value}</textarea>`;       // HTML leaves out a first line break
    let isNew = 'not in the tag yet: it will be added';
    if (field === 'doc') isNew = 'none yet: it will be added above the declaration';
    if (isElsewhere) isNew = 'cannot be staged: doc comments inside the proof are the proof idea now. Copy it, and empty this box';
    return `<label>${title}${isInFile ? '' : ` <small>(${isNew})</small>`}${input}</label>`;
  }

  function isOneLine(node, field) {
    const place = node.edit.fields[field];
    return field === 'title' || (!!place && ![textAt(place), fieldInFile(node, field), shownText(node, field)]
      .some(text => text.includes('\n')));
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
    const sizes = { '': 'no hint', normal: 'normal', small: 'small', large: 'large', huge: 'huge' };
    return '<fieldset><legend>Display hints</legend>' +
      `<label>Cluster${input('cluster')}</label>` +
      `<label>Size${choice('size', sizes)}</label>` +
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
    const { key } = node.edit, isOvertaken = state.isTypedOvertaken || !!(state.staged.get(key) || {}).isOvertaken;
    if (Object.keys(changes).length) state.staged.set(key, { changes, label: label(node), isOvertaken });
    else state.staged.delete(key);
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
      const inFile = fieldInFile(node, field) || '';
      // a box of one line, as for a title, shows no line break
      const shown = input.localName === 'input' ? inFile.replace(/[\r\n]/g, '') : inFile;
      if (input.value !== shown) changes[field] = input.value;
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
    state.applyError = '';
    if (isTyped(state)) app.renderDetails();     // that form may be of another result
    else closeForm();
  }

  /* ---------- edits, and a project that is read again ---------- */
  const written = new Map();                     // project → what the last “Apply” wrote, until its files are read again
  const lastSeen = new Map();                    // project → what replacedTexts() said last of each result: a result can
                                                 // go, and return, and a file can change while another project is open

  /** What the files have in the places that are being edited: edit.key → field or hint → text. All of a result's own
   *  hints count as one text. Instances that cannot be told apart may have changed places, so with them goes the whole
   *  file. */
  function replacedTexts() {
    const texts = new Map();
    const note = (key, fields) => {
      const node = resultOf(key);
      if (!node) return;
      const textIn = field => ([...TAG_FIELDS, 'doc'].includes(field) ? fieldInFile(node, field)
        : JSON.stringify(Edit.ownHints(node)));
      const { isAlike, hints: { file } } = node.edit, whole = isAlike ? { file: fileTexts().get(file) } : {};
      texts.set(key, { ...texts.get(key), ...Object.fromEntries(fields.map(field => [field, textIn(field)])), ...whole });
    };
    for (const [key, { changes }] of state.staged) note(key, Object.keys(changes));
    if (state.editing) note(state.editing, Object.keys(state.typed));
    return texts;
  }

  /** Before the project on the page is read again, or another is opened. */
  function rememberTexts() {
    lastSeen.set(state.id, new Map([...lastSeen.get(state.id) || [], ...replacedTexts()]));
  }

  /** What “Apply” wrote for a result in the place of `field`, as replacedTexts() has it; undefined if nothing.
   *  `change`: what was staged for the result. */
  function writtenText(change, field) {
    const { hints, ...texts } = (change && change.changes) || {};
    if ([...TAG_FIELDS, 'doc'].includes(field)) return texts[field];
    const given = Edit.HINT_KEYS.filter(key => hints && hints[key]);
    return hints && JSON.stringify(Object.fromEntries(given.map(key => [key, hints[key]])));
  }

  /** The project was read again, or opened again: mark the edits whose places in the files have changed, other than by
   *  “Apply”. */
  function markOvertaken() {
    const own = written.get(state.id) || new Map(), seen = lastSeen.get(state.id) || new Map();
    for (const [key, now] of replacedTexts()) {
      const then = seen.get(key);
      if (!then) continue;
      const expected = field => writtenText(own.get(key), field) ?? then[field];
      if (Object.keys(now).every(field => now[field] === expected(field))) continue;
      if (state.staged.has(key)) state.staged.get(key).isOvertaken = true;
      if (state.editing === key) state.isTypedOvertaken = true;
    }
    for (const key of [...own.keys()]) if (resultOf(key)) own.delete(key);     // one that is away may return
  }

  const isOvertaken = () => state.isTypedOvertaken || [...state.staged.values()].some(change => change.isOvertaken);

  const applyNote = () => (!state.applyError ? '' : `<p class="note warn">${esc(state.applyError)}</p>` +
    '<p><a data-act="read-again">Read the files again and keep your edits</a></p>');

  /** The bar at the top of the details panel while changes are waiting. */
  function stagedBar() {
    const { staged } = state;
    if (!staged.size || !app.isServed()) return '';
    return `<div class="staged"><b>${staged.size} ${plural(staged.size, 'result')} with staged changes</b> ` +
      `<span>${[...staged.values()].map(change => esc(change.label)).join(', ')}</span>${applyNote()}` +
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
    for (const [key, { changes, label: name }] of state.staged) {
      const node = resultOf(key);
      if (!node) throw new Error('A result with staged changes is no longer in the project. Discard the changes.');
      regions.push(...Edit.regions(node, changes, files, name));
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
    const overtaken = [...state.staged.values()].filter(change => change.isOvertaken).map(change => esc(change.label));
    const note = !overtaken.length ? '' : '<p class="note warn">Changed in the files since you edited it: ' +
      `${overtaken.join(', ')}. Apply replaces that change. The red lines show the files as they are now.</p>`;
    return '<div class="welcome"><div class="eyebrow">Review</div>' +
      `<h2>${files.size} ${plural(files.size, 'file')} will change</h2>` +
      '<p class="lede">Lines starting red are replaced by the green ones. ' +
      (state.applyError ? '' : 'Nothing has been written yet. ') +
      'To be able to undo the changes with git, commit before you apply.</p>' +
      note + changes.join('') + applyNote() +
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
    const { id, staged, source } = state, sent = new Map(staged);
    let changed = new Map(), files;
    try {
      changed = changedFiles();
      files = await writeFiles(changed);
    } catch (e) {
      // the bar says it of these files and these changes: not after others were opened or read, nor after Discard
      const stillStaged = [...sent.keys()].filter(result => staged.has(result)).length;
      const texts = fileTexts();
      const isAsRead = state.id === id && [...changed].every(([path, [before]]) => texts.get(path) === before);
      if (!isAsRead || !stillStaged) {
        const rest = stillStaged < sent.size ? '' : ' Its changes are still staged.';
        return toast(`“${source.name}”: ${e.message}${rest}`, true);
      }
      state.applyError = e.message;
      app.renderDetails();
      return;
    }
    for (const [result, change] of sent) {
      if (staged.get(result) === change) staged.delete(result);    // not one that was staged meanwhile
    }
    written.set(id, sent);
    if (state.id !== id) return;                 // another project was opened meanwhile
    state.reviewing = false;
    state.applyError = '';
    app.renderDetails();
    toast(`Wrote ${files.length} ${plural(files.length, 'file')}. Reading the project again.`);
    try {
      await app.readServedAgain();
    } catch (e) {
      toast('The files are written, but the project could not be read again: ' + e.message, true);
    }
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
        body: JSON.stringify({ project: state.id, edits }),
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
      ? ` Written before that: ${answer.written.join(', ')}.`
      : ' Nothing was written.';
    throw new Error(`${where}${answer.error || response.status}.${written}`);
  }

  Object.assign(app, {
    editButton, editSection, stagedBar, reviewPanel, isTyped, resultOf,
    openForm, closeForm, stage, review, discardStaged, applyStaged, rememberTexts, markOvertaken, isOvertaken,
  });
})();
