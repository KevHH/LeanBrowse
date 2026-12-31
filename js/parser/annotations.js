/* LeanBrowse reader: what an author writes for the blueprint, as text.
 *
 *   the tag        @[blueprint "label" (statement := /-- … -/) (uses := [a, "b"])], from LeanArchitect
 *   display hints  -- leanbrowse: cluster = Name, size = large
 *
 * A hint changes how a result is drawn and nothing else. It is a Lean comment before a declaration (or inside
 * it), or before a `section`, `namespace` or `mutual` block to cover everything inside. Which declaration a tag
 * or a hint belongs to is decided in lean-file.js, and for the tag of an `attribute` command in mentions.js.
 *
 * Needs: lean-text.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { nameAtStart, withoutGuillemets, splitAtCommas, closingBracket } = Parser;

  /* ---------- the tag ---------- */

  const STRING_AT_START = /^"((?:[^"\\]|\\.)*)"/;

  /**
   * The attributes between the brackets of `@[…]` or `attribute […]`, which are at start … end in the file.
   * Returns { tag, others }: the blueprint tag (a Tag, see js/parser.js) or null, and the other attributes as
   * text.
   */
  function readAttributes(source, masked, start, end) {
    const found = { tag: null, others: [] };
    for (const [pieceStart, pieceEnd] of splitAtCommas(masked.slice(start, end))) {
      const visible = masked.slice(start + pieceStart, start + pieceEnd);            // without comments around it
      const textStart = start + pieceStart + visible.length - visible.trimStart().length;
      const textEnd = textStart + visible.trim().length;
      const text = source.slice(textStart, start + pieceEnd).trim();
      if (/^blueprint\b/.test(text)) found.tag = readTag(source, masked, textStart, textEnd);
      else if (text) found.others.push(text.replace(/\s+/g, ' '));
    }
    return found;
  }

  /**
   * The tag `blueprint "label" (field := value) …` that is at start … end in the file. `blueprint?`, with which
   * LeanArchitect also prints what it read, is read the same way.
   */
  function readTag(source, masked, start, end) {
    const tag = { label: null, spans: { tag: [start, end] } };
    let position = start + 'blueprint'.length;
    position += (/^\s*\?/.exec(masked.slice(position, end)) || [''])[0].length;
    for (;;) {
      position += /^\s*/.exec(masked.slice(position, end))[0].length;
      const rest = source.slice(position, end);
      const label = STRING_AT_START.exec(rest);
      const field = /^\(\s*([\w!]+)\s*:=\s*/.exec(rest);
      const close = field ? closingBracket(masked.slice(0, end), position) : -1;
      if (label) {
        tag.label = label[1];
        position += label[0].length;
      } else if (close >= 0) {
        addField(tag, field[1], readValue(source.slice(0, close), position + field[0].length));
        position = close + 1;
      } else {
        return tag;                                // the end of the tag, or something that is not a field
      }
    }
  }

  function addField(tag, name, { text, span }) {
    // A field named like a part of this record (spans, label, or spans.tag, the whole tag), or like a property
    // every object has, is ignored. LeanArchitect has no field of these names.
    if (['spans', 'label', 'tag'].includes(name) || name in Object.prototype) return;
    const addsUp = (name === 'uses' || name === 'proofUses') && tag[name];
    tag[name] = addsUp ? tag[name] + text : text;
    tag.spans[name] = span;
  }

  /**
   * The value of a field, from `start` to the end of `source`: its text, and the span of the text inside its
   * delimiters. The span also says which these are: 'doc' for /-- … -/, 'string' for "…", 'raw' for none.
   */
  function readValue(source, start) {
    const value = source.slice(start);
    const close = value.startsWith('/--') ? docCommentEnd(value) : -1;
    if (close >= 0) {
      const end = start + close;
      return { text: source.slice(start + 3, end).trim(), span: [start + 3, end, 'doc'] };
    }
    const string = STRING_AT_START.exec(value);
    if (string) {
      const end = start + string[0].length - 1;
      return { text: unescaped(string[1]), span: [start + 1, end, 'string'] };
    }
    return { text: value.trim(), span: [start, source.length, 'raw'] };
  }

  /**
   * Where the /-- … -/ comment at the start of `text` ends: the place of its -/, or -1 if it does not end, as with
   * /--/. Lean comments nest, so a /- inside needs its own -/.
   */
  function docCommentEnd(text) {
    const mark = /\/-|-\//g;
    mark.lastIndex = 3;
    for (let depth = 1, match; (match = mark.exec(text));) {
      depth += match[0] === '/-' ? 1 : -1;
      if (depth === 0) return match.index;
    }
    return -1;
  }

  /** The text a Lean string literal stands for. Only \" \\ \' \n and \t are decoded; other escapes stay as written. */
  const unescaped = literal => literal.replace(/\\(["\\'nt])/g, (_, c) => ({ n: '\n', t: '\t' }[c] || c));

  /**
   * The tag's `uses` or `proofUses` field, as { name } or { label } for each entry: `[a, "b"]` names the
   * declaration a and the label b. An entry with a minus sign, as in `[-a]`, has isExcluded: LeanArchitect
   * leaves that one out of what it works out.
   */
  function readUsesField(text) {
    const entries = [];
    const entry = /\s*(-?)\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"[\]]+))/g;
    for (const [, minus, label, name] of (text || '').matchAll(entry)) {
      const isExcluded = !!minus;
      if (label !== undefined) entries.push({ label, isExcluded });
      else if (nameAtStart(name)) entries.push({ name: withoutGuillemets(name), isExcluded });
    }
    return entries;
  }

  /* ---------- display hints ---------- */

  const SIZES = ['small', 'normal', 'large', 'huge'];

  /**
   * The text after `leanbrowse:` as an object with any of
   *   cluster     the name of the box it is drawn in
   *   size        one of SIZES
   *   supporting  why it is a supporting detail, shown in the side panel
   *   main        true or false: whether it is a main result, whatever its kind says
   * `warn(text)` is called for each thing that is not understood.
   */
  function parseHints(text, warn) {
    const hints = {};
    for (const part of splitHints(text, warn)) {
      const setting = /^([A-Za-z]+)\s*=\s*([\s\S]*)$/.exec(part);
      const key = setting && setting[1].toLowerCase();
      const value = setting ? setting[2].replace(/^\{([\s\S]*)\}$/, '$1').trim() : '';
      const lower = value.toLowerCase();
      if (key === 'cluster') {
        hints.cluster = value;
      } else if (key === 'size') {
        if (SIZES.includes(lower)) hints.size = lower;
        else warn('size must be one of ' + SIZES.join(', ') + ', not “' + value + '”');
      } else if (key === 'supporting') {
        if (value) hints.supporting = value;
        else warn('supporting needs a reason after “=”');
      } else if (key === 'main') {
        if (lower === 'yes' || lower === 'no') hints.main = lower === 'yes';
        else warn('main must be yes or no, not “' + value + '”');
      } else {
        warn('expected “cluster = …”, “size = …”, “supporting = …” or “main = …”, found “' + part + '”');
      }
    }
    return hints;
  }

  const REASON = /\s*supporting\s*=\s*[^\s{]/iy, HINT = /\s*[A-Za-z]+\s*=/y;

  /** The parts of a hint between commas, except commas inside {braces}; none, with a warning, if a brace has no
   *  partner. The reason of a supporting detail is prose: without braces, a comma ends it only before another hint. */
  function splitHints(text, warn) {
    const startsHere = (pattern, at) => {
      pattern.lastIndex = at;
      return pattern.test(text);
    };
    const parts = [];
    let depth = 0, start = 0, isReason = startsHere(REASON, 0);
    for (let at = 0; at <= text.length && depth >= 0; at++) {
      if (text[at] === '{') depth++;
      else if (text[at] === '}') depth--;
      const isEnd = at === text.length ||
        (text[at] === ',' && depth === 0 && (!isReason || startsHere(HINT, at + 1)));
      if (!isEnd) continue;
      parts.push(text.slice(start, at).trim());
      start = at + 1;
      isReason = startsHere(REASON, start);
    }
    if (depth === 0) return parts.filter(Boolean);
    warn('a “{” or “}” has no partner in “' + text.trim() + '”');
    return [];
  }

  Object.assign(Parser, { readAttributes, readUsesField, parseHints });
})();
