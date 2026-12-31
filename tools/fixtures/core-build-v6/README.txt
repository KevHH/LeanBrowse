What `lake build` wrote for Core/Basic.lean of ../core-build with Lean 4.37.0, whose .ilean files are of version 6; those
in ../core-build are of version 5. Nothing else of that project is repeated here. Used by tools/tests/library-names.js,
which checks that both versions give the same names, and by tools/checks/same_reading.py.
Paths in the .trace file were replaced by /path/to/core-build-v6, and Lake's log in it by [].
To make them again: copy ../core-build elsewhere, name Lean 4.37.0 in its lean-toolchain, run `lake build`, and copy
Basic.ilean and Basic.trace of .lake/build/lib/lean/Core/.
