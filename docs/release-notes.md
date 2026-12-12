# Release notes

What each version of LeanBrowse can do, newest first. Each version, once released, is a tagged release on GitHub, with a download of the tool alone: the page, its examples, the Python tools and these documents, also as one page (`docs.html`).

## v0.1.0

*Release date: 12 December 2026.*

The first version. LeanBrowse shows a Lean 4 project that uses [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) as a foldable dependency map. It shows the chapters first, and the results inside a chapter when you open it. It is a web page that reads the project's files in your browser, with no Lean, no server and no installation.

### What it does

- **Opens a project** from a folder on your computer, from a copy saved by `tools/cache.py`, or from `tools/serve.py`, which reads the project afresh each time the page loads. Nothing is uploaded. [Getting started](getting-started.md)
- **Three views.** Map: chapters and sections as boxes that open in place, with a count of the links on the arrows between them. Focus: one result, with what it needs and what uses it. Read: the blueprint as a document. [User guide](user-guide.md)
- **Arrows from the code**, through untagged declarations, and from what the author wrote (`\cref`, `uses`), drawn dotted when the code does not show them. Nothing an author writes hides an arrow. [Algorithms](algorithms.md)
- **Lean's own arrows**, when the project has run `lake build :blueprint`: the links that Lean finds and the text does not are added, and those that Lean lacks are marked. The compiled blueprint is used module by module, where Lake's fingerprints of the Lean files show that it is still up to date. Without it, the page warns that its arrows come from the text. [Which source decides](algorithms.md#which-source-decides)
- **Progress**: an amber ring on what is not finished (`sorry`, `admit` or `sorry_using`, also in untagged declarations, or no `\leanok`), and five states: *blocked*, *ready to prove*, *finished, rests on gaps*, *fully finished* and *assumed, not proved*. The map can be coloured by them, and a closed box counts what is not finished. [User guide](user-guide.md#progress)
- **Statements typeset** with KaTeX and the project's own LaTeX macros. Formulas in titles are typeset too, and a citation `\cite{key}` is shown as [key]. Statements written only in LaTeX are counted.
- **Library names** of Mathlib and others, from the project's build, with links to their documentation. The start panel lists them under **Library names in its results’ code**, by area of Mathlib or by library, then by module, with the results that use each name. Hover over a Lean keyword, tactic or symbol for a plain explanation.
- **Search**, levels of detail, a path between two results, light and dark themes, colour palettes, and a layout for phones.
- **Settings** in the project's `leanbrowse.json`, or for every project in `leanbrowse.config.js` in the LeanBrowse folder, and display hints in Lean comments. [Reference](reference.md)
- **Editing** titles, statements, proof ideas, docstrings and display hints from the page, with `tools/serve.py --allow-edit`. [User guide](user-guide.md#edit-from-the-page)
- **Publishing** a map on any web host, with `tools/website.py`. [User guide](user-guide.md#publish-a-map)
- **Safe with files from anyone**: all project text is escaped, links go only to web and mail addresses, and a content security policy lets the page run only its own scripts. The tools run nothing from a project, never enter `.git`, and stop past fixed limits on how much they read; the local server wants a secret token, and edits only `.lean` files, and only with `--allow-edit`. [Design principles](design.md#6-treat-project-files-as-untrusted)

### What it needs

- A browser: Chrome or Edge 123, Firefox 121, Safari 17.5 or later.
- For the tools: Python 3.9 or newer, with nothing else installed.
- A project that uses LeanArchitect. LeanBrowse reads its source as text, so it needs no particular version of Lean. It was tried on seven public projects with Lean from v4.32 to v4.36-rc2, from 44 to 951 results each; a cached copy of one opens in 0.2 to 2.2 seconds. [How well it works](algorithms.md#how-well-it-works)

### What it does not do

It reads LeanArchitect projects only, and it never says whether a proof is correct: `lake build` does. [Limitations](limitations.md) lists what the map can miss or get wrong.

### How it was made

The coding of this version was heavily assisted by Claude, Anthropic's AI model, at the author's direction.
