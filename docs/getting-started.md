# Getting started

1. [Open the example](#1-open-the-example)
2. [Open your own project](#2-open-your-own-project)
3. [Prepare a project](#3-prepare-a-project): add [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect), tag declarations, write an outline, compile the blueprint

To look at a project you need parts 1 and 2 and a web browser. Part 3 is for people who write Lean.

## 1. Open the example

From the [latest release](https://github.com/KevHH/LeanBrowse/releases/latest), download the ZIP named `LeanBrowse-v…` (not "Source code"), unpack it and double-click `index.html`.
A small project opens that proves that addition of natural numbers is commutative. In **Open to**, at the top left of the map, click **Everything**:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/example-dark.png">
  <img src="images/example-light.png" width="420" alt="A chapter box Natural numbers holds a section box Addition, which holds MyNat, add, a dashed box Helper lemmas with zero_add and succ_add, and the theorem Addition is commutative. succ_add has a dashed border. Arrows run downwards from what is needed to what uses it.">
</picture>

Click **Addition is commutative** to read it in the panel on the right. `succ_add` has a dashed border because it is `private` in Lean. The [user guide](user-guide.md) explains the rest.

> [!TIP]
> In Safari, formulas look rough when the page is opened from disk, because Safari does not load the fonts. Serve the folder instead. Run this in the LeanBrowse folder, then open `http://127.0.0.1:8000/`:
>
> ```bash
> python3 -m http.server 8000 --bind 127.0.0.1
> ```
>
> For a project of your own, serve it with [`tools/serve.py`](user-guide.md#see-your-changes) instead. This tool serves the page too, and hands over the build and the compiled blueprint, which Safari [leaves out](limitations.md#messages-about-the-build).

## 2. Open your own project

Click the project's name at the top left, choose **Open a folder…**, and pick the project's top folder: the one that holds `lakefile.toml` or `lakefile.lean`, or the one above it if `blueprint/` is there.

The browser may ask whether to "upload" the files, which is its usual word for handing files to a page. Nothing leaves your computer. The browser keeps [a copy](reference.md#opened-folders) of the files that LeanBrowse reads, so that the folder stays in the project menu.

Before it hands them over, the browser lists every file in the folder. In a built project that includes all of Mathlib in `.lake`, and it can take about 30 seconds. Meanwhile the page says that it is waiting for the browser. [`tools/serve.py`](user-guide.md#see-your-changes) is faster, as it reads only the files that LeanBrowse needs.

The note under **Open a folder…** says this in short.

When the project opens, a message says what was read:

```text
Read 2 Lean files from “first-project”: 5 results.
```

LeanBrowse opens only [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) projects. If yours is refused, the message says why, and links to part 3:

| Message | What to do |
| --- | --- |
| "none of its Lean files imports Architect" | Check that you chose the top folder. If the project does not use LeanArchitect yet, go to part 3. If it gets LeanArchitect only through another package, add `import Architect` to one of its files. |
| "it uses Verso Blueprint" | Such a project cannot be opened, because its `@[blueprint]` tag looks the same, but is not LeanArchitect's. |
| "no `@[blueprint]` tags in its … Lean files" | Tag at least one declaration: [part 3, step 2](#step-2-tag-your-declarations). |

> [!NOTE]
> The page does not follow your edits to an opened folder, and the project menu holds it as it was when you opened it. After a change, choose **Open a folder…** again. While you work on a project, the [local server](user-guide.md#see-your-changes) is easier, because the page reads the project again when a file changes.

## 3. Prepare a project

To have an AI agent do steps 1 and 2 for you, point it to [For your agent](for-your-agent.md#set-up-leanarchitect). It asks you before it changes anything.

### Step 1: add LeanArchitect

Look up your project's Lean version in the file `lean-toolchain`. For `leanprover/lean4:v4.37.0` it is `v4.37.0`.
Then add [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) to your lakefile, with the same version:

```toml
# lakefile.toml
[[require]]
name = "LeanArchitect"
git = "https://github.com/hanwenzhu/LeanArchitect.git"
rev = "v4.37.0"
```

```lean
-- or lakefile.lean
require LeanArchitect from git
  "https://github.com/hanwenzhu/LeanArchitect.git" @ "v4.37.0"
```

If the project uses Mathlib, put this before the `require` for Mathlib. Both need the package `batteries`, and Lake takes the version that the last `require` asks for.

Download it and compile your project. In a project that uses Mathlib, run `lake exe cache get` before `lake build`. This downloads Mathlib's compiled files instead of compiling them, which would take hours.

```bash
lake update LeanArchitect
lake build
```

> [!WARNING]
> If the two versions differ, `lake update` changes your `lean-toolchain` to LeanArchitect's version. Lake reports this in a line that starts with `info: updating toolchain`. LeanArchitect has a [git tag for most Lean versions from v4.25.0 on](https://github.com/hanwenzhu/LeanArchitect/tags). A very new Lean may not have one yet.

### Step 2: tag your declarations

Write `import Architect` at the top of the file, and `@[blueprint …]` before each declaration that the map should show:

```lean
import Architect

/-- Doubling a number. -/
@[blueprint "def:double"
  (statement := /-- The double of $n$ is $n + n$. -/)]
def double (n : Nat) : Nat := n + n

@[blueprint "thm:double-even"
  (statement := /-- The double of $n$, as in \cref{def:double}, is even. -/)
  (proof := /-- By definition it is $2n$. -/)]
theorem double_even (n : Nat) : double n % 2 = 0 := by
  unfold double
  omega
```

- The text in quotes is a label. You can refer to it with `\cref`. Without a label, the full Lean name is used, with [two exceptions](reference.md#tag-fields): a private declaration and an instance without a name.
- In a file that starts with `module`, a declaration is private unless it says `public`. Mark tagged results `public`, put them in a `public section`, or give each a label. LeanArchitect refuses a private result with `/-- … -/` comments between the tactics of its proof: make it `public`, or write its proof idea in the tag's `proof` instead.
- `statement` and `proof` are for people, and hold ordinary words with LaTeX formulas.
- You do not list what a result uses. LeanBrowse finds `double` in the code of `double_even` and draws the arrow.

The [reference](reference.md#tag-fields) lists the other fields. You can also tag a declaration from another file, with a line such as `attribute [blueprint "thm:main"] My.main_theorem`.

> [!IMPORTANT]
> **If you forget `import Architect`, Lean's error does not mention it.** The error depends on how the tag starts:
>
> | Tag | Lean's error |
> | --- | --- |
> | `@[blueprint (statement := …` | `unexpected identifier; expected prio` |
> | `@[blueprint "thm:main" …` | `unexpected token; expected ']'` |
> | `@[blueprint]` | ``Unknown attribute `[blueprint]` `` |
>
> Lean does not know the word `blueprint` without the import, so it reads the tag like `@[simp]`. After `simp` there may be a number, the priority, as in `@[simp 1100]`. "Expected prio" means that Lean looked for that number.
>
> If the import itself fails with `unknown module prefix 'Architect'`, LeanArchitect is not installed yet. Do step 1.

Where a statement or a proof idea refers to another result, write `\cref{label}`, as `thm:double-even` does. LeanBrowse makes each reference clickable.

The reference is also an arrow if Lean lets this result see the one it names ([what a declaration can see](algorithms.md#1-from-text-to-arrows)). That is so if the result it names

- comes earlier in the same file, or is in the same `mutual` block,
- is not private and is in a file that this one imports, or
- is private and is in a file that this one imports with `import all`.

To have an AI agent add such references to your text, point it to [For your agent](for-your-agent.md#labels-and-cross-references).

### Step 3: write an outline (optional)

Without an outline, the map has a box for each file with results, inside boxes for its folders ([which ones](fixed-choices.md#outline-and-kinds)). To have chapters, write `blueprint/src/content.tex`:

```latex
\chapter{Doubling}
This chapter is about even numbers.

\section{Definition and first result}
\inputleanmodule{MyProject.Basic}
```

`\inputleanmodule` puts all results of a Lean file at that place. `MyProject.Basic` is the file `MyProject/Basic.lean`. To place one result, write `\inputleannode{thm:double-even}`.

If you already have a blueprint made with [leanblueprint](https://github.com/PatrickMassot/leanblueprint), this is the same file, and LeanBrowse reads the project's title from the `web.tex` beside it.
Your own macros there, such as `\newcommand{\R}{\mathbb{R}}`, are used in formulas.
Statements that exist only in LaTeX are not drawn, and the start panel counts them. LeanArchitect's README shows [how to convert them](https://github.com/hanwenzhu/LeanArchitect#converting-from-existing-blueprint-format).

### Step 4: compile the blueprint and open it

Open the folder in LeanBrowse, as in [part 2](#2-open-your-own-project). Results that the outline does not place are in a last chapter called **Not placed in the blueprint**. Results that it places before its first chapter are listed in Contents as **Outside any chapter**.

For the best map, run this before you open the folder, in the folder that holds the project's `lakefile.lean` or `lakefile.toml`. In some projects that is a subfolder, such as `lean/`:

```bash
lake build :blueprint
```

It is the only command LeanBrowse needs. In a project that uses Mathlib, `lake exe cache get` must have run first, as in step 1, so that Mathlib's compiled files are there.

`lake build :blueprint` compiles the project first, as `lake build` does, and then LeanArchitect writes what each result uses, and `\leanok` where there is no `sorry`. From the build, LeanBrowse learns which declaration each name in the code means and which library it comes from. From what LeanArchitect wrote, the compiled blueprint, it takes Lean's own arrows. You do not have to run `lake build` before it.

Without the compiled blueprint, the arrows are read from the text, and from the build if there is one, such as that of `lake build` in step 1, and the page warns you of this. Safari does not hand the `.lake` folder to the page, so open a built project with [`tools/serve.py`](user-guide.md#see-your-changes), or in Chrome, Edge or Firefox ([why](limitations.md#messages-about-the-build)).

When you change a Lean file later, run the command again. Until then, LeanBrowse does not use the compiled blueprint for that file, nor for those that import it: [how fresh it must be](algorithms.md#which-source-decides). With an older Lake, the page asks you to delete the folder `.lake/build/blueprint` before you run the command again.

A complete small project to copy from is in `examples/first-project`: its [`lakefile.toml`](../examples/first-project/lakefile.toml), and its results in [`Example/MyNat.lean`](../examples/first-project/Example/MyNat.lean).
