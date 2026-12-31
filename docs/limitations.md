# Limitations and troubleshooting

> [!WARNING]
> **The map is not evidence that anything is proved.** LeanBrowse reads text, so a theorem whose code is wrong is drawn like any other. Only `lake build` without `sorry` warnings tells you that a proof is correct.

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
| *Not finished* is read from the words of the code, and the compiled blueprint does not overrule it. A variable named `admit`, or a `sorry` that Lean never reaches, as in `first \| trivial \| sorry`, makes a result not finished. | Rename the variable, or take out the `sorry`. |
| When declarations share a label and the first of them has no proof part, such as a definition without a `proof` field, [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) leaves out the proof part of the others, such as a theorem's. They are missing in the compiled blueprint that it writes, and so on a blueprint site made from it. LeanBrowse shows their proof idea. | Give each its own label. |
| Result numbers are LeanBrowse's own count and can differ from those on a blueprint site. | Use labels or names when you refer to a result. |
| Library names link to the documentation of the newest Mathlib. If your project uses an older one, a page can differ or be missing. The name and module on its card come from your build and are right. | Set [`docs.base`](reference.md#settings) to the address of the documentation of your version, made with doc-gen4. It goes in `leanbrowse.config.js` in the LeanBrowse folder, because a project's `leanbrowse.json` cannot set it. |

## Arrows that are missing or wrong

| What happens | Why | What to do |
| --- | --- | --- |
| An instance has no arrow to the theorem that relies on it. | Lean finds instances by itself, so the code does not name them. | Run `lake build :blueprint`. Or add `\cref` to the proof idea, or use `proofUses`. The arrow is then dotted. `proofUses` also changes Lean's own graph, because [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) copies it into the compiled blueprint. |
| A lemma that only `simp` uses has no arrow. | The same. | The same. |
| An arrow comes from an unrelated definition. | A variable inside a proof has its name, for example after `intro shift`. | Rename the variable. |
| An arrow leads to `Foo.bar` where the code means another `bar`. | `open Foo (a b)` and `open Foo hiding bar` are read as `open Foo`. | Write the name in full. |
| No arrow leads to `Foo.bar` where the code calls it by a name from `open Foo renaming bar → c`, or by `bar` after `export Foo (bar)`. | These two are not read. | Run `lake build :blueprint`, or write the name in full. |
| An arrow, or the Lean code shown, is that of `a.b` where the code means `«a.b»`. | Lean tells the two apart. LeanBrowse leaves out the guillemets. | Rename one of them. |
| No arrow leads to a result that only a `variable` line names. | LeanBrowse looks for names in the text of the declaration itself. | Run `lake build :blueprint`, or add `\cref` to the proof idea. |
| No arrow leads to or through an instance without a name where the code calls it by the name that Lean gives it, such as `instInhabitedFoo`. **To check** does not list it either, if it has no tag. | The text does not show that name. | Give the instance a name. |
| Without a build, `(f x).price` gives no arrow. | The text does not show the type of `f x`. | Run `lake build :blueprint` and open the folder again. |
| A citation of a later result gives no arrow. | "Used in Theorem 5" is not a dependency. | Nothing: this is intended. |
| Links between the files of a library are missing, and the start panel names its `srcDir`. | LeanBrowse names a file by its path from the lakefile. With `srcDir = "src"`, Lean calls `src/A/B.lean` `A.B`, and LeanBrowse `src.A.B`. The build and the compiled blueprint of such a library are not used either. If `A/B.lean` also stands beside the lakefile, arrows and code can be taken from that file. | Move what is in that folder beside the lakefile, and take out the `srcDir` line. |
| An arrow says *not in Lean's own graph*. | The code names the other result, but the compiled proof does not use it, for example because a local variable has the same name. If the other one is unfinished, this result can be marked as unfinished too, and **To check** then lists it. | Read the code. The arrow and the mark stay. |

[How well it works](algorithms.md#how-well-it-works) has measurements.

## What is not drawn

- **Untagged declarations.** Arrows that run through them are drawn, and [To check](user-guide.md#to-check) lists the definitions, the axioms and what is unfinished among them.
- **Statements written only in LaTeX**, as in a blueprint partly converted from the original style. They appear in Read as text, with their formulas typeset and commands such as `\begin{theorem}` as written, and the start panel counts them.
- **Results tagged through `to_additive`**, and `alias`.
- **Text before the first heading** of the outline.
- **A section whose `\inputleanmodule` has a typing mistake.** Without a message, it disappears from the map, and from Contents and Read unless it has prose. Its results turn up in **Not placed in the blueprint**.

The list of [LeanArchitect features](reference.md#leanarchitect-features) says how far each is read.

## How text is shown

- Your own macros, from `\newcommand`, `\def`, `\DeclareMathOperator` and the like, are used, but not one with an optional argument, one that uses itself, or one that grows to more than 2,000 characters. A formula that would grow to more than 20 times its length (and 200 characters), or to more than 20,000 characters, or that defines macros of its own, is shown as source, because a few kilobytes of macros could otherwise expand to megabytes.
- A command that KaTeX does not know appears as red source text, and so does an `alignat` or `alignedat` with more than 100 pairs of columns. On the seven public projects, 8 of 2,318 results still show some LaTeX source, where the source itself has a slip, such as maths outside `$` (7 December 2026).
- A tikz-cd diagram is not drawn, and a note stands in its place. `verbatim` text is shown as code, and a footnote in brackets.
- Markdown in a docstring is not formatted.

## Troubleshooting

### Opening a project

| What you see | What to do |
| --- | --- |
| "… was not opened: none of its Lean files imports Architect" | Choose the project's top folder. If that was it, [add LeanArchitect](getting-started.md#3-prepare-a-project). If your project gets LeanArchitect only through another package, add `import Architect` to one of your files. |
| "… was not opened: it uses Verso Blueprint" | Such projects cannot be opened. Their `@[blueprint]` tag looks the same, but is not [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect)'s. |
| "… was not opened: no `@[blueprint]` tags" | [Tag a declaration](getting-started.md#step-2-tag-your-declarations). |
| Folders and files in place of your chapters | The outline was not found. It belongs in `blueprint/src/content.tex`, or where [`paths.content`](reference.md#settings) says. |
| "… was not opened: LeanBrowse looks at no more than …", "… enters no folder more than …", "… reads no file larger than …" or "… reads no more than …" (Lean files, or MB) | The folder is past one of the limits on what LeanBrowse reads from a project ([Fixed choices](fixed-choices.md#limits)), which `tools/cache.py` and `tools/serve.py` keep too. Check that you chose the project's top folder. Name folders that hold no Lean or blueprint files in `skipFolders` in its `leanbrowse.json`; your list replaces the default, so keep the default names in it too. |
| "The cached copy “…” cannot be read. Run tools/cache.py on that project again." | Its file in `data/` was not written by `tools/cache.py`, or is damaged. Make the copy again with `tools/cache.py`. |
| "This browser could not keep a copy" | The browser refuses the storage, as in some private windows, or has no room left. The folder is open, and stays in the menu until you reload or close the page. |
| "This browser has no copy of that folder now" or "The copy of that folder could not be read" | [The copy](reference.md#opened-folders) was cleared, here or in another tab, or is damaged. Or the address comes from another browser, or from v0.1.0. Choose **Open a folder…** again. |
| Opening a folder takes long | Chrome, Edge and Firefox list every file of a built project before they hand the files to the page, also all of Mathlib in `.lake`. In Chromium that took 21 seconds for cliquefree and 26 for formal-mathfin, against 0.1 and 1.8 seconds for their fresh clones ([measured](algorithms.md#how-long-a-project-takes-to-open)). Meanwhile the page says that it is waiting for the browser. It lists the folders that LeanBrowse skips as well, such as copies of the project in `tmp/`, each with a `.lake` of its own. [`tools/serve.py`](user-guide.md#see-your-changes) is faster, and so is a cached copy, because they do not enter those folders, and read only the files that LeanBrowse needs. Safari leaves out the whole `.lake` folder, so it is quick, but reads neither the build nor the compiled blueprint ([below](#messages-about-the-build)). |
| A file or folder that is a symbolic link is missing | The browser leaves symbolic links out of what it hands to the page: Chromium, Firefox and Safari's engine did so for every kind of link we tried (24 December 2026). Where a link leads to another folder of the project, Chromium may leave out that folder too. [`tools/serve.py`](user-guide.md#see-your-changes) and `tools/cache.py` read [some of them](reference.md#files-that-are-read). |
| The browser asks to "upload" the files | That is the browser's usual word for handing files to a page. Nothing leaves your computer. LeanBrowse reads the files in the browser and sends none of them anywhere. The browser keeps [a copy](reference.md#opened-folders). |
| `Failed to load … data/index.js` in the browser's console | Nothing. You have no cached copies yet. |

### Messages about the build

To open a folder again, choose **Open a folder…**. Its entry in the project menu opens [the kept copy](reference.md#opened-folders), which is as the files were before.

| What you see | What to do |
| --- | --- |
| "Arrows from the source text, not from the compiled blueprint" | The project has no up-to-date blueprint compiled by LeanArchitect, so its arrows, or some of them, are read from the text, and from the build if there is one, so some can be missing. Run `lake build :blueprint` in the folder that holds the project's lakefile, which the warning names if it is a subfolder, then open the folder again. In Safari, see the next row. On the demo site, only cliquefree and infinity-cosmos are compiled. |
| "Safari does not hand over the `.lake` folder" | Safari leaves out every file and folder whose name starts with a dot, so the page cannot read the build or the compiled blueprint in `.lake`, even when there is one. The arrows are read from the text even if the project is built. In Safari the warning about arrows from the text explains this instead of how to draw Lean's own graph. **About the links** and the note on library names mention it too. Open the project with [`tools/serve.py`](user-guide.md#see-your-changes), or in Chrome, Edge or Firefox. |
| "The blueprint that LeanArchitect compiled is out of date, and not used" | Some Lean files have changed since it was compiled. It is not used for them, nor for the files that import them: [how fresh it must be](algorithms.md#which-source-decides). Run `lake build :blueprint`, then open the folder again. |
| "The blueprint that LeanArchitect compiled is incomplete, and not used" | The blueprint lists a result whose file is missing or cut short, so its links could be missing too. It is not used for that Lean file. Delete the folder `.lake/build/blueprint`, run `lake build :blueprint`, then open the folder again. |
| "The compiled blueprint has no part for … with results" | The files named were not compiled, so their arrows are read from the text. Lake compiles a file only if its library imports it: import it, run `lake build :blueprint`, then open the folder again. A file that no longer belongs to the project can be deleted, or its folder [skipped](reference.md#settings). |
| "… some Lean files are newer." | Lake left no fingerprints, as an older Lake does, so the files' dates decide: [how fresh it must be](algorithms.md#which-source-decides). Delete the folder `.lake/build/blueprint`, run `lake build :blueprint`, then open the folder again. |
| "LeanBrowse cannot read (.ilean version …)" | The build comes from a Lean that is newer than this LeanBrowse knows. The project is read as if it had no build for those files. Look for a newer LeanBrowse. |
| "… has no label and is not public" | The file starts with `module`, where a declaration is [private](reference.md#private-declarations) unless it says otherwise, so a `\cref` to its plain Lean name finds nothing. Give the tag a label, or mark the declaration `public`. |
| "Library names … are not identified" | Run `lake build :blueprint`, then open the folder again. |
| "… file has changed since the last build", or "… files have changed …" | Run `lake build :blueprint`, then open the folder again. |

### On the map

| What you see | What to do |
| --- | --- |
| My last change is missing | Choose **Open a folder…** again, as its entry in the menu is a copy, or make the cached copy again; with `tools/serve.py`, wait a few seconds, and discard or apply any staged edit. |
| A result is missing | Choose **All results** or **+ Supporting**. If it still is, check that it has a tag. If another declaration has the same label, the two are one result. |
| An arrow is missing | Look under **Needs** in the details panel. If it is there, the other result is hidden at this [level of detail](reference.md#levels), or both are in one closed box, or **Simplify links** hides it because a chain of other links implies it. If not, see [above](#arrows-that-are-missing-or-wrong). |
| A chapter **Not placed in the blueprint** | Add `\inputleanmodule` or `\inputleannode` for its results to the outline. |
| A display hint does nothing | Press the house button at the top right. The start panel lists hints it did not understand. A hint must be a Lean comment, `-- leanbrowse: …`, before a tagged declaration, a `section`, a `namespace` or a `mutual` block. |
| A side panel is gone | Press `[` or `]`. |
| "Too many long lines to route: they are drawn straight." | The lines that pass layers in the drawing need more points than LeanBrowse lays out ([Fixed choices](fixed-choices.md#limits)), far more than any public project. Its long lines are drawn straight, and can cross boxes. Open one smaller box at a time, or use Focus with fewer steps. |
| **+ Supporting** switched itself on | You selected a supporting detail, which had to be shown. |
| A reference is grey | No result has that label. Check the spelling. Or `\cref` names the result by its Lean name while its tag gives it a label: the arrow is drawn, but the reference is not a link. Cite the label. |
| *Not finished*, but its proof has no `sorry` | An untagged declaration that it uses has one, and the details panel names it. Or only the compiled blueprint shows that the result is not finished. |

### How the page looks

| What you see | What to do |
| --- | --- |
| The page has no colours | The browser is too old. It must be Chrome or Edge 123, Firefox 121 or Safari 17.5, or a later version of one of these. |
| Formulas look rough in Safari | [Serve the folder](getting-started.md#1-open-the-example). For a project of your own, [`tools/serve.py`](user-guide.md#see-your-changes) serves the page too, and hands over the build and the compiled blueprint. |

### Lean

| What you see | What to do |
| --- | --- |
| `unexpected identifier; expected prio` at a tag, or another error there | Add [`import Architect`](getting-started.md#step-2-tag-your-declarations). |
| `unknown module prefix 'Architect'` | [Install LeanArchitect](getting-started.md#step-1-add-leanarchitect). |
| `info: updating toolchain to …` | The version of LeanArchitect does not match your Lean. Set `rev` to your Lean version and restore `lean-toolchain`. |
| `… no configuration file with a supported extension: …` | Lake found no `lakefile.lean` or `lakefile.toml` in the folder where it ran. Run it in the folder that holds one. In some projects that is a subfolder, such as `lean/`. Where the page says to run `lake build :blueprint`, it names that folder. |

### The Python tools

The Python tools were tried on macOS and Linux. They have code for Windows, which nobody has run there yet.

| What you see | What to do |
| --- | --- |
| `… no .lean file in it imports Architect` | Give the project's top folder. |
| `Stopped reading …: … (… in tools/cache.py).` | The project is past one of the limits on how much the tools read from one project, and the message names it. [Fixed choices](fixed-choices.md#limits) lists the limits, which are above what the public projects need. If it holds too many files and folders, name the folders that hold no Lean or blueprint files in `skipFolders` in its `leanbrowse.json`; your list replaces the default, so keep the default names in it too. |
| `Stopped reading …: this user may not read …` | Give yourself the right to read that file or folder. Or, if a folder holds no Lean or blueprint files, name it in `skipFolders`, as in the row above. |
| `Could not read leanbrowse.config.js: …` | That file may hold [only plain values](reference.md#settings). |
| `Ignored setting: …` | Correct the setting. The copy was made without it. |
| `Address already in use` | Another program uses the port. Add `--port 0`. |

If nothing here helps, run LeanBrowse's own [checks](../CONTRIBUTING.md#run-the-checks). When you report a problem, include the tag and the first lines of the declaration that misbehaves, your browser, and what the start panel (the house button at the top right) says.
