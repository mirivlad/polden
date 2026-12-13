"""Export Polden artwork and remaining FreeShape icons at build time."""
import importlib.util
import pathlib
from PySide6.QtGui import QGuiApplication

from polden_icons import POLDEN_ICONS, export_polden_icons

app = QGuiApplication([])
spec = importlib.util.spec_from_file_location("freeshape_icons", "/src/freeshape/ui/icons.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
out = pathlib.Path("/site/icons")
legacy_names = (
    "bounding_box compound configs delete_face derived explode_part helix "
    "mate_connector move_face offset_surface rib sm_base sm_flange thicken"
).split()
module.export_builtin(legacy_names, str(out), size=64)
export_polden_icons(out)
names = sorted(set(legacy_names) | POLDEN_ICONS.keys())
for name in names:
    assert (out / (name + ".png")).stat().st_size > 100, name
# FreeShape writes only its own names. Keep the published inventory complete.
(out / "names.txt").write_text("Icon file names (add .svg or .png):\n\n" + "\n".join(names) + "\n")
