import Example.MyNat
import Architect

/-!
# Cases for reading LeanArchitect's compiled blueprint
-/

namespace MyNat

/-- Not finished, and not tagged. -/
theorem helper_unfinished (a : MyNat) : add a zero = a := by
  sorry

/-- An untagged step that passes the unfinished helper on. -/
theorem helper_step (a : MyNat) : add a zero = a := helper_unfinished a

@[blueprint "lem-through-helper" (statement := /-- Uses an unfinished helper, through another. -/)]
theorem through_helper (a : MyNat) : add a zero = a := helper_step a

@[blueprint "lem-finished" (statement := /-- Finished: sorry is only in a comment and a string. -/)]
theorem finished (a : MyNat) : add a zero = a := by
  -- sorry
  have _note : String := "sorry"
  rfl

@[blueprint "lem-admit" (statement := /-- Not finished: admit. -/)]
theorem with_admit (a : MyNat) : add zero a = a := by
  admit

@[blueprint "lem-sorry-using" (statement := /-- Not finished: sorry_using. -/)]
theorem with_sorry_using (a b : MyNat) : add a b = add b a := by
  sorry_using [add_comm]

@[blueprint "lem-through-tagged" (statement := /-- Finished: the unfinished result it uses is tagged. -/)]
theorem through_tagged (a : MyNat) : add zero a = a := with_admit a

@[blueprint "ax-assumed" (statement := /-- Assumed, never proved. -/)]
axiom assumed (a : MyNat) : add a a = add a a

@[blueprint "inst-zero" (statement := /-- A zero. -/)]
instance : Zero MyNat := ⟨zero⟩

@[blueprint "lem-uses-instance" (statement := /-- Uses the instance without naming it. -/)]
theorem uses_instance : (0 : MyNat) = zero := rfl

/-- An unfinished instance, which Lean finds by itself. -/
instance : One MyNat := sorry

@[blueprint "lem-unfinished-instance" (statement := /-- Not finished, through an instance it never names. -/)]
theorem uses_unfinished_instance : (1 : MyNat) = (1 : MyNat) := rfl

@[blueprint "lem-unused-simp" (statement := /-- The proof names a lemma that simp does not use. -/)]
theorem unused_simp (a : MyNat) : add a zero = a := by
  simp [add, succ_add]

@[blueprint "lem-excluded" (statement := /-- The author hides a link that the code has. -/)
  (proofUses := [-zero_add])]
theorem excluded (a : MyNat) : add zero a = a := zero_add a

@[blueprint "lem-author" (statement := /-- The author adds a link that the code lacks. -/)
  (uses := [succ_add])]
theorem author_only : True := trivial

end MyNat
