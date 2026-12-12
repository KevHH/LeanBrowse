/* LeanBrowse reader, step 2: the names that Lean resolved when it built the project.
 *
 * In `h.symm` or `x + y`, the text does not say which declaration of which library is meant. But if the
 * project has been built, there is an .ilean file beside each compiled module that lists every name Lean
 * resolved there, with its position. addBuildNames() puts them on the declarations, and library names on
 * `attribute` commands too. Beside it, Lake's .trace file notes the hash of the text it compiled: lakeHash() of
 * the text now tells whether the file has changed since.
 *
 * Without a build, the user can ask for the name list of a documentation site instead. buildExtIndex() reads
 * it, and step 4 then matches names by their spelling.
 *
 * Needs: lean-text.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { nameAtStart, withoutGuillemets, lastStartingBy } = Parser;

  /* ---------- the project's build ---------- */

  /**
   * Put the names recorded in an .ilean file on the declarations of `file` (a LeanFile) that use them: those
   * of other packages in libraryNames, the project's own in projectNames. Those of other packages in an
   * attribute command go in its libraryNames. Returns whether the build is out of date.
   *
   * The build may be older than the file. Where the source text is a name, it must still spell the recorded
   * one, or be notation (see markNotation), or the record is dropped. If the file has changed since its build,
   * the records that cannot be tested that way (notation such as ℝ, the 1 in `h.1`) are dropped as well.
   * `isCurrent` says whether it has not: whether its text has the hash that Lake's trace notes (see readTrace),
   * or null without one. Then too many records that fail the test say it, or with too few to go on,
   * `sourceIsNewer`.
   */
  function addBuildNames(file, source, ilean, isProjectModule, isCurrent, sourceIsNewer) {
    const { uses, outside } = recordedUses(file, source, ilean, isProjectModule);
    markNotation(uses);
    const testable = uses.filter(use => !use.isNotation);
    const failed = testable.filter(use => !use.spelled).length + outside;
    const tested = testable.length + outside;
    const looksStale = tested >= 5 ? failed / tested > 0.2 : sourceIsNewer;
    const stale = isCurrent === null ? looksStale : !isCurrent;
    for (const use of uses) {
      if (use.spelled || (use.isNotation && !stale)) addUse(file, use);
    }
    return stale;
  }

  /**
   * Every use of a name that the .ilean file records: { start, end, name, module, isOwn, text, spelled,
   * isWord }. `text` is the source there, without what Lean reads around a name (see spelling), `spelled`
   * whether that is how the name ends, `isWord` whether it is some other whole word. `outside` counts the
   * records that point past the end of the file or of their line, or that end before they start.
   */
  function recordedUses(file, source, ilean, isProjectModule) {
    const { lineStarts } = file;
    const lineLength = line => (line + 1 < lineStarts.length ? lineStarts[line + 1] - 1 : source.length) - lineStarts[line];
    const uses = [];
    let outside = 0;
    for (const key of Object.keys(ilean.references)) {
      const constant = constantIn(key);
      if (!constant) continue;
      const name = constant.n;
      const module = withoutGuillemets(constant.m);
      const isOwn = isProjectModule(module);
      for (const usage of usagesIn(ilean.references[key])) {
        // a place must be inside its line: a column past its end would point into the lines after it
        if (usage[0] >= lineStarts.length || usage[2] >= lineStarts.length ||
            usage[1] > lineLength(usage[0]) || usage[3] > lineLength(usage[2])) {
          outside++;
          continue;
        }
        const start = lineStarts[usage[0]] + usage[1];
        const end = lineStarts[usage[2]] + usage[3];
        if (start > end) {
          outside++;
          continue;
        }
        const text = spelling(source.slice(start, end));
        const spelled = name === text || name.endsWith('.' + text);
        const isWord = !spelled && nameAtStart(text) === text && standsAlone(source, start, end);
        uses.push({ start, end, name, module, isOwn, text, spelled, isWord });
      }
    }
    return { uses, outside };
  }

  /**
   * The name that a recorded piece of the source spells, without what Lean reads around a name: guillemets, a
   * leading dot (.foo means T.foo), brackets around it, `_root_.` and universes, as in `SSet.{v}`.
   */
  const spelling = text => withoutGuillemets(text)
    .replace(/^\./, '')
    .replace(/^\(([\p{L}_][\p{L}\p{N}_'.!?]*)\)$/u, '$1')
    .replace(/^_root_\./, '')
    .replace(/\.\{[^{}]*\}$/, '');

  /** Whether the text from `start` to `end` is not part of a longer word. */
  const standsAlone = (source, start, end) =>
    !/[\p{L}\p{N}_'!?.]/u.test(source[start - 1] || ' ') && !/[\p{L}\p{N}_'!?]/u.test(source[end] || ' ');

  /** The keys of `references` are JSON: {"c":{"m":module,"n":name}} for a constant. Others give null. */
  function constantIn(key) {
    try {
      const constant = JSON.parse(key).c;
      return [constant.m, constant.n].every(text => text && typeof text === 'string') ? constant : null;
    } catch (e) {
      return null;
    }
  }

  /** The places where a constant is used: [first line, column, last line, column] each. */
  function usagesIn(reference) {
    const usages = reference && Array.isArray(reference.usages) ? reference.usages : [];
    return usages.filter(usage => Array.isArray(usage) && usage.length >= 4 &&
      usage.slice(0, 4).every(place => Number.isSafeInteger(place) && place >= 0));
  }

  /**
   * Set isNotation on the uses whose text is notation, which cannot be tested by its spelling: a short symbol
   * such as ℝ, ℕ+ or the 1 in `h.1`, or a word that stands for another name at least twice, as `rexp` does
   * for Real.exp.
   */
  function markNotation(uses) {
    const times = new Map();
    const pair = use => use.name + '\u0000' + use.text;
    for (const use of uses) if (use.isWord) times.set(pair(use), (times.get(pair(use)) || 0) + 1);
    for (const use of uses) {
      const isSymbol = /^[^\sA-Za-z_]\S{0,5}$/.test(use.text);
      use.isNotation = !use.spelled && (isSymbol || (use.isWord && times.get(pair(use)) >= 2));
    }
  }

  /**
   * Give a recorded use to the declaration it stands in. A library name in an attribute command goes to that
   * command. Any other use is dropped.
   */
  function addUse(file, { start, end, name, module, isOwn }) {
    const { declarations, attributeCommands } = file;
    const declaration = declarations[lastStartingBy(start, declarations, d => d.offset)];
    if (declaration && start < declaration.offset + declaration.code.length) {
      const offset = start - declaration.offset;
      if (isOwn) declaration.projectNames.push({ offset, length: end - start, name });
      else declaration.libraryNames.push({ offset, length: end - start, name, module, kind: null, url: null });
    } else if (!isOwn) {
      const command = attributeCommands.find(c => start >= c.offset && start < c.offset + c.code.length);
      if (command) command.libraryNames.push({ name, module });
    }
  }

  /* ---------- Lake's fingerprints ---------- */

  /**
   * The fingerprints that js/config.js keeps of a trace that Lake wrote (withTraceHashes): { source, depHash },
   * each 16 hex digits, or missing.
   */
  function readTrace(text) {
    const trace = {};
    for (const [, key, hash] of text.matchAll(/^(source|depHash) ([0-9a-f]{16})$/gm)) trace[key] = hash;
    return trace;
  }

  /**
   * The hash that Lake notes for the text of a Lean file, as 16 hex digits: Hash.ofText in Lake/Build/Trace.lean,
   * which is mixHash 1723 (String.hash text), after each \r\n has become \n. String.hash is MurmurHash64A of the
   * UTF-8 bytes with seed 11, and mixHash is lean_uint64_mix_hash in lean.h. The 64-bit numbers are kept as two
   * 32-bit halves, which is faster than BigInt.
   */
  function lakeHash(text) {
    const hash = murmurHash64A(new TextEncoder().encode(text.replace(/\r\n/g, '\n')), 11);
    // mixHash(1723, hash): k = hash * M; k ^= k >> 47; k ^= M; then (1723 ^ k) * M
    timesM(hash.high, hash.low);
    const high = (product.high ^ M_HIGH) >>> 0;
    const low = (product.low ^ (product.high >>> 15) ^ M_LOW ^ 1723) >>> 0;
    timesM(high, low);
    return hex(product.high) + hex(product.low);
  }

  const hex = half => half.toString(16).padStart(8, '0');

  // M = 0xc6a4a7935bd1e995, MurmurHash64A's multiplier, in two halves
  const M_HIGH = 0xc6a4a793, M_LOW = 0x5bd1e995;
  // what timesM() gives: an object that is filled again, rather than one made for each of millions of products
  const product = { high: 0, low: 0 };

  /** The 64-bit number (high, low) times M, modulo 2^64, into `product`. */
  function timesM(high, low) {
    // low * M_LOW needs all 64 bits: from 16-bit pieces, whose products are exact in a JavaScript number
    const a = low >>> 16, b = low & 0xffff, c = M_LOW >>> 16, d = M_LOW & 0xffff;
    const bd = b * d, ad = a * d, bc = b * c;
    const middle = (bd >>> 16) + (ad & 0xffff) + (bc & 0xffff);
    const carry = a * c + (ad >>> 16) + (bc >>> 16) + (middle >>> 16);
    product.high = (Math.imul(high, M_LOW) + Math.imul(low, M_HIGH) + carry) >>> 0;
    product.low = Math.imul(low, M_LOW) >>> 0;
  }

  /** MurmurHash64A of `bytes` (a Uint8Array), as { high, low }. x ^= x >> 47 is low ^= high >>> 15. */
  function murmurHash64A(bytes, seed) {
    const length = bytes.length;
    timesM(Math.floor(length / 2 ** 32), length >>> 0);
    let high = product.high, low = (product.low ^ seed) >>> 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, length);
    const end = length - (length & 7);
    for (let i = 0; i < end; i += 8) {
      timesM(view.getUint32(i + 4, true), view.getUint32(i, true));          // k *= M
      timesM(product.high, (product.low ^ (product.high >>> 15)) >>> 0);      // k ^= k >> 47; k *= M
      timesM((high ^ product.high) >>> 0, (low ^ product.low) >>> 0);         // h ^= k; h *= M
      high = product.high;
      low = product.low;
    }
    if (length & 7) {
      for (let i = end; i < length; i++) {
        const shift = 8 * (i - end);
        if (shift < 32) low ^= bytes[i] << shift;
        else high ^= bytes[i] << (shift - 32);
      }
      timesM(high >>> 0, low >>> 0);
      high = product.high;
      low = product.low;
    }
    timesM(high, (low ^ (high >>> 15)) >>> 0);
    return { high: product.high, low: (product.low ^ (product.high >>> 15)) >>> 0 };
  }

  /* ---------- a documentation site's list of names ---------- */

  /**
   * Pick the wanted names out of doc-gen4's declaration-data file (some 70 MB of JSON, about 6 MB to download,
   * as on 9 December 2026) without building the whole object: one regular expression passes over the text.
   * Returns Map(name → { m: module, k: kind, u: page }).
   */
  function buildExtIndex(text, wanted) {
    const index = new Map();
    // "Nat.add_comm":{"docLink":"./Init/Data/Nat/Basic.html#Nat.add_comm","kind":"theorem"}
    const entry = /"((?:[^"\\]|\\.)+)":\{"docLink":"\.\/((?:[^"\\]|\\.)+?)\.html#(?:[^"\\]|\\.)*","kind":"([^"]*)"\}/g;
    for (let match; (match = entry.exec(text));) {
      const [, written, page, kind] = match;
      const name = written.includes('\\') ? JSON.parse('"' + written + '"') : written;
      if (wanted.has(name)) {
        const url = page + '.html#' + encodeURIComponent(name);
        index.set(name, { m: page.split('/').join('.'), k: kind, u: url });
      }
    }
    return index;
  }

  Object.assign(Parser, { addBuildNames, readTrace, lakeHash, buildExtIndex });
})();
