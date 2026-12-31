# Release notes

What each version of LeanBrowse can do, newest first. Each version, once released, is a tagged release on GitHub, with a download of the tool alone: the page, its examples, the Python tools and these documents, also as one page (`docs.html`).

## v0.2.0

*Release date: 31 December 2026.*

To move from v0.1.0, also with a website that you made, see [Upgrade LeanBrowse](upgrading.md).

The changes are grouped by how you use LeanBrowse. The first three parts are each for one way of use, and the last two are for everyone.

### If you open a folder in the browser, without Python

This part is about **Open a folder…** in the project menu, in `index.html` from the download or on the demo website.

- **Every folder you open stays in the project menu**, also after you open another folder or project, and after you reload or close the page. For this, the browser keeps a copy of the text that LeanBrowse needs. In v0.1.0 the page forgot the folder in each of these cases.
- **The kept copy does not follow later edits.** To renew it, choose **Open a folder…** and pick the folder again. A button in the menu clears the copies. If you opened `index.html` from disk, other local pages may be able to read them in some browsers.
- **Folders are read faster**, because the page reads many files at the same time.
- Opening a folder of several hundred thousand files no longer closes Chrome.

### If you use the local server, `tools/serve.py`

This part is about the projects that you name in the server's command. With `--allow-edit`, you can also edit them from the page.

- **The page follows your changes.** It reads the project again when a file that LeanBrowse reads has changed, for example after a build. Your place in it is kept, and the page waits while an edit is open or staged. In v0.1.0 you had to reload the page. [User guide](user-guide.md#see-your-changes)
- **Several projects at once.** Name several project folders in the command, and the page's menu lists them. A single one is listed too, so that you can return to it.
- **A quicker start** on a large project.
- The server no longer hands out LeanBrowse's own `README.md`.

For editing, with `--allow-edit` ([User guide](user-guide.md#edit-from-the-page)):

- **A question before edits are lost.** The browser asks before you leave or reload the page with an edit typed or staged, and the page asks before another form replaces text that you typed. In v0.1.0 the edits were lost without a question.
- **Edits stay with their project** while you look at another one. In v0.1.0, text typed in a form was lost when you opened another project.
- **A change to a hint** no longer removes `size = normal` from the file, and a text of several lines in a file with Windows line ends is no longer written unless you changed it.
- **If Apply could write only some files**, the page keeps saying which, until the files are read again or you discard the edits. In v0.1.0 the message went away when you opened a form or the review.
- **If another program changes a file** while **Apply** is writing the files before it, that change is kept. In v0.1.0 it was overwritten. Unless the change only adds text at the end of the file, **Apply** stops there, and the page names the files already written.
- **Text in quotes.** Where the Lean file has a text in quotes, the form shows `\n` as a line break and `\"` as a quotation mark, and keeps them when it writes the text. A title stays on one line.

### If you publish a map or save copies

This part is about `tools/website.py`, which makes a website of a project, and `tools/cache.py`, which saves a copy of a project for the page's menu.

- **`tools/website.py` makes a site of one project.** Its bar names your project first, then “Powered by LeanBrowse”. It has no menu of projects and no **Open a folder…**, and its links to the documents lead to LeanBrowse's website. In v0.1.0 it took several projects. Now you make a site for each. [User guide](user-guide.md#publish-a-map)
- **An old build is refused.** `tools/website.py` stops if the project's compiled blueprint is missing or out of date, unless you add `--any-build`.
- **Smaller copies.** A copy of a built project, from either tool, is about a third smaller in the projects we measured, and gives the same map.
- **A project cannot use a symbolic link to expose your build details.** Lake's build files record folder paths and settings of your computer. A symbolic link (a file that stands for another file) inside `.lake/build` could make LeanBrowse copy that record into a map you publish. `tools/website.py`, `tools/cache.py` and `tools/serve.py` no longer read such links. Lake makes none itself, so ordinary projects are unaffected.
- **`tools/cache.py` replaces a symbolic link** that stands where it saves a copy or the list of copies. Before, it overwrote the file that the link led to.
- **Clearer messages.** The tools name a file or folder that they may not read, where they stopped with an error of Python. `tools/cache.py` says which earlier copy of the same name a new one replaces.
- **The names `local` and `served`** are refused for a copy, because the page uses them for other projects: it treated a copy with such a name as an opened folder or as one read by the local server.
- **File names and titles in the terminal.** Control characters in them could change the colours of the terminal or clear it, or start a command in the log of a GitHub workflow. Now both of these tools and `tools/serve.py` print them as escapes, such as `\n`.

### For everyone: Lean versions, builds and large projects

What is said here of builds and compiled blueprints needs a way of opening the project that reads them. Safari does not hand them over with **Open a folder…** ([why](limitations.md#messages-about-the-build)).

- **Lean 4.37.** The build files of Lean v4.37.0-rc1 and later are read. If a later Lean changes their form again, a warning names the first file that LeanBrowse cannot read, and counts them.
- **Lean's module system** is followed. In a file that starts with `module`, a declaration is private unless it is marked `public` or stands in a `public section`, and imports are passed on only with `public import`. LeanBrowse now uses these rules, and `import all`, to decide which declaration a name in the code means.
- **Names in the code.** As in Lean, a `protected` declaration is found by its short name only after an `open N (name)` that names it, and `open scoped` opens no names. Some arrows were wrong.
- **Order of results.** In a module that the blueprint places with `\inputleanmodule`, a result tagged by an `attribute [blueprint]` command always stands where the command is, so some numbers can change.
- **A `%` in a web address** no longer cuts off the text after it.
- **Private results without a label.** In such a file, a private result has a long label that Lean makes up, so a `\cref` to its plain name finds nothing. A warning names the first such result and counts the others.
- **Old and missing files of the compiled blueprint.** `lake build :blueprint` leaves old files behind when a label or a Lean file has gone. LeanBrowse no longer uses them. If the file of a result is missing or cut short, it no longer uses the compiled blueprint for that Lean file, and says that the blueprint is incomplete.
- **Files that were not compiled.** If a file with results has no part in the compiled blueprint, the page now names it. In v0.1.0 it said nothing.
- **`srcDir`.** This setting puts a library's files in another folder, where LeanBrowse may not match them with their Lean names. Arrows can then be missing, and the build is not used. A warning now names the library. [Limitations](limitations.md#arrows-that-are-missing-or-wrong)
- **A label shared with an axiom.** If one of the declarations that share a label is an axiom, the result, and what uses it, no longer counts as *fully finished*.
- **Shared labels.** Where declarations share a label, [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) can leave out the proofs of some. A link that comes from such a proof is no longer marked *not in Lean's own graph*.
- **Large projects open faster.** LeanBrowse now skips Lean files that cannot affect the map: those that have no results and that no file with results imports, directly or through other files. Reading takes less than half as much processor time for three of our largest sample projects, and about a hundredth for a library of 8,640 files with 17 results. [How long a project takes to open](algorithms.md#how-long-a-project-takes-to-open)
- **A project folder may hold at most 20,000 Lean files.** With more, LeanBrowse does not read it and says so. [Fixed choices](fixed-choices.md#limits)
- **The folders `.git` and `.lake`** are skipped in upper or lower case. `.git` can hold a login, and `.lake` holds other projects. On macOS and Windows a name such as `.GIT` leads to the same folder, but v0.1.0 did not skip it. As before, only the build is read from `.lake`.
- **The example project** uses Lean and LeanArchitect v4.37.0.

### For everyone: the map and the page

- **A fourth view, To check**, lists what Lean cannot check for you: the definitions, the axioms and what is unfinished, tagged or not, and the libraries that the project imports. [User guide](user-guide.md#to-check)
- **Final results** is the new name of **Good places to start** on the start panel: the main results that nothing uses.
- **Results declared `private`** are shown at **All results**, unless they are marked as supporting. They keep their dashed border. In v0.1.0 they were shown only at **+ Supporting**. The example project has one. [User guide](user-guide.md#show-more-or-less)
- **The browser's Back** returns to the project you had open before, with its view, and the result you had chosen or, without one, the section shown in Read. This includes a folder you opened; after a reload, Back returns to the folder, but not to its view. In Read, **Next**, **Previous** and links to chapters now change the address also while a result is chosen.
- **While a project opens**, a large circle over the whole page says what the page is doing. Nothing else can be clicked until it is done, but **Cancel** or `Esc` goes back to what was open.
- **On a website**, such as the demo or a map that you publish, the page is ready sooner over a slow connection, because its scripts are fetched together.
- A map with more than 300 boxes appears without fading in.
- **Small repairs.** Where a docstring stands for the statement, the search finds its words. A box on the map that `Tab` reaches is moved into view. A new theme no longer folds Contents. Contents lists a section whose only text is in its subsections.
- `Tab` reaches the links to results and sections too, and `Enter` follows them. [Keys](reference.md#keys)
- `Esc` closes the project menu, and the search says when it lists only the best 40 matching results.
- **Commas in the reason of a supporting detail.** In `supporting = one step, uniformly in x`, the reason was cut at the comma, with a warning. Now it is shown whole.
- **Focus** no longer leaves one side of the screen empty when it cannot show every result at a readable size. **Fit** still shows them all.
- A `\cref` to a chapter or a section shows its kind, as in “Chapter 2”, not the number alone. The accent `\H`, as in `Erd\H{o}s`, is shown.
- A display hint with a `{` or `}` that has no partner is ignored, and the start panel says so.
- **Results before the first chapter.** Contents lists results that the outline places before its first chapter as **Outside any chapter**, and Read shows them. In v0.1.0, **Read in context** opened an empty page for such a result, and Read did not work in a blueprint without chapters. "Everything it rests on" no longer counts these results as one more chapter.
- **Links and lists in titles.** In v0.1.0, a click on a title in Read could open a website that the project had put in it, and a list in a title could pass for entries of the search. In both places, titles now show such links as text, and lists on one line.
- **Formulas that cover the page.** A short formula in a project could draw over much of the page. Very large sizes are now limited, and a formula that would move far from its place is shown as its LaTeX source. A formula can still overlap what is next to it.
- **Links to the online documentation** stay inside the documentation. Before, a made-up name in a project's files could lead to another page of the same web host.
- Small grey text has a stronger contrast.
- LeanBrowse has an icon of its own in the browser's tab.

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
- Known since: this version does not read the build files of Lean v4.37.0-rc1 and later, and does not say so. Library names are then missing. An up-to-date compiled blueprint is still used. v0.2.0 reads them.

### What it does not do

It reads LeanArchitect projects only, and it never says whether a proof is correct: `lake build` does. [Limitations](limitations.md) lists what the map can miss or get wrong.

### How it was made

The coding of this version was heavily assisted by Claude, Anthropic's AI model, at the author's direction.
