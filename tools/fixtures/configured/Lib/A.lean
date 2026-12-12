import Architect

/-! # A configured project -/

@[blueprint (statement := /-- A number. -/)]
def a : Nat := 1

@[blueprint (statement := /-- It is one. -/)]
theorem a_eq : a = 1 := rfl

@[blueprint (statement := /-- A routine helper. -/)]
theorem a_pos : 0 < a := by decide
