/-!
# Core-only examples
-/

namespace Demo

/-- Doubling. -/
def double (n : Nat) : Nat := n + n

theorem double_eq (n : Nat) : double n = 2 * n := by
  unfold double
  omega

theorem swap_add (a b : Nat) : a + b = b + a := Nat.add_comm a b

theorem uses_dot (a b : Nat) (h : a = b) : b = a := h.symm

open List in
theorem len_map (f : Nat → Nat) (l : List Nat) : (map f l).length = l.length := by
  simp

theorem ünïcode (α : Type) (xs : List α) : xs.reverse.reverse = xs := List.reverse_reverse xs

end Demo

theorem astral (a : Nat) : /- 𝒲𝒲 -/ Nat.succ a = a + 1 := rfl
