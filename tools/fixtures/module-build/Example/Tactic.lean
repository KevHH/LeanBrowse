module

/-!
# A small tactic
-/

/-- `nat_rfl` closes a goal by `rfl`. -/
macro "nat_rfl" : tactic => `(tactic| rfl)
