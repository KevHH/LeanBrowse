# Design principles

LeanBrowse follows seven principles. Most of it follows from the first two.
For each, this page gives the decision it led to, what else was possible, and what it costs.

| | Principle | Decision |
| --- | --- | --- |
| 1 | [Open from disk, with nothing installed](#1-open-from-disk-with-nothing-installed) | One static page, and our own layout code |
| 2 | [Read the source, never run Lean](#2-read-the-source-never-run-lean) | Arrows are found in the text |
| 3 | [Show the evidence for every arrow](#3-show-the-evidence-for-every-arrow) | Solid and dotted arrows |
| 4 | [Fold instead of shrink](#4-fold-instead-of-shrink) | Boxes that open in place |
| 5 | [Keep drawings stable](#5-keep-drawings-stable) | Each box is laid out alone, in reading order |
| 6 | [Treat project files as untrusted](#6-treat-project-files-as-untrusted) | Project text is never run |
| 7 | [Say what the picture cannot show](#7-say-what-the-picture-cannot-show) | Refuse what would be misread |

## 1. Open from disk, with nothing installed

A referee, a student or a collaborator without Lean should be able to look at a project. They download a folder and open `index.html`. The page still opens when every service around it has gone.

**Decision.** Plain HTML, CSS and JavaScript, with no build step and no server. The only library is KaTeX, for formulas, and it is in the repository. The layout of the map is our own code: about 950 lines, 44 KB.

**Alternatives.** A React application needs a toolchain. The layout engine ELK draws tidier pictures, but it is a 1.6 MB file under the EPL licence.

**Cost.**

- A browser does not let a page that was opened from disk read the files beside it. So settings and cached copies are stored as scripts, and editing needs a small local server.
- We maintain the layout code ourselves, and its pictures have more crossings and bends than ELK's: [the figures](algorithms.md#compared-with-other-layout-engines).

## 2. Read the source, never run Lean

To compile a project that uses Mathlib you need a toolchain, gigabytes of libraries, and trust in the project, because a build runs its code.

**Decision.** LeanBrowse reads the Lean files and the outline as text. If the project happens to be compiled, it also reads what Lean wrote: the build (its `.ilean` files), which says which declaration each name in the source means, and the blueprint that [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) compiled, with the exact dependencies and `\leanok`. What Lean wrote adds to the text, and takes nothing from it but guesses, which a name the build recorded replaces: [which source decides](algorithms.md#which-source-decides).

**One exception.** The demo site compiles two of its seven projects, cliquefree and infinity-cosmos, once a month on GitHub, so that their arrows are Lean's own. That runs their code there.

Each is built at a pinned commit, in a job of its own that has only a read-only token and hands over only the files of Lean's build and the compiled blueprint. A separate clean job fetches every project again, checks what was handed over, and puts the site together: nothing from a project runs in the job that publishes.

In a trial run in a Linux container on 7 December 2026, the whole site took 6 to 7 minutes, both compilations included; a run on GitHub's machines has not been timed. What makes the demo site is in LeanBrowse's own repository only: not in the public repository, nor in the downloads.

**Alternatives.** Compiling every demo project. With Mathlib, each compiled project holds some 8 to 10 GB in its `.lake` folder (cliquefree and formal-mathfin, measured on 9 December 2026), and compiling runs each project's code. It would add library names, and with `lake build :blueprint` Lean's own arrows.

**Cost.** Without a compiled blueprint the arrows are inferred, and the page says so: over Map and Focus, and at the top of the start panel. What Lean adds silently, such as type class instances, leaves no name in the text.

In formal-mathfin, without a build, 14 of 435 links were missed and 9 wrong ones added. With a build, 4 were missed and none added; with its compiled blueprint, none. In cliquefree and infinity-cosmos, compiled here too, the text alone missed 8 of 190 and 61 of 87, and the compiled blueprint none: [how well it works](algorithms.md#how-well-it-works).

## 3. Show the evidence for every arrow

An arrow can come from the code, or from what the author wrote about it. These do not deserve the same trust.

**Decision.** An arrow that the code shows, or that Lean recorded, is solid. One that rests on the author's word alone is dotted, with a hollow head. Where two boxes use each other and the code shows one of the two arrows, both are drawn solid, and the author's one keeps its hollow head. An author can add arrows but cannot remove one that the code shows. The details panel names the evidence for each.

**Alternatives.** LeanArchitect lets an author hide a dependency with `uses := [-a]`. A colour for the author's arrows would clash with the colours of the chapters.

**Cost.** There are two styles to learn, and a dotted arrow may look doubtful when it is right. The map can differ from the one that LeanArchitect makes.

## 4. Fold instead of shrink

A picture of several hundred results does not fit on a screen. But a project already has a hierarchy: chapters, sections, files.

<table>
<tr><th>Folded</th><th>Everything open</th></tr>
<tr>
<td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/folded-dark.png">
  <img src="images/folded-light.png" alt="Nine boxes, one for each chapter that holds results, joined by ten arrows. All titles are readable.">
</picture></td>
<td width="50%"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/unfolded-dark.png">
  <img src="images/unfolded-light.png" alt="The same project with every box open. The results are specks that cannot be read.">
</picture></td>
</tr>
</table>

<sub>[PrimeNumberTheoremAnd](https://github.com/AlexKontorovich/PrimeNumberTheoremAnd) by Alex Kontorovich and Terence Tao (Apache-2.0) at **All results**: 943 of its 951 results, all but its 8 private ones (counted at commit `a4fb6989` on 9 December 2026).</sub>

**Decision.** The hierarchy is drawn as nested boxes. They start closed and open in place. An arrow between two closed boxes carries the number of links it stands for. Results can also be hidden by importance; a chain through a hidden result is still drawn.

**Alternatives.** One graph per chapter, as some large blueprints do: the links between chapters are lost. Zooming and panning alone: the names cannot be read when the whole is in view.

**Cost.** With boxes closed you see that two chapters are related, but not through which results. Folding can also make two chapters need each other although [no result is in a cycle](algorithms.md#4-folding).

## 5. Keep drawings stable

You learn where things are on a map. A drawing that rearranges itself after each click destroys that memory.

**Decision.** Each box is laid out on its own, so opening one never changes the inside of another. The layout starts from reading order, the order in which the outline presents the results, with a box's boxes before its results. Nothing is random: the same project gives the same picture in the same browser.

**Alternatives.** One layout for everything at once, as ELK and Graphviz can do, allows lines between results in different open boxes.

**Cost.** Links between two open boxes are drawn as one line between the boxes; select a result to see its own. Opening a box can push its neighbours aside.

## 6. Treat project files as untrusted

A project can come from anyone, and its text ends up in a web page. Without care, a statement could contain a script.

**Decision.**

- Nothing from a project is run, by the page or by the tools. The one exception is the making of the demo site, which is not in the downloads. It compiles two public projects, each at a pinned commit and in a job of its own; only the files of Lean's build and the compiled blueprint come out of that job, and they are checked. Nothing from a project runs in the job that publishes.

  All of a project's text is escaped before it is shown. Links go only to web and mail addresses.

- A [content security policy](../index.html) allows the page to run only LeanBrowse's own scripts, so anything that slips through stays dead.

- The Python tools follow a symbolic link only to a file of the project that they read anyway, so a file called `Notes.lean` cannot point to a private file elsewhere. Neither they nor the page enter `.git`, which can hold a login, or `.lake`, but for the parts that they read there, the build and the compiled blueprint, whatever `skipFolders` says.

  A path in the settings must name a `.tex` or `.json` file with no part that starts with a dot. The tools stop past [fixed limits](fixed-choices.md#limits) on how much they read from one project. Where library names link to can be set only in the LeanBrowse folder, not in a project.

- The local server listens on this computer only, wants a secret token for the project's files, and refuses requests from other sites. Of LeanBrowse's own files it serves no HTML page but `index.html`, and `docs.html` where one lies beside it, as in a release's download; it never serves the cached copies in `data/`.

  It closes a connection that sends nothing after 30 seconds, and answers a project that has grown past the tools' limits with the limit. The page takes the token out of the address as soon as it has it, so it is not in the browser's history or in a copied link.

  The server writes only with `--allow-edit`, and only `.lean` files outside `.lake`. It writes to a file only if that is still an ordinary file and has not changed since the page read it, other than by text added at its end. If writing fails halfway, its answer says which files were written.

- The checks open a hostile project, with scripts in every field, and search every view for anything that came through.

**Alternatives.** Trusting the project, as a build does. *Building* a stranger's project can do anything to your computer; opening it in LeanBrowse cannot.

**Cost.** Some harmless input is refused, such as a `latexEnv` with a space in it. Everyone who adds a view must [add it to the hostile project](../CONTRIBUTING.md#security).

## 7. Say what the picture cannot show

A wrong picture is worse than none, because it looks just as convincing.

**Decision.** LeanBrowse refuses a project without `@[blueprint]` tags, one in which no file imports `Architect`, and one that uses another tool, Verso Blueprint, whose tag looks the same and means something else. Where it draws, it says how far to trust the drawing. Guesses are marked, an outdated build is reported, and the details panel lists every link, including those that the map leaves out.

**Alternatives.** Drawing every declaration of any Lean project, which LeanBrowse did at first. Other tools do that, and for a blueprint it buries the results that matter.

**Cost.** Many Lean projects cannot be opened, among them blueprints in the original style, with the statements in LaTeX files. And the list of [limitations](limitations.md) is long.

