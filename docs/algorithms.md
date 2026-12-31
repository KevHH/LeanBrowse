# Algorithms

This page describes how LeanBrowse turns source text into a picture. It is for readers who know mathematics but not graph drawing. Each part says what is **guaranteed**; some also say what is not, or what is only a **rule of thumb**.

1. [From text to arrows](#1-from-text-to-arrows), and [what is not finished](#not-finished)
2. [Hiding results](#2-hiding-results)
3. [Implied arrows](#3-implied-arrows)
4. [Folding](#4-folding)
5. [Drawing a box](#5-drawing-a-box)

Then [How well it works](#how-well-it-works), [Fixed choices](#fixed-choices) and [Papers](#papers).

Throughout, $u \to v$ means that $v$ uses $u$. The arrow is drawn in this direction. We say that $u$ *leads to* $v$ if one or more arrows, one after the other, go from $u$ to $v$.

## 1. From text to arrows

*Code: [`js/parser/mentions.js`](../js/parser/mentions.js), [`js/parser/links.js`](../js/parser/links.js), [`js/parser/compiled.js`](../js/parser/compiled.js)*

Only tagged declarations are drawn. But a proof often reaches a tagged result through an untagged lemma, so all declarations of the project are read.

**What a declaration can see.** Lean reads a file from top to bottom. So a declaration can use another one only if that one

- stands earlier in the same file, or
- stands in the same `mutual` block, or
- is not private and stands in a file that this file imports, directly or through others, or
- is private and stands in a file that this file imports with `import all`.

In Lean's module system, a file does not pass on all that it imports. If this file starts with `module`, it sees the files that it imports itself, and those that they in turn import with `public import`. For a file imported with `import all`, it also sees what that file itself sees.

A `\cref` may name a result of any file that this one imports, directly or through others, whether it is passed on or not.

**What a name means.** The same short name can belong to several declarations. A name written in the code is tried with these prefixes in turn, and the first that gives a visible declaration is taken:

| Name | Tried in this order |
| --- | --- |
| `bar` | the namespaces around it, innermost first; the opened namespaces; no prefix |
| `Foo.bar` | the namespaces around it, innermost first; no prefix; the opened namespaces |

This is for the project's own declarations. Without a build, library names can be matched against the online list of names; there `bar` too is tried with no prefix before the opened namespaces ([Fixed choices](fixed-choices.md#which-declaration-a-name-means)).

For `h.bar`, where the signature or a `variable` line says `h : Foo`, the name is `Foo.bar`, or `bar` of a structure that `Foo` extends.

If the type of `h` is not written, or the project has no such name, LeanBrowse guesses. It links `bar` only when one visible declaration alone ends in `.bar`, and `bar` has at least six characters. Letters, digits, `_`, `'`, `!` and `?` all count, and a character outside Unicode's Basic Multilingual Plane, such as 𝓝 or 𝕜, counts as two. Such a link is marked *likely*. Where the build recorded a name at that place, Lean's answer counts and nothing is guessed.

The number six was chosen by hand and is not a setting. [The six characters](#the-six-characters) shows how well this choice does.

In `h.toFoo.bar`, `toFoo` is the project's declaration of that name if there is one, and `bar` is then looked up in the type of its value. Otherwise `bar` is looked up in `Foo`, since Lean names the field that leads to a parent structure `Foo` this way.

**Solid arrows.** There is a solid arrow $u \to v$ between two results if the code leads from one to the other through untagged declarations, if any. That is, there are untagged $h_1, \dots, h_m$ with $m \ge 0$ such that each declaration in this row is mentioned by the next:

```math
u,\ h_1,\ h_2,\ \dots,\ h_m,\ v
```

If the project is built, the names that Lean itself resolved count as mentions too.

**Dotted arrows.** If there is no solid arrow $u \to v$, there is a dotted one when the tag of $v$ lists $u$ in `uses` or `proofUses`, or when the prose of $v$ cites $u$ and $u$ is visible from $v$. The last condition is there because "we use this in Theorem 5" is not a dependency on Theorem 5.

**Example.** Four results and one untagged lemma:

```lean
import Architect

namespace Walk

@[blueprint "step"]
def step (p : Nat) : Nat := p + 1

theorem step_pos (p : Nat) : 0 < step p := Nat.succ_pos p      -- no tag

@[blueprint "drift"]
theorem drift (p : Nat) : 0 < step p := step_pos p

end Walk

open Walk

@[blueprint "lln" (statement := /-- Some value of \cref{step} is positive. -/)]
theorem lln : ∃ n, 0 < n := ⟨_, drift 3⟩

@[blueprint "clt" (proofUses := ["lln"])]
theorem clt : True := trivial
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/algorithms-arrows-dark.svg">
  <img src="images/algorithms-arrows-light.svg" alt="Four results in a row: step, drift, lln and clt. Solid arrows run from step to drift and from drift to lln. Dotted arrows with a hollow head run from lln to clt, and from step over drift to lln.">
</picture>

The code of `lln` never says `step`, because Lean fills it in for the `_`. So the arrow from `step` to `lln` rests on the citation alone, although it is right.

**Lean's own arrows.** `lake build :blueprint` makes [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) write, for each result, the tagged results that its compiled statement and proof use, looking through untagged declarations. If these files are there and up to date (see [Which source decides](#which-source-decides)), each such dependency is a solid arrow, *recorded by Lean*. In the example it would make the arrow from `step` to `lln` solid.

An arrow from the code that Lean does not have is marked *not in Lean's own graph*, and stays.

> [!NOTE]
> **Guaranteed:** nothing an author writes, and nothing the compiled blueprint lacks, removes a solid arrow.
> The solid arrows form no cycle if no two files import each other, there is no `mutual` block, and every result is a single declaration. In that case, what a declaration can see comes before it in one fixed order.
>
> **Not guaranteed:** that the arrows are the true ones. [How well it works](#how-well-it-works) has the figures.

### Which source decides

*Code: `parseProject` in [`js/parser.js`](../js/parser.js), then [`js/parser/build.js`](../js/parser/build.js), [`js/parser/compiled.js`](../js/parser/compiled.js), `linkResults` in [`js/parser/links.js`](../js/parser/links.js), `markUnfinished` in [`js/parser/results.js`](../js/parser/results.js)*

A project can hold three sources about the same results. LeanBrowse always starts from the first. The other two are read after it, when they are there, and laid over it.

| Source | Written by | Used |
| --- | --- | --- |
| 1. The text: the `.lean` files, and the blueprint's `.tex` files | the authors | always |
| 2. The build: `.lake/build/lib/lean/**/*.ilean`, one for each Lean file | `lake build`, or `lake build :blueprint` | for each Lean file that has one, as far as it still matches that file |
| 3. The compiled blueprint: `.lake/build/blueprint/module/**/*.artifacts/*.tex`, one for each result | `lake build :blueprint` | for each Lean file that has not changed since, nor anything of the project that it imports |

`lake build :blueprint` writes both, because it compiles the project first, as `lake build` does. So one command gives LeanBrowse everything that it reads from Lean.

Each question has its own answer:

| Question | Decided by |
| --- | --- |
| Which results there are; their labels, statements, proofs, titles and kinds | The text alone. The compiled blueprint repeats the statements and proofs; that copy is not read. |
| Where each result goes in the outline, and its number | The text alone: the outline. |
| What a name in the code means | The build, where it recorded a name at that place. Elsewhere the text, by the rules above. A mention that either finds counts. |
| Whether a link is only *likely* | Likely if it was found by spelling alone. A record of the build or of the compiled blueprint for the same link takes the doubt away. |
| A link that Lean finds and the text does not, such as an instance or a `simp` lemma | The compiled blueprint adds it, solid, *recorded by Lean*. |
| A link that the text finds and Lean does not | It stays. If the compiled blueprint is used and has this result, the link is marked *not in Lean's own graph*. But not a link that only a proof uses, where declarations share a label and LeanArchitect leaves that proof out: [Fixed choices](fixed-choices.md#the-build-and-the-compiled-blueprint). |
| A link that only the author wrote, with `\cref` or in `uses` or `proofUses` | Dotted, unless the code or the compiled blueprint has it too; then solid. One that only `uses` or `proofUses` gives stays dotted even when the compiled blueprint lists it, because LeanArchitect copies those fields into that list. |
| Not finished | Either source is enough: `sorry`, `admit` or `sorry_using` in the text, or no `\leanok` in the compiled blueprint. Each sees something that the other does not. |
| Library names, with a green dashed underline | The build. Without one, the list of names from the online documentation, if you ask for it. Otherwise none. |

**Only guesses are replaced.** The build and the compiled blueprint add links and confirm *likely* ones, and the compiled blueprint also marks disagreements. They never remove a link that the text shows for sure, nor a result, and they never change a result's text. Only the build can replace a guess. Where it recorded which declaration a name means, Lean's answer counts instead. Where Lean and the text disagree, you see both and can read the code.

**How fresh each must be.** The build and the compiled blueprint are checked differently, because they can go stale differently.

- The build is checked file by file, by its content. When Lake builds a Lean file, it records a fingerprint of its text (in `.lake/build/lib/lean/**/*.trace`). A record is used where the text at its line and column still spells its name. In that test, guillemets, a leading dot, `_root_.`, brackets around a name and universe annotations such as `.{u}` do not count.

  If the file still has the fingerprint of its build, a record of notation such as `ℝ`, which the text does not spell, is used too; if the file has changed since its build, it is not. The start panel says how many files changed.

- The compiled blueprint is checked module by module. Lake records, beside each module's blueprint files, a fingerprint of the build that they were written from. A module's files are used when none is missing or cut short, they were written from its latest build, and that module and every module of the project that it imports, directly or not, still have the text that Lake compiled.

  Otherwise that module's files are not used, the start panel says which part of the arrows comes from the text, and the other modules' files are still used. Run `lake build :blueprint` to renew it.

- An older Lake records no fingerprints. Then the build of a file counts as changed if more than one in five of its records no longer spell their name (and at least five can be tested), and with fewer the files' dates decide.

  The compiled blueprint is then all or nothing: if any Lean file of the project is newer than its oldest file, none of it is used. To renew it, delete `.lake/build/blueprint` first, because Lake rewrites only the modules whose content changed, so the older files would stay older. Files without a date are not compared.

**What the page says about them.**

- The start panel says whether the arrows were checked against the compiled blueprint, or warns that they come from the text, whether it is out of date, and which files with results have no part in it.
- Over Map and Focus, the same warning stays as long as the arrows come from the text.
- The note about library names, near the end of the start panel and under the Lean source, says whether they come from the build, and how many files have changed since it.
- In the details panel, each link says where it was found: see [The details panel](user-guide.md#the-details-panel).

> [!NOTE]
> **Guaranteed:** with an up-to-date compiled blueprint, every link of Lean's own graph between two results is a link of the map. Every other link of a result that it lists is marked, as the author's word or as *not in Lean's own graph*, unless a `-name` in the tag says why Lean lacks it.
>
> **Rule of thumb:** a build that is partly out of date still helps where the text has not changed, but a name that moved by a few characters loses its record.

### Not finished

What is read from the code also says which results are not finished. It uses the same rows of untagged declarations as the solid arrows, except that it does not follow a step that is only a guess, because a guess must not make a finished result look unfinished.

A result is not finished if `sorry`, `admit` or `sorry_using` stands in its code, or in some untagged $h_m$ of a row $v,\ h_1,\ \dots,\ h_m$ in which each declaration mentions the next. As in LeanArchitect, the row stops at tagged declarations. With a compiled blueprint, a result is also not finished if it lacks `\leanok`. Either source of evidence is enough.

The progress that colour can show, such as *ready to prove*, is worked out from this and from the arrows: see [Progress](user-guide.md#progress).

## 2. Hiding results

*Code: `bridgeHidden` in [`js/graph.js`](../js/graph.js)*

You can hide, say, all lemmas. Deleting them would break the chains that run through them. Instead, hidden results are bridged: an arrow $u \to v$ is drawn between two shown results if there is a path

```math
u \to h_1 \to h_2 \to \dots \to h_m \to v \qquad (m \ge 0)
```

on which every $h_i$ is hidden. It is solid only if a path of solid arrows alone does this.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/algorithms-hiding-dark.svg">
  <img src="images/algorithms-hiding-light.svg" alt="Theorem A, then lemma H, which is hidden, then theorem B, with arrows from A to H and from H to B. A thick arrow labelled drawn instead runs from A to B, under H.">
</picture>

> [!NOTE]
> **Guaranteed:** among the shown results, who leads to whom stays the same. Hiding in two steps gives the same arrows as hiding at once.

## 3. Implied arrows

*Code: `transitiveReduction` and `makeView` in [`js/graph.js`](../js/graph.js)*

If $u \to v \to w$, then an arrow $u \to w$ adds no new path. It is drawn all the same, unless **Simplify links** is on. Then such arrows are hidden, and the others look the same as before. On the map and in Focus, a chosen result still shows all its own arrows.

Call two results *entangled* if each leads to the other. An arrow $u \to w$ is *implied* if $u$ and $w$ are not entangled and some $v$, entangled with neither, has $u$ leading to $v$ and $v$ leading to $w$. Let $R(F)$ be a set $F$ of arrows without its implied ones.

> [!NOTE]
> **Guaranteed:** with **Simplify links** off, every arrow is drawn. With it on, $R(F)$ is drawn, and in $R(F)$ who leads to whom is the same as in $F$, so no path is lost. Past 2,000,000 pairs of results in which one leads to the other, counting the results of a cycle as one, no link counts as implied ([Fixed choices](fixed-choices.md#limits)).
>
> If there are no cycles, $R(F)$ is the smallest subset of $F$ with this property. This is the *transitive reduction* of Aho, Garey and Ullman (1972).
>
> **Not guaranteed:** the smallest set when there are cycles. No arrow inside a cycle counts as implied.

Let $S$ be the solid arrows and $D$ the dotted ones. The author's word must not make a solid arrow look implied, so the two are treated apart. The arrows that stay are

```math
R(S) \;\cup\; \bigl( R(S \cup D) \setminus S \bigr).
```

In the example above, the dotted arrow from `step` to `lln` is hidden, because `step → drift → lln` implies it. In the public project HironakaLean-public, 2,981 of 10,149 links stay (31 December 2026). A line that stands for several links is hidden only if all of them are implied.

## 4. Folding

*Code: `mapEdges` in [`js/graph.js`](../js/graph.js)*

The outline is a tree: boxes hold boxes, and the innermost hold results. A link $u \to v$ is drawn inside the smallest box that holds both $u$ and $v$, between the two parts $x$ and $y$ of that box that hold them. Links with the same $x$ and $y$ become one arrow with a number:

```math
n(x, y) = \#\{\, u \to v \;:\; u \text{ in } x,\ v \text{ in } y \,\}
```

> [!NOTE]
> **Guaranteed:** every link is drawn exactly once, inside the smallest box that holds both of its ends; a closed box draws none of the links inside it. With every box open, the numbers on the arrows add up to the number of links, an arrow without a number standing for one.

**Folding can make a cycle.** Below, the results form a chain. But `b` in chapter 2 uses `a1` in chapter 1, and `a2` in chapter 1 uses `b`. With both chapters closed, each needs the other.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/algorithms-folding-dark.svg">
  <img src="images/algorithms-folding-light.svg" alt="Two boxes: Chapter 1 holds a1 and a2, and Chapter 2 holds b. An arrow runs from a1 to b, and another from b back to a2.">
</picture>

Most cycles on a map arise in this way. In HironakaLean-public no result is in a cycle, yet 5 of the 124 boxes that contain arrows have one among their parts (9 December 2026, at the commit in [How well it works](#how-well-it-works)).

<details>
<summary>When are results themselves in a cycle?</summary>

| Cause | Does Lean accept it? | Arrows |
| --- | --- | --- |
| A `mutual` block | yes | solid |
| Two declarations share a label, and something between them uses the first and is used by the second | yes | solid |
| `uses := ["label"]` names a later result that uses this one | yes | one is dotted |
| `attribute [blueprint (uses := [b])] a`, written after `b`, where `b` uses `a` | yes | one is dotted |
| A tagged library declaration whose text cites a result that uses it | yes | one is dotted |
| Two files import each other | no | solid |

A declaration that uses itself gets no arrow. It has the mark ↻, unless it is a structure, a class or an inductive type, whose constructors nearly always name the type.

</details>

## 5. Drawing a box

*Code: [`js/layout.js`](../js/layout.js), and one file for each step in `js/layout/`, from [`cycles.js`](../js/layout/cycles.js) to [`route.js`](../js/layout/route.js)*

Boxes are drawn from the inside out. An open box has the size of its own finished drawing, so its drawing depends only on what is in it. What remains is to draw one flat set of *items* (results, or boxes of known size) with arrows between them.

Items stand in **layers**, and arrows run from earlier layers to later ones. This is the method of Sugiyama, Tagawa and Toda (1981), which most tools for such pictures use. It splits a problem that is too hard as a whole into five that are solved one after the other:

| Step | Problem | Method | What is guaranteed |
| --- | --- | --- | --- |
| [1](#step-1-no-cycles) | Which arrows to turn round, so that there is no cycle | reading order | no cycle is left |
| [2](#step-2-layers) | The layer of each item | network simplex | the arrows are as short in total as they can be, unless the limit on the work is reached, which in our tests took some 1,500 to 3,500 joined items; past it, the layers are valid but not the best |
| [3](#step-3-the-order-in-a-layer) | The order inside each layer | averages, then swaps | no more crossings than in reading order |
| [4](#step-4-positions) | The place of each item in its layer | four tries, the middle two averaged | items do not overlap |
| [5](#step-5-lines) | The course of each line | one at a time | no line runs through an item, within the limit on points of step 3; past it, long lines are drawn straight and may cross items |

Parts of the picture that no arrow joins are drawn one by one and then packed in rows.

### Step 1: no cycles

Layers need a set of arrows without cycles. So some arrows are turned round for the calculation, and drawn the right way in the end. Number the items: the boxes first, then the results, each in reading order. An arrow $u \to v$ is turned round if $u$ and $v$ are entangled and $u$ has the higher number.

No cycle can be left, because it would lie inside one group of entangled items, where every arrow now goes to a higher number. If there was no cycle at the start, no arrow is turned.

Finding the *fewest* arrows to turn round is a hard problem (NP-hard), and this rule can turn more than needed. In return, the picture follows the order in which the outline presents the results.

### Step 2: layers

Give each item $v$ a whole number $L(v)$, its layer, so that every arrow goes forward and the total length is as small as possible:

```math
\min \sum_{u \to v} \bigl( L(v) - L(u) \bigr)
\quad \text{such that} \quad
L(v) - L(u) \ge 1 \ \text{ for every } u \to v
```

This is a linear program. It is solved with the network simplex method of Gansner, Koutsofios, North and Vo (1993):

1. Put each item as early as possible. Choose a tree of arrows of length 1 that joins all items.
2. Take an arrow $e$ out of the tree. This splits the items into the part $P$ where $e$ starts and the rest. Let $c(e)$ be the number of arrows that leave $P$, minus the number that enter it.
3. If $c(e)$ is negative, more arrows get shorter than longer when $P$ moves back. Move it until another arrow has length 1. That one takes the place of $e$ in the tree.
4. Repeat until no $c(e)$ is negative. Then the total is the smallest possible.

**Example.** Six items with arrows `a→d`, `a→e`, `a→f`, `b→c`, `b→f`, `c→d`, `c→e`.

| | a | b | c | d | e | f | Total length |
| --- | --- | --- | --- | --- | --- | --- | --- |
| As early as possible | 0 | 0 | 1 | 2 | 2 | 1 | 9 |
| After one swap | 1 | 0 | 1 | 2 | 2 | 2 | 8 |

In the first row, take `b→f` out of the tree. Then $P$ is $b, c, d, e$. One arrow leaves it (`b→f`) and two enter it (`a→d`, `a→e`), so $c = -1$, and moving $P$ back by one layer saves one unit of length.

A limit on the number of swaps stops the method early if a box has many joined items: from some 1,500 items with 10 arrows per item, about as many as HironakaLean-public has per result, and from some 2,000 to 3,500 or more with 2. This was measured on random graphs and on copies of the public projects' own graphs joined in a chain (9 December 2026). The layers are then valid but not the best.

The largest such group in the public projects has 68 (9 December 2026, at the commits in [How well it works](#how-well-it-works)). On 3,059 small random graphs the total was always the best possible, as found by trying everything.

### Step 3: the order in a layer

An arrow that passes a layer without stopping gets a point there, so that all lines run between neighbouring layers. Whether lines cross depends only on the order of items and points in each layer. To find the best order is NP-hard, even for two layers of which one is fixed (Eades and Wormald, 1994).

So this step is a rule of thumb. It starts from the same order, boxes first and then results, each in reading order, and sweeps back and forth. Each time it sorts a layer by the average position of every item's neighbours in the layer before. It keeps the order with the fewest crossings. Then, in a part of at most 1,500 items and points, it swaps neighbours as long as that removes a crossing, in at most 6 passes.

**Example.** The layers `0 1 2` and `3 4 5`, with lines `0–5`, `0–4`, `1–3`, `2–3`, `2–4`, have 5 crossings. In the order `0 2 1` and `5 4 3` they have none.

On 3,000 random graphs with two or three layers of four or five items, the order found was the best possible in 59% of cases. In total there were 14,700 crossings, against 44,210 in reading order and 11,654 at best.

A drawing gets at most 350,000 such points. A crafted project can ask for millions: 3,000 results that each use the one before and the first need 4.5 million. Past the limit, only lines between neighbouring layers are routed. The others are drawn straight and may cross items, and the box shows a message about this. The largest drawing in the public projects needs 34,679 (9 December 2026).

### Step 4: positions

Now each item gets a coordinate, so that lines are straight where possible and items do not overlap. The method of Brandes and Köpf (2002) lines up each item with the middle one of its neighbours. It does so in four ways: looking at the layer before or after, and starting from either end. Each item takes the mean of the two middle values.

This keeps the distances. If item $b$ is at least $s$ to the right of item $a$ in all four tries, the same holds when the four values of each are sorted and compared one by one, and so for the mean of the middle two.

### Step 5: lines

Lines run at right angles. A line that changes its position turns twice in the gap between two layers, on a *track* of its own. Lines that leave an item at the same point share the first stretch. Lines are added one at a time, each where it causes the fewest new crossings, and the gap is made as wide as its tracks need.

Lines turn only in the gaps and keep their distance inside the layers, so none runs through an item, within the limit on points of step 3. In 4,000 random drawings this held, and no items overlapped. It is not guaranteed that two unrelated lines never share a stretch, which could be misread. It did not happen in 8,000 random drawings.

## How well it works

Unless a figure gives its own date, those in this part were measured on 3 December 2026, and checked again on 7 December, on these public projects. The table below was measured again on 31 December 2026. Those about links come from `tools/check.py --samples`, or from the reader run directly.

| Project | Commit | Results | Links | Dotted |
| --- | --- | ---: | ---: | ---: |
| [PrimeNumberTheoremAnd](https://github.com/AlexKontorovich/PrimeNumberTheoremAnd) | `a4fb6989` | 951 | 2,043 | 108 |
| [HironakaLean-public](https://github.com/daattavya98/HironakaLean-public) | `2984ad75` | 950 | 10,149 | 698 |
| [formal-mathfin](https://github.com/formal-applied-math/formal-mathfin) | `7ce7adf4` | 179 | 435 | 0 |
| [QECLean](https://github.com/QECLean/QECLean) | `47876ae4` | 88 | 582 | 14 |
| [graphon](https://github.com/cameronfreer/graphon) | `9f7be59f` | 61 | 351 | 0 |
| [infinity-cosmos](https://github.com/emilyriehl/infinity-cosmos) | `89d7dc3e` | 45 | 33 | 5 |
| [cliquefree](https://github.com/ed359/cliquefree) | `40a7ec15` | 44 | 182 | 18 |

The links are those read from the text, except in the formal-mathfin row, which counts what LeanBrowse draws with its compiled blueprint. With their compiled blueprints, as on the demo site, cliquefree has 190 and infinity-cosmos 95: see [Are the arrows right?](#are-the-arrows-right)

### How long a project takes to open

Measured on 8 December 2026 on a computer with an Apple M4 (10 cores, 32 GB) and macOS 27.2.1, in Chromium. Each time the browser was new, with nothing cached, and the time runs from asking for the project to the map drawn. Each figure is the median of three runs. The page was served from the same computer, so downloading a copy is not included. Its size is given instead.

| Project | A copy, as on the demo site | Reading, part of the copy's time | Size of the copy (compressed) | **Open a folder…** in Chrome, Edge or Firefox | `tools/serve.py` |
| --- | ---: | ---: | ---: | ---: | ---: |
| PrimeNumberTheoremAnd | 1.4 s | 1.1 s | 9.9 MB (1.7 MB) | 1.3 s | 1.4 s |
| HironakaLean-public | 2.2 s | 1.8 s | 15.2 MB (3.6 MB) | 2.2 s | 2.3 s |
| formal-mathfin | 1.7 s | 1.3 s | 10.4 MB (2.4 MB) | 1.8 s; built, 26 s | 1.8 s; built, 2.2 s |
| QECLean | 0.4 s | 0.2 s | 1.8 MB (0.4 MB) | 0.3 s | 0.4 s |
| graphon | 0.8 s | 0.5 s | 4.8 MB (1.1 MB) | 0.6 s | 0.8 s |
| infinity-cosmos | 0.2 s | 0.04 s | 0.7 MB (0.13 MB) | 0.1 s; built, 4.0 s | 0.3 s; built, 0.3 s |
| cliquefree | 0.3 s | 0.06 s | 1.3 MB (0.24 MB) | 0.1 s; built, 21 s | 0.3 s; built, 0.3 s |

- **A copy** is what `tools/website.py` publishes and `tools/cache.py` saves. Those of cliquefree and infinity-cosmos hold their build and compiled blueprints, as on the demo site; their sizes are of 24 December 2026. Over the internet the time for the download is added. A web host such as GitHub Pages sends a copy compressed, at the size in brackets.
- **The page itself** is about 0.3 MB compressed. With nothing cached, over a simulated connection of 10 Mbit/s (40 ms delay), the page with its example was ready in 1.4 s, and over 1.6 Mbit/s (150 ms) in 3.1 s (24 December 2026; the median of three runs). Its scripts are fetched together; one after another, as before, the same took 7.2 and 13.2 s.
- **Reading** is most of the time for a large project. LeanBrowse reads a project again each time it opens it, and then draws the map with its boxes closed, which is quick. It reads the Lean files with a tag or a hint and those that they import, and looks up names only where a result can lead, so the rest of a large library costs little. The times in the table are from before that (25 December 2026): reading three of these projects now takes less than half as much of the processor's time.
- **A folder** was opened through the file input, as Chrome, Edge and Firefox open one: once as a fresh clone, and, for the three projects built here, once more with its `.lake` folder: 163,454 files for formal-mathfin, 148,084 for cliquefree and 32,242 for infinity-cosmos.

  The file input hands the page a list of every file in the folder, Mathlib's included, before the page can skip them. This accounts for the 4 to 26 seconds. The very first time, before the disk had them in memory, formal-mathfin took 37.

  Safari leaves out `.lake` ([Troubleshooting](limitations.md#messages-about-the-build)), so a built project opens as fast as a fresh clone, but without its build. `tools/serve.py` reads only the files it needs.

### Are the arrows right?

**Compared with Lean.** Three projects were compiled here, with `lake build :blueprint`, so the dependencies that LeanArchitect worked out from the compiled proofs are known; formal-mathfin also publishes its 435. Lean's `\uses` were read from the compiled files on their own, not by LeanBrowse (7 December 2026).

| Project | LeanBrowse read | Found | Missed | Not in Lean's own graph |
| --- | --- | ---: | ---: | ---: |
| formal-mathfin, 435 links | the source text alone | 421 | 14 | 9 |
| | the source text and the build | 431 | 4 | 0 |
| | the source text, the build and the compiled blueprint | 435 | 0 | 0 |
| cliquefree, 190 links | the source text alone | 182 | 8 | 0 |
| | with the compiled blueprint | 190 | 0 | 0 |
| infinity-cosmos, 87 links | the source text alone | 26 | 61 | 7 |
| | with the compiled blueprint | 87 | 0 | 8, each marked |

In the four that the build alone misses in formal-mathfin, no name in the source shows the dependency. Most results of infinity-cosmos are Mathlib's, and their uses lie in Mathlib's code, which the text does not show. With the compiled blueprint, a link that only the text finds stays, marked as *not in Lean's own graph* or as the author's word.

**Compared with the authors.** In two large projects the proof ideas cite the results they use. Where the citing code also names the cited result, LeanBrowse finds the link in 1,431 of 1,442 cases (HironakaLean-public) and 391 of 392 (PrimeNumberTheoremAnd), measured on 31 December 2026. These figures measure missed links, but not wrong ones.

Three compiled projects are a small sample. Projects that rely more on type classes, automation or a library may do worse without the compiled blueprint, with a build or without, because the build records what the text names, not the instances and `simp` lemmas that Lean finds by itself. So the page warns whenever it reads arrows without the compiled blueprint.

### Compared with other layout engines

[ELK](https://eclipse.dev/elk/) and [dagre](https://github.com/dagrejs/dagre) follow the same five steps. All three drew the same boxes, with everything open. Lower is better.

| Project | Crossings: ELK | dagre | ours | Bends: ELK | dagre | ours |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| HironakaLean-public | 2,335 | 4,225 | 2,492 | 3,333 | 3,770 | 3,792 |
| PrimeNumberTheoremAnd | 2,559 | 4,629 | 2,983 | 2,970 | 3,432 | 3,330 |
| formal-mathfin | 23 | 43 | 28 | 160 | 168 | 194 |
| QECLean | 39 | 77 | 43 | 188 | 236 | 238 |

ELK draws the tidiest pictures. Ours have 7–22% more crossings and 12–27% more bends (counted on 8 December 2026). In exchange, ours took 1 to 17 ms for all boxes of a project, and ELK 116 to 1,758 ms, so the map can be laid out again at every click (timed on 3 December 2026). These were runs in Node.js, with estimated text widths.

Most of the difference comes from how the map is drawn: each open box is laid out on its own, 19 to 207 boxes in these projects. A call to ELK costs about 3 ms or more however small the box, 3 to 13 ms on average in these projects; a call to ours took less than 0.2 ms on average.

Lean's order does not let LeanBrowse skip the search for cycles. Folding makes cycles that no result has ([Folding](#4-folding)), so [step 1](#step-1-no-cycles) still finds every group of entangled items.

Reading order settles which arrows are turned round. General engines choose them by a rule of thumb, and ours keeps the order in which the outline presents the results. This makes the drawing stable and the code short. It saves almost no time, because finding the cycles takes time in proportion to the size of a box either way.

## Fixed choices

Some rules rest on a number chosen by hand, not worked out. [Fixed choices](fixed-choices.md) lists each of them, with what backs it. The one measured in detail is below.

### The six characters

Without a build, LeanBrowse has to guess `h.bar` when the type of `h` is not written. On 8 December 2026 the guess was compared with what Lean itself recorded, in the three public projects that have a build: formal-mathfin, cliquefree and infinity-cosmos. There are 1,118 places where the type of `h` is not written and the build says what Lean meant.

| Guess from | Right | Wrong | Right, share |
| --- | ---: | ---: | ---: |
| 4 characters | 809 | 158 | 84% |
| 5 characters | 744 | 130 | 85% |
| **6 characters, as now** | **562** | **86** | **87%** |
| 8 characters | 504 | 57 | 90% |
| 11 characters | 418 | 2 | 99.5% |

The length of a name is a weak sign. Most wrong guesses are names that Mathlib or a structure field also uses, which the text alone cannot see: `measurable` and `integrable` have 10 characters, and of the guesses with 10 characters only 29% are right. The figure at 11 rests on a few names in one project, so it is no reason to choose 11.

Read without its build, formal-mathfin gets 84 *likely* links (10 direct, 74 through untagged declarations), of which 75 are in Lean's own graph of 435.

- Of the 84, 53 come from such guesses at 6 characters (8 direct, 45 through untagged declarations), and 44 of these are in Lean's own graph.
- The other 31 are uses of the one library declaration that formal-mathfin tags: without a build, a mention of it is matched by spelling alone. All 31 are in Lean's own graph.

infinity-cosmos gets 21 likely links, all of this second sort, of which 15 are in Lean's own graph; cliquefree gets none.

These links were counted on 9 December 2026, at the commits of the demo site, reading each project without its `.lake` folder.

With a build, LeanBrowse guesses only where the build recorded no name, for example in a file changed since the build. The compiled blueprint confirms a guess or marks it *not in Lean's own graph*, but never removes it.

## Papers

- A. V. Aho, M. R. Garey, J. D. Ullman. The transitive reduction of a directed graph. *SIAM Journal on Computing*, 1972. [doi](https://doi.org/10.1137/0201008)
- U. Brandes, B. Köpf. Fast and simple horizontal coordinate assignment. *Graph Drawing 2001*, 2002. [doi](https://doi.org/10.1007/3-540-45848-4_3)
- P. Eades, X. Lin, W. F. Smyth. A fast and effective heuristic for the feedback arc set problem. *Information Processing Letters*, 1993: step 1 as ELK does it. [doi](https://doi.org/10.1016/0020-0190(93)90079-O)
- P. Eades, N. C. Wormald. Edge crossings in drawings of bipartite graphs. *Algorithmica*, 1994. [doi](https://doi.org/10.1007/BF01187020)
- E. R. Gansner, E. Koutsofios, S. C. North, K.-P. Vo. A technique for drawing directed graphs. *IEEE Transactions on Software Engineering*, 1993. [pdf](https://graphviz.org/documentation/TSE93.pdf)
- K. Sugiyama, S. Tagawa, M. Toda. Methods for visual understanding of hierarchical system structures. *IEEE Transactions on Systems, Man, and Cybernetics*, 1981. [doi](https://doi.org/10.1109/TSMC.1981.4308636)
- R. Tarjan. Depth-first search and linear graph algorithms. *SIAM Journal on Computing*, 1972: how entangled results are found. [doi](https://doi.org/10.1137/0201010)
- T. Zhu, P. Monticone, S. Welleck, J. Avigad. LeanArchitect: automating blueprint generation for humans and AI. *ITP 2026*. [doi](https://doi.org/10.4230/LIPIcs.ITP.2026.25)
