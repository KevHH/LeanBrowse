# Reference

[Tag fields](#tag-fields) · [Declarations](#declarations) · [Kinds](#kinds) · [Marks](#marks) · [Levels](#levels) · [Outline](#outline) · [Display hints](#display-hints) · [Settings](#settings) · [Keys](#keys) · [Addresses](#addresses) · [Files that are read](#files-that-are-read) · [Commands](#commands) · [LeanArchitect features](#leanarchitect-features)

## Tag fields

`@[blueprint "label" (field := value) …]` stands before a declaration. Every part is optional.

| Field | What LeanBrowse does with it |
| --- | --- |
| `"label"`, `(latexLabel := "…")` | The name for `\cref` and in addresses. Without one, the full Lean name; for a private declaration `_private.<Module>.0.<name>`, and for an instance with no name `<Module>.instance@L<line>`. |
| `(statement := /-- … -/)` | The statement, with LaTeX. Without one, the docstring is shown as plain text. |
| `(proof := /-- … -/)` | The proof idea. Without one, the `/-- … -/` comments before tactics in the proof. |
| `(title := /-- … -/)` | The name on the map. It does not make the result a main result. |
| `(latexEnv := "lemma")` | The [kind](#kinds) of result. |
| `(uses := [a, "label"])` | Adds arrows for the statement. Use a Lean name, or a label in quotes. |
| `(proofUses := [a, "label"])` | The same for the proof. |
| `(hasProof := true)` | Without a proof part, `proofUses` is ignored. |
| `(notReady := …)`, `(discussion := …)` | Nothing. |

`attribute [blueprint …] name` tags a declaration afterwards, also one of a library.

## Declarations

A declaration can be a result if it starts with one of these words, indented or not, perhaps after its attributes `@[…]` and words such as `private` or `noncomputable`:

`theorem` `lemma` `def` `abbrev` `structure` `class` `instance` `inductive` `opaque` `axiom` `irreducible_def`

Declarations with the same label are one result, as in [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect). The first one gives the statement, proof and title; where it leaves one out, the next one that has it does. LeanArchitect differs in one case: if the first has no proof part, such as a definition without a `proof` field, it writes no proof part at all ([limitations](limitations.md#what-you-will-not-notice-on-the-map)).

## Kinds

The kind comes from `latexEnv`. Without it, the Lean keyword decides.

| Letter | Kind | Keyword |
| --- | --- | --- |
| T | theorem | `theorem` |
| P | proposition | |
| C | corollary | |
| L | lemma, sublemma | `lemma` |
| D | definition | `def`, `abbrev`, `opaque`, `irreducible_def` |
| S | structure | `structure`, `class`, `inductive` |
| I | instance | `instance` |
| X | axiom, whatever `latexEnv` says | `axiom` |
| R | remark | |
| A | assumption | |
| E | from a library, whatever `latexEnv` says | a tagged library declaration |
| • | any other `latexEnv` | |

## Marks

Besides its kind, a result can carry a mark. Its [progress](user-guide.md#progress) is explained in the user guide.

| Mark | Meaning |
| --- | --- |
| amber ring; *blocked* or *ready to prove* | It is [not finished](user-guide.md#progress). |
| *recursive*, grey ↻ | It uses itself. |
| *partial* or *unsafe*, red ↻ | Lean does not check that it terminates, or does not check it at all. |
| *private* | It is declared `private`: usable only inside its own file. |

## Levels

Each result is at one of three levels. The buttons in the top bar choose how many are drawn.

| Level | A result is here if … |
| --- | --- |
| supporting | it is `private`, or has the hint `supporting`, or is listed in the settings |
| main | it is not supporting, and it is a theorem, proposition or corollary without the hint `main = no`, or it has the hint `main = yes` |
| ordinary | all others |

## Outline

`blueprint/src/content.tex` gives the chapters and says where results go.

| Command | Effect |
| --- | --- |
| `\chapter` `\section` `\subsection` `\subsubsection` | A box, numbered as in LaTeX, except that empty headings are skipped: [numbers](fixed-choices.md#progress-and-counts). `\label` right after it lets `\ref` link to it. |
| `\inputleanmodule{My.Module}` | Puts all results of `My/Module.lean` here. |
| `\inputleannode{label}` | Puts one result here. |
| `\input` `\include` | Followed, at most 10 files deep, to `.tex` files in the folder of the outline or `web.tex`, or below it; if that folder is the project's top folder, only to the `.tex` files right in it: [what is read](fixed-choices.md#what-is-read). A missing file is skipped. |
| `\newcommand`, `\renewcommand`, `\providecommand`, `\def`, `\gdef`, `\let`, `\DeclareMathOperator` | Used in formulas, also in titles. Here and in `web.tex`. Some are skipped: [how text is shown](limitations.md#how-text-is-shown) says which. |
| `\cite{key}` | Shown as [key]. |
| Ordinary text, `\paragraph` | Shown in Read. |

- A result has one place: the first that names it.
- If a heading has two or more Lean files, or one file beside a deeper heading or an `\inputleannode` result, each file gets a box of its own. Its name is the first `# Heading` in the file's `/-! … -/` comment, or the file name.
- Text in `blueprint_comment /-- … -/` in a Lean file appears in Read among that file's results, if the outline places the file with `\inputleanmodule`. Results that the outline does not place, and a project without an outline, are shown without it.
- Results are counted together, whatever their kind. The line `\newtheorem{theorem}{Theorem}[section]` in `web.tex` starts the count again in each section, and in each heading above it, as LaTeX does; another level works the same way. Unless the count runs straight through, the outermost headings start it again too.

  `\newtheorem{theorem}{Theorem}` without a level counts straight through the whole blueprint, **Not placed in the blueprint** included. Without such a line, the count starts again in each chapter.

- From `web.tex` LeanBrowse also takes `\title`, `\author` and `\github`. With `\github{https://…}`, file names link to the repository.

## Display hints

A hint is a Lean comment before a declaration, or before a `section`, `namespace` or `mutual` block for everything inside it. Separate several with commas. A name that contains a comma goes in braces.

| Hint | Effect |
| --- | --- |
| `cluster = Helper lemmas` | Draws the result in a box of that name, with a dashed frame, inside its chapter or section. |
| `size = large` | Draws it in another size: `small`, `normal`, `large` or `huge`. |
| `supporting = a routine bound` | Makes it a supporting detail. The text is shown as the reason. |
| `main = yes`, `main = no` | Makes it a main result, or not, whatever its kind. A private result or a supporting detail is never main. |

```lean
-- leanbrowse: cluster = {Bounds, upper}, size = small
```

Hints change how results are drawn. Numbers and arrows stay the same.

## Settings

Each setting is taken from the first of these places that has it:

1. what you clicked in the page (kept in that browser);
2. `leanbrowse.json` in the project's top folder, for that project;
3. `leanbrowse.config.js` in the LeanBrowse folder, for every project;
4. the built-in default.

`leanbrowse.json` holds only what differs:

```json
{
  "paths": { "content": "notes/outline.tex" },
  "view": { "start": "read", "colorBy": "kind" }
}
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `paths.content` | `blueprint/src/content.tex` | The outline. `""` if there is none. Without it, `web.tex` is the outline if its document has chapters, sections, `\inputleanmodule` or `\inputleannode` lines. |
| `paths.web` | `blueprint/src/web.tex` | Title, author, repository, numbering. |
| `paths.supporting` | `""` | A JSON file of supporting details: `{ "collapsed": { "label": "reason" } }`. |
| `supporting` | `[]` | Labels of supporting details. |
| `skipFolders` | see below | Names of folders that are never opened. |
| `docs.base` | the Mathlib docs site | Where library names link to, and where the online list of names comes from: an `https://` address. Only in `leanbrowse.config.js`. |
| `docs.hosted` | `Mathlib`, `Lean`, `Std`, … | The libraries which that site has pages for. Only in `leanbrowse.config.js`. |
| `view.start` | `map` | `map`, `focus` or `read`. |
| `view.detail` | `all` | `main`, `all` or `supporting`: the [level of detail](#levels). |
| `view.simplifyLinks` | `false` | Start with **Simplify links** on: links that a chain of other links implies are hidden. |
| `view.colorBy` | `chapter` | `chapter`, `section`, `kind` or `progress`. |
| `view.palette` | `classic` | `classic`, `vivid`, `distinct` or `grey`. |
| `view.theme` | `auto` | `auto`, `light` or `dark`. |
| `view.contentsPanel` | `true` | Show Contents on a wide window. |
| `view.detailsPanel` | `true` | Show the details on a wide window. |

- The default of `skipFolders` is `.lake`, `.git`, `node_modules`, `site`, `tmp`, `.venv`, `__pycache__`. Your list replaces it. `.git` and `.lake` are never opened, whatever the list says; the parts of `.lake` that are read, the build and the compiled blueprint, are read apart (see [files that are read](#files-that-are-read)).
- `paths.content` and `paths.web` must be `""` or a `.tex` file in the project, and `paths.supporting` `""` or a `.json` file. No part of the path may be empty or start with a dot, and it may not hold a `\`.
- The `docs` settings can be set only in `leanbrowse.config.js`, in the LeanBrowse folder. In a project's `leanbrowse.json` they are ignored and listed on the start panel: a project's files can come from anyone.
- A change to `leanbrowse.config.js` applies when you reload the page. A change to a project's `leanbrowse.json` applies when you open the folder again, make the cached copy again, or reload the page that `tools/serve.py` serves. A cached copy also keeps the files that `paths` and `skipFolders` chose when it was made: after a change to them, make it again.
- A setting with a mistake is ignored and listed on the start panel.
- Rules and limits that no setting changes are listed in [Fixed choices](fixed-choices.md). Among them, the page and the Python tools stop reading a folder that holds too many files and folders, goes too deep or is too large, and say which limit it passed.
- `leanbrowse.config.js` may hold only plain values: text in quotes, numbers, `true`, `false`, `null`, lists, `{ … }` groups and comments. The Python tools read it without running it.

## Keys

| Key | Action |
| --- | --- |
| `/`, `Ctrl K`, `⌘ K` | search |
| `1` `2` `3` | Map, Focus, Read |
| `f` | the selected result in Focus |
| `[` `]` | hide or show Contents, the details |
| `Esc` | select nothing |
| `Tab`, then `Enter` | go to a box on the map, and open or close it |

## Addresses

For a cached copy or a project that `tools/serve.py` serves, the address bar holds a link to what you see: `#project/view/label`, for example `#my-project/focus/thm:main`. The page writes a character such as `:` as `%3A` there; typed as it is, it works too. It says nothing about which boxes are open.

A folder opened with **Open a folder…** has no link, and the page forgets it when you reload. To work on a project, serve it with `tools/serve.py`.

## Files that are read

| File | Used for |
| --- | --- |
| `**/*.lean` | Everything about the results. Files in a top-level `scripts/` folder give no declarations, but an `import Architect` in them still counts. |
| `leanbrowse.json` | Settings. |
| `blueprint/src/content.tex`, `web.tex` | The outline and the title page. Every `.tex` file in their folders, or below them, is read, so that `\input` can reach it. If such a folder is the project's top folder, only the `.tex` files right in it are: [what is read](fixed-choices.md#what-is-read). |
| the file that `paths.supporting` names | Supporting details. Optional. |
| `lakefile.toml`, `lakefile.lean` | Where the Lean code starts. It may be in a subfolder such as `lean/`. |
| `lake-manifest.json` | Which Mathlib the project uses, for the notes about library names: a git tag as it is (`v4.35.0`), a commit by its first 7 characters, a branch with its commit (`master at 527b85a`). |
| `.lake/build/lib/lean/**/*.ilean` | Written when the project is compiled, by `lake build :blueprint` or `lake build`: which declaration each name in the code means. Optional. Only the records whose place in the text still spells the name are used, and notation such as `ℝ` too while the Lean file has not changed since. |
| `.lake/build/lib/lean/**/*.trace`, `.lake/build/blueprint/module/**/*.tex.trace` | Written by Lake: a fingerprint of the text of each Lean file it compiled, and of the build that each module's compiled blueprint was written from. They tell whether the other build files are up to date. Only the fingerprints are kept. Optional. |
| `.lake/build/blueprint/module/**/*.artifacts/*.tex` | Written by `lake build :blueprint`, after it has compiled the project: what each result uses, and `\leanok`. Optional. Used for each module where it is up to date: [how fresh it must be](algorithms.md#which-source-decides). |

The Lean files always come first; the build and the compiled blueprint add to them. [Which source decides](algorithms.md#which-source-decides) says what each one settles, and how fresh each must be.

Downloaded packages are never opened. The Python tools follow a symbolic link only to a file of the project that they read anyway. With `--linked-build` they also read a `.lake` folder that is a link, as in some git worktrees; use it only for projects you trust.

## Commands

All need Python 3.9 or newer and nothing else. Run them in the LeanBrowse folder. `--help` prints the options. A project past one of their limits on how many files and folders it holds, how deep and how large, is not read, and a message names the limit: [Fixed choices](fixed-choices.md#limits) lists them.

| Command | Effect |
| --- | --- |
| `python3 tools/cache.py FOLDER` | Saves a cached copy of a project in `data/`. |
| `python3 tools/serve.py FOLDER` | Serves a project to the page on this computer. |
| `python3 tools/website.py OUT FOLDER…` | Writes a website to the new folder `OUT`: the page, and a cached copy of each project. |

| Option | Effect |
| --- | --- |
| `cache.py --id NAME` | The name of the copy: letters a to z, digits, `-` and `_`, as it goes into the page's addresses. By default it is made from the folder's name. |
| `cache.py --out FOLDER` | Where to write it. The page's menu lists the copies in `data/`, and LeanBrowse's example in `examples/cached/`. |
| `cache.py --linked-build`, `serve.py --linked-build` | Also read a `.lake` folder that is a symbolic link, as in some git worktrees. Only for projects you trust. |
| `serve.py --allow-edit` | Lets the page write to the project's `.lean` files. |
| `serve.py --port N` | The port, 8000 by default. `0` picks a free one. |
| `serve.py --no-browser` | Prints the address and does not open it. |

## LeanArchitect features

[LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) runs inside Lean; LeanBrowse reads the same tags as text. This is what it makes of each feature.

| Feature | In LeanBrowse |
| --- | --- |
| Label, statement, proof, title, `latexEnv`, `uses`, `proofUses` | Read as LeanArchitect reads them. |
| `uses := [-a]`, which hides a dependency | The arrow stays. [Nothing an author writes hides an arrow](design.md#3-show-the-evidence-for-every-arrow). |
| `attribute [blueprint …] a b` | Read. A constructor, or a name made by another command, is taken for a library declaration. |
| `blueprint_comment`, `\inputleannode`, `\inputleanmodule` | Read. |
| `@[blueprint? …]` | Read as `@[blueprint …]`. |
| `blueprint_using`, `sorry_using` | The names in them give arrows. `sorry_using` leaves the result not finished. |
| `@[to_additive (attr := blueprint …)]`, `alias` | Not drawn. |
| Dependencies and `\leanok` worked out from the compiled proof | Read from `lake build :blueprint`, for each module where it is up to date. Without it, the arrows come from the text, and from the build if there is one: see [Algorithms](algorithms.md). |
| Statements written only in LaTeX | Not drawn. Read shows them as text, with their formulas typeset and commands such as `\begin{theorem}` as written, and the start panel counts them. |
| Progress colours | LeanBrowse's own five, in **Settings**. |
| `notReady`, `discussion` | Not shown. |
