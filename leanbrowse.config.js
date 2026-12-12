/* LeanBrowse settings for every project opened from this copy of LeanBrowse.
 *
 * Change a value, save, and reload the page.
 *
 * One project only: put a file named leanbrowse.json in that project's top folder, holding just the
 * settings that differ. It is plain JSON, so every name is in double quotes and there are no comments:
 *     { "view": { "colorBy": "kind" }, "paths": { "content": "notes/outline.tex" } }
 *
 * Which value wins, setting by setting:
 *     a choice clicked in the Settings dialog or the top bar (kept in that browser; "Reset" in Settings forgets them)
 *     → the project's leanbrowse.json
 *     → this file
 *     → the built-in default (js/config.js)
 *
 * The values below are the built-in defaults, so deleting a line, or this whole file, changes nothing.
 * A setting with a mistake is ignored and listed on the page's start panel. A mistake in the JavaScript itself,
 * such as a missing comma, makes the page ignore this whole file, with no note on the page.
 */
window.LEANBROWSE_CONFIG = {

  // Files inside a project folder. Use "" for a file the project does not have.
  // Read when a project is read: re-run tools/cache.py, open the folder again, or reload the page that
  // tools/serve.py serves, after a change.
  paths: {
    content: 'blueprint/src/content.tex',                 // headings, prose, macros, \inputleanmodule and \inputleannode
    web: 'blueprint/src/web.tex',                         // title, author, repository link, theorem numbering, macros
    supporting: '',                                       // a file of supporting results, { "collapsed": { label: reason } }; none by default
  },

  // Labels (or Lean names) of results that are supporting details: drawn only with "+ Supporting".
  // A `-- leanbrowse: supporting = reason` comment before a declaration, or before a section, namespace or mutual
  // block, does the same.
  supporting: [],

  // Folders with these names are never opened, wherever they are. .lake and .git are never opened, whatever this
  // list says: .lake holds downloaded packages such as Mathlib, and only the project's own build in it is read.
  // A list in leanbrowse.json replaces the rest of this one; it is not added to it. Also read when a project is read.
  skipFolders: ['.lake', '.git', 'node_modules', 'site', 'tmp', '.venv', '__pycache__'],

  // The documentation site that library names link to, and where the online index comes from. `hosted` lists the
  // libraries it has pages for. Only this file can set it, not a project's leanbrowse.json.
  docs: {
    base: 'https://leanprover-community.github.io/mathlib4_docs/',
    hosted: ['Mathlib', 'Lean', 'Init', 'Std', 'Batteries', 'Lake', 'Aesop', 'Archive', 'ImportGraph', 'Counterexamples', 'ProofWidgets', 'Qq', 'Plausible', 'LeanSearchClient'],
  },

  // How a project looks when it opens.
  view: {
    start: 'map',            // map | focus | read. A link that names a view wins.
    detail: 'all',           // main | all | supporting: how many results are drawn
    simplifyLinks: false,    // true hides the links that a chain of other links implies
    colorBy: 'chapter',      // chapter | section | kind | progress
    palette: 'classic',      // classic | vivid | distinct | grey
    theme: 'auto',           // auto | light | dark
    contentsPanel: true,     // the panel on the left
    detailsPanel: true,      // the panel on the right
  },
};
