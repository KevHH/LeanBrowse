import Core.Basic
import Architect

/-!
LeanBrowse draws only declarations tagged for LeanArchitect, so this file tags the examples in
`Core/Basic.lean` afterwards. `Core.lean` does not import it, so `lake build` skips it: it would need
LeanArchitect to compile, and this project has no dependencies.
-/

attribute [blueprint] Demo.double Demo.double_eq Demo.swap_add Demo.uses_dot Demo.len_map Demo.ünïcode astral
