A tiny Lean 4.36.0 project with no dependencies, together with the .ilean files that `lake build` wrote for it.
Used by tools/tests.html and tools/check.py to test reading library names from a build.
If you edit Core/Basic.lean, run `lake build` here and copy the new .lake/build/lib/lean/**/*.ilean over the old ones.
Core/Blueprint.lean tags the examples with `attribute [blueprint] …`, because LeanBrowse draws tagged declarations only.
Core.lean does not import it, so `lake build` skips it (it would need LeanArchitect) and it has no .ilean file.
The .trace files beside the .ilean files are Lake's notes of what it built each module from, written in the form
that Lake gives them, with paths under /path/to/core-build. The hash of each Lean file's text in them is Lake's real
one (Hash.ofText); the other hashes, and the commit of Lean 4.36.0, are stand-ins. If you edit a Lean file, rebuild
and copy the new .trace files too, with the paths replaced.
