"""Check model geometry before sending it to a slicer."""

from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer

from . import kernel as K
from .export_3mf import mesh_for_3mf
from .interference import overlaps


def check(parts):
    rows = []
    shapes, names = {}, {}
    for part in parts:
        row = {"name": part.name, "dimensions": None, "defects": []}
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
            label = f"{part.name} ({index})" if len(solids) > 1 else part.name
            shapes[key], names[key] = solid, label
            try:
                mesh_for_3mf(solid, True, label)
            except (K.KernelError, RuntimeError):
                if "mesh" not in row["defects"]:
                    row["defects"].append("mesh")

    unchecked = []
    collisions = overlaps(shapes, on_error=lambda a, b: unchecked.append([names[a], names[b]]))
    return {"parts": rows, "overlaps": [{"parts": [names[a], names[b]], "volume": volume}
                                        for a, b, volume, _ in collisions], "unchecked": unchecked}
