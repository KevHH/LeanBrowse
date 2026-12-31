module

/-!
# What Lean makes private in a `module` file

Untagged: tools/tests/library-names.js compares the name LeanBrowse gives each declaration with the one in the build.
-/

theorem plain : True := trivial
public theorem shown : True := trivial
private theorem hidden : True := trivial
protected theorem Name.guarded : True := trivial
public protected theorem Name.shownGuarded : True := trivial
public instance shownInstance : Inhabited Nat := ⟨1⟩
structure Plain where
  x : Nat

@[simp] public
theorem onItsOwnLine : True := trivial

namespace Inner
theorem inNamespace : True := trivial

public section
  open Nat
def inPublic : Nat := 1

section Nested
def nested : Nat := 1
private def nestedPrivate : Nat := 1
namespace Deep
def deep : Nat := 1
end Deep
end Nested

mutual
theorem first : True := trivial
theorem second : True := trivial
end
end

theorem after : True := trivial

@[expose] public noncomputable section Foo.Bar
  open Nat
def inBar : Nat := 1
end Bar
def inFoo : Nat := 1
end Foo
end Inner

theorem _root_.rooted : True := trivial
