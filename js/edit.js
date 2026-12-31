/* Editing: turns a change to a result into new text for the project's .lean files. It uses neither the document
 * nor the network: js/app/edit-form.js has the form, and sends the new text to tools/serve.py.
 *
 *   regions(node, changes, files, who)  what to replace in which file for one result: [{ file, start, end, text }]
 *   apply(files, regions)           the new text of the files, with the regions of all changed results together
 *   diff(before, after)             the lines that differ, to show before anything is written
 *   unquote(text)                   the text of a field written in quotes
 *   hintText, ownHints, ownDeclaration, HINT_KEYS   the display hints of a result, as the form shows and writes them
 *
 * The reader records where each piece of text is, in node.edit (js/parser/results.js):
 *   fields   statement, proof, title and doc (the docstring), each { file, span: [start, end, how] }; `how` is
 *            'doc' for a Lean comment, 'string' for text in quotes and 'raw' for text with neither. A field that is
 *            missing has no text yet.
 *   tag      the @[blueprint] tag: { file, span: [start, end] }
 *   hints    its `-- leanbrowse:` comments: { file, spans, own, all, insertAt }; `own` are the result's own,
 *            `all` also those of an enclosing section, namespace or mutual block
 *   key      what the result is known by when the files are read again: its id, or for an instance without a name, whose
 *            id holds its line, its header; isAlike: another one in the file has the same header
 *   proofFromDocs  true when the proof text comes from doc comments inside the proof, which are not edited here
 * Places count UTF-16 units of the file as the page read it.
 *
 * Needs nothing. Offers: window.LBEdit.
 */
(function () {
  'use strict';
  const HINT_KEYS = ['cluster', 'size', 'supporting', 'main'];
  const SIZES = ['small', 'normal', 'large', 'huge'];

  const fail = message => { throw new Error(message); };
  const quote = text => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  /** The text that stands between the quotes of a Lean string, as the reader decodes it (js/parser/annotations.js,
   *  unescaped): \" \\ \' \n and \t, and no other escape. */
  const unquote = text => text.replace(/\\(["\\'nt])/g, (_, c) => ({ n: '\n', t: '\t' }[c] || c));

  /** A hint's value as it is written: `main` is yes or no. */
  function hintText(key, value) {
    if (key === 'main') return value ? 'yes' : 'no';
    return String(value);
  }

  /** The hints a result has of its own, as text. */
  function ownHints(node) {
    const own = (node.edit && node.edit.hints.own) || {}, hints = {};
    for (const key of HINT_KEYS) {
      if (own[key] !== undefined) hints[key] = hintText(key, own[key]);
    }
    return hints;
  }

  /** Whether the project holds the result's declaration. It does not if the tag is on a library declaration. */
  const ownDeclaration = node => !!node.edit && node.edit.hints.insertAt != null;
  const LIBRARY = 'This result is a library declaration, ' +
    'so it has no declaration in this project to hold display hints or a docstring.';

  /**
   * Stop if a value cannot be written. isOneLine: its place in the file is on one line. isComment: it goes inside
   * a /-- … -/ comment, which a title can be too.
   */
  function check(field, value, isOneLine, isComment) {
    const isPhrase = ['cluster', 'supporting'].includes(field);
    const hasLines = /[\r\n]/.test(value);
    if (isComment && /-\/|\/-/.test(value)) {
      fail('This text cannot contain “-/” or “/-”, because either would end or open a Lean comment.');
    }
    if (field === 'title' && /[\]%\r\n]/.test(value)) {
      fail('A title cannot contain “]”, “%” or a line break: ' +
        'LeanArchitect writes it unescaped into \\begin{…}[title].');
    }
    if (isOneLine && hasLines) fail('This field is on one line in the file. Keep it on one line.');
    if (isPhrase && /[{}]/.test(value)) fail('A hint cannot contain “{” or “}”.');
    if (field === 'size' && value && !SIZES.includes(value)) fail(`The size is one of ${SIZES.join(', ')}.`);
    if (field === 'main' && value && !['yes', 'no'].includes(value)) fail('Main is yes, no, or the rule.');
  }

  /* ---------- one result ---------- */
  /**
   * What to replace for one result.
   *   changes  the new text of any of statement, proof, title and doc; and `hints`, all the hints that the
   *            result then has of its own: one that is missing or empty goes
   *   files    path → text
   *   who      the result's name, for messages
   * The tag's title, statement and proof belong to every result that the tag stands for. Regions for them
   * therefore say which field of which tag they are for, and for whom: see withoutRepeats().
   */
  function regions(node, changes, files, who) {
    const { edit } = node;
    if (!edit) fail('This result cannot be edited.');
    const tag = edit.tag && `${edit.tag.file}@${edit.tag.span[0]}`;
    const ofTag = (field, region) => ({ ...region, field, tag, who: who || node.id });
    const replaced = [], newFields = [], newDoc = [];
    for (const field of ['statement', 'proof', 'title', 'doc']) {
      if (!(field in changes)) continue;
      const value = changes[field], place = edit.fields[field];
      if (field === 'proof' && edit.proofFromDocs) {
        fail('This proof text comes from doc comments inside the proof. Edit it in the Lean source.');
      }
      if (place) {
        const region = replaceField(place, field, value, files);
        replaced.push(field === 'doc' ? region : ofTag(field, region));
      } else if (value !== '') {
        if (field === 'doc' && !ownDeclaration(node)) fail(LIBRARY);
        check(field, value, false, field !== 'title');     // a new title is a string, the rest comments
        if (field === 'doc') newDoc.push(insert(edit.hints.file, edit.hints.insertAt, `/-- ${value} -/\n`));
        else newFields.push(field);
      }
    }
    return [
      ...replaced,
      ...newFields.map(field => ofTag(field, addField(edit.tag, field, changes[field], files))),
      ...(changes.hints ? hintRegions(node, changes.hints, files) : []),
      ...newDoc,                                 // after new hints: a docstring is right above its declaration
    ];
  }

  const insert = (file, at, text) => ({ file, start: at, end: at, text });

  function replaceField({ file, span: [start, end, how] }, field, value, files) {
    const before = files.get(file).slice(start, end);
    const isOneLine = !/[\r\n]/.test(before);
    check(field, value, isOneLine && how !== 'string', how === 'doc');
    if (how === 'string') {                      // on one line, a string says \n for a line break
      return { file, start, end, text: isOneLine ? quote(value).replace(/\r?\n/g, '\\n') : quote(value) };
    }
    if (how !== 'doc') fail('This field is not plain text. Edit it in the Lean source.');
    const spaceBefore = /^\s*/.exec(before)[0] || ' ', spaceAfter = /\s*$/.exec(before)[0] || ' ';
    return { file, start, end, text: spaceBefore + value + spaceAfter };
  }

  /** Add a field at the end of the tag: on a line of its own when the tag has several lines. */
  function addField(tag, field, value, files) {
    if (!tag) fail('There is no tag to add the field to.');
    const [start, end] = tag.span, lastLine = /\n([ \t]*)[^\n]*$/.exec(files.get(tag.file).slice(start, end));
    const text = field === 'title' ? `(title := "${quote(value)}")` : `(${field} := /-- ${value} -/)`;
    return insert(tag.file, end, (lastLine ? '\n' + lastLine[1] : ' ') + text);
  }

  /** Write all hints in the first `-- leanbrowse:` comment, and remove the others. */
  function hintRegions(node, hints, files) {
    const { file, spans, insertAt } = node.edit.hints, written = [];
    for (const key of HINT_KEYS) {
      const value = hints[key] == null ? '' : String(hints[key]).trim();
      check(key, value, true, false);
      if (value) written.push(`${key} = ${value.includes(',') ? `{${value}}` : value}`);
    }
    if (written.length && !ownDeclaration(node)) fail(LIBRARY);
    const comment = written.length ? '-- leanbrowse: ' + written.join(', ') : '';
    if (!spans.length) return comment ? [insert(file, insertAt, comment + '\n')] : [];
    return spans.map(([start, end], k) => (k === 0 && comment
      ? { file, start, end, text: comment } : removeComment(file, files.get(file), start, end)));
  }

  function removeComment(file, text, start, end) {
    const lineStart = text.lastIndexOf('\n', start - 1) + 1, before = text.slice(lineStart, start);
    if (before.trim()) {                         // after code: the comment goes, with the spaces before it
      return { file, start: start - /[ \t]*$/.exec(before)[0].length, end, text: '' };
    }
    const next = text.indexOf('\n', end);        // on a line of its own: the line goes
    return { file, start: lineStart, end: next < 0 ? end : next + 1, text: '' };
  }

  /* ---------- several results together ---------- */
  /** Carry out regions. Returns path → new text, for the files that change. */
  function apply(files, regs) {
    const distinct = withoutRepeats(regs), changed = new Map();
    for (const file of new Set(distinct.map(region => region.file))) {
      const before = files.get(file), after = replaceAll(before, distinct.filter(region => region.file === file));
      if (after !== before) changed.set(file, after);
    }
    return changed;
  }

  /** Results that share a tag may ask for the same change to it, which is made once, but not for different ones. */
  function withoutRepeats(regs) {
    const seen = new Map(), ofField = new Map();
    for (const region of regs) {
      const { file, start, end, text, tag, field, who } = region;
      seen.set([file, start, end, text].join('\u0000'), region);
      if (!tag || !field) continue;
      const key = tag + '\u0000' + field, first = ofField.get(key);
      if (!first) ofField.set(key, region);
      else if (first.text !== text) {
        fail(`${first.who} and ${who} share one tag, so they share its ${field}: give them the same text.`);
      }
    }
    return [...seen.values()];
  }

  /** Replace stretches of one file. What is inserted at one place keeps its order. */
  function replaceAll(text, regs) {
    const sorted = regs.slice().sort((a, b) => a.start - b.start || a.end - b.end);
    let out = '', at = 0;
    for (const { file, start, end, text: replacement } of sorted) {
      if (!(start <= end && end <= text.length)) fail(`A change lies outside the text of ${file}. Read the project again.`);
      if (start < at) fail(`Two changes touch the same text in ${file}. Apply one, then make the other.`);
      out += text.slice(at, start) + replacement;
      at = end;
    }
    return out + text.slice(at);
  }

  /* ---------- showing what changed ---------- */
  /** The lines that differ between two texts: [{ line, old: [lines], new: [lines] }], one for each change. */
  function diff(before, after) {
    const a = before.split('\n'), b = after.split('\n'), blocks = [];
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) {
        i++;
        j++;
      } else {
        const [nextI, nextJ] = nextSharedLine(a, b, i, j);
        blocks.push({ line: i + 1, old: a.slice(i, nextI), new: b.slice(j, nextJ) });
        i = nextI;
        j = nextJ;
      }
    }
    return blocks;
  }

  /** After lines i and j, which differ: the nearest lines that are equal again, or both ends. */
  function nextSharedLine(a, b, i, j) {
    for (let steps = 1; steps < 400; steps++) {
      for (let x = 0; x <= steps; x++) {
        const p = i + x, q = j + steps - x;
        if (p === a.length && q === b.length) return [p, q];
        if (p < a.length && q < b.length && a[p] === b[q]) return [p, q];
      }
    }
    return [a.length, b.length];
  }

  window.LBEdit = { regions, apply, diff, unquote, hintText, ownHints, ownDeclaration, HINT_KEYS };
})();
