module

public import Example.MyNat
import all Example.MyNat
import Architect

/-!
# Internals
-/

namespace MyNat

/-- Two steps of the private `succ_add`, which `import all` makes visible here. -/
@[blueprint "lem-succ-succ-add"
  (statement := /-- $(a + 2) + b = (a + b) + 2$, by \cref{MyNat.succ_add} twice. -/)]
public theorem succ_succ_add (a b : MyNat) :
    add (succ (succ a)) b = succ (succ (add a b)) := by
  rw [succ_add, succ_add]

/-- Uses `zero_add`, private by default in `Example.MyNat`; this one is private by default too. -/
@[blueprint "lem-zero-add-zero"]
theorem zero_add_zero : add zero zero = zero := zero_add zero

end MyNat
