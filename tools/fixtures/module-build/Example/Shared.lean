import Architect
import Example.MyNat

/-!
# One label for two declarations

The first has no proof part, so LeanArchitect leaves out the proof part of the second.
-/

namespace MyNat

/-- A definition and a theorem with one label. -/
@[blueprint "shared-twice"
  (statement := /-- Twice $a$ is $a + a$, and $a + b = b + a$. -/)]
def twice (a : MyNat) : MyNat := a.add a

@[blueprint "shared-twice"]
theorem twice_swap (a b : MyNat) : a.add b = b.add a := add_comm a b

end MyNat
