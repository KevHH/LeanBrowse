/* LeanBrowse reader, step 3: the blueprint's LaTeX files.
 *
 * Only what the outline needs is read: the title page in web.tex (readTitlePage), and the headings in content.tex,
 * or in the document of web.tex if there is no content.tex, with what stands under them (readHeadings): prose,
 * and the lines that say where the results go. The prose stays LaTeX, which js/text.js turns into HTML, with the
 * project's own macros (readMacros). And the statements written in LaTeX only are counted (countLatexOnly): they
 * are not drawn.
 *
 * Needs: lean-text.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { withoutGuillemets } = Parser;

  // \% is a sign, but the % after the \\ of a line break starts a comment; in the address of a link, % is part of it.
  // tools/cache.py does the same (blueprint_title).
  const withoutTexComments = tex => tex.replace(/(\\(?:href|url)\s*\{[^{}\n]*\}|\\[^])|%.*/g, (_, kept) => kept || '');

  /**
   * `tex` without comments, and with each \input{name} and \include{name} replaced by the text of that file,
   * as LaTeX would. `find(name)` returns a file's text, or null for one that is not there (such as the one
   * LeanArchitect generates under .lake), which is then left out. So is a file that is already being read, one
   * more than ten inputs deep, and one that would pass 5 million characters of inputs in all.
   */
  function followInputs(tex, find) {
    let left = 5e6;                                // characters: files can input one another many times over
    const expand = (text, around) => (
      withoutTexComments(text).replace(/\\(?:input|include)\s*\{([^{}]*)\}/g, (_, name) => {
        const input = find(name.trim());
        // an input that does not fit in what is left is not read at all, as in blueprint_title (tools/cache.py)
        if (input === null || around.includes(input) || around.length > 10 || input.length > left) return '';
        left -= input.length;
        return '\n\n' + expand(input, [...around, input]) + '\n\n';
      }));
    return expand(tex, [tex]);
  }

  /**
   * The text between the brace at `open` and the one that closes it, where that one ends, and whether there is
   * one: without it, the text runs to the end.
   */
  function readBraces(tex, open) {
    let depth = 0;
    for (let i = open; i < tex.length; i++) {
      if (tex[i] === '\\') {
        i++;                                       // \{ and \} do not count
      } else if (tex[i] === '{') {
        depth++;
      } else if (tex[i] === '}') {
        depth--;
        if (depth === 0) return { text: tex.slice(open + 1, i), end: i + 1, closed: true };
      }
    }
    return { text: tex.slice(open + 1), end: tex.length, closed: false };
  }

  /**
   * The title, author and github link in web.tex, null if missing (the link also if it is no web address), and
   * what restarts the results' numbers.
   */
  function readTitlePage(tex) {
    const argument = command => {
      const match = new RegExp('\\\\' + command + '\\s*\\{').exec(tex);
      return match && readBraces(tex, match.index + match[0].length - 1).text.trim();
    };
    const github = argument('github');
    const isWebAddress = /^https?:\/\/[^\s"'<>]+$/i.test(github || '');      // it becomes the start of links
    // \newtheorem{theorem}{Theorem}[section] starts the numbers again in each section. Without [section],
    // LaTeX never does: null. Without the line, they start again in each chapter, as in most blueprints.
    const counter = /\\newtheorem\{theorem\}\{[^}]*\}(?:\s*\[(\w+)\])?/.exec(tex);
    return {
      title: argument('title'),
      author: argument('author'),
      github: isWebAddress ? github : null,
      numberWithin: counter ? counter[1] || null : 'chapter',
    };
  }

  const LEVELS = { chapter: 1, section: 2, subsection: 3, subsubsection: 4 };
  const COMMANDS = new RegExp('\\\\(chapter|section|subsection|subsubsection|paragraph|inputleanmodule|' +
    'inputleannode|input|include|label)\\*?\\s*(?:\\[[^\\][]*\\]\\s*)?\\{', 'g');
  // paragraphs made only of these commands arrange the printed page and are not prose
  const LAYOUT_ONLY = new RegExp('^(?:\\\\(?:maketitle|tableofcontents|listoffigures|listoftables|' +
    'printbibliography|bibliography|bibliographystyle|appendix|newpage|clearpage|cleardoublepage|' +
    'frontmatter|mainmatter|backmatter)\\b\\*?(?:\\{[^{}]*\\})?\\s*)+$');

  /**
   * The headings of a LaTeX text (after followInputs) as a tree of { level, kind, title, label, body }, whose
   * `body` lists what stands under the heading, in order:
   *   { type: 'prose', tex }       one paragraph
   *   { type: 'heading', tex }     a \paragraph
   *   { type: 'module', module }   \inputleanmodule: the results of that module
   *   { type: 'node', label }      \inputleannode: one result, by its label or its Lean name
   *   { type: 'child', heading }   the next deeper heading
   */
  function readHeadings(tex) {
    const root = { level: 0, title: '', label: null, body: [] };
    const open = [root];                           // the headings around this point, outermost first
    const current = () => open[open.length - 1];
    let done = 0;                                  // the text up to here has been dealt with
    const addProse = end => {
      for (const paragraph of tex.slice(done, end).split(/\n\s*\n/)) {
        const text = paragraph.trim();
        if (text && !LAYOUT_ONLY.test(text)) current().body.push({ type: 'prose', tex: text });
      }
    };

    for (const match of tex.matchAll(COMMANDS)) {
      if (match.index < done) continue;            // inside the braces of the command before
      const command = match[1];
      const { text, end } = readBraces(tex, match.index + match[0].length - 1);
      if (command === 'label') {
        // right after a heading it is that heading's label; anywhere else it is part of the prose
        const heading = current();
        const isFirst = !tex.slice(done, match.index).trim() && !heading.body.length;
        if (isFirst && heading !== root && !heading.label) {
          heading.label = text;
          done = end;
        }
        continue;
      }
      addProse(match.index);
      done = end;
      if (command === 'inputleanmodule') {
        current().body.push({ type: 'module', module: withoutGuillemets(text.trim()) });
      } else if (command === 'inputleannode') {
        current().body.push({ type: 'node', label: text.trim() });
      } else if (command === 'paragraph') {
        current().body.push({ type: 'heading', tex: text.trim() });
      } else if (command in LEVELS) {              // not an \input that followInputs could not follow
        const heading = { level: LEVELS[command], kind: command, title: text.trim(), label: null, body: [] };
        while (current().level >= heading.level) open.pop();
        current().body.push({ type: 'child', heading });
        open.push(heading);
      }
    }
    addProse(tex.length);
    return root;
  }

  /* ---------- statements written in LaTeX only ---------- */

  /**
   * How many statements the outline `tex` writes in LaTeX, counted as the blueprint's own web page counts the
   * results of its graph: the environments that `\usepackage[thms=…]{blueprint}` in `webTex` names, or by
   * default definition, lemma, proposition, theorem and corollary.
   */
  function countLatexOnly(tex, webTex) {
    // not [^\]]: see NAME_PART in lean-text.js
    const options = /\\usepackage\s*\[([^\][]*)\]\s*\{blueprint\}/.exec(webTex);
    const thms = options && /(?:^|,)\s*thms\s*=\s*([^,]*)/.exec(options[1]);
    const environments = (thms ? thms[1] : 'definition+lemma+proposition+theorem+corollary')
      .split('+').map(name => name.trim());
    const begun = [...tex.matchAll(/\\begin\s*\{([^{}]*)\}/g)].map(([, name]) => name);
    return begun.filter(name => environments.includes(name)).length;
  }

  /* ---------- the project's own macros ---------- */

  const MACRO_NAME = '\\\\(?:[A-Za-z@]+|[^A-Za-z@\\s])';
  const DEFINITION = new RegExp('\\\\(newcommand|renewcommand|providecommand|DeclareMathOperator|g?def|let)' +
    '\\b(\\*?)\\s*(?:\\{\\s*(' + MACRO_NAME + ')\\s*\\}|(' + MACRO_NAME + '))', 'g');
  // what may come between the name and the expansion: \newcommand{\a}[2]{…}, but not \newcommand{\a}[2][x]{…}
  // (KaTeX has no way to take an optional argument); \def\a#1#2{…}
  const ARGUMENTS = /\s*(?:\[\s*(\d)\s*\]\s*)?\{/y;
  const PARAMETERS = /((?:#\d)*)\s*\{/y;
  const LET = new RegExp('\\s*=?\\s*(' + MACRO_NAME + ')', 'y');
  // an expansion is looked for only this far, so that many unclosed ones do not take long (js/text.js takes
  // none that is longer)
  const LONGEST_MACRO = 2000;

  /**
   * The macros that `tex` defines with \newcommand, \renewcommand, \providecommand, \def, \gdef, \let or
   * \DeclareMathOperator, in the form KaTeX takes them: { '\\name': expansion }, with #1, #2, … for the
   * arguments. KaTeX counts the arguments that the expansion names, from #1 on: one that does not name them
   * all starts with \@secondoftwo{#1…#n}{}, which takes them and leaves nothing, so that \newcommand{\hide}[1]{}
   * swallows its argument as in LaTeX.
   */
  function readMacros(tex) {
    const macros = {};
    for (const match of tex.matchAll(DEFINITION)) {
      const [whole, command, star, braced, bare] = match;
      const name = braced || bare;
      const expansion = macroExpansion(tex, match.index + whole.length, command, star);
      const isDefined = Object.prototype.hasOwnProperty.call(macros, name);
      if (expansion !== null && !(command === 'providecommand' && isDefined)) macros[name] = expansion;
    }
    return macros;
  }

  /** What a macro stands for, from what follows its name at `position`; null if that cannot be read. */
  function macroExpansion(tex, position, command, star) {
    const pattern = { let: LET, def: PARAMETERS, gdef: PARAMETERS }[command] || ARGUMENTS;
    pattern.lastIndex = position;
    const found = pattern.exec(tex);
    if (!found) return null;
    if (command === 'let') return found[1];
    // the opening brace, at most LONGEST_MACRO characters and the closing one: a longer expansion is not closed
    // within them, and is left out rather than cut short
    const { text, closed } = readBraces(tex.slice(pattern.lastIndex - 1, pattern.lastIndex + LONGEST_MACRO + 1), 0);
    if (!closed) return null;
    if (command === 'DeclareMathOperator') return '\\operatorname' + star + '{' + text + '}';
    const argumentCount = pattern === PARAMETERS ? found[1].length / 2 : Number(found[1] || 0);
    return withArguments(text, argumentCount);
  }

  /** An expansion that takes `count` arguments in KaTeX, which counts those it names from #1 on. */
  function withArguments(expansion, count) {
    let named = 0;
    while (named < count && expansion.includes('#' + (named + 1))) named++;
    if (named === count) return expansion;
    const all = Array.from({ length: count }, (_, k) => '#' + (k + 1)).join('');
    return '\\@secondoftwo{' + all + '}{}' + expansion;
  }

  Object.assign(Parser, {
    withoutTexComments, followInputs, readTitlePage, readHeadings, countLatexOnly, readMacros,
  });
})();
