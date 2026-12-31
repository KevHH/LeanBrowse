A project of Lean's module system (files that start with `module`), with what `lake build Example Example.Shared` and
`lake build Example:blueprint Example.Shared:blueprint` wrote for it with Lean 4.37.0 and LeanArchitect v4.37.0.
Used by tools/tests.html to test which declarations are private, `import all`, .ilean files of version 6, and the
labels in the compiled blueprint, and by tools/checks/same_reading.py. Labels have no colons, so that the files can be
checked out on any system.

Example/MyNat.lean       examples/first-project as modules: `public`, and private with and without the word
Example/Double.lean      `public section`, and results that use the others
Example/Internals.lean   `import all`, which shows it the private declarations of Example/MyNat.lean
Example/Named.lean       a tag that names private declarations, and `attribute [blueprint]` on one
Example/Visibility.lean  untagged: each way to make a declaration public or private
Example/Shared.lean      one label for a definition and a theorem; no `module` file, and not imported by Example.lean

Of .lake/build, only the .ilean, .trace and .tex files are kept that LeanBrowse reads. Paths in them were replaced by
/path/to/module-build, and Lake's log in the .trace files by []. If you edit a Lean file, build a copy of this folder
elsewhere and copy the new files, with the paths replaced.
