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
    for (const [key, reference] of referencesIn(ilean)) {
      const constant = constantIn(key);
      if (!constant) continue;
      const name = constant.n;
      const module = withoutGuillemets(constant.m);
      const isOwn = isProjectModule(module);
      for (const usage of usagesIn(reference)) {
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

  /* ----- the two forms of `references` -----
   * Lean's own server reads .ilean files, and their form changes with it. Up to version 5, which Lean 4.36 writes,
   * `references` is an object, whose keys are JSON as text: '{"c":{"m":module,"n":name}}' for a constant. In
   * version 6, from Lean v4.37.0-rc1 on, it is a list in which each key is followed by its value, and the key of a
   * constant is [0, module, name]. */

  const NEWEST_ILEAN = 6;

  /** Whether an .ilean file, parsed, has a form that referencesIn() reads. An old or made-up one may lack a version. */
  function isReadableIlean({ version, references }) {
    if (!references || typeof references !== 'object') return false;
    if (Array.isArray(references)) return Number(version) === NEWEST_ILEAN && references.length % 2 === 0;
    return version === undefined || Number(version) < NEWEST_ILEAN;
  }

  /** The names that an .ilean file has uses of, each with those uses: [key, reference] pairs. */
  function referencesIn({ references }) {
    if (!Array.isArray(references)) return Object.entries(references);
    return references.flatMap((key, i) => (i % 2 ? [] : [[key, references[i + 1]]]));
  }

  /** The constant { m: module, n: name } that a key stands for, or null: it can also stand for a variable. */
  function constantIn(key) {
    let constant = null;
    try {
      constant = Array.isArray(key) ? key[0] === 0 && { m: key[1], n: key[2] } : JSON.parse(key).c;
    } catch (e) {
      return null;                                 // the file can come from anyone
    }
    return constant && [constant.m, constant.n].every(text => text && typeof text === 'string') ? constant : null;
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
   * UTF-8 bytes with seed 11, and mixHash is lean_uint64_mix_hash in lean.h.
   */
  function lakeHash(text) {
    const hash = murmurHash64A(new TextEncoder().encode(text.replace(/\r\n/g, '\n')), 11n);
    return times(1723n ^ shifted(times(hash, M)) ^ M, M).toString(16).padStart(16, '0');
  }

  const M = 0xc6a4a7935bd1e995n;                   // MurmurHash64A's multiplier
  const times = (a, b) => BigInt.asUintN(64, a * b);
  const shifted = x => x ^ (x >> 47n);

  function murmurHash64A(bytes, seed) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const end = bytes.length - bytes.length % 8;
    let hash = seed ^ times(BigInt(bytes.length), M);
    for (let i = 0; i < end; i += 8) {
      hash = times(hash ^ times(shifted(times(view.getBigUint64(i, true), M)), M), M);
    }
    if (end < bytes.length) {
      let rest = 0n;
      for (let i = bytes.length - 1; i >= end; i--) rest = rest * 256n + BigInt(bytes[i]);
      hash = times(hash ^ rest, M);
    }
    return shifted(times(shifted(hash), M));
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

  Object.assign(Parser, { isReadableIlean, addBuildNames, readTrace, lakeHash, buildExtIndex });
})();
