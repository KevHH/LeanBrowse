module

public import Example.MyNat
import Architect
meta import Example.Tactic

/-!
# Doubling
-/

public section

namespace MyNat

/-- Doubling: `a.double` is `a + a`. Public, as it stands in a `public section`. -/
@[blueprint "def-double"
  (statement := /-- The double of $a$ is $a + a$, as in \cref{def-nat-add}. -/)]
def double (a : MyNat) : MyNat := a.add a

/-- Unfolding `double`, by the tactic of `Example.Tactic`. -/
theorem double_eq (a : MyNat) : a.double = a.add a := by nat_rfl

/-- Doubling the successor. -/
@[blueprint "thm-double-succ"
  (statement := /-- $2(a + 1) = 2a + 2$. -/)
  (proof := /-- By \cref{MyNat.add_comm}. -/)]
theorem double_succ (a : MyNat) : (succ a).double = succ (succ a.double) := by
  rw [double_eq, double_eq, add, add_comm (succ a) a, add]

end MyNat

end

noncomputable section

/-- Some natural number, chosen without computing it. -/
@[blueprint "def-some-nat"]
public def someNat : MyNat := Classical.choice ⟨MyNat.zero⟩

/-- The double of `someNat` exists. -/
@[blueprint "thm-some-nat-double"
  (statement := /-- The double of \cref{def-some-nat} is some natural number. -/)]
public theorem someNat_double : ∃ b : MyNat, someNat.double = b := ⟨_, rfl⟩

end
