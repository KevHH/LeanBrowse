# User guide

- **Use the page:** [The page](#the-page) · [Map](#map) · [Arrows](#arrows) · [Focus](#focus) · [Read](#read) · [To check](#to-check) · [The details panel](#the-details-panel) · [Search](#search) · [Show more or less](#show-more-or-less) · [Colours and settings](#colours-and-settings) · [Progress](#progress)
- **For your own project:** [Change how your project is drawn](#change-how-your-project-is-drawn) · [See your changes](#see-your-changes) · [Edit from the page](#edit-from-the-page) · [Publish a map](#publish-a-map)

Every setting, key and hint is listed in the [reference](reference.md).

## The page

The page has **Contents** on the left, one of four views in the middle, and the **details** of the selected result on the right.
The buttons at the two ends of the top bar hide and show the side panels.

With nothing selected, the details panel shows the **start panel**: an introduction to the project, a legend, its progress, and **Final results**, the main results that nothing uses. **About the links** says where its arrows come from. Then it lists anything in its files that LeanBrowse did not understand, and the library names in its results' code. The house button at the top right brings you back there.

| View | Shows | Good for |
| --- | --- | --- |
| **Map** | chapters and results as boxes you can open | finding your way |
| **Focus** | one result with its neighbours | studying one result |
| **Read** | the blueprint as a document | following the argument in order |
| **To check** | the definitions, the axioms and what is unfinished, and the imported libraries | checking what Lean cannot check for you |

On a narrow window Contents becomes a drawer and the details a sheet at the bottom. The buttons that do not fit are in **Settings**.

## Map

- Click a closed box to open it. Click its title bar to close it.
- Click a result to select it. Double-click it to see it in Focus.
- **Open to**: **Chapters** shows the chapters, closed. **Sections** opens the chapters, so that you see their sections, and **Subsections** goes one level further. **Everything** opens every box.
- Scroll to zoom, drag to move, and press **Fit** to see the whole map.
- **Flow** changes the direction of the arrows: automatic, to the right, or downwards.

The letter on a result says its kind: **T** theorem, **L** lemma, **D** definition, and [so on](reference.md#kinds). Definitions and structures have slightly rounded corners; all others are fully round. A thick border means a main result, and an amber ring a result that is [not finished](#progress). A dashed border means a result declared `private` or, if its name is grey, a supporting detail.

A box with a dashed frame is a group made by the hint `cluster` ([display hints](#change-how-your-project-is-drawn)). A closed box says how many of its results are main results and how many are not finished.

When a result is selected, lines in teal lead to it from what it needs, and lines in orange lead from it to what uses it. They also reach into closed boxes. The box then gets a badge with the number of results concerned, written as the number on an [arrow](#arrows). In `4+1`, the link to one of them is stated only by the author. A neighbour that is not finished keeps its amber ring, outside the teal or orange one.

## Arrows

An arrow runs from a result to the one that uses it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/arrows-dark.png">
  <img src="images/arrows-light.png" alt="An open chapter with eleven results. Most are joined by thin solid arrows. Five arrows, such as the one from Graph masses to Scaled degree budget, are dotted and have a hollow head.">
</picture>

<sub>A chapter of [cliquefree](https://github.com/ed359/cliquefree) by Ewan Davies (Apache-2.0).</sub>

| Arrow | Meaning |
| --- | --- |
| Solid | The Lean code shows the link: one result names the other, directly or through untagged declarations. Or Lean recorded it. |
| Dotted, hollow head | Only the author states the link. The prose cites the result with `\cref`, or the tag lists it in `uses` or `proofUses`. The code does not show the link. |
| Solid, hollow head | Only the author states the link, but the two boxes use each other and the code shows the link the other way. Both are drawn in one place, so this arrow is drawn solid. |
| Dashed (Focus only) | The link runs through results that are hidden at the moment. |
| With a number | The arrow stands for that many links between the contents of two boxes. In `7+2`, seven are shown by the code or recorded by Lean, and two are stated only by the author. |
| Thicker | A solid arrow is thicker when it stands for more links. |

A dotted arrow can be right. Lean may use a lemma that the code never names, for example through `simp`. Nothing an author writes can hide a solid arrow.

If you have run `lake build :blueprint`, LeanBrowse also reads the dependencies that [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) worked out. Each one adds a solid arrow, or makes a dotted arrow from a citation solid. An arrow that only `uses` or `proofUses` gives stays dotted, because LeanArchitect copies those into its list. An arrow from the code that Lean does not have stays, marked in the details panel.

The compiled blueprint is used for each module that has not changed since it was compiled, nor imports one that has: [how fresh it must be](algorithms.md#which-source-decides). After a change, run `lake build :blueprint` again. With an older Lake, the page asks you to delete the folder `.lake/build/blueprint` first.

Where the compiled blueprint is missing or out of date, the arrows are read from the text, and from Lean's build if there is one, and the page warns you: "Arrows from the source text, not from the compiled blueprint" over Map and Focus, and a note at the top of the start panel. Then uses that Lean fills in by itself, such as instances, can be missing, and so can uses through a library.

If only some modules are out of date, the rest of the compiled blueprint is still used, and the note says for how many Lean files it is not. It also names the files with results that LeanArchitect did not compile.

In infinity-cosmos, whose results are mostly Mathlib's, the text alone finds 26 of the 87 links in Lean's own graph; in cliquefree, 182 of 190 ([measured](algorithms.md#are-the-arrows-right) on 7 December 2026). To see Lean's own arrows, run `lake build :blueprint` and open the project again.

Safari does not hand over the `.lake` folder, so there the arrows are read from the text even if the project is built, and the warning tells you this. Use [`tools/serve.py`](#see-your-changes) or another browser ([why](limitations.md#messages-about-the-build)). On the demo site, cliquefree and infinity-cosmos are compiled; the other projects are read from their text.

A box can need another box that also needs it. That is not a circular argument. [Algorithms](algorithms.md#4-folding) has an example.

## Focus

**Neighbourhood** in the details panel, or a double-click on a result, opens Focus. The selected result is in the middle, with what it needs on the left and what uses it on the right. The two rows of buttons choose how many steps to show in each direction. Click a neighbour to move there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/focus-dark.png">
  <img src="images/focus-light.png" alt="A lemma in the middle. Six results on the left have arrows to it, one of them dotted. Two results on the right use it.">
</picture>

<sub>A lemma of [cliquefree](https://github.com/ed359/cliquefree) by Ewan Davies (Apache-2.0).</sub>

**Path to…** in the details panel opens the search. Pick the other result, and Focus shows every chain of links between the two.

Around one result, Focus always shows the selected result and its direct neighbours on each side that shows at least one step, up to 1,000 neighbours in all, both sides together. Then it adds whole rings further out, one step at a time, while the total stays within 240.

When Focus leaves some out, it says "Showing the nearest N of M results. Choose fewer steps for a complete picture." Otherwise it says "N results shown. Click any of them to move there."

## Read

Choose a chapter or section in Contents. You get its prose and its results, in the order of the outline: each result with its statement, its proof idea, and what it uses. Formulas are typeset, and references such as `\cref{thm:main}` can be clicked.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/read-dark.png">
  <img src="images/read-light.png" alt="The chapter The existence theorem as a document: a theorem, two definitions and a lemma, each with its typeset statement and, if it uses other results, their names.">
</picture>

<sub>A chapter of [cliquefree](https://github.com/ed359/cliquefree) by Ewan Davies (Apache-2.0).</sub>

## To check

Lean checks proofs. It cannot tell whether a definition says what its author means, or whether an axiom is acceptable. This view lists what a reader has to check for that. Click a result to see its statement and its Lean code in the details panel.

**Results** are all definitions, structures, classes, inductive types, instances and axioms, and anything unfinished, such as a lemma with `sorry`. They stand under their chapters, in the order of the blueprint.

- Private and supporting ones are listed too, so the buttons for how much to draw are off in this view.
- Each has its name and kind, and marks such as *supporting*, *private*, *ready to prove* and *assumed, not proved*. One without a mark of [progress](#progress) is fully finished.
- *Instance in Lean* says what Lean calls it, where the blueprint says something else, such as *Lemma*. If several declarations share its label, the others are named after *with*; theorems among them only if the result is unfinished.
- *Uses 3 untagged* says how many declarations without a `@[blueprint]` tag its Lean code names.
- A declaration that you tag from a library is listed too, unless the list of library names says that it is a theorem.

**Untagged declarations** have no `@[blueprint]` tag, so they are not results, and the map does not draw them. The same kinds are listed, if results use them, directly or through others.

- They are folded by file if there are more than 12. The line of a file says how many there are, and how many of them are axioms or have `sorry`.
- Each has its full name, what it is, its file and line, and marks such as *has sorry*, *assumed, not proved* and *private*. Click it to see its Lean code.
- They are read from the text of the Lean files, and from Lean's build if there is one. The compiled blueprint does not name them. So some can be missing or wrong, for example an instance that Lean finds by itself.

**Imported libraries** are read from the imports of the Lean files that hold results or tag them, and of the project's files that these import, directly or through others.

- `import Mathlib` gives one item, Mathlib, even if some files import modules of it as well.
- If a library is imported only by modules, as in `import Mathlib.Order.Basic`, each module is an item.
- An item says which files import it, or a part of it, and links to its documentation for the libraries in the setting [`docs.hosted`](reference.md#settings).
- Lean's own `Init` is not listed, because Lean imports it by default.
- A module of the project itself is not an item, also when a `srcDir` written as one text, as in `srcDir = "src"`, keeps it in another folder. LeanBrowse does not read a `srcDir` that joins paths, as in `"lib" / "src"`. If the project has a library or a folder of the same name, but LeanBrowse finds no file for the import, a note says that it may be the project's.

## The details panel

For the selected result, from top to bottom: its place in the outline, its kind and number, its [progress](#progress), its statement, the proof idea, **Needs**, **Used by**, **Everything it rests on**, and the Lean source.

- **Needs** always lists every direct link, whatever the map hides. It shows the first 14, and the rest under **N more**; so does **Used by**. The grey words say where each one was found:

  | Words | The link was found |
  | --- | --- |
  | statement, proof | in that part of the result |
  | via helper | through untagged declarations |
  | cited | in the text, as `\ref`, `\cref`, `\Cref`, `\autoref` or `\eqref` |
  | given in the tag | in `uses` or `proofUses` |
  | likely | by matching a name, without knowing its type |
  | recorded by Lean | in the files that Lean wrote when it compiled the project: the build, or the compiled blueprint of `lake build :blueprint` |
  | not in Lean's own graph | in the code, but the compiled blueprint does not have it |
  | not found in the code | only in what the author wrote: a dotted arrow |

- If the result is not finished because of an untagged declaration, a note names that declaration. Of many, it names the first 8, and the rest under **N more**.
- **Everything it rests on** lists all the results it rests on, each after what it uses; results that use one another stand together, in reading order. It is a reading list.
- In the Lean source, a word with dots under it has an explanation, shown when you hover over it. A name with a solid underline is a result of this project.
- The button at the bottom right of the Lean source shows it in a window as large as the page. `Esc` closes it.
- A name with a green dashed underline comes from a library such as Mathlib. Hover over it to see which one. A click opens its page in the online documentation of the *newest* Mathlib, which may differ from yours. The setting [`docs.base`](reference.md#settings), in `leanbrowse.config.js` in the LeanBrowse folder, can point to other documentation.

LeanBrowse knows library names from your project's build. If there is none, a note under the source offers two ways: run `lake build :blueprint` and read the project again, or download a list of names (about 6 MB) and match them by spelling. The second is a guess and is marked as one.

To read the project again, the note says what fits the way it was opened: choose **Open a folder…** again, or make the cached copy again. A page that `tools/serve.py` serves reads it again by itself. In Safari, which does not hand over the `.lake` folder, the note says instead to open the project with [`tools/serve.py`](#see-your-changes), or in Chrome, Edge or Firefox ([why](limitations.md#messages-about-the-build)).

The start panel lists these names under **Library names in its results’ code**: by area of Mathlib or by library, then by module, then each name with the results that use it.

- With a build, the list says "As this project’s Lean build recorded them", and warns if some files are not built or have changed since.
- With the online list of names, it says "Matched by name against the online Mathlib docs of" its date, and "some names are missed and some can be wrong."
- With neither, there is no list.

## Search

Press `/`. You can search for a name, a title, a number such as `2.1`, or words in a statement. All words must occur. Boxes that match are listed first, then results. Press `Enter` to open the first item in the list.

## Show more or less

| Button | Shows |
| --- | --- |
| **Main results** | theorems, propositions and corollaries, unless the hint `main = no` says otherwise, and results with the hint `main = yes`, but never supporting or private ones. A title does not make a result main. |
| **All results** | these and all other results, private ones included, except supporting details. This is the default. |
| **+ Supporting** | also the results marked as supporting details |

The [reference](reference.md#levels) has the exact rule.

A result counts as private here only if its code says `private`. In a file that starts with `module`, Lean makes other results [private too](reference.md#private-declarations). That alone gives them no dashed border and no *private* mark.

Hiding a result never breaks a chain: if A needs a hidden H, and H needs C, an arrow from C to A is drawn.

**Simplify links** (off by default) makes chains of results easier to follow. Some links add nothing to what other links already show. If A needs B, and B needs C, then A needs C through B, so an arrow from C to A only repeats the chain, even when A also uses C directly. Such a link is *implied*.

With the button on, implied arrows are hidden, and the other arrows look as they always do. An arrow that stands for several links, such as one into a closed box, is hidden only if every one of them is implied, and its number goes with it.

In the example project, the arrow from MyNat to **Helper lemmas** is hidden: both helper lemmas use MyNat directly, but also through `add`, and the arrows through `add` stay.

On the map and in Focus, a chosen result still shows all its own links, implied ones included. [Implied arrows](algorithms.md#3-implied-arrows) gives the exact rule.

## Colours and settings

The button with the sliders opens **Settings**. Colour can show the chapter, the section, the kind or the progress of a result. There are four palettes. **Distinct** stays readable with red-green colour blindness, and **Greyscale** draws chapters, sections and kinds in grey, except the kind axiom. When colour shows the kind, an axiom has the colour of the text in every palette. The theme can be light, dark, or that of your device.

Progress has five colours of its own, the same in every palette: see [Progress](#progress).

Your choices are kept in this browser, for all projects. **Reset to the files’ settings** forgets them. To change the defaults for a project or for every reader, use a [settings file](reference.md#settings).

## Progress

A result is *not finished* when its code, or an untagged declaration that it uses, contains `sorry`, `admit` or `sorry_using`. As in [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect), LeanBrowse follows untagged declarations, and stops at the next tagged one. Where the compiled blueprint is used, a result that it lists without LeanArchitect's `\leanok` is not finished either. A result that is not finished has an amber ring.

Each result is in one of five states of progress. Each has a word, in the details panel and on the start panel, and a colour of its own, the same in every palette, when **Settings** colours the map by progress:

| Progress | Meaning |
| --- | --- |
| blocked | Not finished, and something it needs is not finished either. |
| ready to prove | Not finished, but everything it needs is finished, or is an axiom. What is missing is in its own code, in untagged declarations that it uses (LeanArchitect counts them as part of the result), or known only to the compiled blueprint. |
| finished, rests on gaps | Finished itself, but something it rests on is not finished, or is an axiom (with a tag or without). |
| fully finished | Finished, and so is everything it rests on. |
| assumed, not proved | An `axiom`: Lean accepts it without a proof. |

## Change how your project is drawn

A **display hint** is a Lean line comment, `--`, whose text starts with `leanbrowse:`. Lean ignores it, so it cannot break your build.

```lean
-- leanbrowse: cluster = Helper lemmas
section Helpers
-- every result up to `end Helpers` is drawn in one box of that name
end Helpers

-- leanbrowse: size = large, main = yes
@[blueprint (statement := /-- … -/)]
theorem my_theorem : 1 + 1 = 2 := rfl
```

A hint before a `section`, a `namespace` or a `mutual` block holds for every result in it. If you [edit such a result from the page](#edit-from-the-page), the changed hint is written before that result alone.

With hints you can group results in a box, draw one larger or smaller, and say which results are main results or supporting details. All four hints are in the [reference](reference.md#display-hints). A hint with a mistake does nothing, and the start panel lists it with file and line: the first 8 problems, and the rest under **N more**.

## See your changes

Only the local server follows your edits. Choose the way that suits you:

| Way | After a change |
| --- | --- |
| **Open a folder…**, in the menu of the project's name at the top left | choose **Open a folder…** and the folder again |
| A cached copy | run the command again and reload |
| The local server | nothing: the page reads the project again by itself |

The last two need Python 3.9 or newer and nothing else. Run them in the LeanBrowse folder.

**Open a folder…** is the slowest for a built project. The browser lists every file in the folder before it hands them over, all of Mathlib in `.lake` too, which can take about 30 seconds, and it may ask whether to "upload" them, which is its usual word for handing files to a page. Nothing is uploaded.

The folder then stays in the menu, also when you open another, or reload or close the page. The browser keeps [a copy](reference.md#opened-folders) of it for this, as the files were when you opened it. **Clear the kept copies** in the menu removes all such copies.

A note under **Open a folder…** says this in short, and links here for `tools/serve.py` and `tools/cache.py`. While the browser lists the files, the page says that it is waiting. A cached copy and the local server read only the files that LeanBrowse needs.

**A cached copy** is a file in the LeanBrowse folder. It puts your project in the menu at the top left in every browser, and a link in the address bar leads back to the same result:

```bash
python3 tools/cache.py ../My-Project --id my-project
```

It is written to `data/my-project.js` and shows your files as they were at that moment. The menu gives the date. To remove a copy, delete that file and its entry in `data/index.js`.

**The local server** reads your project fresh from disk. It prints an address and opens it:

```bash
python3 tools/serve.py ../My-Project
```

When a file that LeanBrowse reads has changed, the page reads the project again within a few seconds. It keeps what the project still has:

- the chosen result, the open boxes and folds, and your place in each view;
- the other end of **Path to…**, the keyboard focus, and the online list of library names.

The page waits while files are still changing, as during a build, and while an edit is open or staged. In the second case a message offers to read the files at once and keep the edits.

If the server stops, the page says so. A server that you start again prints a new address: open that one.

Name several folders to have them all in the menu at the top left. Each is read from its folder when you open it:

```bash
python3 tools/serve.py ../My-Project ../Another-Project
```

## Edit from the page

Start the local server with `--allow-edit`. Commit your work first, so that git can undo the changes.

```bash
python3 tools/serve.py ../My-Project --allow-edit
```

1. Select a result and press **Edit…**. You can change its title, statement, proof idea, docstring and display hints.
2. Press **Stage**. Nothing is written yet, and you can go on with other results.
3. Press **Review and apply**. You see every line that will change.
4. Press **Apply**. The changes are written to your `.lean` files, and the page reads the project again. What you typed or staged since then is kept.

Until you press **Apply**, your edits are in the page alone. The browser asks before you close or reload it, and the page asks before the form of another result replaces text that you have not staged.

Text that would break a file is refused with a reason. A statement, proof idea or docstring goes inside a Lean comment, and so does a title written as `/-- … -/`. Such text may not contain `-/` or `/-`, because Lean comments nest. If the file has changed since the page read it, other than by text added at its end, nothing is written. Text added at the end is kept.

If another program saves one of the files while **Apply** is writing the others, that file is kept as it is, and the page names those already written.

The page then offers to read the files again and keep your edits. If a text that you edited has changed in its file too, a note says so. Once the edit is staged, **Review and apply** shows the lines that it would replace. Applying your edit replaces that change.

With several folders, `--allow-edit` holds for all of them. What you type or stage belongs to the project that is open, and stays with it while you look at another.

The server can be reached from your own computer only, and gives your files only to a page that has the secret part of the printed address. On a Linux computer that you share, start it with `--no-browser` and paste the address yourself, as [others could see it](reference.md#commands) otherwise. It runs no program but your browser. [Design principles](design.md#6-treat-project-files-as-untrusted) says more about safety.

## Publish a map

A published map is a folder of plain files that shows one project. Any web host will do, for example GitHub Pages, and the folder can be anywhere on the site.

> [!CAUTION]
> The folder contains **the full text of every `.lean` file** in your project folder, outside the [skipped folders](reference.md#settings), committed or not, with your blueprint and `leanbrowse.json`. The map cannot be drawn without that text. Use a fresh clone of your project if it holds drafts.

First run `lake build :blueprint` in your project. It compiles the project and writes down what each result uses, so that readers see Lean's own arrows. Then, with your project beside LeanBrowse:

```bash
python3 tools/website.py site ../My-Project
```

This writes a new folder `site`: the page, LeanBrowse's licence, and a copy of your project as `tools/cache.py` makes it. LeanBrowse adds nothing that says where the project lies on your disk. Open `site/index.html` to check it, then upload the folder `site`.

- **It holds every link that LeanBrowse can draw.** From the build it takes Lean's own arrows and the names of the library declarations, such as Mathlib's, that your results use. You need not run `tools/cache.py` yourself.
- **It carries your project's name.** The bar at the top starts with it, followed by a small “Powered by LeanBrowse”.
- **It shows your project as it is now.** Readers cannot open another project there, and nothing of their own is kept but their choices in **Settings**. The links to these documents lead to LeanBrowse's own website.
- **Your settings go with it.** The folder also holds the `leanbrowse.config.js` of your LeanBrowse folder as it is, with its comments.
- **An old build is refused.** If a Lean file has changed since `lake build :blueprint`, or a tagged file was not compiled, the command writes nothing and names the file. With `--any-build` it goes ahead, and the page [tells readers](#arrows) that some arrows are read from the text.
- **To update the map**, build the project again, delete `site`, and run the command again.
- **To publish several projects**, make a site for each.
- **To move to a newer LeanBrowse**, see [Upgrade LeanBrowse](upgrading.md#update-a-website).

You can link to one result, with its label: `https://…/site/#my-project/map/thm:main` (the address bar shows `thm%3Amain`; both work). The easiest way is to select the result and copy the address. To choose how the map opens for readers, put a [`leanbrowse.json`](reference.md#settings) in your project.

### On GitHub Pages

[GitHub Pages](https://docs.github.com/en/pages) shows files of a repository as a website, and gives each repository one. First make the folder `site` and check it, as above.

> [!CAUTION]
> The website is public, even if your repository is private.

**If the repository has no website yet**, the map can be the whole website. In the LeanBrowse folder, run this with the address of your own repository:

```bash
cd site
touch .nojekyll
git init -b gh-pages
git add .
git commit -m "Map of the project"
git push https://github.com/YOU/My-Project.git gh-pages
```

This puts the map on a branch of its own, `gh-pages`, and leaves your other branches alone. If Git refuses the push, the branch exists already: look at what it holds first. The empty file `.nojekyll` tells GitHub to publish the files as they are. On Windows, run the commands in Git Bash.

Then, once, on GitHub: open the repository's **Settings**, then **Pages**. Under **Build and deployment**, choose **Deploy from a branch**, the branch `gh-pages` and the folder **/(root)**, and click **Save**. After a few minutes the map is at `https://YOU.github.io/My-Project/`.

To update it, make `site` again and run the same commands, with `git push --force` in the last one. `--force` replaces everything on that branch, so use it only if `gh-pages` holds nothing but the map.

**If the repository already has a website**, add the map to it as a folder, here called `map`, and link to it from your page. From the front page, the address of the link is `map/`. The map is then at `https://YOU.github.io/My-Project/map/`.

- **Your website is published from a branch.** Copy `site` into the folder that GitHub publishes, under the name `map`, then commit and push. Check that `map/data/` is among the committed files: a `.gitignore` with a line `data/` leaves it out, and the map is then empty. To update it, delete the old `map` first.
- **Your website is made by a workflow.** Add these steps to it after the one that makes your website, and before `actions/upload-pages-artifact`. Lean must be installed by then and, in a project that uses Mathlib, `lake exe cache get` must have run. Replace `_site` by the folder that your workflow uploads:

  ```yaml
  - name: Compile the blueprint
    run: lake build :blueprint
  - name: Add the map
    run: |
      cd "$RUNNER_TEMP"
      curl -sSfLO https://github.com/KevHH/LeanBrowse/releases/download/v0.2.0/LeanBrowse-v0.2.0.zip
      unzip -q LeanBrowse-v0.2.0.zip
      cd "$GITHUB_WORKSPACE"
      python3 "$RUNNER_TEMP/LeanBrowse-v0.2.0/tools/website.py" _site/map .
  ```

  The map is then made again each time the workflow runs.
