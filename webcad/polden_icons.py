"""Original Polden workbench artwork, drawn on a 24 px grid."""
from PySide6.QtCore import QByteArray, Qt
from PySide6.QtGui import QImage, QPainter
from PySide6.QtSvg import QSvgRenderer


ACCENT = "#087783"
PALE = "#dcedef"
FACET = "#a9d2d7"

# Graphite edges describe solid geometry. Teal marks the face, axis, or tool action.
WORKBENCH_ICONS = {
    "undo": f'<path d="M8 5 3.5 9.5 8 14M4 9.5h8a6 6 0 0 1 0 12h-2" stroke="{ACCENT}"/>',
    "redo": f'<path d="m16 5 4.5 4.5L16 14m4-4.5h-8a6 6 0 0 0 0 12h2" stroke="{ACCENT}"/>',
    "sketch": f'<path d="m3 13 9-5 9 5-9 5z" fill="{PALE}"/><path d="m7 13 10-10 3 3-10 10-4 1z" fill="white"/><path d="m15.5 4.5 3 3" stroke="{ACCENT}"/>',
    "extrude": f'<path d="m4 10 8 4 8-4v7l-8 4-8-4z" fill="{FACET}"/><path d="m4 10 8-4 8 4-8 4z" fill="{PALE}"/><path d="M12 14v7M12 3v7m-2.7-4.4L12 3l2.7 2.6" stroke="{ACCENT}"/>',
    "revolve": f'<path d="M7 10v7c0 3 10 3 10 0v-7" fill="{FACET}"/><ellipse cx="12" cy="10" rx="5" ry="2.4" fill="{PALE}"/><path d="M3 9a9 9 0 0 1 15-5l1 1m-4 0h4V1" stroke="{ACCENT}"/>',
    "fillet": f'<path d="M4 20V4h7c5 0 9 4 9 9v7z" fill="{PALE}"/><path d="M11 4c5 0 9 4 9 9" stroke="{ACCENT}"/><path d="M8 20V8h3" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "chamfer": f'<path d="M4 20V4h9l7 7v9z" fill="{PALE}"/><path d="m13 4 7 7" stroke="{ACCENT}"/><path d="M13 4h7v7" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "hole": f'<path d="M3 8v9l9 5 9-5V8" fill="{FACET}"/><path d="m3 8 9-5 9 5-9 5z" fill="{PALE}"/><path d="M12 13v9"/><ellipse cx="12" cy="8" rx="3" ry="1.7" fill="{ACCENT}" stroke="{ACCENT}"/>',
    "thread": f'<path d="M7 5v14c0 3 10 3 10 0V5" fill="{PALE}"/><ellipse cx="12" cy="5" rx="5" ry="2.5"/><path d="m7 10 10-3m-10 7 10-3m-10 7 10-3" stroke="{ACCENT}"/>',
    "shell": f'<path d="m3 7 9-5 9 5v10l-9 5-9-5z" fill="{FACET}"/><path d="m3 7 9-5 9 5-9 5z" fill="{PALE}"/><path d="m7 7 5-2.6L17 7l-5 2.6z" fill="{ACCENT}"/><path d="M12 12v10"/>',
    "draft": f'<path d="m4 18 2-12 8-3 5 11 2 4-9 4z" fill="{FACET}"/><path d="m6 6 8-3 5 11-7 4z" fill="{PALE}"/><path d="m17 4 4 10" stroke="{ACCENT}"/><path d="M16 4v11" stroke="{ACCENT}" stroke-dasharray="1.2 2"/>',
    "split": f'<path d="M3 6h7v13H3z" fill="{PALE}"/><path d="M14 6h7v13h-7z" fill="{PALE}"/><path d="M12 3v19" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "sweep": f'<path d="M4 17c7-13 9 4 16-9" stroke="{ACCENT}" stroke-dasharray="2 2"/><ellipse cx="5" cy="17" rx="3" ry="4" fill="{PALE}"/><ellipse cx="19" cy="7" rx="3" ry="4" fill="{FACET}"/>',
    "loft": f'<path d="M3 6c1 6 5 6 6 13h6c1-7 5-7 6-13" fill="{PALE}"/><ellipse cx="12" cy="6" rx="9" ry="3" fill="{FACET}"/><ellipse cx="12" cy="19" rx="3" ry="2" fill="white" stroke="{ACCENT}"/>',
    "mirror": f'<path d="m3 18 5-11v11z" fill="{PALE}"/><path d="m21 18-5-11v11z" fill="{FACET}"/><path d="M12 3v18" stroke="{ACCENT}" stroke-dasharray="2 2"/>',
    "linear_pattern": f'<path d="M2.5 10h5v5h-5z" fill="{FACET}"/><path d="M9.5 10h5v5h-5zm7 0h5v5h-5z" fill="{PALE}"/><path d="M3 19h17m-3-2.5 3 2.5-3 2.5" stroke="{ACCENT}"/>',
    "circular_pattern": f'<path d="M6 17a7 7 0 0 1 6-12m4 2a7 7 0 0 1 2 9" stroke="{ACCENT}"/><path d="M9 3h6v5H9zM3 15h5v5H3zm13 0h5v5h-5z" fill="{PALE}"/><circle cx="12" cy="12" r="1" fill="{ACCENT}" stroke="none"/>',
    "move": f'<path d="M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3m4 4 3 3 3-3m4-10 3 3-3 3" stroke="{ACCENT}"/><rect x="9" y="9" width="6" height="6" rx="1" fill="{PALE}"/>',
    "spur_gear": f'<path d="m10 3-.8 2.6-2 .9-2.5-1.1L3 7.3l1.1 2.5-.8 2L1 12v2.5l2.5.8.8 2-1 2.2L5 21l2.4-1 2 .8 1 2.2h2.5l.8-2.2 2-.8 2.4 1 1.8-1.5-1-2.2.8-2 2.3-.8V12l-2.3-.2-.8-2L20 7.3l-1.7-1.9-2.5 1.1-2-.9L13 3z" transform="translate(1 0) scale(.93)" fill="{PALE}"/><circle cx="12" cy="12" r="3" fill="white" stroke="{ACCENT}"/>',
    "measure_value": f'<path d="m3 15 12-12 6 6L9 21z" fill="{PALE}"/><path d="m7 11 2 2m1-5 3 3m0-6 2 2" stroke="{ACCENT}"/>',
    "plane": f'<path d="m3 15 9-5 9 5-9 5z" fill="{PALE}"/><path d="m5 7 7-4 7 4-7 4z" stroke="{ACCENT}"/><path d="M12 9v7" stroke="{ACCENT}" stroke-dasharray="1.3 2"/>',
    "variable": f'<rect x="3" y="4" width="18" height="16" rx="2" fill="{PALE}"/><path d="m7 9 5 6m0-6-5 6m8-3h3" stroke="{ACCENT}"/>',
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


def export_workbench_icons(destination):
    for name, artwork in WORKBENCH_ICONS.items():
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 24 24">'
            '<g fill="none" stroke="#233f54" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round">'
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
        assert image.save(str(destination / f"{name}.png")), name
