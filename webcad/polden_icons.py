"""Original Polden workbench artwork, drawn on a 24 px grid."""
from PySide6.QtCore import QByteArray, Qt
from PySide6.QtGui import QImage, QPainter
from PySide6.QtSvg import QSvgRenderer


ACCENT = "#1766ad"
ACTION = "#d85d09"
PALE = "#e2f2ff"
FACET = "#92cafa"


def nodes(*points):
    # Explicit circles survive Qt SVG rasterization, unlike zero-length subpaths.
    return "".join(
        f'<circle cx="{x}" cy="{y}" r="1.9" fill="{ACCENT}" stroke="white" stroke-width=".45"/>'
        for x, y in points
    )


def plane_icon(face):
    # Match the orientation of the navigation cube in isometric view.
    faces = {
        "top": "M2 7 12 2 22 7 12 12Z",
        "front": "M2 7 12 12V23L2 18Z",
        "right": "M12 12 22 7V18L12 23Z",
    }
    return (
        f'<path d="{" ".join(faces.values())}" stroke="#8ba1b6" fill="#f3f8fc"/>'
        f'<path d="{faces[face]}" stroke="#104e8c" fill="#2f91e6"/>'
    )


# Graphite edges describe solid geometry. Blue shows the result, orange the edited edge, axis or direction.
WORKBENCH_ICONS = {
    "undo": f'<path d="M8 5 3.5 9.5 8 14M4 9.5h8a6 6 0 0 1 0 12h-2" stroke="{ACCENT}"/>',
    "redo": f'<path d="m16 5 4.5 4.5L16 14m4-4.5h-8a6 6 0 0 0 0 12h2" stroke="{ACCENT}"/>',
    "sketch": f'<path d="m2 15 9-5 10 5-9 5z" fill="{PALE}"/><path d="m8 11 9-9 4 4-9 9-5 1z" fill="#ffbb52"/><path d="m15 4 4 4M8 11l4 4"/>',
    "extrude": f'<path d="m3 10 9 4 9-4v7l-9 4-9-4z" fill="{FACET}"/><path d="m3 10 9-4 9 4-9 4z" fill="{PALE}"/><path d="M12 14v7"/><path d="M12 10V1.8M8.8 5 12 1.8 15.2 5" stroke="{ACTION}" stroke-width="2.2"/>',
    "revolve": f'<path d="M7 6v11c0 3 12 3 12 0V6" fill="{FACET}"/><ellipse cx="13" cy="6" rx="6" ry="3" fill="{PALE}"/><path d="M13 1v21" stroke-dasharray="2 2"/><path d="M4 10c-6 7 15 9 18 2m-4 1 4-1-1 4" stroke="{ACTION}" stroke-width="2"/>',
    "fillet": f'<path d="M3 21V4h7a10 10 0 0 1 10 10v7z" fill="{PALE}"/><path d="M10 4h10v10" stroke-dasharray="1 2" stroke="#7190a9"/><path d="M9 4h1a10 10 0 0 1 10 10v1" stroke="{ACTION}" stroke-width="3"/>',
    "chamfer": f'<path d="M3 21V4h7l10 10v7z" fill="{PALE}"/><path d="M10 4h10v10" stroke-dasharray="1 2" stroke="#7190a9"/><path d="m10 4 10 10" stroke="{ACTION}" stroke-width="3"/>',
    "hole": f'<path d="M2 9h20v8l-4 4H2z" fill="{FACET}"/><path d="m2 9 4-4h16l-4 4z" fill="{PALE}"/><path d="M18 9v12"/><path d="M9 8v9h5V8" stroke="{ACTION}" stroke-dasharray="2 2"/><ellipse cx="11.5" cy="7" rx="3.7" ry="1.9" fill="#233e57"/>',
    "thread": f'<path d="M7 5v14c0 3 10 3 10 0V5" fill="{PALE}"/><ellipse cx="12" cy="5" rx="5" ry="2.5"/><path d="m5 12 14-4M5 16l14-4M5 20l14-4" stroke="{ACTION}" stroke-width="2"/>',
    "shell": f'<path d="M3 4h4v12h10V4h4v17H3z" fill="{FACET}"/><path d="M7 4v12h10V4" stroke="{ACTION}" stroke-width="2"/><path d="M3 4h18" stroke-dasharray="1 2"/>',
    "draft": f'<path d="M3 20 7 4h9l5 16z" fill="{PALE}"/><path d="M16 20V3" stroke-dasharray="2 2"/><path d="m16 4 5 16" stroke="{ACTION}" stroke-width="2.5"/><path d="M16 14q2-1 4 0" stroke="{ACTION}"/>',
    "split": f'<path d="M2 6h7v14H2zm13 0h7v14h-7z" fill="{FACET}"/><path d="m14 2-4 20" stroke="{ACTION}" stroke-width="2"/>',
    "sweep": f'<path d="M3 19C3 8 10 3 20 3v7c-7 0-10 3-10 9z" fill="{FACET}"/><ellipse cx="6.5" cy="19" rx="3.5" ry="2.3" fill="{PALE}"/><path d="M6.5 18Q7 6 22 6m-3-3 3 3-3 3" stroke="{ACTION}" stroke-width="2"/>',
    "loft": f'<path d="M7 5 2 17l10 5 10-5-5-12z" fill="{FACET}"/><path d="M12 7v15M2 17l10-4 10 4" stroke-dasharray="2 2"/><ellipse cx="12" cy="5" rx="5" ry="2.5" fill="{PALE}" stroke="{ACTION}" stroke-width="2"/><path d="m2 17 10 5 10-5" stroke="{ACTION}" stroke-width="2"/>',
    "mirror": f'<path d="m3 18 5-11v11z" fill="{PALE}"/><path d="m21 18-5-11v11z" fill="{FACET}"/><path d="M12 3v18" stroke="{ACTION}" stroke-width="2" stroke-dasharray="2 2"/>',
    "linear_pattern": f'<path d="M2.5 10h5v5h-5z" fill="{FACET}"/><path d="M9.5 10h5v5h-5zm7 0h5v5h-5z" fill="{PALE}"/><path d="M3 19h17m-3-2.5 3 2.5-3 2.5" stroke="{ACTION}" stroke-width="2"/>',
    "circular_pattern": f'<path d="M6 17a7 7 0 0 1 6-12m4 2a7 7 0 0 1 2 9" stroke="{ACCENT}"/><path d="M9 3h6v5H9zM3 15h5v5H3zm13 0h5v5h-5z" fill="{PALE}"/><circle cx="12" cy="12" r="1" fill="{ACCENT}" stroke="none"/>',
    "move": f'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3m4 4 3 3 3-3m4-10 3 3-3 3" stroke="{ACTION}" stroke-width="2"/><rect x="9" y="9" width="6" height="6" rx="1" fill="{PALE}"/>',
    "spur_gear": f'<path d="m10 3-.8 2.6-2 .9-2.5-1.1L3 7.3l1.1 2.5-.8 2L1 12v2.5l2.5.8.8 2-1 2.2L5 21l2.4-1 2 .8 1 2.2h2.5l.8-2.2 2-.8 2.4 1 1.8-1.5-1-2.2.8-2 2.3-.8V12l-2.3-.2-.8-2L20 7.3l-1.7-1.9-2.5 1.1-2-.9L13 3z" transform="translate(1 0) scale(.93)" fill="{PALE}"/><circle cx="12" cy="12" r="3" fill="white" stroke="{ACCENT}"/>',
    "standard_part": f'<path d="M8 8h8v10l-4 4-4-4z" fill="{PALE}"/><path d="M4 4 7 2h10l3 2v5H4z" fill="{FACET}"/><path d="M4 4h16M8 4v5m8-5v5M7 14l10-3M7 18l10-3"/>',
    "measure_value": '<path d="m2 15 13-13 7 7L9 22z" fill="#ffdf92"/><path d="m5 12 3 3m0-6 2 2m1-5 3 3"/>',
    "plane_top": plane_icon("top"),
    "plane_front": plane_icon("front"),
    "plane_right": plane_icon("right"),
    "plane": f'<path d="m3 15 9-5 9 5-9 5z" fill="{PALE}"/><path d="m5 7 7-4 7 4-7 4z" stroke="{ACCENT}"/><path d="M12 9v7" stroke="{ACCENT}" stroke-dasharray="1.3 2"/>',
    "variable": f'<path d="M14 3q-4-1-5 4l-2 10q-.6 4-5 4M4 10h9" stroke="{ACCENT}" stroke-width="2.4"/><path d="m14 12 7 8m-7 0 7-8" stroke-width="2"/>',
    "part": f'<path d="m4 7 8-4 8 4v10l-8 4-8-4z" fill="{FACET}"/><path d="m4 7 8 4 8-4M12 11v10"/><path d="m4 7 8-4 8 4-8 4z" fill="{PALE}"/>',
    "origin": f'<path d="M12 12V3m0 9-9 5m9-5 9 5" stroke="{ACCENT}"/><circle cx="12" cy="12" r="2.2" fill="{PALE}"/>',
    "folder": f'<path d="M3 6h7l2 3h9v10H3z" fill="{PALE}"/><path d="M4 11h16" stroke="{ACCENT}"/>',
    "new_folder": f'<path d="M3 6h7l2 3h9v10H3z" fill="{PALE}"/><path d="M9 14h6m-3-3v6" stroke="{ACCENT}"/>',
    "error": '<path d="M12 3 2 21h20z" fill="#fbe7e2" stroke="#ad493c"/><path d="M12 9v5m0 3v.4" stroke="#ad493c"/>',
    "fit": f'<path d="M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5" stroke="{ACCENT}"/><path d="m8 10 4-2 4 2v5l-4 2-4-2zm0 0 4 2 4-2m-4 2v5" fill="{PALE}"/>',
    "iso": f'<path d="m5 8 7-4 7 4v8l-7 4-7-4z" fill="{PALE}"/><path d="m5 8 7 4 7-4m-7 4v8" stroke="{ACCENT}"/>',
    "history": f'<path d="M3 9a9 9 0 1 1 1 9m-1-13v4h4"/><path d="M12 7v5l3 2" stroke="{ACCENT}"/>',
    "boolean": f'<rect x="3" y="8" width="12" height="12" rx="1" fill="{PALE}"/><rect x="9" y="3" width="12" height="12" rx="1" fill="{FACET}" fill-opacity=".72"/><path d="M9 8h6v7H9z" fill="{ACCENT}" stroke="none"/>',
}


# Points and guide strokes distinguish drawing modes from constraints.
SKETCH_ICONS = {
    "select": f'<path d="M5 3l14 10-7 1-3 7z" fill="{PALE}"/><path d="m12 14 4 6" stroke="{ACCENT}"/>',
    "line": '<path d="m4 20 16-16"/>' + nodes((4, 20), (20, 4)),
    "line_mid": f'<path d="m4 20 16-16"/><circle cx="12" cy="12" r="2" fill="{ACCENT}" stroke="white" stroke-width=".8"/>',
    "rect": f'<rect x="3" y="6" width="18" height="12" fill="{PALE}"/><path d="M3 9V6h3m12 12h3v-3" stroke="{ACCENT}"/>',
    "center_rect": f'<rect x="3" y="6" width="18" height="12" fill="{PALE}"/><path d="M12 9v6m-3-3h6" stroke="{ACCENT}"/>',
    "rect3": f'<path d="m3 13 13-9 5 7-13 9z" fill="{PALE}"/><path d="m3 13 13-9 5 7" stroke="{ACCENT}"/>',
    "circle": f'<circle cx="12" cy="12" r="8" fill="{PALE}"/><circle cx="12" cy="12" r="1.4" fill="{ACCENT}" stroke="none"/>',
    "ellipse": f'<ellipse cx="12" cy="12" rx="9" ry="5.5" transform="rotate(-25 12 12)" fill="{PALE}"/><circle cx="12" cy="12" r="1.4" fill="{ACCENT}" stroke="none"/>',
    "ellipse_arc": f'<path d="M4 16c-4-7 11-15 17-9m-17 9 10-4m0 0 7-5" stroke="{ACCENT}" stroke-dasharray="2 2"/><path d="M4 16c-4-7 11-15 17-9"/><circle cx="14" cy="12" r="1.3" fill="{ACCENT}" stroke="none"/>',
    "arc3": '<path d="M3 16a9 9 0 0 1 18 0"/>' + nodes((3, 16), (12, 7), (21, 16)),
    "arc_center": f'<path d="M4 16a8 8 0 0 1 16 0"/><path d="M4 16h16" stroke="{ACTION}" stroke-dasharray="2 2"/>' + nodes((12, 16)),
    "arc_tan": f'<path d="M3 17h7a8 8 0 0 0 8-8"/><path d="M3 17h7" stroke="{ACTION}" stroke-width="2"/>' + nodes((10, 17)),
    "conic": f'<path d="M4 18Q7 4 20 8"/><path d="m4 18 3-14 13 4" stroke="{ACTION}" stroke-dasharray="2 2"/>' + nodes((7, 4)),
    "spline": '<path d="M3 17C8 3 12 22 21 7"/>' + nodes((3, 17), (11, 13), (21, 7)),
    "spline_cp": f'<path d="M3 17C8 3 12 22 21 7"/><path d="m3 17 5-14 4 19 9-15" stroke="{ACTION}" stroke-dasharray="2 2"/>' + nodes((8, 3), (12, 22)),
    "polygon": f'<path d="M12 3 21 9l-3.5 11h-11L3 9z" fill="{PALE}"/><circle cx="12" cy="12" r="1.5" fill="{ACCENT}" stroke="none"/>',
    "polygon_out": f'<path d="M12 2.5 22 9l-4 12H6L2 9z" fill="{PALE}"/><circle cx="12" cy="13" r="6" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "hexagon": f'<path d="M7 4h10l5 8-5 8H7l-5-8z" fill="{PALE}"/><circle cx="12" cy="12" r="1.5" fill="{ACCENT}" stroke="none"/>',
    "slot": f'<rect x="3" y="8" width="18" height="8" rx="4" fill="{PALE}"/><path d="M7 12h10" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "point": f'<path d="M12 4v16M4 12h16" stroke="{ACCENT}"/><circle cx="12" cy="12" r="2" fill="{ACCENT}" stroke="white" stroke-width=".8"/>',
    "sk_text": f'<path d="m5 18 5-12 5 12m-8-4h6"/><path d="M17 11h4m-2 0v7" stroke="{ACCENT}"/>',
    "construction": '<path d="M3 19 21 5" stroke-dasharray="3 2.5"/>' + nodes((3, 19), (21, 5)),
    "dimension": f'<path d="M4 6v12M20 6v12M4 12h16"/><path d="m8 9-4 3 4 3m8-6 4 3-4 3" stroke="{ACTION}" stroke-width="2"/>',
    "horizontal": '<path d="M4 12h16"/>' + nodes((4, 12), (20, 12)),
    "vertical": '<path d="M12 4v16"/>' + nodes((12, 4), (12, 20)),
    "parallel": f'<path d="m5 20 8-16m-2 16 8-16" stroke="{ACCENT}"/>',
    "perpendicular": f'<path d="M5 19h14M12 5v14"/><path d="M12 15h4v4" stroke="{ACCENT}"/>',
    "tangent": f'<circle cx="9.5" cy="9.5" r="5.5" fill="{PALE}"/><path d="m8 19 11-11" stroke="{ACCENT}"/>',
    "normal": f'<path d="M3 18c6 0 12-4 16-9M9 5l7 14"/><path d="m12.2 12.6 3.3-1.6 1.5 3.2" stroke="{ACCENT}"/>',
    "symmetric": f'<path d="M12 4v16" stroke="{ACCENT}" stroke-dasharray="2 2"/><path d="M3 12h6m-4-2-2 2 2 2m10-2h6m-2-2 2 2-2 2"/>',
    "equal": f'<path d="M5 9h14M5 15h14" stroke="{ACCENT}"/>',
    "fix": f'<path d="M8 10V7a4 4 0 0 1 8 0v3"/><rect x="5.5" y="10" width="13" height="10" rx="2" fill="{PALE}"/><path d="M12 14v2" stroke="{ACCENT}"/>',
    "coincident": f'<path d="m3 18 9-6 9-6m-9 6 6 6"/><circle cx="12" cy="12" r="3" fill="{PALE}" stroke="{ACCENT}"/>',
    "midpoint": f'<path d="M3 12h18"/><path d="m12 9 3 5H9z" fill="{ACCENT}" stroke="{ACCENT}"/>',
    "concentric": f'<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" stroke="{ACCENT}"/><circle cx="12" cy="12" r="1.5" fill="{ACCENT}" stroke="none"/>',
    "delete": '<path d="M5 7h14m-12 0 .8 13h8.4L17 7M9 7V4h6v3m-5 3v7m4-7v7" stroke="#ad493c"/>',
    "normal_to": f'<path d="m3 15 9-5 9 5-9 5z" fill="{PALE}"/><path d="M12 15V3m-3 3 3-3 3 3" stroke="{ACTION}" stroke-width="2"/>',
    "sk_fillet": f'<path d="M5 19V5h14" stroke-dasharray="2 2"/><path d="M5 19v-7a7 7 0 0 1 7-7h7" stroke="{ACTION}" stroke-width="2"/>',
    "sk_chamfer": f'<path d="M5 19V5h14" stroke-dasharray="2 2"/><path d="M5 19v-7l7-7h7" stroke="{ACTION}" stroke-width="2"/>',
    "trim": f'<circle cx="5" cy="16.5" r="2.5" fill="{PALE}"/><circle cx="11" cy="19" r="2.5" fill="{PALE}"/><path d="m7 15 12-10M11 16.5l4-13M5 7l4 4" stroke="{ACCENT}"/>',
    "sk_split": f'<path d="M3 12h6m6 0h6M12 4v16" stroke="{ACTION}" stroke-width="2"/><circle cx="9" cy="12" r="1.4" fill="{PALE}"/><circle cx="15" cy="12" r="1.4" fill="{PALE}"/>',
    "sk_extend": f'<path d="M19 4v16M3 12h9"/><path d="M10 12h8m-3-3 3 3-3 3" stroke="{ACTION}" stroke-width="2"/>',
    "offset": f'<path d="M4 18c3-8 9-8 16-7M3 12c3-8 9-8 16-7" stroke="{ACCENT}"/><path d="M9 7v5m5-6v5" stroke-dasharray="1 1.5"/>',
    "use": f'<path d="m2 17 7-4 13 3-7 5z" fill="{PALE}"/><path d="m5 3 12 3" stroke-width="2.4"/><path d="M5 6v8m-2-2 2 2 2-2m10-3v8m-2-2 2 2 2-2" stroke="{ACTION}"/><path d="m5 16 12 3" stroke="{ACCENT}" stroke-width="2.4"/>',
    "use_intersect": f'<path d="m7 6 10-4v16L7 22z" fill="{FACET}"/><path d="m2 10 6-3 14 4-6 4z" fill="{PALE}"/><path d="m7 12 10-3" stroke="{ACTION}" stroke-width="3"/>',
    "sk_mirror": f'<path d="m3 17 5-9v9zm18 0-5-9v9z" fill="{PALE}"/><path d="M12 4v16" stroke="{ACTION}" stroke-width="2" stroke-dasharray="2 2"/>',
    "sk_lpattern": f'<circle cx="4" cy="12" r="2.4" fill="{FACET}"/><circle cx="12" cy="12" r="2.4"/><circle cx="20" cy="12" r="2.4"/><path d="M3 18h17m-3-2 3 2-3 2" stroke="{ACTION}" stroke-width="2"/>',
    "sk_cpattern": f'<circle cx="12" cy="12" r="7" stroke="{ACCENT}" stroke-dasharray="2 2"/><circle cx="12" cy="12" r="1.5" fill="{ACCENT}" stroke="none"/><circle cx="12" cy="5" r="2.3" fill="{FACET}"/><circle cx="6" cy="15.5" r="2.3" fill="white"/><circle cx="18" cy="15.5" r="2.3" fill="white"/>',
    "sk_transform": f'<path d="m4 18 8-7 8 7z" fill="{PALE}"/><path d="M5 8a9 9 0 0 1 14 0m-4 0h4V4" stroke="{ACTION}" stroke-width="2"/>',
    "sk_copy": f'<path d="M12 16H4V5h11v5"/><path d="M9 10h11v11H9z" fill="{PALE}"/><path d="M12 15.5h5m-2.5-2.5v5" stroke="{ACCENT}"/>',
    "insert_dxf": f'<path d="M5 3h9l5 5v13H5z" fill="{PALE}"/><path d="M14 3v5h5"/><path d="M9 17v-6l6 6z" stroke="{ACCENT}"/>',
    "insert_svg": f'<path d="M5 3h9l5 5v13H5z" fill="{PALE}"/><path d="M14 3v5h5"/><path d="M8 16c4-8 6 4 8-2" stroke="{ACCENT}"/>',
    "finish_sketch": f'<path d="m5 12 4 4L19 6" stroke="{ACCENT}" stroke-width="2.4"/>',
}

POLDEN_ICONS = WORKBENCH_ICONS | SKETCH_ICONS


def export_polden_icons(destination):
    for name, artwork in POLDEN_ICONS.items():
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24">'
            '<g fill="none" stroke="#233e57" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">'
            f'{artwork}</g></svg>'
        )
        renderer = QSvgRenderer(QByteArray(svg.encode("utf-8")))
        assert renderer.isValid(), name
        image = QImage(64, 64, QImage.Format_ARGB32_Premultiplied)
        image.fill(Qt.transparent)
        painter = QPainter(image)
        painter.setRenderHint(QPainter.Antialiasing)
        renderer.render(painter)
        painter.end()
        if not image.save(str(destination / f"{name}.png")):
            raise OSError(f"Cannot export icon {name}")
