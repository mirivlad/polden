export const symbols = `(kicad_symbol_lib
 (version 20241209)
 (symbol "Dual"
  (property "Description" "Двойная секция")
  (property "Footprint" "Local:Case")
  (property "Extra" "<img src=x>")
  (symbol "Dual_1_1" (pin input line (at -5 0 0) (name "A") (number "1")))
  (symbol "Dual_2_1" (pin output line (at 5 0 180) (name "B") (number "2")))
  (symbol "Dual_2_2" (pin output line (at 5 0 180) (name "B") (number "2")))
  (symbol "Dual_0_0" (pin power_in line (at 0 5 270) (name "VCC") (number "3"))))
 (symbol "Second" (extends "Dual") (property "Manufacturer" "Example"))) `
export const footprint = `(footprint "Case"
 (pad "1" thru_hole circle)(pad "2" thru_hole circle)(pad "3" thru_hole circle)
 (pad "" np_thru_hole circle)(model "local/three.step"))`
