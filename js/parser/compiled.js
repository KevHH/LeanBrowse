/* LeanBrowse reader, step 2 too: what LeanArchitect worked out when it compiled the blueprint.
 *
 * `lake build :blueprint` has LeanArchitect look at the compiled project, where every name is resolved and
 * instances and simp lemmas are in the terms. For each module A.B it writes a LaTeX file for each result, in
 * .lake/build/blueprint/module/A/B.artifacts/<label>.tex (see Architect/Output.lean in LeanArchitect):
 *
 *   \begin{theorem}[its title]
 *   \uses{a,b}           the results its compiled statement uses, also through untagged declarations
 *   \label{its label}
 *   \lean{A.b}           \notready, \discussion{…} and \mathlibok may follow
 *   % at /…/A/B.lean:12.0-15.8
 *   \leanok              only if the statement has no sorry
 *   its statement
 *   \end{theorem}
 *   \begin{proof}        only if it has a proof part
 *   \uses{c}             what the proof uses besides
 *   \leanok              only if the proof has no sorry
 *   its proof
 *   \end{proof}
 *
 * Its \uses also hold what the tag's `uses` adds, and lack what a `-name` removes. readCompiledBlueprint()
 * reads these files; links.js and results.js use what it read. The files come from the project, so a
 * file that does not look like this is passed over. Beside them, Lake's A/B.tex.trace names the build of A.B
 * that they were written from, which tells whether they are up to date.
 *
 * Needs: js/config.js, build.js.
 */
(function () {
  'use strict';
  const Config = window.LeanBrowseConfig;
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};

  /**
   * Read the compiled blueprint among `files` ({ path, text, mtime }), below `lakeRoot`, module by module: the
   * files of a module are used if they are up to date. Lake's traces decide that where they can:
   * `depHashOf(module)` gives the depHash of the module's build if it and the modules it imports are built from
   * their text as it is now, null if not, undefined if the traces cannot tell; the trace of the module's compiled
   * blueprint names the depHash of the build it was written from. Where they cannot, the dates decide, for all
   * those modules at once (isOutOfDate). Returns { state, stale, byLabel }:
   *   state    'used' when all of it is used, 'partial' when only some is; but when what is used gives no
   *            result, or none of it is used, 'stale' if some of it is out of date, else 'none', as when there
   *            is none
   *   stale    { modules: those not used, byDates: whether the dates decided that for one of them }
   *   byLabel  Map(label → { statementUses, proofUses, isFinished }), with the labels of the results used
   */
  function readCompiledBlueprint(files, lakeRoot, depHashOf) {
    const folder = lakeRoot + Config.COMPILED;
    const inFolder = files.filter(({ path }) => path.startsWith(folder) && Config.isBuildFile(path, lakeRoot));
    const parts = inFolder.filter(({ path }) => path.endsWith('.tex'));
    const byLabel = new Map();
    const stale = { modules: [], byDates: false };
    if (!parts.length) return { state: 'none', stale, byLabel };
    // A/B.tex.trace and A/B.artifacts/label.tex → A.B
    const moduleOf = (path, end) => path.slice(folder.length, end).split('/').join('.');
    const writtenFrom = new Map(inFolder.filter(({ path }) => path.endsWith('.tex.trace'))
      .map(({ path, text }) => [moduleOf(path, -'.tex.trace'.length), Parser.readTrace(text).depHash]));
    const partsOf = new Map();
    for (const part of parts) {
      const module = moduleOf(part.path, part.path.indexOf('.artifacts/'));
      if (!partsOf.has(module)) partsOf.set(module, []);
      partsOf.get(module).push(part);
    }
    const isDatedOut = isOutOfDate(parts, files);
    for (const [module, moduleParts] of partsOf) {
      const built = depHashOf(module), from = writtenFrom.get(module);
      const byDates = built !== null && (built === undefined || !from);
      if (byDates ? isDatedOut : built !== from) {
        stale.modules.push(module);
        stale.byDates = stale.byDates || byDates;
        continue;
      }
      for (const { text } of moduleParts) {
        const entry = readResultFile(text);
        if (entry) addEntry(byLabel, entry);
      }
    }
    // files that give no result are no evidence: then the page says that all the arrows come from the text
    if (!byLabel.size) return { state: stale.modules.length ? 'stale' : 'none', stale, byLabel };
    return { state: stale.modules.length ? 'partial' : 'used', stale, byLabel };
  }

  /**
   * Whether any Lean file of the project is newer than the oldest file of the compiled blueprint: how its files
   * are judged without Lake's traces. A result's file depends on more than its own module: on the untagged
   * helpers it uses, which may be anywhere, and on `attribute [blueprint]` lines in other files. Files without
   * a time (`mtime`) are not compared.
   */
  function isOutOfDate(parts, files) {
    const oldest = parts.reduce((time, { mtime }) => (mtime ? Math.min(time, mtime) : time), Infinity);
    return files.some(({ path, mtime }) => path.endsWith('.lean') && mtime > oldest);
  }

  /**
   * A label can have a file in several modules, when declarations of several modules share it. Each says
   * what it knows: the links of all count, and the result is finished only if all say so.
   */
  function addEntry(byLabel, { label, statementUses, proofUses, isFinished }) {
    const known = byLabel.get(label);
    if (!known) {
      byLabel.set(label, { statementUses, proofUses, isFinished });
      return;
    }
    // one at a time: a spread would overflow the stack, and concat() would copy all gathered so far each time
    for (const use of statementUses) known.statementUses.push(use);
    for (const use of proofUses) known.proofUses.push(use);
    known.isFinished = known.isFinished && isFinished;
  }

  /** What the file of one result says: { label, statementUses, proofUses, isFinished }, or null. */
  function readResultFile(text) {
    const lines = text.split(/\r?\n/);
    const begin = /^\\begin\{([^{}]+)\}/.exec(lines[0]);
    // the lines that LeanArchitect adds start with \uses or \label; a title on several lines may come first
    const headStart = lines.findIndex(line => /^\\(uses|label)\{/.test(line));
    if (!begin || headStart < 0) return null;
    const statement = readHead(lines, headStart);
    if (statement.label === null) return null;
    const end = '\\end{' + begin[1] + '}';
    if (!lines.includes(end)) return null;      // cut short: LeanArchitect always closes the environment
    const proofStart = lines.findIndex((line, i) =>
      i > statement.end && line === '\\begin{proof}' && lines[i - 1] === end);
    const proof = proofStart < 0 ? null : readHead(lines, proofStart + 1);
    return {
      label: statement.label,
      statementUses: statement.uses,
      proofUses: proof ? proof.uses : [],
      isFinished: statement.isFinished && (!proof || proof.isFinished),
    };
  }

  /**
   * The lines that LeanArchitect writes before the text of a statement or a proof, from line `start` on:
   * { label, uses, isFinished, end }, with `end` the line where the text starts. Its \uses comes first, and
   * its \label first after that: one further down is the author's, in the text.
   */
  function readHead(lines, start) {
    const uses = /^\\uses\{(.*)\}$/.exec(lines[start] || '');
    const head = {
      label: null,
      uses: uses ? uses[1].split(',').filter(Boolean) : [],
      isFinished: false,
      end: uses ? start + 1 : start,
    };
    for (; head.end < lines.length; head.end++) {
      const line = lines[head.end];
      const field = /^\\(label|lean|discussion)\{(.*)\}$/.exec(line);
      if (field && field[1] === 'label') head.label = head.label === null ? field[2] : head.label;
      else if (line === '\\leanok') head.isFinished = true;
      else if (!field && !/^(\\notready|\\mathlibok|%.*)$/.test(line)) break;
    }
    return head;
  }

  Object.assign(Parser, { readCompiledBlueprint });
})();
