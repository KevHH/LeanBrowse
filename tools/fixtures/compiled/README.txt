A copy of examples/first-project with a second file, Example/Extra.lean, of cases for the compiled blueprint:
unfinished results (sorry in an untagged helper, admit, sorry_using, an instance Lean finds by itself), an axiom,
an instance used without its name, a simp lemma the proof names but does not use, a `-name` and a `uses` field.
Labels have no colons, so that the files below can be checked out on any system. Here succ_add is neither private
nor labelled, as Example/Extra.lean uses it.

.lake/build/blueprint/ is what `lake build :blueprint` wrote for it with Lean 4.31.0 and LeanArchitect v4.31.0,
with the absolute path of the folder it was built in replaced by /path/to/compiled. Used by tools/tests.html and
tools/check.py to test reading LeanArchitect's compiled blueprint (js/parser/compiled.js).
If you edit the Lean files, copy this folder elsewhere, run `lake build :blueprint` there (it needs LeanArchitect
from the internet), and copy the new .lake/build/blueprint/**/*.tex over the old ones.

The .trace files in .lake/build/lib/lean/ and .lake/build/blueprint/module/ are Lake's notes of what it built each
module from. They were written in the form Lake 4.31.0 gives them, after a real trace of Lake 4.31.0, with paths
under /path/to/compiled. The hash of each Lean file's text in them is Lake's real one (Hash.ofText); the other
hashes are stand-ins, but each module's depHash in lib/lean is the one that its blueprint trace names, as after a
complete `lake build :blueprint`. If you edit a Lean file, put the hash that js/parser/build.js lakeHash() gives for
its new text in place of the old one in its .trace, or the tests will find that file changed since its build.
