"""Read-only checks on the solids and surfaces included in a 3MF export."""
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer

from . import kernel as K
from .export_3mf import defective_edges, mesh_for_3mf
from .interference import overlaps


def check(parts, hidden=()):
    rows = []
    shapes, names = {}, {}
    # Bound the amount of preview geometry sent to the browser. Always count every defect.
    remaining_edges = 5000
    for part in parts:
        row = {"id": part.id, "name": part.name, "hidden": part.id in hidden,
               "dimensions": None, "defects": [], "edge_count": 0, "edges": []}
        rows.append(row)
        if part.shape.IsNull() or not K.is_valid(part.shape):
            row["defects"].append("invalid")
            continue
        try:
            lo, hi = K.bbox(part.shape, precise=True)
            row["dimensions"] = (hi - lo).tolist()
        except (K.KernelError, RuntimeError):
            row["defects"].append("dimensions")
        solids = K.solids(part.shape)
        if not solids or TopExp_Explorer(part.shape, TopAbs_FACE, TopAbs_SOLID).More():
            row["defects"].append("open")
        for index, solid in enumerate(solids, 1):
            key = (part.id, index)
            shapes[key] = solid
            names[key] = f"{part.name} ({index})" if len(solids) > 1 else part.name

        # Use the exporter’s seam welding, but keep failed edges for highlighting.
        for shape in ([part.shape] if "open" in row["defects"] else solids):
            try:
                vertices, triangles = mesh_for_3mf(shape, False, part.name)
                bad = defective_edges(triangles)
                row["edge_count"] += len(bad)
                preview = bad[:remaining_edges]
                row["edges"].extend(vertices[preview].ravel().tolist())
                remaining_edges -= len(preview)
                if len(bad) and "open" not in row["defects"] and "mesh" not in row["defects"]:
                    row["defects"].append("mesh")
            except (K.KernelError, RuntimeError):
                if "mesh" not in row["defects"]:
                    row["defects"].append("mesh")

    unchecked, collisions = [], []
    remaining_triangles = 30000
    for a, b, volume, shape in overlaps(shapes, on_error=lambda a, b: unchecked.append([names[a], names[b]])):
        pair = {"parts": [names[a], names[b]], "ids": [a[0], b[0]], "volume": volume}
        collisions.append(pair)
        if remaining_triangles:
            try:
                mesh = K.tessellate(shape)
                if 0 < len(mesh.tris) <= remaining_triangles:
                    pair["vertices"] = mesh.verts.ravel().tolist()
                    pair["triangles"] = mesh.tris.ravel().tolist()
                    remaining_triangles -= len(mesh.tris)
            except (K.KernelError, RuntimeError):
                pass  # The exact overlap volume is still usable without its preview.
    return {"parts": rows, "overlaps": collisions, "unchecked": unchecked}
