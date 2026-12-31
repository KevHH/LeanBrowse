module

public import Example.MyNat
import all Example.MyNat
import all Example.Visibility
import Architect

/-!
# Naming private declarations of other modules
-/

namespace MyNat

/-- Its tag names private declarations. LeanArchitect refuses that on a `public` one. -/
@[blueprint "lem-named" (uses := [succ_add]) (proofUses := [zero_add])]
theorem named (a : MyNat) : a = a := rfl

end MyNat

attribute [blueprint "lem-plain"] plain
