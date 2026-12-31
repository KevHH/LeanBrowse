# LeanBrowse

LeanBrowse shows a Lean 4 project as a foldable dependency map. It shows the chapters first, and the results inside a chapter when you open it.
It is for people who write or read projects that use [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect), where theorems and definitions carry a `@[blueprint]` tag.

It is a web page that reads the project's files in your browser, so you need no Lean, no server and no installation.
**It runs completely offline.** Nothing goes online unless you follow a link to a web page, such as a library name's documentation, or ask for the online list of Mathlib names.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/map-dark.png">
  <img src="docs/images/map-light.png" alt="The map of a project, with a box for each of the six chapters that hold results. One chapter is open and shows five results. A lemma is selected: teal lines lead to it from what it needs, an orange line leads from it to the result that uses it, and the panel on the right shows its statement and lists what it needs.">
</picture>

<sub>The public project [cliquefree](https://github.com/ed359/cliquefree) by Ewan Davies (Apache-2.0), with one chapter open and one lemma selected.</sub>

## Try it

The [website](https://kevhh.github.io/LeanBrowse/) has a demo with seven public projects. To use LeanBrowse on your own computer:

1. From the [latest release](https://github.com/KevHH/LeanBrowse/releases/latest), download the ZIP named `LeanBrowse-v…` (not "Source code") and unpack it.
2. Double-click `index.html`. A small example project opens.
3. To see a project of your own, click the project's name at the top left, choose **Open a folder…**, and pick the project's top folder: the one that holds its `lakefile`, or the one above it if `blueprint/` is there.

The files are read inside the browser. Nothing is uploaded. The browser keeps [a copy of what it read](docs/reference.md#opened-folders), so the folder stays in the project menu. The copy does not follow your edits, so while you work on a project, [serve it](docs/user-guide.md#see-your-changes) with `tools/serve.py`.
If your project does not use LeanArchitect yet, [Getting started](docs/getting-started.md) shows how to add it and tag your first declaration.

To have an AI agent set up LeanArchitect in a project, or add labels and `\cref` references between the results of an existing blueprint, point it to [docs/for-your-agent.md](docs/for-your-agent.md).

## What the map shows

A blueprint site usually draws every result in one picture, which is hard to read once there are several hundred. This map starts with the chapters, and you open what you want to see. An arrow runs from a result to the one that uses it.

| On the map | Meaning |
| --- | --- |
| Solid arrow | The Lean code shows that one result uses the other, or Lean recorded it. |
| Dotted arrow, hollow head | Only the author states the link, in the prose or in the tag. The code does not show it. A hollow head always means this. Where two boxes use each other and the code shows one of the two arrows, both are drawn solid, and the author's one keeps its hollow head. |
| A number on an arrow | The arrow joins two boxes and stands for that many links. In `7+2`, two are stated only by the author. |

LeanBrowse reads the source as text and does not run Lean. It can miss a link, unless you have run `lake build :blueprint`, in which case it also reads the links that LeanArchitect worked out. **It never tells you whether a proof is correct.** To check proofs, run `lake build`. See [what the picture can hide](docs/limitations.md).

## What you can do with it

- Open chapters and sections in place, and hide everything but the main results.
- Read a result's statement, proof idea and Lean code side by side, with everything it needs and everything that uses it.
- Find every chain of links between two results.
- Read the blueprint as a document, with typeset mathematics and your own LaTeX macros.
- List what Lean cannot check for you, one by one: the definitions, the axioms, what is unfinished, and the imported libraries.
- Colour the map by progress: *blocked*; *ready to prove*; *finished, rests on gaps*; *fully finished*; *assumed, not proved*.
- Hover over a Lean keyword, tactic or symbol for a plain explanation.
- [Put a map on your website](docs/user-guide.md#publish-a-map), or [edit statements from the page](docs/user-guide.md#edit-from-the-page).

## Documentation

| Document | Read it to … |
| --- | --- |
| [Getting started](docs/getting-started.md) | open a project, or prepare one |
| [User guide](docs/user-guide.md) | learn the four views and what each control does |
| [Reference](docs/reference.md) | look up a setting, a hint, a tag field or a key |
| [Release notes](docs/release-notes.md) | see what each version can do, and when it came out |
| [Upgrade LeanBrowse](docs/upgrading.md) | move to a newer version, also of a website you made |
| [For your agent](docs/for-your-agent.md) | have an AI agent set up LeanArchitect in your project, or add labels and cross-references to your blueprint's text |
| [Limitations and troubleshooting](docs/limitations.md) | know what can be missing or wrong, and fix a problem |
| [Design principles](docs/design.md) | see why it works this way, and what that costs |
| [Algorithms](docs/algorithms.md) | see how arrows are found and how the map is drawn |
| [Fixed choices](docs/fixed-choices.md) | know which numbers and rules were chosen by hand, and what backs each |
| [Contributing](CONTRIBUTING.md) | change the code |

The [index](docs/README.md) also explains the words used in these documents.

## Status

[CITATION.cff](CITATION.cff) gives the version. The releases are on [GitHub](https://github.com/KevHH/LeanBrowse/releases). The automatic checks pass on a fresh copy and on [seven public projects](docs/algorithms.md#how-well-it-works), the largest with 951 results.
The browser must be Chrome or Edge 123, Firefox 121 or Safari 17.5, or a later version of one of these.

## Licence and citation

LeanBrowse is licensed under [Apache-2.0](LICENSE). It includes [KaTeX](https://katex.org) (MIT, fonts under the SIL Open Font License); see [NOTICE](NOTICE).
To cite it, use **Cite this repository** on GitHub, or [CITATION.cff](CITATION.cff).
