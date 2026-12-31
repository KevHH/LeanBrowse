# Instructions for an agent

This page is for an AI agent, or a person, who prepares a Lean project for LeanBrowse. It holds two tasks, each with a request to give your agent:

1. [Set up LeanArchitect](#set-up-leanarchitect), in a project that does not use [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) yet, so that LeanBrowse can open it.
2. [Labels and cross-references](#labels-and-cross-references), in a blueprint that uses LeanArchitect already, so that LeanBrowse shows it well.

If you were given this page without being told which task, ask the person.

## Set up LeanArchitect

LeanBrowse opens a project only if one of its Lean files imports `Architect`, LeanArchitect's library, and at least one declaration has an `@[blueprint]` tag. This task sets that up in a project that does not have them yet. Give it to your agent with a request such as:

> In this project, follow "Set up LeanArchitect" in LeanBrowse's docs/for-your-agent.md.

[Getting started](getting-started.md#3-prepare-a-project), part 3, explains the setup for people, and its steps are the ones to follow. This part adds what to ask, which version to choose, what to tag and how to check the result.

### Look at the project first

- **The person's instructions come first.** If the person you work for, or the project's own instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` and the like), say something else, follow them.
- **Verso Blueprint.** If a Lean file imports `VersoBlueprint`, stop and tell the person. LeanBrowse cannot open such a project, as its `@[blueprint]` tag looks the same but is not LeanArchitect's.
- **A blueprint made with leanblueprint**, `blueprint/src/content.tex` with `\lean{…}` in it. Tell the person before you go on. LeanArchitect's README has [a script that converts it](https://github.com/hanwenzhu/LeanArchitect#converting-from-existing-blueprint-format), which changes Lean and LaTeX files in place. It needs `pip3 install loguru pydantic` and a branch without uncommitted changes, so only the person can choose it.

  If they want no conversion, ask whether each declaration that a `\lean{…}` names should get the `\label` that the outline gives it.
- **LeanArchitect already there.** If `lake-manifest.json` lists LeanArchitect, the project has it, directly or through another package, and you skip [Add LeanArchitect](#add-leanarchitect). If its Lean files have `@[blueprint]` tags too, you skip [Tag the results](#tag-the-results) as well. One of its Lean files must still import `Architect`. If none does, add `import Architect` to one of them, as [Getting started](getting-started.md#2-open-your-own-project) says. Either way, ask first, as below.

### Ask before you change anything

This task changes the lakefile, `lake-manifest.json` and some Lean files, and it builds the project. **Ask the person first**, and say what that means:

- Lake downloads LeanArchitect from GitHub, with the two packages it needs, `batteries` and `Cli`.
- `lake build` compiles the project, which takes minutes. It runs the project's code, as every build does.
- In a project that uses Mathlib, `lake exe cache get` must run first. It downloads Mathlib's compiled files, and `.lake` grows to some 8 to 10 GB ([measured](#first-ask-whether-you-may-build-the-blueprint)). Without them, Mathlib is compiled, which takes hours. `lake update LeanArchitect` may start this download by itself.

You could ask, for example:

> May I set up LeanArchitect in this project, so that LeanBrowse can open it? I would add it to the lakefile, download it from GitHub, add `import Architect` and `@[blueprint]` tags to some Lean files, and run `lake build`, which compiles the project and takes some minutes. I would change no statement, proof or name.

In a project that uses Mathlib, add: "First I would download Mathlib's compiled files, some 8 to 10 GB in `.lake`."

If the person says no, stop. Without LeanArchitect, LeanBrowse cannot open the project.

### Add LeanArchitect

[Step 1](getting-started.md#step-1-add-leanarchitect) of Getting started gives the lakefile lines and the commands. Do it in this order.

**First, check the version.** Take the project's Lean version from `lean-toolchain`. LeanArchitect has a git tag for most Lean versions from v4.25.0 on, but a very new Lean may not have one yet. This command prints the tag `v4.37.0` if it exists, and nothing if not:

```bash
git ls-remote --tags https://github.com/hanwenzhu/LeanArchitect.git v4.37.0
```

If there is no tag for the project's version, stop and tell the person. Never change `lean-toolchain` to fit LeanArchitect.

**Then look for the manifest.** If there is no `lake-manifest.json`, the project has not been built with Lake yet. Stop, and ask the person to run `lake build` once, or to let you run it. Without a manifest, that build chooses every package's version afresh and may change `lean-toolchain`. Tell the person what it printed, then go on.

**Then copy three files.** Copy the lakefile, `lake-manifest.json` and `lean-toolchain` to a folder outside the project. Whenever a step below says to put them back, copy all three back from there. Do not use `git checkout` for this, which would also drop changes that the person has not committed.

**Then add LeanArchitect.** Add step 1's lakefile lines as they are, with `rev` set to the tag, before every other `require` in the lakefile, or after the package's own settings if there is none. Run `lake update LeanArchitect`, as step 1 does, and never `lake update` alone, which updates every package, Mathlib too.

**Then compare** `lake-manifest.json` with the copy. LeanArchitect, `batteries` and `Cli` may be new, but every package that was there before keeps its `rev`. If a `rev` changed, or Lake printed a line that starts with `info: updating toolchain`, put the three files back, and tell the person.

**Then build.** In a project that uses Mathlib, run `lake exe cache get` first, as step 1 says. Then run `lake build`. If it fails, stop, show the person the error, and offer to put the three files back. Do not change the project's code, `lean-toolchain` or packages to make it pass.

### Tag the results

Follow [step 2](getting-started.md#step-2-tag-your-declarations). Write `import Architect` at the top of each file that gets tags, with its other imports. Write `@[blueprint "label"]` before each declaration that the map should show, after its docstring if it has one. A declaration with attributes already gets the tag among them, as in `@[simp, blueprint "lem:zero-add"]`.

In a file that starts with `module`, a declaration is private unless it says `public` or stands in a `public section`. Give every tag there a label, and change no declaration to `public` without asking. LeanArchitect refuses a private result with `/-- … -/` comments between the tactics of its proof. Write the proof idea of such a result in the tag's `proof`.

- **What to tag.** The results that the person wants on the map, so ask. If they leave it to you, choose the main theorems, and the definitions and lemmas of this project that their statements and proofs use directly. List them, and wait for a yes before you write tags. Name the others in your report.
- **Labels.** One pattern for all, such as `def:`, `lem:` or `thm:` and the name in words joined by hyphens, as in `thm:double-even`. Use letters, digits, `:`, `-`, `_` and `.` only. Use each label once, as declarations with the same label become one result. Where two names are alike, add a word of the namespace.
- **No new text.** Add no `statement`, `proof` or `title` unless the person asks, as these are the author's words. Without a `statement`, LeanBrowse shows the declaration's docstring.
- **Nothing else changes.** No statement, proof, name or other import. Write no outline either, unless the person asks: without one, the map has a box for each file ([step 3](getting-started.md#step-3-write-an-outline-optional)).

### Check the setup

Build only with the person's agreement, as above.

1. `lake build` passes. If a tag gives an error such as `expected prio`, its file lacks `import Architect`. Step 2 has a table of these errors. For any other error at a tag, take that tag out, or stop and ask. Never change the project's code to make the build pass.
2. If the person agrees, `lake build :blueprint` passes too. It writes the compiled blueprint into `.lake`, from which LeanBrowse takes Lean's own arrows ([step 4](getting-started.md#step-4-compile-the-blueprint-and-open-it)).
3. LeanBrowse recognises the project. If you have LeanBrowse's download, run this in its folder, with the project's top folder, and an empty folder outside the project for the copy that `tools/cache.py` saves.

```bash
python3 tools/cache.py path/to/project --out path/to/empty-folder
```

It runs nothing from the project, and writes only into that folder, which you can delete afterwards. If a Lean file imports `Architect` and none imports `VersoBlueprint`, it prints `Read … Lean files` and `Saved …`. If not, it prints `Nothing was saved from …` and the reason, such as `no .lean file in it imports Architect`. It does not look for tags, and LeanBrowse opens a project only if it has at least one.

If the person wants the setup undone, put the three files back, and take out the `import Architect` lines and tags that you added.

### Report what you changed

Tell the person:

- each file you changed: the lakefile, `lake-manifest.json`, and each Lean file with `import Architect`, with the labels of its new tags;
- where the copy of the three files is;
- which checks you ran and what they printed, and which you did not run;
- what else could be tagged.

They can then open the project, as in [Getting started](getting-started.md#2-open-your-own-project). Once it opens, [Labels and cross-references](#labels-and-cross-references) is the next task, if they want it.

## Labels and cross-references

This part is for an AI agent, or a person, who improves the text of a [LeanArchitect](https://github.com/hanwenzhu/LeanArchitect) blueprint so that LeanBrowse shows it well. Give it to your agent with a request such as:

> In this project, follow "Labels and cross-references" in LeanBrowse's docs/for-your-agent.md.

The task is to do one thing: where the text of a result refers to another result, make the reference explicit with a label and `\cref`. LeanBrowse makes each such reference clickable, and draws it as an arrow on the map where it can, so the reader sees what each result is built on. Everything else stays as the author wrote it.

### Rules

1. **The person's instructions come first.** If the person you work for, or the project's own instructions (`AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` and the like), say something else, follow them.
2. **Change only references and labels.** Do not change Lean code, proofs, names, imports, a statement's wording, titles, `latexEnv`, settings, or the outline's headings and order. Keep the author's line breaks, spelling and style.
3. **Add, do not rewrite.** Attach a reference to words that are already there. Write a new sentence only if the person asks for one.
4. **Never rename or remove a label.** Links to the map, other blueprints and the author's own `\ref`s use it.
5. **Do not add `uses` or `proofUses`** to a tag unless the person asks. Those fields change Lean's own graph, the dependencies that LeanArchitect writes into the compiled blueprint, not only what LeanBrowse shows.
6. **Report what you changed**: each reference and label you added, by file and result.

### First, ask whether you may build the blueprint

The text shows only what the authors wrote. Lean also knows which results each proof actually uses, including those that no word of the code names, such as an instance or a lemma that `simp` finds by itself. One command makes LeanArchitect write that down:

```bash
lake build :blueprint
```

**If you can run commands in the project, ask the person first.** Do not run it on your own. It compiles the whole project, which takes minutes, and hours if Mathlib itself has to be compiled. When the project uses Mathlib, it writes some 8 to 10 GB into `.lake` (measured in cliquefree and formal-mathfin on 9 December 2026), and it runs the project's code. In a project that uses Mathlib, `lake exe cache get` before it downloads Mathlib's compiled files instead of compiling them.

You could ask, for example:

> May I run `lake build :blueprint` in the project? It compiles the project, which takes some minutes and some 8 to 10 GB in `.lake`, and changes no file of yours. Then I can see which results each proof uses, in Lean's own words, and cite the right ones.

What it gives you, if the person agrees:

- For each result, a file in the `.lake` folder beside the lakefile: for a result labelled `lem:x` whose tag is written in the module `A.B`, `.lake/build/blueprint/module/A/B.artifacts/lem:x.tex`.
- In that file, a `\uses{…}` line, the first after `\begin{…}`, which lists the results that the compiled statement uses, or, for a result without a proof part, such as a definition, those that the whole declaration uses. The `\uses{…}` after `\begin{proof}` lists those that the proof adds. They include what the tags' `uses` add.
- `\leanok` in those files where there is no `sorry`.
- In LeanBrowse, Lean's own arrows. Without the compiled blueprint, the page warns that its arrows are read from the source text, not from the compiled blueprint.

A description such as "by the previous lemma" can be matched to a label in those lists, and a reference that you add can be checked against them. The rules above still hold. The lists say what a proof uses, not what its text should say, so add references only where the words are already there, unless the person asks you to complete the proof ideas.

If the person says no, or you cannot run commands, work from the text alone, as below.

### Where a reference counts

| Where the text is | What LeanBrowse makes of `\cref{…}` there |
| --- | --- |
| The tag's statement: `(statement := /-- … -/)` | A clickable reference, and an arrow for the statement. |
| The tag's proof: `(proof := /-- … -/)`, or `/-- … -/` comments between the tactics of the proof when the tag has no `proof` | A clickable reference, and an arrow for the proof. |
| The declaration's own docstring, the `/-- … -/` above the tag | Nothing: LeanBrowse shows it as plain text, so the command would show as typed. Lean's tooltips show it too. **Do not put references here.** |
| The tag's `title` | On a box and in lists, only the bare label. In the details panel's heading and the headings of Read's cards, a clickable reference; the hover card shows it too, but closes before it can be clicked. **Do not put references here.** |
| The text of the outline, `blueprint/src/content.tex` or the file that the project's `leanbrowse.json` names, between results | A reference to click in the Read view. No arrow. |

A reference in a statement or a proof is drawn as a dependency. If the Lean code also uses that result, the arrow is solid and the details panel says *cited*. If it does not, the arrow is dotted with a hollow head, because only the author states the link.

A reference can be clicked but is not an arrow when Lean would not let this result see the one it names: one that comes later in the same file, outside a `mutual` block that holds both; a private one in another file, unless this file imports that one with `import all`; or one in a file that this one does not import.

So, in a statement or a proof, cite what that statement or proof relies on. A comparison, such as "unlike \cref{…}", or "see also", belongs in the text of the outline, or stays without a link.

### Which label to cite

| The result | Cite it as |
| --- | --- |
| Its tag has a label: `@[blueprint "lem:zero-add" …]`, or `(latexLabel := "lem:zero-add")` | `\cref{lem:zero-add}` |
| Its tag has no label | its full Lean name, with the namespace: `\cref{MyNat.zero_add}`. For a private declaration, also one that is private only because its file starts with `module`, `_private.<Module>.0.<name>`, such as `\cref{_private.Example.MyNat.0.MyNat.helper}` |
| An instance without a name, whose tag has no label | Nothing yet: LeanBrowse calls it `<Module>.instance@L<line>`, which changes when lines above it are added or removed, and LeanArchitect's LaTeX does not know that name. Give it a label first ([When to add a label](#when-to-add-a-label)), or leave the words without a reference |
| A chapter or section of the outline with `\label{sec:addition}` right after its heading | `\ref{sec:addition}` |

Do not cite an equation label, a library declaration that the project does not tag, or a statement written only in LaTeX in the outline. LeanBrowse does not draw those, so it shows their label in grey.

To list the labels of a project, run this in its folder. It skips `.lake`, where the packages are, and finds a label on the line after `@[blueprint` too, and in `@[blueprint? …]`:

```bash
python3 - <<'EOF'
import pathlib, re
for path in sorted(pathlib.Path('.').rglob('*.lean')):
    if '.lake' not in path.parts:
        text = path.read_text(encoding='utf-8')
        for match in re.finditer(r'blueprint\s*\??\s*"([^"]+)"|latexLabel\s*:=\s*"([^"]+)"', text):
            print(path, match.group(1) or match.group(2))
EOF
```

### When to add a reference

| The text says | Change it to |
| --- | --- |
| a number: "by Lemma 2.3" | "by \cref{lem:x}": LeanBrowse writes the kind and the number itself, and they stay right when results move |
| the kind, then a number: "Lemma~2.3" | "Lemma~\ref{lem:x}", which keeps the author's word |
| a description: "by the previous lemma", "the bound above" | the same words with the reference after them: "by the previous lemma (\cref{lem:x})" |
| a name: "by the Cauchy–Schwarz inequality", for a result of this project | "by the Cauchy–Schwarz inequality (\cref{thm:cs})" |
| nothing, although the Lean proof uses a tagged result | leave it, unless the person asks you to complete the proof ideas |

`\cref`, `\Cref` and `\autoref` show the kind and the number, as in "Lemma 2.3". `\ref` shows the number only. If the project already prefers one of them, use that one. `\cref{a,b}` cites several results at once.

### When to add a label

Cite a result without a label by its Lean name. Give it a label only if the project labels its results, then:

- Follow the project's pattern, for example `thm:`, `lem:` or `def:` and words joined by hyphens. If the project has no pattern, do not invent one: cite Lean names.
- Use letters, digits, `:`, `-`, `_` and `.` only. A comma separates labels in `\cref{a,b}`, and LeanArchitect writes a file for each label, in which `/` would make a folder.
- Once a result has a label, its Lean name is no longer a label in LeanArchitect's LaTeX. Change every reference to it by Lean name into the new label: `\cref`, `\ref` and `\inputleannode{…}` in the Lean files and in the outline, and quoted names in `uses := ["…"]`. A name without quotes in `uses` is a Lean name, and stays. A link to the map that names the result by its Lean name, `…#project/map/MyNat.zero_add`, stops working. Mention this in your report.

### How to write it in Lean

- Inside `/-- … -/`, write one backslash: `\cref{lem:x}`. Never write `-/`, which ends the comment, nor `/-`, which opens another inside it: Lean comments nest.
- Inside a Lean string, `"…"`, a backslash is written `\\`. References belong in the tag's statement and proof, in the proof's comments between tactics, and in the outline, none of which is a Lean string, so you should not need this.
- Put the reference in the line where the words are, and keep the comment's layout.

### Example

A result of the [example project](../examples/first-project/Example/MyNat.lean), as it could have been written without references. Before:

```lean
@[blueprint
  (title := /-- Addition is commutative -/)
  (statement := /-- For any natural numbers $a, b$, $a + b = b + a$. -/)
  (proof := /-- Induction on $b$, using the two lemmas above. -/)]
theorem add_comm (a b : MyNat) : add a b = add b a := by
```

After: two references, and nothing else changed.

```lean
@[blueprint
  (title := /-- Addition is commutative -/)
  (statement := /-- For any natural numbers $a, b$, $a + b = b + a$. -/)
  (proof := /-- Induction on $b$, using the two lemmas above (\cref{MyNat.zero_add} and \cref{lem:succ-add}). -/)]
theorem add_comm (a b : MyNat) : add a b = add b a := by
```

The first lemma has no label, so its Lean name is cited. The second is private and has one, `lem:succ-add`.

In LeanBrowse the proof then reads "using the two lemmas above (Lemma 1.3 and Lemma 1.4)". Each is a clickable reference, and the details panel lists both as *cited*. It also says *not found in the code* for the first, because `simp` uses that lemma without naming it, so its arrow is dotted. The reference is still right. It shows the reader a dependency that the code hides.

### Check your work

- Every label you cited is in the list above, is a Lean name of a tagged declaration without a label (`_private.<Module>.0.<name>` if it is private; never an instance without a name), or is a heading's `\label`.
- Open the project in LeanBrowse ([Getting started](getting-started.md#2-open-your-own-project)). A reference that it cannot find is grey, with the tooltip "No result with this label".
- On the start panel, **About the links** counts the citations of other results in statements and proof ideas, and for how many of them the code shows the link too.
- If you may build the project, `lake build :blueprint` still succeeds. A doc comment that you broke stops it. That run also lets LeanBrowse use the compiled blueprint again for the files you changed, and for those that import them: [how fresh it must be](algorithms.md#which-source-decides). Only if Lake left no fingerprints in the `.trace` files beside its build, as an older Lake does, delete the folder `.lake/build/blueprint` before it.
