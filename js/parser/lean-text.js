/* LeanBrowse reader: Lean source as text.
 *
 * Small questions about a piece of Lean, answered without understanding it: where are the comments, which
 * bracket closes this one, where does the statement end and the proof begin.
 *
 * The functions about brackets and the parts of a declaration take *masked* text: the source with comments and
 * the contents of strings and characters replaced by spaces (blankComments). Masked text is as long as the
 * source, so a position in one is a position in the other.
 * The files of Lean's build and the editor count positions in the same way (UTF-16 units), so line ends are
 * never normalised here.
 *
 * Needs: nothing. This is a box of tools: look things up in it when the other files use them.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};

  /* ---------- names ---------- */

  const NAME_PART = "(?:«[^«»]+»|[\\p{L}_][\\p{L}\\p{N}_'!?]*)";     // an unclosed « is searched up to the next « or »
  const NAME = NAME_PART + '(?:\\.' + NAME_PART + ')*';                 // Foo.bar' or «01_Intro».x
  const NAME_AT_START = new RegExp('^' + NAME, 'u');
  const NAME_ANYWHERE = new RegExp(NAME, 'gu');

  /** Every dotted name in `text`, as regular-expression matches. */
  const namesIn = text => text.matchAll(NAME_ANYWHERE);

  /** The dotted name that `text` starts with, or null. */
  function nameAtStart(text) {
    const match = NAME_AT_START.exec(text);
    return match && match[0];
  }

  /** The guillemets only protect odd characters: Lean's name for «01_Intro» is 01_Intro. */
  const withoutGuillemets = name => name.replace(/[«»]/g, '');

  /* ---------- positions ---------- */

  /** Where each line of `text` starts. */
  function lineStartsOf(text) {
    const starts = [0];
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', end + 1)) starts.push(end + 1);
    return starts;
  }

  /** The end of the line that holds `offset`. */
  function lineEnd(text, offset) {
    const end = text.indexOf('\n', offset);
    return end < 0 ? text.length : end;
  }

  /** The place in `items`, sorted by where they start, of the last one that starts by `offset`, or -1. */
  function lastStartingBy(offset, items, startOf) {
    let low = -1;
    let high = items.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (startOf(items[middle]) <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /* ---------- comments ---------- */

  // What starts something that is not plain code. In a name in guillemets, nothing else starts.
  const OPENING = [
    /(?<line>--)/,
    /(?<block>\/-)/,
    /(?<![\p{L}\p{N}_'!?])(?<character>'(?:\\[^\n]|[^\\'\n])')/u,         // '(' or '\n', but not the prime of x'
    /(?<![\p{L}\p{N}_'.])(?<raw>r#*")/u,
    /(?<string>")/,
    /«/,
  ].map(pattern => pattern.source).join('|');

  /**
   * Returns
   *   masked    the source with comments and the contents of strings and characters replaced by spaces (line
   *             breaks stay)
   *   comments  [{ start, end, kind }]: every block comment; kind is 'doc' for /-- … -/, 'mod' for /-! … -/,
   *             else 'block'
   *   hints     [{ start, end, text }]: every `-- leanbrowse: text` comment
   */
  function blankComments(source) {
    const comments = [];
    const hints = [];
    let masked = '';
    let done = 0;                                  // `masked` covers the source up to here
    const blank = (start, end) => {
      masked += source.slice(done, start) + source.slice(start, end).replace(/[^\n]/g, ' ');
      done = end;
    };

    const opening = new RegExp(OPENING, 'gu');
    for (let match; (match = opening.exec(source));) {
      const start = match.index;
      const inside = opening.lastIndex;            // after the mark that opens it
      const { line, block, character, raw, string } = match.groups;
      let end;
      if (line) {
        end = lineEnd(source, start);
        const hint = /^--\s*leanbrowse:(.*)/.exec(source.slice(start, end));
        if (hint) hints.push({ start, end: source[end - 1] === '\r' ? end - 1 : end, text: hint[1] });
        blank(start, end);
      } else if (block) {
        end = blockCommentEnd(source, start);
        const kind = { '-': 'doc', '!': 'mod' }[source[inside]] || 'block';
        comments.push({ start, end, kind });
        blank(start, end);
      } else if (character) {
        end = inside;
        blank(start + 1, end - 1);
      } else if (raw || string) {                  // r#"…"# ends with "#, and an ordinary string with "
        const close = raw ? '"' + '#'.repeat(raw.length - 2) : '"';
        const textEnd = raw ? source.indexOf(close, inside) : stringEnd(source, inside);
        end = textEnd < 0 ? source.length : textEnd;
        blank(inside, end);
        end += close.length;
      } else {
        end = source.indexOf('»', start) + 1 || source.length;
      }
      opening.lastIndex = end;
    }
    return { masked: masked + source.slice(done), comments, hints };
  }

  /** Where the quote is that ends a string, whose text starts at `position`. */
  function stringEnd(source, position) {
    let end = position;
    while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
    return Math.min(end, source.length);
  }

  /** Where the block comment that opens at `start` ends. Block comments nest. */
  function blockCommentEnd(source, start) {
    const mark = /\/-|-\//g;
    mark.lastIndex = start + 2;
    let depth = 1;
    while (depth > 0) {
      const match = mark.exec(source);
      if (!match) return source.length;
      depth += match[0] === '/-' ? 1 : -1;
    }
    return mark.lastIndex;
  }

  /** The text inside a /-- … -/ or /-! … -/ comment. */
  const commentText = (source, comment) => source.slice(comment.start + 3, comment.end - 2).trim();

  /* ---------- brackets ---------- */

  // how much deeper the text is nested after each bracket
  const NESTING = { '(': 1, '[': 1, '{': 1, '⟨': 1, '⦃': 1, ')': -1, ']': -1, '}': -1, '⟩': -1, '⦄': -1 };
  const nesting = character => NESTING[character] || 0;

  const PARTNER = { ')': '(', ']': '[', '}': '{', '⟩': '⟨', '⦄': '⦃' };

  /** The [start, end] of every pair of brackets that is in no other, in order. Unpaired brackets do not count. */
  function bracketSpans(masked) {
    const spans = [];
    const open = [];                               // where the brackets around this point start
    const count = { '(': 0, '[': 0, '{': 0, '⟨': 0, '⦃': 0 };            // how many there are of each kind
    for (const { 0: bracket, index } of masked.matchAll(/[()[\]{}⟨⟩⦃⦄]/g)) {
      const partner = PARTNER[bracket];
      if (!partner) {
        open.push(index);
        count[bracket]++;
      } else if (count[partner]) {
        let start;
        do {
          start = open.pop();
          count[masked[start]]--;
        } while (masked[start] !== partner);
        while (spans.length && spans[spans.length - 1][0] > start) spans.pop();
        spans.push([start, index]);
      }
    }
    return spans;
  }

  /** Where the bracket at `open` is closed, or -1. */
  function closingBracket(masked, open) {
    let depth = 0;
    for (let i = open; i < masked.length; i++) {
      depth += nesting(masked[i]);
      if (depth === 0) return i;
    }
    return -1;
  }

  /**
   * The [start, end] of each piece between commas, not counting commas in brackets. A last piece with an open
   * bracket is left out.
   */
  function splitAtCommas(masked) {
    const pieces = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i <= masked.length; i++) {
      depth += nesting(masked[i]);
      if (depth === 0 && (masked[i] === ',' || i === masked.length)) {
        pieces.push([start, i]);
        start = i + 1;
      }
    }
    return pieces;
  }

  /** Where the colons are that are outside brackets and not part of `:=`. */
  function typeColons(masked) {
    const colons = [];
    let depth = 0;
    for (let i = 0; i < masked.length; i++) {
      depth += nesting(masked[i]);
      if (depth === 0 && masked[i] === ':' && masked[i + 1] !== '=') colons.push(i);
    }
    return colons;
  }

  /* ---------- the parts of a declaration ---------- */

  /** The name a type starts with: `(Foo.Bar x) → y` gives Foo.Bar. Null when it starts with something else. */
  const typeName = masked => nameAtStart(masked.replace(/^[\s(@]+/, ''));

  // `x y : Foo a`, after a bracket or a sign such as ∀: the variables, and the name their type starts with
  const VARIABLES = '\\s*((?:' + NAME_PART + '\\s+)*' + NAME_PART + ')\\s*';
  const BOUND = new RegExp(VARIABLES + ':(?!=)[\\s(@]*(' + NAME + ')?', 'uy');
  // `x,` `x ↦` `x =>`, or `x ∈ s` and the other binder predicates of Lean's Init/BinderPredicates.lean
  const BOUND_WITHOUT_TYPE = new RegExp(VARIABLES + '(?:[,↦<>≤≥≠∈∉⊆⊂⊇⊃]|=>)', 'uy');
  const ARROW = /\s*→/y;
  // Lean's names cannot hold Σ, Π or λ, but NAME_PART takes them as letters: they are signs only where they
  // stand alone, so that what is read as one name (Σx, fooλ) stays one.
  const SIGN_OR_BRACKET = new RegExp([
    /(?<open>[([{⟨⦃])|(?<close>[)\]}⟩⦄])/,
    /[∀∃∑∏⨆⨅⋃⋂⨁∫⨍∮][ᵐᶠ'!⁻]*/,                                  // ∀ᵐ, ∃!, ∑', ∫⁻, ⨍⁻
    /(?<![\p{L}\p{N}_'!?.])[ΣΠλ]'?(?![\p{L}\p{N}_'!?])/u,           // Σ' too
    /\bfun\b/,
  ].map(pattern => pattern.source).join('|'), 'gu');

  /**
   * The variables bound in a signature or on a `variable` line, with the name their type starts with:
   *   (x y : Foo a) [z : 2 ∣ n] : ∀ h : A.B, …  gives  { x: 'Foo', y: 'Foo', z: '', h: 'A.B' }
   * They are added to `types`, which is returned. Before the colon of the signature every outermost bracket binds
   * variables. After it only signs such as ∀ do, the brackets right behind one, those in `(x : A) → B`, and
   * braces, as in `{x : T | …}`: elsewhere `(foo : Int)` uses foo. Variables without a type, as in `∑ d ∈ s, …`,
   * get null.
   */
  function binderTypes(signature, types) {
    const [typeStart = signature.length] = typeColons(signature);
    const bindAt = (position, pattern, noType) => {
      pattern.lastIndex = position;
      const [, variables, type] = pattern.exec(signature) || [];
      if (variables) for (const variable of variables.split(/\s+/)) types[variable] = type || noType;
    };
    const around = [];                             // the open brackets: where each starts, and whether it binds
    let end = 0;                                   // of the last sign or bracket
    let bindsNext = false;                         // whether a bracket right there binds as well
    for (const match of signature.matchAll(SIGN_OR_BRACKET)) {
      const { open, close } = match.groups;
      if (close) {
        const bracket = around.pop() || { binds: false };
        ARROW.lastIndex = match.index + 1;
        if (!bracket.binds && ARROW.test(signature)) bindAt(bracket.start + 1, BOUND, '');
        bindsNext = bracket.binds;
      } else if (open) {
        const isRightThere = bindsNext && !signature.slice(end, match.index).trim();
        const binds = isRightThere || (match.index < typeStart && !around.length);
        if (binds || open === '{') bindAt(match.index + 1, BOUND, '');   // also { x : T | … }
        around.push({ start: match.index, binds });
        bindsNext = false;
      } else {
        bindAt(match.index + match[0].length, BOUND_WITHOUT_TYPE, null);
        bindAt(match.index + match[0].length, BOUND, '');
        bindsNext = true;
      }
      end = match.index + match[0].length;
    }
    return types;
  }

  /** Where the body of a declaration starts (`:=`, `where`, or the first case of a pattern match), or -1. */
  function bodyStart(masked, from) {
    let depth = 0;
    let bar = -1;                                  // the first line that starts with |
    for (let i = from; i < masked.length; i++) {
      depth += nesting(masked[i]);
      if (depth !== 0) continue;
      if (masked[i] === '|' && bar < 0 && startsLine(masked, i)) bar = i;
      // `| 0 => 1` is a case, but `|x| ≤ 1 := …` is not: it depends on what comes first
      if (masked[i] === '=' && masked[i + 1] === '>' && bar >= 0) return bar;
      if (masked[i] === ':' && masked[i + 1] === '=') return i;
      if (masked[i] === 'w' && /^\swhere(?![\w'.])/.test(masked.slice(i - 1, i + 6))) return i;
    }
    return -1;
  }

  /** Whether there are only spaces before `offset` on its line. */
  const startsLine = (text, offset) => !text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset).trim();

  /** The name that the type of a declaration starts with, or null: `(x : A) : IsBar x` gives IsBar. */
  function resultType(signature) {
    const colon = typeColons(signature).pop();
    const name = colon === undefined ? null : typeName(signature.slice(colon + 1));
    return name && withoutGuillemets(name);
  }

  /** The structures named after `extends`: `extends Foo a, toBar : Bar where` gives [Foo, Bar]. */
  function extendedStructures(masked) {
    const list = /\bextends\b([\s\S]*?)(?:\bwhere\b|:=|$)/.exec(masked);
    if (!list) return [];
    return splitAtCommas(list[1])
      .map(([start, end]) => nameAtStart(list[1].slice(start, end).trim().replace(/^[\w']+\s*:\s*/, '')))
      .filter(Boolean)
      .map(withoutGuillemets);
  }

  Object.assign(Parser, {
    namesIn, nameAtStart, withoutGuillemets,
    lineStartsOf, lineEnd, lastStartingBy,
    blankComments, commentText,
    bracketSpans, closingBracket, splitAtCommas,
    binderTypes, bodyStart, resultType, extendedStructures,
  });
})();
