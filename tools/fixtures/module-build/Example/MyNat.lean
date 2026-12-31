module

public import Architect

/-!
# A tiny natural-number API
-/

/-- Unary natural numbers. -/
@[blueprint
  (statement := /-- A natural number is either zero or the successor of a natural number. -/)]
public inductive MyNat : Type where
  | zero : MyNat
  | succ : MyNat → MyNat

namespace MyNat

/-- Addition, by recursion on the second argument. -/
@[expose, blueprint "def-nat-add"
  (statement := /-- Natural number addition, written $a + b$. -/)]
public def add (a b : MyNat) : MyNat :=
  match b with
  | zero => a
  | succ b => succ (add a b)

-- The next line is a LeanBrowse display hint. Lean ignores it, like any comment. Written before a
-- `section`, it puts every result of that section into one box on the map, called "Helper lemmas".
-- leanbrowse: cluster = Helper lemmas
section Helpers

/-- Private by default: no `public` in front. -/
@[simp, blueprint
  (latexEnv := "lemma")
  (statement := /-- For any natural number $a$, $0 + a = a$, where $+$ is \cref{def-nat-add}. -/)
  (proof := /-- Induction on $a$. -/)]
theorem zero_add (a : MyNat) : add zero a = a := by
  induction a <;> simp [*, add]

/-- Private, written out. -/
@[blueprint
  (latexEnv := "lemma")
  (statement := /-- For any natural numbers $a, b$, $(a + 1) + b = (a + b) + 1$. -/)
  (proof := /-- Induction on $b$. -/)]
private theorem succ_add (a b : MyNat) : add (succ a) b = succ (add a b) := by
  induction b <;> simp [*, add]

/-- Private, written out, in both twins. -/
@[blueprint
  (latexEnv := "lemma")
  (statement := /-- For any natural number $a$, $a + 0 = a$. -/)]
private theorem add_zero_eq (a : MyNat) : add a zero = a := rfl

end Helpers

-- Written before a single result, above its tag or its docstring, a hint is for that result alone.
-- This one draws it larger.
-- leanbrowse: size = large
@[blueprint
  (title := /-- Addition is commutative -/)
  (statement := /-- For any natural numbers $a, b$, $a + b = b + a$. -/)
  (proof := /-- Induction on $b$, using \cref{MyNat.zero_add} and \cref{MyNat.succ_add}. -/)]
public theorem add_comm (a b : MyNat) : add a b = add b a := by
  induction b with
  | zero => rw [add_zero_eq]; simp
  | succ b ih => simp [add, succ_add, ih]

end MyNat
