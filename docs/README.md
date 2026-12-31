# LeanBrowse documentation

In a release's download of LeanBrowse, `docs.html` beside `index.html` shows these documents as one page, and the page's links open it, from disk or through `tools/serve.py`. In a copy of the repository the links lead to these Markdown files. GitHub shows them formatted, and a browser shows them as plain text.

To search `docs.html`, press `/` or click the box at the top, and type two or more letters. The sections that hold every word are listed. ↑ and ↓ choose one, Enter opens it with the words marked, and Esc clears the search. An address such as `docs.html?q=settings` opens with that search filled in.

| If you want to … | read |
| --- | --- |
| try LeanBrowse, or open your own project | [Getting started](getting-started.md) |
| add LeanArchitect to a project and tag declarations | [Getting started, part 3](getting-started.md#3-prepare-a-project) |
| have an AI agent do that for you | [For your agent](for-your-agent.md#set-up-leanarchitect) |
| know what a box, an arrow or a button does | [User guide](user-guide.md) |
| group results or change which ones count as main | [User guide: change how your project is drawn](user-guide.md#change-how-your-project-is-drawn) |
| put a map on a website, for example your repository's GitHub page | [User guide: publish a map](user-guide.md#publish-a-map) |
| move to a newer version, also of a website you made | [Upgrade LeanBrowse](upgrading.md) |
| look up a setting, hint, tag field, key or command | [Reference](reference.md) |
| have an AI agent add clickable references between your results in their text | [For your agent](for-your-agent.md#labels-and-cross-references) |
| see what each version can do, and when it came out | [Release notes](release-notes.md) |
| know what the map can hide or get wrong | [Limitations](limitations.md) |
| solve a problem or understand a message | [Troubleshooting](limitations.md#troubleshooting) |
| see why LeanBrowse works the way it does | [Design principles](design.md) |
| see how arrows are found and how the map is drawn | [Algorithms](algorithms.md) |
| know which numbers and rules were chosen by hand, and what backs each | [Fixed choices](fixed-choices.md) |
| change the code | [Contributing](../CONTRIBUTING.md) |

## Words used in these documents

| Word | Meaning |
| --- | --- |
| **Declaration** | A `theorem`, `lemma`, `def`, `structure` and so on in a Lean file. |
| **Tag** | `@[blueprint …]` on a declaration. [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) defines it. |
| **Result** | What the map draws: a tagged declaration. Declarations with the same label are one result. |
| **Untagged declaration** | A declaration without a tag. The map does not draw it, but links and *not finished* pass through it. |
| **Link** | One result uses another. LeanBrowse finds links in the code, in the tag, in the prose and, if there is one, in the compiled blueprint. |
| **Arrow**, or line | What the map draws for links, from what is needed to what uses it. One arrow can stand for several links, for example between two closed boxes. The number on it counts them, and a solid arrow is thicker when it stands for more links. |
| **Prose** | What an author writes in words and LaTeX: the statements and proof ideas in the tags, and in the outline the text around the results. |
| **Outline** | The `.tex` file that the setting `paths.content` names, `blueprint/src/content.tex` by default, with the chapters, the prose and the place of each result. Without that file, `web.tex` is the outline if its document has chapters, sections, `\inputleanmodule` or `\inputleannode` lines. |
| **Build** | What Lean and Lake write into `.lake` when they compile the project, with `lake build` or `lake build :blueprint`. Of it, LeanBrowse reads the `.ilean` files, where Lean records the names each file uses, and the fingerprints in Lake's `.trace` files. The compiled blueprint is also in `.lake`, but these documents name it separately. |
| **Compiled blueprint** | The files that `lake build :blueprint` writes into `.lake` after it has compiled the project: the dependencies that LeanArchitect worked out, and `\leanok` where there is no `sorry`. LeanBrowse reads them if they are there. |
| **Lean's own graph** | The links between results as LeanArchitect worked them out from the compiled project. LeanBrowse reads them from the compiled blueprint. |
| **Start panel** | What the details panel shows when no result is selected: an introduction to the project, its progress and its final results. The house button at the top right brings it back. [The page](user-guide.md#the-page) says what it holds. |
| **Reading order** | The order in which the outline presents the results. |

Some of these words also keep their everyday senses where the sentence makes it clear: a link to a web page, a symbolic link, a git tag.
