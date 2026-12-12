"""Export the original FreeShape QPainter artwork at build time."""
import importlib.util
import pathlib
from PySide6.QtGui import QGuiApplication, QPixmap, QPainter, QColor, QPolygonF
from PySide6.QtCore import Qt, QPointF

app = QGuiApplication([])
spec = importlib.util.spec_from_file_location("freeshape_icons", "/src/freeshape/ui/icons.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
out = pathlib.Path("/site/icons")
names = "part origin plane sketch extrude revolve fillet chamfer undo redo line line_mid rect rect3 hexagon circle arc3 arc_tan conic ellipse_arc spline_cp sk_text point construction dimension horizontal vertical parallel perpendicular tangent normal symmetric equal fix coincident midpoint concentric delete normal_to fit iso finish_sketch error history folder new_folder variable hole thread shell sweep loft mirror boolean split move linear_pattern circular_pattern derived configs offset_surface thicken rib draft delete_face move_face bounding_box compound explode_part helix measure_value mate_connector sm_base sm_flange ellipse spline polygon polygon_out center_rect arc_center sk_fillet sk_chamfer trim sk_split sk_extend use use_intersect offset slot sk_mirror sk_lpattern sk_cpattern sk_transform sk_copy insert_dxf insert_svg spur_gear standard_part".split()
module.export_builtin(names, str(out), size=64)
pm = QPixmap(64, 64)
pm.fill(Qt.transparent)
p = QPainter(pm)
p.setRenderHint(QPainter.Antialiasing)
p.scale(2, 2)
p.setPen(Qt.NoPen)
p.setBrush(QColor("#3b4250"))
p.drawPolygon(QPolygonF([QPointF(10, 5), QPointF(10, 25), QPointF(15, 20), QPointF(19, 28),
                         QPointF(22, 26.5), QPointF(18, 19), QPointF(24, 19)]))
p.end()
assert pm.save(str(out / "select.png"))
for name in names + ["select"]:
    assert (out / (name + ".png")).stat().st_size > 100, name
