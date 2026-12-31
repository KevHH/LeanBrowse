/* LeanBrowse reader, step 2 too: the package's name, and the libraries whose files LeanBrowse finds under other names
 * than Lean does.
 *
 * A library may keep its Lean files in a folder of its own: with `srcDir = "src"`, src/A/B.lean is the module A.B.
 * LeanBrowse names a file by its path from the lakefile, here src.A.B, so what imports A.B finds no file of the
 * project, and the build and the compiled blueprint of A.B belong to none. librariesElsewhere() finds the libraries
 * for which that happens, so that the page can say so. tools/cache.py says the same (libraries_elsewhere).
 *
 * Needs: lean-text.js.
 */
(function () {
  'use strict';
  const Parser = window.LeanBrowseParser = window.LeanBrowseParser || {};
  const { blankComments, withoutGuillemets } = Parser;

  const partsOf = ({ path, text }) => (path.endsWith('.toml') ? tomlParts(text) : leanParts(text));

  /** The name that a lakefile, { path, text }, gives its package, or ''. */
  function packageName(lakefile) {
    const pack = partsOf(lakefile).find(({ kind }) => kind === 'package');
    return pack ? pack.name : '';
  }

  /** The names of the libraries that a lakefile declares. */
  const libraryNames = lakefile => partsOf(lakefile).filter(({ kind }) => kind === 'lean_lib').map(({ name }) => name);

  /**
   * The libraries of a lakefile that have a srcDir: [{ name, folder, line }], with `folder` counted from the lakefile.
   * Read from the text, as an author usually writes it: `[[lean_lib]]` tables in lakefile.toml, `lean_lib … where` in
   * lakefile.lean. The package's own srcDir comes before the library's.
   */
  function librariesWithFolder(lakefile) {
    const parts = partsOf(lakefile);
    const pack = parts.find(({ kind }) => kind === 'package');
    return parts.filter(({ kind }) => kind === 'lean_lib').flatMap(({ name, srcDir, line }) => {
      const folder = [...(pack ? pack.srcDir : '').split('/'), ...srcDir.split('/')]
        .filter(part => part && part !== '.').join('/');
      return folder ? [{ name, folder, line }] : [];
    });
  }

  /** The package and the libraries of a lakefile.toml: [{ kind, name, srcDir, line }]. */
  function tomlParts(text) {
    const parts = [{ kind: 'package', name: '', srcDir: '', line: 1 }];
    text.split('\n').forEach((line, i) => {
      const table = /^\s*\[+\s*([A-Za-z_]+)/.exec(line);
      if (table) parts.push({ kind: table[1], name: '', srcDir: '', line: i + 1 });
      const field = /^\s*(name|srcDir)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(line);
      if (field) parts[parts.length - 1][field[1]] = field[2] === undefined ? field[3] : field[2];
    });
    return parts;
  }

  /** The same of a lakefile.lean. A command runs up to the next line that is not indented. */
  function leanParts(text) {
    const { masked } = blankComments(text);        // the contents of strings are blank there too
    const parts = [];
    let line = 1, start = 0;
    for (const command of masked.split(/\n(?=[^\s})\]])/)) {
      const opening = /^(?:@\[[^\]]*\]\s*)?(package|lean_lib)\s+("[^"]*"|«[^»]*»|[^\s{]+)/.exec(command);
      const field = /\bsrcDir\s*:=\s*"([^"]*)"/.exec(command);
      const written = (at, length) => text.slice(start + at, start + at + length);
      if (opening) {
        const [all, kind, name] = opening;
        parts.push({
          kind, line,
          name: withoutGuillemets(written(all.length - name.length, name.length)).replace(/"/g, ''),
          srcDir: field ? written(field.index + field[0].length - 1 - field[1].length, field[1].length) : '',
        });
      }
      line += command.split('\n').length;
      start += command.length + 1;
    }
    return parts;
  }

  /**
   * The libraries with a srcDir that costs them links or their build. `lakefile` is { path, text }, `paths` those of the
   * Lean files from the folder of the lakefile, and `named` the modules of the project that Lean names: those that its
   * files import, and those that have a build. A module that a file of the project has under LeanBrowse's name is not
   * lost, as when files in QEC/ import QEC.A although `srcDir = "QEC"`; but it is if the library's folder has one too.
   */
  function librariesElsewhere(lakefile, paths, named) {
    const lost = modulesElsewhere(lakefile, paths).filter(({ module }) => named.has(module));
    return [...new Set(lost.map(({ library }) => library))];
  }

  /** What Lean calls the files that such libraries keep in their folders, where no file has that name for LeanBrowse, or
   *  one has although the module is the library's by its name: [{ module, path, library }]. */
  function modulesElsewhere(lakefile, paths) {
    const libraryAt = new Map();
    for (const library of librariesWithFolder(lakefile)) {
      if (!libraryAt.has(library.folder)) libraryAt.set(library.folder, library);
    }
    if (!libraryAt.size) return [];
    const moduleOf = path => path.replace(/\.lean$/, '').split('/').join('.');
    const modules = new Set(paths.map(moduleOf));
    const found = [];
    for (const path of paths) {
      for (let slash = path.indexOf('/'); slash >= 0; slash = path.indexOf('/', slash + 1)) {
        const library = libraryAt.get(path.slice(0, slash));
        const module = library && moduleOf(path.slice(slash + 1));
        const isNamedSo = library && module.split('.')[0] === library.name;
        if (library && (isNamedSo || !modules.has(module))) found.push({ module, path, library });
      }
    }
    return found;
  }

  Object.assign(Parser, { packageName, libraryNames, librariesElsewhere, modulesElsewhere });
})();
