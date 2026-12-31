/* LeanBrowse text: from a project's text to HTML.
 *
 *   tex(source, ref, withLinks, oneLine)  blueprint LaTeX. Formulas are drawn by KaTeX, with the macros of useMacros()
 *   texTitle(source, ref)      the same for a name or a title, on one line and without links; with `ref`, a cross-reference
 *                              is still one
 *   lean(source, results, libraries)  Lean code in colours, with links to results and library pages
 *   esc(text)                  any other text
 *   useMacros(macros)          the project's own LaTeX macros, for tex() and texTitle()
 *   glossary, unchecked        what Lean's words and unchecked declarations mean, in plain language
 *
 * Project files can come from anyone. All their text goes through esc() or escText() on its way to HTML, so
 * that it can never act as markup; formulas go to KaTeX, with trust: false. Only a number in Lean code, digits
 * with at most one point among them (12, 1.5), is written as it is.
 *
 * Needs: vendor/katex, js/graph.js (to find macros that use themselves) and js/glossary.js.
 */
(function () {
  'use strict';
  const glossary = window.LBGlossary;              // token → what it means in plain language

  const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  /** Any value as text that is safe between tags and in attributes, in either kind of quotes. */
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ENTITIES[character]);
  /** The same for prose, which is only used between tags: LaTeX needs its quotes. */
  const escText = text => text.replace(/[&<>]/g, character => ENTITIES[character]);

  /** One regular expression for any of these patterns, tried in this order. */
  const anyOf = (patterns, flags) => new RegExp(patterns.map(pattern => pattern.source).join('|'), flags);

  /* ---------- LaTeX ---------- */

  // What becomes HTML on its own: links, formulas, references to other results, verbatim text and diagrams. A
  // formula ends before the next one that starts in the same way, so that many unfinished ones do not take long.
  const PIECE = anyOf([
    /\\href\s*\{(?<address>[^{}]*)\}\s*\{(?<linkText>(?:[^{}]|\{[^{}]*\})*)\}/,          // the text may hold {…}
    /\\url\s*\{(?<url>[^{}]*)\}/,
    /(?<!\\)\\\[(?<brackets>(?:(?!(?<!\\)\\\[)[\s\S])*?)\\\]/,
    /\$\$(?<dollars>[\s\S]*?)\$\$/,
    /(?<!\\)\\\((?<parentheses>(?:(?!(?<!\\)\\\()[\s\S])*?)\\\)/,
    /(?<!\\)\$(?<dollar>(?:\\.|[^$\\])+?)\$/,
    /\\begin\{(?<environment>(?:equation|align|gather|multline|eqnarray)\*?)\}(?<body>(?:(?!\\begin\{\k<environment>\})[\s\S])*?)\\end\{\k<environment>\}/,
    /(?<space>~|\s)?\\(?<command>Cref|cref|ref|autoref|eqref)\{(?<labels>[^{}]*)\}/,
    /\\begin\{verbatim\}(?<verbatim>(?:(?!\\begin\{verbatim\})[\s\S])*?)\\end\{verbatim\}/,
    /\\begin\{tikzcd\}(?<diagram>(?:(?!\\begin\{tikzcd\})[\s\S])*?)\\end\{tikzcd\}/,
  ], 'g');

  /**
   * Blueprint LaTeX as HTML. `ref(label, withKind)` gives the HTML for a cross-reference. Without `withLinks`,
   * no address becomes a link: \href shows its text and \url its address. Without `ref`, a cross-reference shows its
   * label. With `oneLine`, a line break (\\) is a space, and there is no list.
   *
   * Pieces that become HTML on their own come out first, and a mark keeps the place of each. The prose that
   * is left becomes HTML without any attributes, and only then do the pieces go back in: so they always stand
   * between tags. A piece is made from the source alone, never from text with marks in it.
   */
  function tex(source, ref, withLinks = true, oneLine = false) {
    const pieces = [];
    const marked = (source || '').replace(/[\u0001\u0002]/g, '').replace(PIECE, (...match) => {
      const html = pieceToHtml(match[match.length - 1], ref, withLinks, oneLine);
      if (html === null) return match[0];
      pieces.push(html);
      return '\u0001' + (pieces.length - 1) + '\u0002';
    });
    return prose(marked, oneLine).replace(/\u0001(\d+)\u0002/g, (_, i) => pieces[+i]);
  }

  /** The HTML for a match of PIECE, or null if it is to stay text. */
  function pieceToHtml(piece, ref, withLinks, oneLine) {
    if (piece.labels !== undefined) return reference(piece, ref);
    if (piece.url !== undefined) return withLinks ? link(piece.url, esc) : esc(readAddress(piece.url));
    if (piece.address !== undefined) {
      const linkText = () => tex(piece.linkText, null, false, oneLine);    // no link inside a link
      return withLinks ? link(piece.address, linkText) : linkText();
    }
    if (piece.verbatim !== undefined) return '<code>' + esc(piece.verbatim.trim()) + '</code>';
    if (piece.diagram !== undefined) return '<em>(a diagram, not drawn here)</em>';   // KaTeX has no diagrams
    return formula(piece);
  }

  /** A name or a title, which stands in a box, a chip, a search item or a link: maths, but no link at all, or
   *  only cross-references where `ref` is given, and one line, so a line break (\\) is a space. The top bar would grow a
   *  line for each. */
  const texTitle = (source, ref = null) => tex(source, ref, false, true);

  function reference({ space, command, labels }, ref) {
    const withKind = command !== 'ref' && command !== 'eqref';
    const links = labels.split(',').map(label => (ref ? ref(label.trim(), withKind) : esc(label)));
    return (space ? ' ' : '') + links.join(', ');
  }

  /** A link to a web or mail address. No other address becomes a link. */
  function link(address, textFor) {
    const url = readAddress(address);
    if (!/^(https?:\/\/|mailto:)/i.test(url)) return null;
    return '<a href="' + esc(url) + '" target="_blank" rel="noopener">' + textFor(url) + '</a>';
  }

  /** A web address as LaTeX writes it: $\sim$ is ~, and \_ is _. */
  const readAddress = address => address
    .replace(/\$\\sim\$|\\textasciitilde(\{\})?/g, '~')
    .replace(/\\([%#&_~$])/g, '$1')
    .trim();

  /** The HTML for a formula, of which one part is there. */
  function formula({ brackets, dollars, parentheses, dollar, environment, body }) {
    if (brackets !== undefined) return maths(brackets, true);
    if (dollars !== undefined) return maths(dollars, true);
    if (parentheses !== undefined) return maths(parentheses, false);
    if (dollar !== undefined) return maths(dollar, false);
    // eqnarray sets its three columns as right, centre, left
    if (environment.startsWith('eqnarray')) return maths('\\begin{array}{rcl}' + body + '\\end{array}', true);
    const isOneLine = environment.startsWith('equation');
    return maths(isOneLine ? body : '\\begin{aligned}' + body + '\\end{aligned}', true);
  }

  const knownMaths = new Map();                    // KaTeX is slow, and the same formulas come back often

  /* ---------- the project's macros, and how large a formula grows with them ---------- */

  // A project's macros come from anyone, and a few kilobytes of them can stand for megabytes of formula, which
  // keep KaTeX busy for many minutes: its own limit (maxExpand, set to MOST_EXPANSIONS) counts expansions, not
  // what they produce.
  // So useMacros() works out how large each macro is once expanded, and a formula is measured with them before
  // it is typeset. A formula that is too large is shown as its source. These limits are far above what real
  // projects use; with `trust: false`, no macro can make a link or an attribute.
  const MOST_MACROS = 2000;
  const LONGEST_MACRO = 2000;                      // characters, as written
  const LARGEST_MACRO = 2000;                      // characters once expanded, each argument counted as one
  const LARGEST_FORMULA = 20000;                   // characters once expanded
  const MOST_GROWTH = 20;                          // a formula may grow to this many times its length,
  const SMALL_FORMULA = 200;                       // or to this many characters, whichever is more
  const MOST_EXPANSIONS = 1000;
  const LARGEST_SIZE = 10;                         // em, of a size that a formula asks for: \rule{500em}{500em}
  const LARGEST_MOVE = 100;                        // em, back or up, by one negative size in the formula as drawn
  const LARGEST_SHIFT = 20;                        // em, to the side, by all its negative sizes together

  let projectMacros = {};                          // what KaTeX gets: { '\\name': expansion }
  let macroSizes = new Map();                      // '\\name' → its size, as measure() gives it

  /**
   * Typeset formulas with these macros from now on: the project's own, { '\\name': expansion }, as the
   * reader found them (Model.meta.macros). Entries that are not of that form are left out, and so are macros
   * that use themselves (KaTeX would expand them until its limit) or that grow too large; at most MOST_MACROS are
   * taken, none longer than LONGEST_MACRO.
   */
  function useMacros(macros) {
    const entries = Object.entries(macros || {}).filter(([name, expansion]) =>
      /^\\(?:[A-Za-z@]+|[^A-Za-z@\s])$/.test(name) &&
      typeof expansion === 'string' && expansion.length <= LONGEST_MACRO);
    const written = new Map(entries.slice(0, MOST_MACROS));
    macroSizes = measureMacros(written);
    projectMacros = {};
    for (const name of macroSizes.keys()) projectMacros[name] = written.get(name);
    knownMaths.clear();
  }

  /** TeX's pieces: a command, a parameter, a brace, spaces, a run of other characters. */
  const texTokens = tex => tex.match(/\\(?:[A-Za-z@]+|[^A-Za-z@])|#[1-9]|[{}]|\s+|[^\\{}#\s]+|[\\#]/g) || [];
  // Commands that define macros inside a formula, which measure() would not know
  const DEFINING = new Set(['\\def', '\\gdef', '\\edef', '\\xdef', '\\let', '\\futurelet', '\\global', '\\long',
    '\\newcommand', '\\renewcommand', '\\providecommand']);
  const MOST_ARGUMENTS = 9;                        // #1 to #9, as in TeX

  /**
   * Measure each macro, after the macros it uses. Returns Map(name → its size), without the macros that use
   * themselves, directly or through others, and those larger than LARGEST_MACRO.
   */
  function measureMacros(written) {
    const names = [...written.keys()];
    const placeOf = new Map(names.map((name, place) => [name, place]));
    const tokensOf = names.map(name => texTokens(written.get(name)));
    const used = tokensOf.map(tokens => tokens.filter(token => placeOf.has(token))
      .map(token => placeOf.get(token)));
    // a macro only uses macros of blocks with a lower number; a block of more than one uses itself
    const { comp: blockOf, count } = window.LeanBrowseGraph.scc(used);
    const blocks = Array.from({ length: count }, () => []);
    names.forEach((name, place) => blocks[blockOf[place]].push(place));
    const sizes = new Map();
    for (const block of blocks) {
      const place = block[0];
      if (block.length > 1 || used[place].includes(place)) continue;
      const size = measure(tokensOf[place], sizes, argumentCount(written.get(names[place])));
      const largest = size.size + size.uses.reduce((sum, uses) => sum + uses, 0);
      if (largest <= LARGEST_MACRO) sizes.set(names[place], size);
    }
    return sizes;
  }

  /** How many arguments KaTeX gives a macro: as many as its expansion names, from #1 on without a gap. */
  function argumentCount(expansion) {
    const named = expansion.replace(/##/g, '');
    let count = 0;
    while (named.includes('#' + (count + 1))) count++;
    return count;
  }

  /** A size: so many characters, and so many copies of each argument. */
  const sized = characters => ({ size: characters, uses: new Array(MOST_ARGUMENTS).fill(0) });

  /** Add `times` copies of `part` to `total`, both sizes. */
  function addSize(total, part, times) {
    if (!times) return;
    total.size += part.size * times;
    for (let k = 0; k < MOST_ARGUMENTS; k++) total.uses[k] += part.uses[k] * times;
  }

  /**
   * How large TeX `tokens` are once the macros in `sizes` are expanded: { size, uses, numArgs }. With arguments
   * put in, its size is `size` plus uses[k] times the size of argument #k+1. Infinity where that cannot be
   * known, as in a formula that defines macros of its own.
   * For a macro's expansion, `ownArgs` is how many arguments it takes. A macro at its very end that lacks
   * arguments takes them from the text after it, as in TeX: they count as more arguments, up to numArgs.
   */
  function measure(tokens, sizes, ownArgs) {
    const isMacro = ownArgs !== undefined;
    let numArgs = ownArgs || 0;
    let at = 0;

    const argumentSize = k => {
      const size = sized(k <= MOST_ARGUMENTS ? 0 : Infinity);
      if (k <= MOST_ARGUMENTS) size.uses[k - 1] = 1;
      return size;
    };

    // everything up to the } that closes the group it is in
    const group = isOutermost => {
      const total = sized(0);
      while (at < tokens.length && (isOutermost || tokens[at] !== '}')) addSize(total, piece(isOutermost), 1);
      return total;
    };

    // a group with its braces, a parameter, a macro with its arguments, or anything else
    const piece = isOutermost => {
      const token = tokens[at++];
      if (token === '{') {
        const inner = group(false);
        at++;
        inner.size += 2;
        return inner;
      }
      if (DEFINING.has(token)) return sized(Infinity);
      if (/^#[1-9]$/.test(token)) {                // one of the macro's own arguments, or a mistake
        const k = +token[1];
        return k <= (ownArgs || 0) ? argumentSize(k) : sized(Infinity);
      }
      const macro = sizes.get(token);
      if (!macro) return sized(token.length);
      const expanded = sized(macro.size);
      for (let k = 0; k < macro.numArgs; k++) addSize(expanded, argument(isOutermost), macro.uses[k]);
      return expanded;
    };

    // what a macro takes as an argument: a group without its braces, or one token
    const argument = isOutermost => {
      while (at < tokens.length && /^\s/.test(tokens[at])) at++;
      const token = tokens[at];
      if (token === undefined && isMacro && isOutermost) return argumentSize(++numArgs);
      if (token === undefined || token === '}') return sized(Infinity);
      if (token === '{') {
        at++;
        const inner = group(false);
        at++;
        return inner;
      }
      const macro = sizes.get(token);
      if (macro) {                                 // what one that takes arguments would take is not known
        at++;
        return sized(macro.numArgs ? Infinity : macro.size);
      }
      if (/^[^\\{}#\s]{2,}$/.test(token)) {        // the first character of a run
        tokens[at] = token.slice(1);
        return sized(1);
      }
      return piece(isOutermost);
    };

    const total = group(true);
    total.numArgs = numArgs;
    return total;
  }

  /** Whether a formula, with the project's macros expanded, is small enough to typeset. */
  function isSmallEnough(source) {
    const largest = Math.min(LARGEST_FORMULA, Math.max(SMALL_FORMULA, MOST_GROWTH * source.length));
    try {
      return measure(texTokens(source), macroSizes).size <= largest;
    } catch (e) {
      return false;                                // braces nested too deep for the stack
    }
  }

  // A label prints nothing, and KaTeX does not know \label
  const LABEL = /\\label\s*\{[^{}]*\}/g;

  function maths(source, display) {
    const key = (display ? 'D' : 'I') + source;
    if (!knownMaths.has(key)) {
      if (knownMaths.size > 6000) knownMaths.clear();
      const formula = source.replace(LABEL, '');
      knownMaths.set(key, isSmallEnough(formula) ? drawMaths(formula, display) : asSource(formula));
    }
    return knownMaths.get(key);
  }

  const asSource = formula => '<code>' + esc(formula) + '</code>';

  function drawMaths(source, displayMode) {
    const options = {
      displayMode, throwOnError: false, strict: 'ignore', trust: false, maxExpand: MOST_EXPANSIONS,
      maxSize: LARGEST_SIZE,
      macros: Object.assign({}, projectMacros),    // a copy: a formula that says \gdef must not change the next
    };
    try {
      const html = window.katex.renderToString(source, options);
      return staysClose(html) ? html : asSource(source);
    } catch (e) {
      return asSource(source);
    }
  }

  /** Whether no negative size moves a part of a formula by more than LARGEST_MOVE, and all those to the side by no more
   *  than LARGEST_SHIFT together. KaTeX's own limit, maxSize, holds for positive sizes only: it lets
   *  \raisebox{-900em}{x} through. A space of the formula is a margin at the right; a negative one at the left is KaTeX's
   *  own, which sets an index closer to its letter. */
  function staysClose(html) {
    let shift = 0;
    for (const [, style] of html.matchAll(/\sstyle="([^"]*)"/g)) {
      for (const [, side, size] of style.matchAll(/(margin(?:-right)?:)?-(\d*\.?\d+(?:e\+\d+)?)em/g)) {
        if (size > LARGEST_MOVE) return false;
        if (side) shift += +size;
      }
    }
    return +shift.toFixed(4) <= LARGEST_SHIFT;                   // KaTeX writes four decimals
  }

  const ACCENTS = { '^': '̂', "'": '́', '`': '̀', '"': '̈', '~': '̃', c: '̧', v: '̌', H: '̋' };

  const accented = (_, accent, inBraces, letter) => ((inBraces || letter) + ACCENTS[accent]).normalize('NFC');

  /** \cite[p. 2]{a,b} → [a, b, p. 2] */
  const citation = (_, note, keys) => '[' + keys.split(',').map(key => key.trim()).join(', ') +
    (note ? ', ' + note : '') + ']';

  // What becomes of LaTeX commands in prose, in this order. \\ goes first, so that the second backslash of a
  // line break never starts a command: line\\-1 is a line break and -1.
  const PROSE = [
    [/\\\\/g, '<br>'],
    [/\\([\^'`"~]|[cvH](?=[ {])) *(?:\{([A-Za-z])\}|([A-Za-z]))/g, accented],
    [/\\cite[pt]?\*?(?:\[([^\][]*)\])?\{([^{}]*)\}/g, citation],
    [/\\(?:emph|textit|textsl)\{([^{}]*)\}/g, '<em>$1</em>'],
    [/\\textbf\{([^{}]*)\}/g, '<strong>$1</strong>'],
    [/\\(?:texttt|verb)\{([^{}]*)\}/g, '<code>$1</code>'],
    [/\\(?:text|textrm|textsc|mbox)\{([^{}]*)\}/g, '$1'],
    // after the commands above, so that a footnote that holds one of them has no braces left inside
    [/\\footnote\{([^{}]*)\}/g, ' ($1)'],
    [/\\qed(?![A-Za-z])/g, '∎'],
    [/\\begin\{(?:center|figure)\}(?:\[[A-Za-z!]*\])?|\\end\{(?:center|figure)\}/g, ''],
    // the first is for the page, the second for the PDF's bookmarks; a formula in it is already out
    [/\\texorpdfstring\{([^{}]*)\}\{[^{}]*\}/g, '$1'],
    [LABEL, ''],
    [/\\-/g, ''],                                 // where a word may be broken
    [/\\begin\{itemize\}/g, '<ul>'],
    [/\\end\{itemize\}/g, '</ul>'],
    [/\\begin\{enumerate\}/g, '<ol>'],
    [/\\end\{enumerate\}/g, '</ol>'],
    [/\\item\b\s*/g, '<li>'],
    [/\\(?:ldots|dots)\b/g, '…'],
    [/\\S(?![A-Za-z])/g, '§'],
    [/\\(?:quad|qquad|,|;|:|!| )/g, ' '],
    [/\\([%&_#${}])/g, '$1'],
    [/---/g, '—'],
    [/--/g, '–'],
    [/``/g, '“'],
    [/''/g, '”'],
    [/~/g, '\u00a0'],                             // a space where the line does not break
  ];

  // What a name or a title, on one line, has as a space: a line break, and what makes a list, whose items would pass
  // for those of the search.
  const NOT_ON_ONE_LINE = /\\\\|\\(?:begin|end)\{(?:itemize|enumerate)\}|\\item\b\s*/g;

  /** Prose as HTML: what is left when the pieces are out. It has tags but no attributes. */
  function prose(source, oneLine) {
    let html = escText(source);
    if (oneLine) html = html.replace(NOT_ON_ONE_LINE, ' ');
    for (const [command, replacement] of PROSE) html = html.replace(command, replacement);
    return html;
  }

  /* ---------- Lean ---------- */

  const KEYWORDS = new Set((
    'theorem lemma def abbrev structure class instance inductive noncomputable private protected public meta by fun λ ' +
    'have show from let calc match where with at in if then else do extends namespace section end open ' +
    'variable omit include set_option universe suffices').split(' '));

  // the order matters: a comment can hold anything, and ℝ≥0 starts with ℝ. A comment or a string that never ends goes
  // on to the end: looking for each one's end in vain would take long. '"' is a character, and a raw string has no
  // escapes: neither starts a string (as OPENING in js/parser/lean-text.js)
  const TOKEN = anyOf([
    /(?<comment>\/-[\s\S]*?(?:-\/|$)|--[^\n]*)/,
    /(?<string>'\\?"'|(?<![\p{L}\p{N}_'.])r(?<hashes>#*)"[^]*?(?:"\k<hashes>|$)|"(?:[^"\\]|\\[\s\S]?)*(?:"|$))/,
    /∀ᵐ|=ᵐ|ℝ≥0∞|ℝ≥0|∫⁻|⁻¹|∑'|:=|=>|\?_/,
    /(?<name>(?:«[^«»]+»|[\p{L}_][\p{L}\p{N}_'!?]*)(?:\.(?:«[^«»]+»|[\p{L}_][\p{L}\p{N}_'!?]*))*)/u,
    /(?<number>\d+(?:\.\d+)?)/,
    /[∀∃→↔∧∨¬∈∉↦←∫∂∑∏⨆⨅ℝℕ∞⊤⊥∘⟨▸·‖⌊⌋√∣⊆⊂∩∪∅•≃⟶]/,
  ], 'gu');

  /** A token in its colour, with its explanation if the glossary has one. */
  function coloured(token, className) {
    const tip = glossary[token] ? ' gl" data-g="' + esc(token) : '';
    return '<span class="' + className + tip + '">' + esc(token) + '</span>';
  }

  /** A link from `text`, all or part of `token`, to a library declaration: `lib` is its place in Model.libs. */
  function libraryLink(lib, text, token) {
    const tip = glossary[token] ? ' data-g="' + esc(token) + '"' : '';
    return '<a class="lx" data-x="' + lib + '"' + tip + '>' + esc(text) + '</a>';
  }

  /** A link from `text`, all or part of `token`, to what a mark of allMarks() names. */
  function nameLink(mark, text, token) {
    if (mark.lib !== undefined) return libraryLink(mark.lib, text, token);
    return '<a class="ld" data-n="' + mark.result + '">' + esc(text) + '</a>';
  }

  /** The marks of both kinds in one list, in the order of the text: each { start, end, result or lib }. */
  function allMarks(results, libraries) {
    const marks = [];
    for (let i = 0; i < results.length; i += 3) {
      marks.push({ start: results[i], end: results[i] + results[i + 1], result: results[i + 2] });
    }
    for (let i = 0; i < libraries.length; i += 3) {
      marks.push({ start: libraries[i], end: libraries[i] + libraries[i + 1], lib: libraries[i + 2] });
    }
    return marks.sort((a, b) => a.start - b.start);
  }

  /**
   * Lean code as HTML. `results` are the names in it that link to results, and `libraries` the library names
   * in it (Result.x in js/parser.js): three numbers each, in the order of the text: offset, length, and the
   * result or the place in Model.libs.
   */
  function lean(source, results, libraries) {
    const marks = allMarks(results || [], libraries || []);
    let next = 0;                                  // the first mark that is not behind us
    let html = '';
    let done = 0;
    for (const match of source.matchAll(TOKEN)) {
      const token = match[0];
      const { comment, string, name, number } = match.groups;
      const start = match.index;
      const end = start + token.length;
      html += esc(source.slice(done, start));
      done = end;
      while (next < marks.length && marks[next].start < start) next++;

      const mark = marks[next];
      if (comment) {
        html += '<span class="lc">' + esc(token) + '</span>';
      } else if (string) {
        html += '<span class="ls">' + esc(token) + '</span>';
      } else if (name && mark && mark.start < end) {      // one or more names inside this one
        let shown = start;
        for (; next < marks.length && marks[next].start < end; next++) {
          const from = marks[next].start;
          if (from < shown) continue;              // it overlaps the one before
          const to = Math.min(end, marks[next].end);
          html += esc(source.slice(shown, from)) + nameLink(marks[next], source.slice(from, to), token);
          shown = to;
        }
        html += esc(source.slice(shown, end));
      } else if (!name && mark && mark.start === start) { // notation that stands for a name
        html += nameLink(mark, token, token);
      } else if (number) {
        html += '<span class="ln">' + token + '</span>';
      } else if (KEYWORDS.has(token)) {
        html += coloured(token, 'lkw');
      } else {
        html += glossary[token] ? coloured(token, name ? 'lt' : 'lo') : esc(token);
      }
    }
    return html + esc(source.slice(done));
  }

  // Results that Lean does not check get this warning on their box and in the side panel.
  const unchecked = {
    partial: 'Declared partial: Lean does not check that it terminates, ' +
      'and no theorem can say anything about its value.',
    unsafe: 'Declared unsafe: Lean does not check it, and no theorem or ordinary definition can use it.',
  };

  window.LBText = { esc, tex, texTitle, lean, glossary, unchecked, useMacros };
})();
