# Limitations and troubleshooting

> [!WARNING]
> **The map is not evidence that anything is proved.** LeanBrowse reads text. A theorem whose code is nonsense is drawn like any other. Only `lake build` without `sorry` warnings tells you that a proof is correct.

- [What you will not notice on the map](#what-you-will-not-notice-on-the-map)
- [Arrows that are missing or wrong](#arrows-that-are-missing-or-wrong)
- [What is not drawn](#what-is-not-drawn)
- [How text is shown](#how-text-is-shown)
- [Troubleshooting](#troubleshooting)

## What you will not notice on the map

| Limitation | What to do |
| --- | --- |
| The words of a statement are never compared with the Lean statement. They can claim more than is proved. | Compare the two in the details panel. |
| Without an up-to-date compiled blueprint, [*not finished*](user-guide.md#progress) is read from the text. It misses a `sorry` that the code reaches without naming it, for example through an instance. | Run `lake build :blueprint`, or read Lean's warnings. |
| *Not finished* does not tell the statement from the proof. | Read the Lean source. |
| *Not finished* is read from the words of the code, and the compiled blueprint does not overrule it: a variable named `admit`, or a `sorry` that Lean never reaches, as in `first \| trivial \| sorry`, makes a result not finished. | Rename the variable; take out the `sorry`. |
| When declarations share a label and the first of them has no proof part, such as a definition without a `proof` field, [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) leaves out the proof part of the others, such as a theorem's: in the compiled blueprint that it writes, and so on a blueprint site made from it. LeanBrowse shows their proof idea. | Give each its own label. |
| Result numbers are LeanBrowse's own count and can differ from those on a blueprint site. | Use labels or names when you refer to a result. |
| Library names link to the documentation of the newest Mathlib. If your project uses an older one, a page can differ or be missing; the name and module in the tooltip come from your build and are right. | Set [`docs.base`](reference.md#settings) to the address of the documentation of your version, made with doc-gen4. It goes in `leanbrowse.config.js` in the LeanBrowse folder: a project's `leanbrowse.json` cannot set it. |

## Arrows that are missing or wrong

| What happens | Why | What to do |
| --- | --- | --- |
| An instance has no arrow to the theorem that relies on it. | Lean finds instances by itself, so the code does not name them. | Run `lake build :blueprint`. Or add `\cref` to the proof idea, or use `proofUses`: the arrow is then dotted. `proofUses` also changes Lean's own graph: [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) copies it into the compiled blueprint. |
| A lemma that only `simp` uses has no arrow. | The same. | The same. |
| An arrow comes from an unrelated definition. | A variable inside a proof has its name, for example after `intro shift`. | Rename the variable. |
| Without a build, `(f x).price` gives no arrow. | The text does not show the type of `f x`. | Run `lake build :blueprint` and open the folder again. |
| A citation of a later result gives no arrow. | "Used in Theorem 5" is not a dependency. | Nothing: this is intended. |
| An arrow says *not in Lean's own graph*. | The code names the other result, but the compiled proof does not use it, for example because a local variable has the same name. | Read the code. The arrow stays. |

[How well it works](algorithms.md#how-well-it-works) has measurements.

## What is not drawn

- **Untagged declarations.** Arrows that run through them are drawn.
- **Statements written only in LaTeX**, as in a blueprint partly converted from the original style. They appear in Read as text, with their formulas typeset and commands such as `\begin{theorem}` as written, and the start panel counts them.
- **Results tagged through `to_additive`**, and `alias`.
- **Text before the first heading** of the outline.
- **A section whose `\inputleanmodule` has a typing mistake.** Without a message, it disappears from the map, and from Contents and Read unless it has prose. Its results turn up in **Not placed in the blueprint**.

The list of [LeanArchitect features](reference.md#leanarchitect-features) says how far each is read.

## How text is shown

- Your own macros, from `\newcommand`, `\def`, `\DeclareMathOperator` and the like, are used, but not one with an optional argument, one that uses itself, or one that grows to more than 2,000 characters. A formula that would grow to more than 20 times its length (and 200 characters), or to more than 20,000 characters, or that defines macros of its own, is shown as source: a few kilobytes of macros could otherwise stand for megabytes.
- A command that KaTeX does not know appears as red source text, and so does an `alignat` or `alignedat` with more than 100 pairs of columns. On the seven public projects, 8 of 2,318 results still show some LaTeX source, where the source itself has a slip, such as maths outside `$` (7 December 2026).
- A tikz-cd diagram is not drawn: a note stands in its place. `verbatim` text is shown as code, and a footnote in brackets.
- Markdown in a docstring is not formatted.

## Troubleshooting

### Opening a project

| What you see | What to do |
| --- | --- |
| "… was not opened: none of its Lean files imports Architect" | Choose the project's top folder. If that was it, [add LeanArchitect](getting-started.md#3-prepare-a-project). If your project gets LeanArchitect only through another package, add `import Architect` to one of your files. |
| "… was not opened: it uses Verso Blueprint" | Such projects cannot be opened. Their `@[blueprint]` tag looks the same, but is not [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect)'s. |
| "… was not opened: no `@[blueprint]` tags" | [Tag a declaration](getting-started.md#step-2-tag-your-declarations). |
| Folders and files in place of your chapters | The outline was not found. It belongs in `blueprint/src/content.tex`, or where [`paths.content`](reference.md#settings) says. |
| "… was not opened: LeanBrowse looks at no more than …", "… enters no folder more than …", "… reads no file larger than …" or "… reads no more than …" | The folder is past one of the limits on what LeanBrowse reads from a project ([Fixed choices](fixed-choices.md#limits)), which `tools/cache.py` and `tools/serve.py` keep too. Check that you chose the project's top folder. Name folders that hold no Lean or blueprint files in `skipFolders` in its `leanbrowse.json`; your list replaces the default, so keep the default names in it too. |
| "The cached copy “…” cannot be read. Run tools/cache.py on that project again." | Its file in `data/` was not written by `tools/cache.py`, or is damaged. Make the copy again with `tools/cache.py`. |
| Opening a folder takes long | Chrome, Edge and Firefox list every file of a built project before they hand the files to the page, also all of Mathlib in `.lake`. In Chromium that took 21 seconds for cliquefree and 26 for formal-mathfin, against 0.1 and 1.8 seconds for their fresh clones ([measured](algorithms.md#how-long-a-project-takes-to-open)). Meanwhile the page says that it is waiting for the browser. [`tools/serve.py`](user-guide.md#see-your-changes) is faster, and so is a cached copy: they read only the files that LeanBrowse needs. Safari leaves out the whole `.lake` folder: it is quick, but reads neither the build nor the compiled blueprint ([below](#messages-about-the-build)). |
| The browser asks to "upload" the files | That is the browser's usual word for handing files to a page. Nothing leaves your computer: LeanBrowse reads the files in the tab and sends none of them anywhere. |
| `Failed to load … data/index.js` in the browser's console | Nothing: you have no cached copies yet. |

### Messages about the build

| What you see | What to do |
| --- | --- |
| "Arrows from the source text, not from the compiled blueprint" | The project has no up-to-date blueprint compiled by LeanArchitect, so its arrows, or some of them, are read from the text, and from the build if there is one: some can be missing. Run `lake build :blueprint` in the folder that holds the project's lakefile, which the warning names if it is a subfolder, then open the folder again; in Safari, see the next row. On the demo site, only cliquefree and infinity-cosmos are compiled. |
| "Safari does not hand over the `.lake` folder" | Safari leaves out every file and folder whose name starts with a dot, so the page cannot read the build or the compiled blueprint in `.lake`, even when there is one: the arrows are read from the text even if the project is built. In Safari the warning about arrows from the text says so in place of how to draw Lean's own graph, and so do **About the links** and the note on library names. Open the project with [`tools/serve.py`](user-guide.md#see-your-changes), or in Chrome, Edge or Firefox. |
| "The blueprint that LeanArchitect compiled is out of date, and not used" | Some Lean files have changed since it was compiled. It is not used for them, nor for the files that import them: [how fresh it must be](algorithms.md#which-source-decides). Run `lake build :blueprint`, then open the folder again. |
| "… some Lean files are newer." | Lake left no fingerprints, as an older Lake does, so the files' dates decide: [how fresh it must be](algorithms.md#which-source-decides). Delete the folder `.lake/build/blueprint`, run `lake build :blueprint`, then open the folder again. |
| "Library names … are not identified" | Run `lake build :blueprint`, then open the folder again. |
| "… file has changed since the last build", or "… files have changed …" | Run `lake build :blueprint`, then open the folder again. |

### On the map

| What you see | What to do |
| --- | --- |
| My last change is missing | Open the folder again, or make the cached copy again; with `tools/serve.py`, reload. |
| A result is missing | Choose **All results** or **+ Supporting**. If it still is, check that it has a tag. If another declaration has the same label, the two are one result. |
| An arrow is missing | Look under **Needs** in the details panel. If it is there, the other result is hidden at this [level of detail](reference.md#levels), or both are in one closed box, or **Simplify links** hides it because a chain of other links implies it. If not, see [above](#arrows-that-are-missing-or-wrong). |
| A chapter **Not placed in the blueprint** | Add `\inputleanmodule` or `\inputleannode` for its results to the outline. |
| A display hint does nothing | Press the house button at the top right: the start panel lists hints it did not understand. A hint must be a Lean comment, `-- leanbrowse: …`, before a tagged declaration, a `section`, a `namespace` or a `mutual` block. |
| A side panel is gone | Press `[` or `]`. |
| "Too many long lines to route: they are drawn straight." | The lines that pass layers in the drawing need more points than LeanBrowse lays out ([Fixed choices](fixed-choices.md#limits)), far more than any public project. Its long lines are drawn straight, and can cross boxes. Open one smaller box at a time, or use Focus with fewer steps. |
| **+ Supporting** switched itself on | You selected a private result or a supporting detail, which had to be shown. |
| A reference is grey | No result has that label. Check the spelling. |
| *Not finished*, but its proof has no `sorry` | An untagged declaration that it uses has one: the details panel names it. Or the compiled blueprint says so. |

### How the page looks

| What you see | What to do |
| --- | --- |
| The page has no colours | The browser is too old: it must be Chrome or Edge 123, Firefox 121, Safari 17.5 or later. |
| Formulas look rough in Safari | [Serve the folder](getting-started.md#1-open-the-example). For a project of your own, [`tools/serve.py`](user-guide.md#see-your-changes) serves the page too, and hands over the build and the compiled blueprint. |

### Lean

| What you see | What to do |
| --- | --- |
| `unexpected identifier; expected prio` at a tag, or another error there | Add [`import Architect`](getting-started.md#step-2-tag-your-declarations). |
| `unknown module prefix 'Architect'` | [Install LeanArchitect](getting-started.md#step-1-add-leanarchitect). |
| `info: updating toolchain to …` | The version of LeanArchitect does not match your Lean. Set `rev` to your Lean version and restore `lean-toolchain`. |
| `… no configuration file with a supported extension: …` | Lake found no `lakefile.lean` or `lakefile.toml` in the folder where it ran. Run it in the folder that holds one. In some projects that is a subfolder, such as `lean/`. Where the page says to run `lake build :blueprint`, it names that folder. |

### The Python tools

| What you see | What to do |
| --- | --- |
| `… no .lean file in it imports Architect` | Give the project's top folder. |
| `Stopped reading …: … (… in tools/cache.py).` | The project is past one of the limits on how much the tools read from one project, and the message names it: [Fixed choices](fixed-choices.md#limits) lists them, far above what the public projects need. If it holds too many files and folders, name the folders that hold no Lean or blueprint files in `skipFolders` in its `leanbrowse.json`; your list replaces the default, so keep the default names in it too. |
| `Could not read leanbrowse.config.js: …` | That file may hold [only plain values](reference.md#settings). |
| `Ignored setting: …` | Correct the setting. The copy was made without it. |
| `Address already in use` | Another program uses the port. Add `--port 0`. |

If nothing here helps, run LeanBrowse's own [checks](../CONTRIBUTING.md#run-the-checks). When you report a problem, include the tag and the first lines of the declaration that misbehaves, your browser, and what the start panel (the house button at the top right) says.
