"""Thin browser adapter to the original FreeShape kernel."""
import base64
import copy
import json
import math
import os
import pathlib
import re
import sys
import time
import traceback
import numpy as np
from freeshape import __version__, kernel as K, features as F
from freeshape.document import Document
from freeshape.sketch import Sketch
from freeshape import sketch_ops as OPS
from freeshape.ui import smart_snap as SS
from freeshape.expr import parse_number, has_vars, var_names, check_units, text_problem, with_unit, eval_text, is_text_expr
from freeshape import measure, measure_value as MV, stdparts as SP, units as U
from freeshape import feature_clipboard as FC

doc = None
draft = None
assembly = None
drawing = None
_drawing_shape_cache = None
solid_preview_pick_state = None
TEXT_INPUT_LIMIT = 32767
STEP_UPLOAD_PATH = pathlib.Path("/tmp/polden-import.step")
STL_UPLOAD_PATH = pathlib.Path("/tmp/polden-import.stl")
DXF_UPLOAD_PATH = pathlib.Path("/tmp/polden-import.dxf")
SVG_UPLOAD_PATH = pathlib.Path("/tmp/polden-import.svg")


def demo():
    d = Document()
    d.name = "Browser test"
    s = Sketch()
    p = [s.add_point(x, y) for x, y in ((0, 0), (40, 0), (40, 30), (0, 30))]
    for a, b in zip(p, p[1:] + p[:1]):
        s.add_line(a, b)
    if not s.solve():
        raise RuntimeError("Sketch solver failed")
    f = d.make_feature("sketch")
    f["params"]["sketch"] = s.to_dict()
    d.add_feature(f)
    sr = d.state.sketches[f["id"]]
    e = d.make_feature("extrude")
    e["params"].update(regions=[F.region_ref(sr, f["id"], sr.regions[0])], depth=10, op="new")
    d.add_feature(e)
    if d.errors or not d.state.parts:
        raise RuntimeError(str(d.errors))
    return d


def state_meshes(state, hidden=()):
    meshes = []
    for p in state.parts.values():
        if p.id in hidden:
            continue
        m = K.tessellate(p.shape)
        meshes.append({"id": p.id, "name": p.name, "vertices": m.verts.ravel().tolist(),
                       "normals": m.normals.ravel().tolist(), "triangles": m.tris.ravel().tolist(),
                       "tri_face": m.tri_face.tolist(),
                       "edges": [e.ravel().tolist() for e in m.edge_polys],
                       "points": [list(map(float,v)) for v in K.vertex_points(p.shape)], "color":list(p.color)})
    return meshes


def region_mesh(face, plane=None):
    m = K.tessellate(face)
    vertices = [list(plane.to_local(v)) for v in m.verts] if plane is not None else m.verts.tolist()
    return {"vertices": vertices, "triangles": m.tris.tolist(), "area": K.face_info(face)["area"],
            "edges": [e.ravel().tolist() for e in m.edge_polys] if plane is None else []}


def sketch_regions_view(result):
    return [region_mesh(face) for face in result.regions]


def model_sketch_curves(state):
    return {fid:[{"id":eid,"type":e["type"],"construction":bool(e.get("construction")),
                  "paths":[[list(map(float,sr.plane.to_world(*q))) for q in path] for path in sr.sketch.polylines(eid,48)]}
                 for eid,e in sr.sketch.entities.items() if not e.get("helper") and e["type"] not in ("point","text","image")]
            for fid,sr in state.sketches.items()}


def missing_web_fonts(state):
    folder = os.environ.get("FREESHAPE_WEB_FONT_DIR")
    if not folder:
        return []
    families = K.web_font_catalog(folder)
    missing = set()
    for result in state.sketches.values():
        for entity in result.sketch.entities.values():
            if entity["type"] != "text":
                continue
            family = str(entity.get("font") or "Arial")
            style = int(bool(entity.get("bold"))) + 2 * int(bool(entity.get("italic")))
            if family not in families or not families[family][style]:
                name = ("", " (полужирный)", " (курсив)", " (полужирный курсив)")[style]
                missing.add(family + name)
    return sorted(missing)


def editable_web_hole(params):
    return (params.get("end", "through") in ("through", "blind")
            and params.get("standard", "custom") in ("custom", "clearance", "sketch", "tapped")
            and params.get("style", "simple") in ("simple", "counterbore", "countersink")
            and not params.get("model_thread") and len(params.get("scope") or ()) <= 1)


def summary(d):
    meshes = state_meshes(d.state, d.hidden_parts)
    return {"name": d.name, "units": d.units, "parts": [{"id": p.id, "name": p.name} for p in d.state.parts.values()], "undo": d.can_undo(), "redo": d.can_redo(), "active_features": d.active_count(), "features": [{"id": f["id"], "name": f.get("name", f["type"]),
            "type": f["type"], "depth": f.get("params", {}).get("depth"),
            "plane_type": F.plane_type(f.get("params", {})) if f["type"] == "plane" else None,
            "editable_hole": f["type"] == "hole" and editable_web_hole(f.get("params", {})),
            "params": {k: v for k, v in f.get("params", {}).items() if k in ("depth", "radius", "distance", "op", "end", "flip", "angle", "name", "expr", "mtype", "unit", "aunit", "creation")},
            "regions": len(d.state.sketches[f["id"]].regions) if f["id"] in d.state.sketches else 0,
            "suppressed": f.get("suppressed", False), "folder": f.get("folder"),
            "label": MV.label(f, d.state) if f["type"] == "measure_value" and not f["name"].startswith("#") else None}
            for f in d.features],
            "folders": d.folders, "variable_names": sorted(d.state.vars), "next_variable_title": d.next_name("measure_value"),
            "errors": d.errors, "missing_fonts": missing_web_fonts(d.state), "meshes": meshes,
            "datum_planes": {fid: plane.to_dict() for fid, plane in d.state.planes.items()},
            "hidden_sketches":sorted(f["id"] for f in d.features if f["type"]=="sketch" and f["id"] in d.hidden_features),
            "sketch_regions": {fid: sketch_regions_view(sr) for fid, sr in d.state.sketches.items()},"sketch_curves":model_sketch_curves(d.state),
            "volume": sum(abs(float(K.volume(sol))) for p in d.state.parts.values() for sol in K.solids(p.shape))}


def visible_feature_faces(d, fid):
    feature = d.feature(fid)
    index = d.feature_index(fid)
    if (feature is None or index >= d.active_count() or feature.get("suppressed")
            or feature["type"] in ("sketch", "plane", "variable", "measure_value")):
        return {}
    end = index + 1
    after = d.state_before(end)
    faces = F.feature_new_faces(d.state_before(index), after)
    if end < d.active_count():
        faces = F.map_faces_to(after, faces, d.state)
    return {pid: sorted(indices) for pid, indices in faces.items() if pid not in d.hidden_parts}


def open_document(content):
    d = json.loads(content)
    if d.get("format") != "freeshape" or not isinstance(d.get("features"), list):
        raise ValueError("Expected a FreeShape Part Studio (.fshape)")
    if any(unsupported_feature(f) for f in d["features"]):
        raise ValueError("External derived documents, scripts and plugins are not supported")
    model = Document.from_dict(d)
    sheet = None
    if "drawing" in d:
        from freeshape.drawing import DrawingDoc, FILE_VERSION
        data = d["drawing"]
        if (data.get("version") != FILE_VERSION or data.get("source", {}).get("uid") != model.uid
                or "_brep" in data or "_views" in data):
            raise ValueError("Чертёж несовместим с моделью")
        # The model is the only geometry source. Resolve it on first display, after the swap.
        sheet = DrawingDoc.from_dict(data, refresh=False)
        ids = set()
        for view in sheet.views:
            if (view["id"] in ids or view.get("type") not in ("base", "projected", "iso")
                    or (view.get("parent") is not None and view["parent"] not in ids)):
                raise ValueError("Некорректная связь видов чертежа")
            ids.add(view["id"])
        if any(a["view"] not in ids or a["type"] not in ("lin", "dia", "rad") for a in sheet.annots):
            raise ValueError("Некорректный размер чертежа")
    return model, sheet


def unsupported_feature(feature):
    kind = str(feature.get("type", ""))
    return kind.startswith("plugin:") or kind in ("derived", "script")


def number(value, minimum=None):
    n = float(value)
    if not math.isfinite(n) or abs(n) > 1000000 or (minimum is not None and n < minimum):
        raise ValueError("Invalid numeric value")
    return n


def transaction(fn, must_succeed=()):
    """Keep native undo history; roll back a failed feature edit."""
    before = doc._snapshot()
    undo, redo, dirty = list(doc._undo), list(doc._redo), doc.dirty
    previous = set(doc.errors)
    try:
        fn()
        bad = (set(doc.errors) - previous) | (set(doc.errors) & set(must_succeed))
        if bad:
            raise ValueError(str({k: doc.errors[k] for k in bad}))
    except Exception:
        doc._restore(before)
        doc._undo, doc._redo, doc.dirty = undo, redo, dirty
        doc.rebuild()
        raise


def subref(pick, kind):
    part = doc.state.parts[pick["part"]]
    seq = K.faces(part.shape) if kind == "face" else K.edges(part.shape)
    idx = int(pick["index"])
    if not 0 <= idx < len(seq):
        raise ValueError("Invalid selection")
    return part, seq[idx], F.make_ref(part.id, seq[idx], kind, part.shape)


def rectangle_guides(s):
    lines = {frozenset((e["p1"], e["p2"])): e for e in s.entities.values() if e["type"] == "line"}
    for q, ab, ids in SS.rectangle_centres(s):
        rect = {"uv": q.tolist(), "diagonal": list(ab), "ids": list(ids)}
        corners = {p for eid in ids for p in (s.entities[eid]["p1"], s.entities[eid]["p2"])}
        other = sorted(corners.difference(ab))
        # Complete a centre mark without modifying the sketch or its region count.
        for drawn, missing in ((ab, other), (other, ab)):
            if lines.get(frozenset(drawn), {}).get("helper") and frozenset(missing) not in lines:
                rect["guide"] = list(missing)
        yield rect


def sketch_view():
    s = draft["sketch"]
    plane = K.std_plane("Top")
    regions = [region_mesh(face, plane) for face in K.sketch_regions(plane, s.curves())]
    free=s.status.get("free",set())
    return {"regions": regions, "draft": s.to_dict(), "plane": draft["plane"], "frame": draft["frame"], "id": draft["id"],
            "dof": s.status.get("dof"), "bad": list(s.status.get("bad", [])),
            "free":[*sorted(free & s.points.keys()),*(eid for eid in s.entities if s.is_entity_free(eid))],
            "curves": {eid: [q.tolist() for q in s.polylines(eid, 80)]
                       for eid in s.entities if s.entities[eid]["type"]!="image"},
            "tangent_directions": OPS.tangent_directions(s),
            "undo": bool(draft["undo"]), "redo": bool(draft["redo"]),
            "rectangle_centres": list(rectangle_guides(s)),
            "model_edges": draft["model_edges"], "variables": dict(draft["variables"]),
            "variable_kinds": dict(draft["variable_kinds"]), "pending_variables": copy.deepcopy(draft["pending_variables"]),"units":doc.units,
            "text_fonts":text_fonts(),
            "text_boxes":{eid:s.text_box(eid).tolist() for eid,e in s.entities.items() if e["type"]=="text"}}


def text_fonts():
    folder=os.environ.get("FREESHAPE_WEB_FONT_DIR")
    if folder:
        return list(K.web_font_catalog(folder))
    return ["Liberation Sans","Liberation Serif","Liberation Mono"]


def web_font_details(path):
    from fontTools.t1Lib import T1Error, T1Font
    from fontTools.ttLib import TTCollection, TTFont, TTLibError
    from OCP.NCollection import NCollection_Utf8String
    from OCP.StdPrs import StdPrs_BRepFont

    def checked_face(family, bold, italic, index):
        if not family or not family.isprintable() or len(family) > 128:
            raise ValueError("Invalid font name")
        if not StdPrs_BRepFont().Init(NCollection_Utf8String(path), 12.0, index):
            raise ValueError("The kernel cannot load the font")
        return {"family": family, "style": int(bold) + 2 * int(italic), "index": index}

    def sfnt_face(font, index):
        if font.flavor or font.sfntVersion not in ("\x00\x01\x00\x00", "true", "OTTO"):
            raise ValueError("Unsupported font format")
        if "OS/2" in font:
            flags = font["OS/2"].fsSelection
            bold, italic = bool(flags & 32), bool(flags & 513)
        else:
            flags = font["head"].macStyle
            bold, italic = bool(flags & 1), bool(flags & 2)
        return checked_face(font["name"].getBestFamilyName(), bold, italic, index)

    try:
        with open(path, "rb") as source:
            signature = source.read(4)
        if signature == b"ttcf":
            with TTCollection(path, lazy=True) as fonts:
                faces = [sfnt_face(font, index) for index, font in enumerate(fonts.fonts)]
        elif signature.startswith((b"\x80\x01", b"%!")):
            kind = "PFB" if signature.startswith(b"\x80\x01") else "OTHER"
            info = T1Font(path, kind=kind)["FontInfo"]
            weight = info.get("Weight", "").casefold()
            bold = any(name in weight for name in ("bold", "demi", "black", "heavy"))
            italic = bool(info.get("ItalicAngle"))
            faces = [checked_face(info.get("FamilyName"), bold, italic, 0)]
        else:
            with TTFont(path, lazy=True) as font:
                faces = [sfnt_face(font, 0)]
        if not faces:
            raise ValueError("Font collection is empty")
        return {"faces": faces}
    except (OSError, KeyError, ValueError, TTLibError, T1Error):
        return {"error": "Выберите читаемый шрифт TrueType, OpenType или Type 1"}


def circular_model_geometry(info, plane, uv, closed):
    if "r" not in info or abs(abs(np.asarray(info["axis"]) @ plane.normal)-1) >= 1e-6:
        return None
    c = np.array(plane.to_local(info["center"]))
    item = {"kind": "circle", "c": c.tolist(), "r": info["r"]}
    if not closed:
        a, b, m = uv[0], uv[-1], uv[len(uv)//2]

        def angle(q):
            return math.atan2(q[1]-c[1], q[0]-c[0])

        start, end = angle(a), angle(b)
        if (angle(m)-start)%(2*math.pi) > (end-start)%(2*math.pi):
            a, b, start, end = b, a, end, start
        item.update(arc=[start, (end-start)%(2*math.pi)], a=a.tolist(), b=b.tolist())
    return item


def model_snap_geometry(state, plane, hidden=()):
    """Cache exact in-plane model edges; never snap to edges behind the sketch."""
    out = []
    for part in state.parts.values():
        if part.id in hidden:
            continue
        lo, hi = K.bbox(part.shape)
        tol = 1e-6 * max(1., float(np.linalg.norm(hi-lo)))
        for i, edge in enumerate(K.edges(part.shape)):
            try:
                poly = np.asarray(K.discretize_edge(edge), float)
                if len(poly) < 2 or np.abs((poly-plane.origin) @ plane.normal).max() > tol:
                    continue
                uv = np.array([plane.to_local(q) for q in poly])
                info = K.edge_info(edge)
                closed = np.linalg.norm(poly[0]-poly[-1]) < 1e-7
                pts = [] if closed else [{"uv": uv[0].tolist(), "label":"Вершина модели"},
                                         {"uv": uv[-1].tolist(), "label":"Вершина модели"}]
                item = {"id": f"{part.id}:{i}", "path": uv.tolist(), "points": pts}
                circle = circular_model_geometry(info, plane, uv, closed)
                if circle:
                    item.update(circle)
                    pts.append({"uv": circle["c"], "label":"Центр ребра модели"})
                elif not closed:
                    a,b=uv[0],uv[-1]
                    d=b-a
                    off=np.abs((uv-a) @ np.array([-d[1],d[0]]))/max(np.linalg.norm(d),1e-12)
                    if np.linalg.norm(d)>1e-9 and off.max()<tol:
                        item.update(kind="line",a=a.tolist(),b=b.tolist())
                        pts.append({"uv": ((a+b)/2).tolist(), "label":"Середина ребра модели"})
                out.append(item)
            except (RuntimeError, ValueError, K.KernelError):
                continue
    return out


def begin_sketch(req):
    global draft
    fid = req.get("id")
    if fid:
        f = doc.feature(fid)
        if f["type"] != "sketch":
            raise ValueError("Select a sketch")
        s = Sketch.from_dict(f["params"]["sketch"])
        plane = copy.deepcopy(f["params"]["plane"])
    else:
        if req.get("face"):
            part, face, ref = subref(req["face"], "face")
            pl = K.planar_face_plane(face)
            if pl is None:
                raise ValueError("Sketch needs a planar face")
            plane = {"kind": "face", "face": ref, "origin": pl.origin.tolist(), "xdir": pl.xdir.tolist()}
        elif req.get("datum"):
            plane = {"kind": "plane", "fid": req["datum"]}
        else:
            name = req.get("plane", "Top")
            if name not in ("Top", "Front", "Right"):
                raise ValueError("Unknown sketch plane")
            plane = {"kind": "std", "name": name}
        s = Sketch()
    index = next(i for i,f in enumerate(doc.features) if f["id"]==fid) if fid else doc.insert_index()
    state = doc.state_before(index)
    if fid:
        # Evaluate the sketch against variables visible before it, including updates
        # made since the sketch was last saved.
        for c in s.constraints:
            if isinstance(c.get("expr"),str):
                value=parse_number(c["expr"],angle=c["type"]=="angle",variables=state.vars)
                if value is None:raise ValueError("Unresolved dimension: "+c["expr"])
                c["value"]=value
        for e in s.entities.values():
            if e["type"]=="text" and e.get("expr"):
                e["text"]=eval_text(e["expr"],state.vars)
    s.solve()
    frame = F.resolve_plane(state, plane)
    model_edges = model_snap_geometry(state, frame, doc.hidden_parts)
    draft = {"id": fid, "plane": plane, "frame": frame.to_dict(), "sketch": s, "undo": [], "redo": [], "model_edges": model_edges, "model_parts": state.parts, "variables": dict(state.vars), "variable_kinds": dict(state.var_kinds), "pending_variables": [], "index": index}
    view = sketch_view()
    if fid:
        view["model"] = {
            "meshes": state_meshes(state, doc.hidden_parts),
            "parts": [{"id": p.id, "name": p.name} for p in state.parts.values()],
            "sketch_regions": {k: sketch_regions_view(sr) for k, sr in state.sketches.items()},
            "sketch_curves": model_sketch_curves(state),
            "volume": sum(abs(float(K.volume(sol))) for p in state.parts.values() for sol in K.solids(p.shape)),
        }
    return view


def fixed_point(s, uv):
    pid=s.add_point(*uv)
    s.add_constraint("fix",pid,value=list(uv))
    return pid


def add_fixed_model_curve(s, item, construction):
    if item.get("kind") == "line":
        return s.add_line(fixed_point(s, item["a"]), fixed_point(s, item["b"]), construction)
    if item.get("kind") == "circle":
        center = fixed_point(s, item["c"])
        if "arc" in item:
            return s.add_arc(center, fixed_point(s, item["a"]), fixed_point(s, item["b"]), construction)
        eid = s.add_circle(center, item["r"], construction)
        s.add_constraint("radius", eid, value=item["r"])
        return eid
    return None


def model_curve(s, item):
    eid = next((i for i, e in s.entities.items() if e.get("model_snap") == item["id"]), None)
    if eid is None:
        eid = add_fixed_model_curve(s, item, True)
        if eid is not None:
            s.entities[eid].update(helper=True, model_snap=item["id"])
    return eid

def model_item(ref):
    item=next((e for e in draft["model_edges"] if e["id"]==ref["id"]),None)
    if item is None:
        raise ValueError("Unknown model edge")
    return item


def model_ref(s, ref, uv):
    item=model_item(ref)
    if ref["kind"]=="model_point":
        i=int(ref["index"])
        if not 0<=i<len(item["points"]):
            raise ValueError("Unknown model point")
        return fixed_point(s,item["points"][i]["uv"])
    eid=model_curve(s,item)
    if eid is None:
        return fixed_point(s,uv)
    pid=s.add_point(*uv)
    s.add_constraint("point_on",pid,eid)
    return pid


def projected_model_geometry(ref):
    part = draft["model_parts"].get(ref["part"])
    index = ref["index"]
    if part is None or part.id in doc.hidden_parts or type(index) is not int:
        raise ValueError("Выберите видимое ребро модели")
    edges = K.edges(part.shape)
    if not 0 <= index < len(edges):
        raise ValueError("Выберите видимое ребро модели")
    edge = edges[index]
    plane = K.Plane.from_dict(draft["frame"])
    poly = np.asarray(K.discretize_edge(edge), float)
    if len(poly) < 2:
        raise ValueError("Не удалось спроецировать ребро модели")
    uv = np.array([plane.to_local(q) for q in poly])
    key = f"{part.id}:{index}"
    closed = np.linalg.norm(poly[0]-poly[-1]) <= 1e-6
    info = K.edge_info(edge)
    circle = circular_model_geometry(info, plane, uv, closed)
    if circle:
        return {"id": key, **circle}

    if "p0" in info:
        a, b = uv[0], uv[-1]
    else:
        # Use the desktop Edge projection tolerance for curves seen edge-on.
        center = uv.mean(axis=0)
        _, _, directions = np.linalg.svd(uv-center, full_matrices=False)
        axis = directions[0]
        off = np.abs((uv-center) @ np.array([-axis[1], axis[0]]))
        if off.max() > 1e-4 * max(float(np.ptp(uv, axis=0).max()), 1.) + 1e-7:
            raise ValueError("Проекция ребра должна быть прямой или круговой")
        t = (uv-center) @ axis
        a, b = center + axis*t.min(), center + axis*t.max()
    if np.linalg.norm(b-a) < 1e-7:
        return {"kind": "point", "uv": a.tolist()}
    return {"id": key, "kind": "line", "a": a.tolist(), "b": b.tolist()}


def projected_dimension_ref(s, ref):
    item = projected_model_geometry(ref)
    if item["kind"] == "point":
        return fixed_point(s, item["uv"])
    if item["kind"] == "circle":
        return model_curve(s, item)

    cursor = np.array([number(q) for q in ref["uv"]])
    pixels = np.array([number(v) for v in ref["pixels"]]).reshape(2, 2)
    eid = model_curve(s, item)
    line = s.entities[eid]
    for pid in (line["p2"], line["p1"]):
        if np.linalg.norm(pixels @ (s.P(pid)-cursor)) < 10:
            return pid
    return eid


def dimension_ref(s, ref):
    if isinstance(ref,str):
        return ref
    if ref["kind"]=="model_point":
        return model_ref(s,ref,None)
    if ref["kind"]=="projected_model_edge":
        return projected_dimension_ref(s,ref)
    if ref["kind"]=="model_edge":
        eid=model_curve(s,model_item(ref))
        if eid is not None:
            return eid
    raise ValueError("Выберите вершину или плоское ребро модели")


def point_at(s, p):
    x,y=[number(v) for v in p["uv"]]
    ref=p.get("ref") or {}
    kind=ref.get("kind")
    if kind=="point" and ref["id"] in s.points:
        return ref["id"]
    if kind in ("model_point","model_edge"):
        pid=model_ref(s,ref,[x,y])
    else:
        pid=s.add_point(x,y)
        if kind in ("mid","on") and ref["id"] in s.entities:
            s.add_constraint("midpoint" if kind=="mid" else "point_on",pid,ref["id"])
        elif kind=="intersection":
            for eid in ref["ids"]:
                if eid in s.entities:
                    s.add_constraint("point_on",pid,eid)
        elif kind=="quadrant" and ref["id"] in s.entities:
            eid=ref["id"]
            s.add_constraint("point_on",pid,eid)
            s.add_constraint(ref["axis"],s.entities[eid]["c"],pid)
        elif kind in ("rect_center","rect_diagonal"):
            a,b=ref["diagonal"]
            if a not in s.points or b not in s.points:
                raise ValueError("Unknown rectangle")
            diag=next((i for i,e in s.entities.items() if e["type"]=="line" and e.get("helper") and {e["p1"],e["p2"]}=={a,b}),None)
            if diag is None:
                diag=s.add_line(a,b,True)
                s.entities[diag]["helper"]=True
            s.add_constraint("midpoint" if kind=="rect_center" else "point_on",pid,diag)
        elif kind=="align" and ref["id"] in s.points:
            s.add_constraint(ref["axis"],ref["id"],pid)
    for guide in p.get("alignments",[])[:2]:
        axis=guide["axis"]
        if axis not in ("horizontal","vertical"):
            raise ValueError("Invalid guide")
        src=guide["source"]
        r=src.get("ref",{})
        if r.get("kind")=="point":
            q=r.get("id")
            if q not in s.points:
                continue
        else:
            q=None
            if r.get("kind")=="mid":
                q=next((c["refs"][0] for c in s.constraints if c["type"]=="midpoint" and c["refs"][1]==r["id"]),None)
            if q is None:
                q=point_at(s,{"uv":src["uv"],"ref":r})
                s.add_point_entity(q)
        if q!=pid:
            s.add_constraint(axis,q,pid)
    return pid


class SketchConstraintSelection:
    """Qt-independent port of desktop Sketcher constraint selection semantics."""
    NORMAL_CURVES = ("circle", "arc", "ellipse", "ellipse_arc")

    def __init__(self, sketch):
        self.sk = sketch

    def _etype(self, i):
        if i in self.sk.points:
            return "point"
        return self.sk.entities.get(i, {}).get("type")

    def _as_point(self, i):
        return self.sk.entities.get(i, {}).get("p", i)

    def apply(self, tool, picks) -> bool:
        picks = [p for p in picks if p in self.sk.points or p in self.sk.entities]
        types = [self._etype(p) for p in picks]
        sk = self.sk
        curves = ("circle", "arc")
        made = []
        if tool == "fix" and picks:
            for p in picks:
                pts = [self._as_point(p)] if types[picks.index(p)] == "point" else sk.entity_points(p)
                for pid in pts:
                    if pid != "origin":
                        made.append(("fix", [pid], list(sk.points[pid])))
                if p in sk.entities and sk.entities[p]["type"] in ("circle", "ellipse", "ellipse_arc"):
                    made.append(("radius", [p], sk.entities[p]["r"]))
        elif tool in ("horizontal", "vertical") and picks and all(t == "line" for t in types):
            for p in picks:                        # one or several lines: each one made horizontal / vertical
                made.append((tool, [p], None))
        elif len(picks) == 2:
            a, b = picks
            ta, tb = types
            if tool == "coincident":
                if ta == "point" and tb == "point":
                    made.append(("coincident", [self._as_point(a), self._as_point(b)], None))
                elif ta == "point" and tb in ("line",) + self.NORMAL_CURVES:
                    made.append(("point_on", [self._as_point(a), b], None))
                elif tb == "point" and ta in ("line",) + self.NORMAL_CURVES:
                    made.append(("point_on", [self._as_point(b), a], None))
                elif ta in curves and tb in curves:
                    made.append(("concentric", [a, b], None))
            elif tool in ("horizontal", "vertical") and ta == "point" and tb == "point":
                made.append((tool, [self._as_point(a), self._as_point(b)], None))
            elif tool in ("parallel", "perpendicular") and ta == "line" and tb == "line":
                made.append((tool, [a, b], None))
            elif tool in ("perpendicular", "normal") and "line" in (ta, tb) \
                    and (ta in self.NORMAL_CURVES or tb in self.NORMAL_CURVES):
                line, curve = (a, b) if ta == "line" else (b, a)
                refs = [line, curve]
                if sk.entities[curve]["type"] in ("ellipse", "ellipse_arc"):
                    ln = sk.entities[line]                        # the line's end that meets the ellipse
                    poly = sk.polyline(curve, 96)
                    near = lambda pid: float(np.min(np.linalg.norm(poly - sk.P(pid), axis=1)))
                    refs.append(min((ln["p1"], ln["p2"]), key=near))
                made.append(("normal", refs, None))
            elif tool == "equal" and ((ta == tb == "line") or (ta in curves and tb in curves)):
                made.append(("equal", [a, b], None))
            elif tool == "concentric" and ta in curves + ("point",) and tb in curves + ("point",):
                made.append(("concentric", [a if ta in curves else self._as_point(a),
                                            b if tb in curves else self._as_point(b)], None))
            elif tool in ("midpoint", "point_on"):
                if ta == "point" and tb in (("line", "arc") if tool == "midpoint" else ("line",) + self.NORMAL_CURVES):
                    made.append((tool, [self._as_point(a), b], None))
                elif tb == "point" and ta in (("line", "arc") if tool == "midpoint" else ("line",) + self.NORMAL_CURVES):
                    made.append((tool, [self._as_point(b), a], None))
            elif tool == "tangent":
                if (ta == "line" and tb in curves) or (tb == "line" and ta in curves) or (ta in curves and tb in curves):
                    val = None
                    if ta in curves and tb in curves:
                        d = np.linalg.norm(sk.P(sk.entities[a]["c"]) - sk.P(sk.entities[b]["c"]))
                        internal = d < max(sk.radius(a), sk.radius(b))
                        val = -1.0 if internal else 1.0
                    made.append(("tangent", [b, a] if tb == "line" else [a, b], val))
        if tool == "symmetric" and len(picks) == 3:
            lines_ = [p for p, t in zip(picks, types) if t == "line"]
            axis = picks[2] if types[2] == "line" else (lines_[-1] if lines_ else None)
            others = [(p, t) for p, t in zip(picks, types) if p != axis]
            if axis and len(others) == 2:
                (a, ta), (b, tb) = others
                if ta == "point" and tb == "point":
                    made.append(("symmetric", [self._as_point(a), self._as_point(b), axis], None))
                elif ta in curves and tb in curves:
                    made.append(("symmetric", [sk.entities[a]["c"], sk.entities[b]["c"], axis], None))
                    made.append(("equal", [a, b], None))
                elif ta == "line" and tb == "line":
                    ea, eb = sk.entities[a], sk.entities[b]
                    A0, A1 = sk.P(sk.entities[axis]["p1"]), sk.P(sk.entities[axis]["p2"])
                    d = (A1 - A0) / max(np.linalg.norm(A1 - A0), 1e-12)
                    refl = lambda q: A0 + 2 * ((q - A0) @ d) * d - (q - A0)
                    straight = np.linalg.norm(refl(sk.P(ea["p1"])) - sk.P(eb["p1"]))
                    crossed = np.linalg.norm(refl(sk.P(ea["p1"])) - sk.P(eb["p2"]))
                    q1, q2 = (eb["p1"], eb["p2"]) if straight <= crossed else (eb["p2"], eb["p1"])
                    made.append(("symmetric", [ea["p1"], q1, axis], None))
                    made.append(("symmetric", [ea["p2"], q2, axis], None))
        if not made:
            return tool == "fix" and bool(picks) and all(self._as_point(p) == "origin" for p in picks)
        for t, refs, val in made:
            if t in ("horizontal", "vertical"):
                # a line can't be both: horizontal replaces vertical and the other way round (otherwise the line
                # shrinks to a dot), and asking again for what it already is changes nothing
                pair = self._hv_pair(refs)
                other = "vertical" if t == "horizontal" else "horizontal"
                if any(c["type"] == t and self._hv_pair(c["refs"]) == pair for c in sk.constraints):
                    continue
                sk.constraints = [c for c in sk.constraints
                                  if not (c["type"] == other and self._hv_pair(c["refs"]) == pair)]
                self._swing_to(pair, t)
            if any(c["type"] == t and (c["refs"] == refs or (t in ("equal","parallel","perpendicular","coincident","concentric") and c["refs"] == refs[::-1])) and c.get("value") == val for c in sk.constraints):
                continue
            sk.add_constraint(t, *refs, value=val)
        return True

    def _swing_to(self, pair, t):
        """Turn two points about their midpoint so they line up horizontally / vertically, keeping their distance.
        Without this a vertical line made horizontal is squashed to a dot (the smallest move that satisfies the
        solver), instead of being turned."""
        sk = self.sk
        a, b = sorted(pair)
        if a not in sk.points or b not in sk.points:
            return
        A, B = sk.P(a), sk.P(b)
        d = B - A
        L = float(np.linalg.norm(d))
        along = abs(d[0]) if t == "horizontal" else abs(d[1])
        across = abs(d[1]) if t == "horizontal" else abs(d[0])
        if L < 1e-9 or along >= across:
            return                              # already more that way than the other: the solver just nudges it
        m = (A + B) / 2
        sgn = 1.0 if (d[1] if t == "horizontal" else d[0]) >= 0 else -1.0
        half = np.array([sgn * L / 2, 0.0]) if t == "horizontal" else np.array([0.0, sgn * L / 2])
        fixed = {"origin"} | {c["refs"][0] for c in sk.constraints if c["type"] == "fix"}
        if a in fixed and b in fixed:
            return
        if a in fixed:
            sk.points[b] = (A + 2*half).tolist()
        elif b in fixed:
            sk.points[a] = (B - 2*half).tolist()
        else:
            sk.points[a] = (m - half).tolist()
            sk.points[b] = (m + half).tolist()

    def _hv_pair(self, refs):
        """The two points a horizontal / vertical constraint lines up (from a line, or two points), unordered."""
        sk = self.sk
        if len(refs) == 1 and refs[0] in sk.entities and sk.entities[refs[0]].get("type") == "line":
            e = sk.entities[refs[0]]
            return frozenset((e["p1"], e["p2"]))
        return frozenset(refs[:2])


def solve_drag_targets(s, targets, old_bad):
    for pid, target in targets.items():
        s.points[pid] = list(target)
    weights = {(pid, j): 1e3 for pid in targets for j in (0, 1)}
    trial = s.copy()
    for pid, target in targets.items():
        trial.add_constraint("fix", pid, value=target)
    trial.solve(ignore=old_bad)
    if not (trial.status["bad"] - old_bad) and all(
        math.dist(trial.points[pid], target) < 1e-6 for pid, target in targets.items()
    ):
        s.points, s.entities = trial.points, trial.entities
    s.solve(weights=weights, ignore=old_bad)


def drag_geometry(s, req, old_bad):
    """Compute a drag from the committed sketch, never from the previous preview."""
    pid = req["id"]
    target = np.asarray([number(v) for v in req["uv"]])
    if len(target) != 2:
        raise ValueError("Invalid drag target")
    if pid in s.points:
        if pid == "origin":
            return
        if "start" in req:
            target = s.P(pid) + target - np.asarray([number(v) for v in req["start"]])
        targets = {pid: target.tolist()}
    elif pid in s.entities:
        ent = s.entities[pid]
        if ent["type"] == "circle":
            radius = max(1e-3, float(np.linalg.norm(target-s.P(ent["c"]))))
            s.entities[pid]["r"] = radius
            s.solve(weights={(pid,"r"):1e3}, ignore=old_bad)
            return
        delta = target-np.asarray([number(v) for v in req["start"]])
        targets = {p:(s.P(p)+delta).tolist() for p in s.entity_points(pid) if p!="origin"}
    else:
        raise ValueError("Select a movable point or curve")

    right_angles = [c for c in s.constraints if c["type"] == "perpendicular" and c["id"] not in old_bad]
    edge_ids = {eid for c in right_angles for eid in c["refs"]}
    sides = {(s.entities[eid]["p1"], s.entities[eid]["p2"]) for eid in edge_ids
             if s.entities.get(eid, {}).get("type") == "line"}
    sides = [(a, b) for a, b in sides if math.dist(s.points[a], s.points[b]) > OPS.TOL]
    original = s.copy() if sides else None
    solve_drag_targets(s, targets, old_bad)
    if original is None:
        return

    def collapsed(sketch):
        return any(math.dist(sketch.points[a], sketch.points[b]) <= OPS.TOL for a, b in sides)

    if not collapsed(s) and not any(c["id"] in s.status["bad"] for c in right_angles):
        return

    # A zero-length leg can satisfy the dot product in a perpendicular constraint.
    # Retry from the committed shape in smaller steps. A zero-length side in an
    # intermediate solve can reopen in a later step, but cannot be committed.
    retry = original.copy()
    starts = {pid: original.P(pid) for pid in targets}
    deltas = {pid: np.asarray(target) - starts[pid] for pid, target in targets.items()}
    for fraction in (0.25, 0.5, 0.75, 1):
        step = {pid: (start + fraction * deltas[pid]).tolist() for pid, start in starts.items()}
        solve_drag_targets(retry, step, old_bad)
        if retry.status["bad"] - old_bad:
            break
    else:
        if not collapsed(retry):
            s.points, s.entities, s.status = retry.points, retry.entities, retry.status
            return
    s.points, s.entities = original.points, original.entities
    s.solve(ignore=old_bad)


def drag_preview(req):
    original=draft["sketch"]
    trial=original.copy()
    old_bad=set(original.status.get("bad",[]))
    drag_geometry(trial,req,old_bad)
    if set(trial.status.get("bad",[]))-old_bad:
        trial=original.copy()
        trial.solve(ignore=old_bad)
    draft["sketch"]=trial
    try:
        return sketch_view()
    finally:
        draft["sketch"]=original


def parse_dimension(value,kind):
    if len(str(value))>256:
        raise ValueError("Dimension expression is too long")
    unit_kind="angle" if kind=="angle" else "length"
    if isinstance(value,str):
        if unit_kind=="length":
            value=with_unit(value,doc.units,draft["variable_kinds"])
        why=text_problem(value,draft["variables"]) or check_units(value,unit_kind,draft["variable_kinds"])
        if why:
            raise ValueError(why)
    val=parse_number(value,angle=kind=="angle",variables=draft["variables"])
    if val is None:
        raise ValueError("Invalid expression or unknown variable")
    val=number(val,0 if kind=="angle" else 1e-8)
    if kind=="angle" and val>180:
        raise ValueError("Angle must not exceed 180 degrees")
    return val,value


def set_dimension(s, kind, refs, value, pos=None):
    # Convert point entities and circular centers to native point references.
    refs=[dimension_ref(s,ref) for ref in refs]
    ents=s.entities
    def ptof(ref):
        return ref if ref in s.points else ents.get(ref,{}).get("c",ents.get(ref,{}).get("p"))
    if kind=="auto":
        if len(refs)==1:
            typ=ents.get(refs[0],{}).get("type")
            kind={"line":"distance","circle":"diameter","arc":"radius","ellipse":"radius","ellipse_arc":"radius"}.get(typ)
        elif len(refs)==2:
            if all(ents.get(r,{}).get("type")=="line" for r in refs):
                a,b=[ents[r] for r in refs]
                u=s.P(a["p2"])-s.P(a["p1"]);v=s.P(b["p2"])-s.P(b["p1"])
                if abs(float(u[0]*v[1]-u[1]*v[0]))/max(np.linalg.norm(u)*np.linalg.norm(v),1e-12)<1e-3:
                    refs=[b["p1"],refs[0]]
                    kind="distance"
                else:
                    kind="angle"
            elif any(ents.get(r,{}).get("type")=="line" for r in refs):
                kind="distance"
            else:
                a,b=[ptof(r) for r in refs]
                kind="distance"
                if a and b and pos is not None:
                    A,B=s.P(a),s.P(b)
                    lo,hi=np.minimum(A,B),np.maximum(A,B)
                    if abs(A[0]-B[0])>1e-6 and abs(A[1]-B[1])>1e-6:
                        if lo[0]<=pos[0]<=hi[0] and not lo[1]<=pos[1]<=hi[1]:kind="hdistance"
                        elif lo[1]<=pos[1]<=hi[1] and not lo[0]<=pos[0]<=hi[0]:kind="vdistance"
    if kind in ("distance","hdistance","vdistance"):
        if len(refs)==1 and ents.get(refs[0],{}).get("type")=="line":
            e=ents[refs[0]]
            a,b=s.P(e["p1"]),s.P(e["p2"])
            current=math.dist(a,b) if kind=="distance" else abs(b[0 if kind=="hdistance" else 1]-a[0 if kind=="hdistance" else 1])
        elif len(refs)==2:
            if kind=="distance" and any(ents.get(r,{}).get("type")=="line" for r in refs):
                if ents.get(refs[0],{}).get("type")=="line":refs.reverse()
                p=ptof(refs[0]);e=ents.get(refs[1],{})
                if p is None or e.get("type")!="line":raise ValueError("Select point and line")
                refs[0]=p
                a,b=s.P(e["p1"]),s.P(e["p2"])
                d=b-a
                current=abs(float(d[0]*(s.P(p)-a)[1]-d[1]*(s.P(p)-a)[0]))/max(np.linalg.norm(d),1e-12)
            else:
                refs=[ptof(r) for r in refs]
                if any(r is None for r in refs):raise ValueError("Select two points")
                a,b=map(s.P,refs)
                current=math.dist(a,b) if kind=="distance" else abs(b[0 if kind=="hdistance" else 1]-a[0 if kind=="hdistance" else 1])
        else:raise ValueError("Select a line or two points")
    elif kind in ("radius","diameter") and len(refs)==1 and ents.get(refs[0],{}).get("type") in ("circle","arc","ellipse","ellipse_arc"):
        current=s.radius(refs[0])*(2 if kind=="diameter" else 1)
    elif kind=="angle" and len(refs)==2 and all(ents.get(r,{}).get("type")=="line" for r in refs):
        a,b=[ents[r] for r in refs]
        u=s.P(a["p2"])-s.P(a["p1"]);v=s.P(b["p2"])-s.P(b["p1"])
        current=math.degrees(math.atan2(abs(float(u[0]*v[1]-u[1]*v[0])),float(u@v)))
    else:raise ValueError("Invalid dimension selection")
    value=current if value is None else value
    n,value=parse_dimension(value,kind)
    c=s.add_constraint(kind,*refs,value=n)
    if has_vars(str(value)):c["expr"]=str(value)
    if pos is not None:c["pos"]=[number(v) for v in pos]
    return c


def sketch_snapshot():
    return {"sketch":draft["sketch"].to_dict(),"variables":dict(draft["variables"]),
            "variable_kinds":dict(draft["variable_kinds"]),"pending_variables":copy.deepcopy(draft["pending_variables"])}


def restore_sketch_snapshot(snapshot):
    draft["sketch"]=Sketch.from_dict(snapshot["sketch"])
    for key in ("variables","variable_kinds","pending_variables"):
        draft[key]=copy.deepcopy(snapshot[key])
    draft["sketch"].solve()


def stage_variable(req):
    """Only allow creating the single unknown name used by this dimension.
    The variable is part of the sketch transaction, not a separate document edit."""
    new=req.get("new_variable")
    if new is None:return
    if req["op"] not in ("sketch_constraint","sketch_dimension","sketch_offer_dimension"):
        raise ValueError("Variables can only be created from a dimension")
    name=str(new.get("name",""))
    expr=str(new.get("expr","")).strip()
    missing=set(var_names(req.get("value")))-draft["variables"].keys()
    if missing!={name} or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}",name) or len(expr)>256:
        raise ValueError("Expected exactly one new variable in the dimension")
    kind=req.get("kind")
    if req["op"]=="sketch_dimension":
        kind=next(c["type"] for c in draft["sketch"].constraints if c["id"]==req["id"])
    if kind not in ("distance","hdistance","vdistance","radius","diameter","angle"):
        raise ValueError("Select a length or angle dimension")
    mtype="fixed_angle" if kind=="angle" else "fixed_length"
    params=dict(MV.DEFAULTS,name=name,mtype=mtype,expr=expr,unit=doc.units,aunit="deg",entities=[])
    state=F.ModelState(vars=dict(draft["variables"]),var_kinds=dict(draft["variable_kinds"]))
    value,vkind=MV.fixed_value(state,params)
    number(value)
    draft["variables"][name]=value
    draft["variable_kinds"][name]=vkind
    draft["pending_variables"].append(params)


# These operations share the native desktop geometry, constraints and solver.
# Every preview runs against a fresh copy; the accepted operation is one undo step.
def sketch_operation(s,req):
    tool=req["tool"]
    def val(key,default=None,kind="length",minimum=None):
        raw=req.get(key,default)
        if isinstance(raw,str):
            if len(raw)>256:raise ValueError("Expression too long")
            if kind=="length":raw=with_unit(raw,doc.units,draft["variable_kinds"])
            why=text_problem(raw,draft["variables"]) or check_units(raw,kind,draft["variable_kinds"])
            if why:raise ValueError(why)
        v=parse_number(raw,angle=kind=="angle",variables=draft["variables"])
        if v is None:raise ValueError("Invalid "+key)
        return number(v,minimum),raw
    def uv(key):
        q=req[key]
        if len(q)!=2:raise ValueError("Invalid position")
        return np.array([number(x) for x in q])
    def expression(c,raw,scale=1):
        if c is not None and isinstance(raw,str) and has_vars(raw):
            c["expr"]=raw if scale==1 else f"({raw})*{scale}"
    if tool=="text":
        source = str(req["text"])
        if not source.strip():
            raise ValueError("Введите текст")
        # Match the desktop text field's input limit before evaluating the expression.
        if len(source) > TEXT_INPUT_LIMIT:
            raise ValueError("Длина поля текста превышает 32 767 символов")
        expr = source if req.get("expression") else None
        text = eval_text(expr, draft["variables"]) if expr else source
        if not text.strip():
            raise ValueError("Введите непустой текст эскиза")
        size=val("size",10,"number",0.1)[0]
        angle=val("angle",0,"angle")[0]
        if size>10000 or abs(angle)>360:
            raise ValueError("Недопустимый размер или поворот текста")
        font=str(req.get("font","Liberation Sans"))
        if len(font)>128:
            raise ValueError("Недопустимое имя шрифта")
        vals=dict(text=text,font=font,size=size,bold=bool(req.get("bold")),italic=bool(req.get("italic")),angle=angle)
        eid=req.get("id")
        if eid:
            e=s.entities[eid]
            if e["type"]!="text":raise ValueError("Выберите текст")
            e.update(vals)
            if expr:e["expr"]=expr
            else:e.pop("expr",None)
        else:
            s.add_text(point_at(s,req["point"]),**vals,expr=expr)
    elif tool=="conic":
        rho=val("value",0.5,"number")[0]
        if req.get("id"):
            e=s.entities[req["id"]]
            if e["type"]!="spline" or "rho" not in e:
                raise ValueError("Выберите коническую кривую")
            weight=OPS.conic_weight(rho)
            e.update(rho=rho,weights=[1.0,weight,1.0])
        else:
            a,b,h=req["points"]
            p,q=[point_at(s,item) for item in (a,b)]
            OPS.conic(s,s.P(p),s.P(q),[number(v) for v in h["uv"]],rho,bool(req.get("construction")),p,q)
    elif tool in ("sk_fillet","sk_chamfer"):
        pid=req["id"]
        if pid not in s.points:raise ValueError("Select a corner")
        v,raw=val("value",minimum=1e-8)
        if tool=="sk_fillet":
            eid=OPS.fillet_corner(s,pid,v)
            c=next((c for c in reversed(s.constraints) if c["type"]=="radius" and c["refs"]==[eid]),None)
        else:
            OPS.chamfer_corner(s,pid,v)
            c=next((c for c in reversed(s.constraints) if c["type"]=="distance"),None)
        expression(c,raw)
    elif tool=="offset":
        v,_=val("value")
        OPS.offset(s,req["id"],v)
    elif tool=="slot":
        v,raw=val("value",minimum=1e-8)
        ps=req["points"]
        if len(ps)!=2:raise ValueError("Select two slot centres")
        a,b=[point_at(s,x) for x in ps]
        if a==b:raise ValueError("Slot ends are in the same place")
        ids=OPS.slot(s,s.P(a),s.P(b),v,bool(req.get("construction")),a,b)
        c=next((c for c in reversed(s.constraints) if c["type"]=="radius" and c["refs"][0] in ids),None)
        expression(c,raw,.5)
    elif tool in ("sk_mirror","sk_lpattern","sk_cpattern","sk_transform","sk_copy"):
        ids=list(dict.fromkeys(req["ids"]))
        if not ids or any(i not in s.entities for i in ids):raise ValueError("Select geometry first")
        if tool=="sk_mirror":
            OPS.mirror(s,ids,req["axis"])
        elif tool=="sk_lpattern":
            axis=s.entities.get(req["axis"],{})
            if axis.get("type")!="line" or req["axis"] in ids:raise ValueError("Select direction line")
            d=s.P(axis["p2"])-s.P(axis["p1"])
            pts=np.vstack([s.polyline(i,16) for i in ids])
            if d@(uv("at")-pts.mean(axis=0))<0:d=-d
            count=val("count",3,"number",2)[0]
            if count>256 or len(ids)*count>4096:raise ValueError("Pattern too large")
            OPS.linear_pattern(s,ids,d,int(round(count)),val("spacing",10)[0])
        elif tool=="sk_cpattern":
            count=val("count",6,"number",2)[0]
            if count>256 or len(ids)*count>4096:raise ValueError("Pattern too large")
            OPS.circular_pattern(s,ids,uv("centre"),int(round(count)),val("angle",360,"angle")[0])
        else:
            OPS.transform(s,ids,val("dx",0)[0],val("dy",0)[0],val("angle",0,"angle")[0],uv("centre"),copy=tool=="sk_copy")
    else:raise ValueError("Unsupported sketch operation")


def sketch_operation_preview(req):
    original=draft["sketch"]
    trial=original.copy()
    old_bad=set(original.status.get("bad",[]))
    draft["sketch"]=trial
    try:
        sketch_operation(trial,req)
        if not trial.solve(ignore=old_bad) and set(trial.status.get("bad",[]))-old_bad:
            raise ValueError("Constraint cannot be solved")
        return sketch_view()
    finally:
        draft["sketch"]=original


CONSTRUCTION_TOOLS={"line_mid":2,"rect3":3,"hexagon":2,"arc_center":3,"arc_tan":2,"ellipse_arc":5}


def construction_geometry(s,req,*,preview=False):
    tool,ps=req["tool"],req["points"]
    if len(ps)!=CONSTRUCTION_TOOLS[tool]:
        raise ValueError("Invalid number of construction points")
    construction=bool(req.get("construction"))
    a=point_at(s,ps[0])
    start=s.P(a)
    def xy(i):
        return np.array([number(v) for v in ps[i]["uv"]])
    def level(eid):
        axis=ps[1].get("inferred_axis")
        if not ps[1].get("free") and axis in ("horizontal","vertical"):
            s.add_constraint(axis,eid)
    if tool=="line_mid":
        b=point_at(s,ps[1])
        end=s.P(b)
        if math.dist(start,end)<1e-8:
            raise ValueError("Line needs two different points")
        edge=s.add_line(s.add_point(*(2*start-end)),b,construction)
        s.add_constraint("midpoint",a,edge)
        level(edge)
        return [("distance",[edge],"Длина")]
    if tool=="rect3":
        b=point_at(s,ps[1])
        side=s.P(b)-start
        length=np.linalg.norm(side)
        if length<1e-8:
            raise ValueError("The first side must have a length")
        normal=np.array([-side[1],side[0]])/length
        width=float((xy(2)-s.P(b))@normal)
        if abs(width)<1e-8:
            raise ValueError("Rectangle needs a non-zero width")
        c=s.add_point(*(s.P(b)+normal*width))
        d=s.add_point(*(start+normal*width))
        edges=[s.add_line(p,q,construction) for p,q in ((a,b),(b,c),(c,d),(d,a))]
        for i in range(3):
            s.add_constraint("perpendicular",edges[i],edges[i+1])
        level(edges[0])
        return [("distance",[edges[0]],"Длина"),("distance",[edges[1]],"Ширина")]
    if tool=="hexagon":
        delta=xy(1)-start
        r=np.linalg.norm(delta)
        angle,orientation=OPS.polygon_angle(delta,6)
        corner=point_at(s,ps[1]) if orientation is None and (ps[1].get("ref") or ps[1].get("alignments")) else None
        made=OPS.polygon(s,start,angle,r,6,True,construction,a,first_pid=corner)
        sides=made["sides"]
        if orientation=="flat":
            s.add_constraint("horizontal",sides[1])
        elif orientation=="point":
            s.add_constraint("vertical",sides[5])
        return [("distance",[made["points"][0],sides[3]],"Размер между гранями")]
    if tool=="arc_center":
        b=point_at(s,ps[1])
        r=np.linalg.norm(s.P(b)-start)
        ref=ps[2].get("ref") or {}
        c=ref.get("id") if ref.get("kind")=="point" else None
        target=s.P(c) if c in s.points else xy(2)
        direction=target-start
        length=np.linalg.norm(direction)
        if min(r,length)<1e-8:
            raise ValueError("Arc needs a non-zero radius and endpoint direction")
        end=start+direction*(r/length)
        if preview or c not in s.points:
            c=s.add_point(*end)
        if req.get("clockwise"):
            b,c=c,b
        eid=s.add_arc(a,b,c,construction)
        return [("radius",[eid],"Радиус")]
    if tool=="arc_tan":
        if OPS.end_direction(s,a) is None:
            raise ValueError("Выберите конец существующей кривой")
        end=point_at(s,ps[1])
        eid=OPS.tangent_arc(s,a,xy(1),end,construction)
        return [("radius",[eid],"Радиус")]
    b=point_at(s,ps[1])
    axis=s.P(b)-start
    major=np.linalg.norm(axis)
    if major<1e-8:
        raise ValueError("Ellipse needs a non-zero axis")
    normal=np.array([-axis[1],axis[0]])/major
    minor=abs(float((xy(2)-start)@normal))
    if minor<1e-8:
        raise ValueError("Ellipse needs a non-zero width")
    def on_ellipse(q):
        t = Sketch.ellipse_param(start, axis, minor, q)
        return start + math.cos(t)*axis + math.sin(t)*minor*normal

    start_on_ellipse, end_on_ellipse = on_ellipse(xy(3)), on_ellipse(xy(4))
    if math.dist(start_on_ellipse, end_on_ellipse) < 1e-8:
        raise ValueError("Ellipse arc ends must differ")
    ends = []
    for uv, pick in zip((start_on_ellipse, end_on_ellipse), ps[3:]):
        ref = pick.get("ref") or {}
        ends.append(point_at(s, {"uv": uv, "ref": ref if ref.get("kind") == "point" else {}}))
    c, d = ends
    if math.dist(s.P(c),s.P(d))<1e-8:
        raise ValueError("Ellipse arc ends must differ")
    eid=s.add_ellipse_arc(a,b,minor,c,d,construction)
    s.add_line(a,b,True)
    return [("radius",[eid],"Вторая полуось")]


def construction_preview(req):
    original=draft["sketch"]
    trial=original.copy()
    tool=req["tool"]
    try:
        if tool=="conic":
            sketch_operation(trial,{**req,"value":0.5})
        else:
            construction_geometry(trial,req,preview=True)
        return {"paths":[p.tolist() for eid,entity in trial.entities.items() if eid not in original.entities
                         and (tool!="hexagon" or (entity["type"]=="line" and not entity.get("helper")))
                         for p in trial.polylines(eid,64)]}
    except (ValueError,K.KernelError):
        return {"paths":[]}


def sketch_edit(req):
    s = draft["sketch"]
    before = sketch_snapshot()
    old_bad = set(s.status.get("bad", []))
    weights = None
    offers = []
    chain_end = None
    initial_dimension_dof = None
    picked_dimension_ref = None
    try:
        op = req["op"]
        solve_all_constraints = op == "sketch_delete"
        stage_variable(req)
        if op == "sketch_draw":
            tool = req["tool"]
            ps = req["points"]
            construction = bool(req.get("construction"))
            a = None if tool in CONSTRUCTION_TOOLS else point_at(s, ps[0])
            if tool in CONSTRUCTION_TOOLS:
                offers.extend(construction_geometry(s,req))
            elif tool == "point":
                s.add_point_entity(a)
            elif tool == "line":
                b = point_at(s, ps[1])
                if a == b or math.dist(s.points[a], s.points[b]) < 1e-8:
                    raise ValueError("Zero length line")
                eid = s.add_line(a, b, construction)
                offers.append(("distance", [eid], "Длина"))
                if (ps[1].get("ref") or {}).get("kind") != "point":
                    chain_end = b
                if not ps[1].get("free") and abs(s.points[a][1]-s.points[b][1]) < 1e-8:
                    s.add_constraint("horizontal", eid)
                elif not ps[1].get("free") and abs(s.points[a][0]-s.points[b][0]) < 1e-8:
                    s.add_constraint("vertical", eid)
                rel=ps[1].get("relation")
                if rel:
                    target=rel["id"]
                    kind=rel["kind"]
                    target_type=s.entities.get(target,{}).get("type")
                    if kind in ("parallel","perpendicular","equal") and target_type=="line":
                        s.add_constraint(kind,eid,target)
                    elif kind=="tangent" and target_type in ("circle","arc"):
                        s.add_constraint("tangent",eid,target)
                    else:
                        raise ValueError("Invalid inferred line relation")
            elif tool in ("rect", "center_rect"):
                b = point_at(s, ps[1])
                x,y = s.points[a]
                u,v = s.points[b]
                if abs(x-u)<1e-8 or abs(y-v)<1e-8:
                    raise ValueError("Rectangle needs positive width and height")
                center = a if tool == "center_rect" else None
                if center is not None:
                    x,y = 2*x-u,2*y-v
                    a = s.add_point(x,y)
                c,d = s.add_point(u,y),s.add_point(x,v)
                ids = [s.add_line(p,q,construction) for p,q in ((a,c),(c,b),(b,d),(d,a))]
                for eid,ctype in zip(ids, ("horizontal","vertical","horizontal","vertical")):
                    s.add_constraint(ctype,eid)
                offers.extend([("distance", [ids[0]], "Ширина"), ("distance", [ids[1]], "Высота")])
                if center is not None:
                    diag = s.add_line(a,b,True)
                    s.entities[diag]["helper"] = True
                    s.add_constraint("midpoint",center,diag)
            elif tool == "circle":
                r = math.dist(s.points[a], ps[1]["uv"])
                if r < 1e-8:
                    raise ValueError("Zero radius")
                eid = s.add_circle(a,r,construction)
                offers.append(("diameter", [eid], "Диаметр"))
                rel=ps[1].get("relation")
                if rel and rel["kind"]=="equal" and s.entities.get(rel["id"],{}).get("type") in ("circle","arc"):
                    s.add_constraint("equal",eid,rel["id"])
                elif ps[1].get("ref") or ps[1].get("alignments"):
                    rim = point_at(s,ps[1])
                    if rim != a:
                        s.add_constraint("point_on",rim,eid)
                        if not any(rim in s.entity_points(i) for i in s.entities):
                            s.add_point_entity(rim)
            elif tool == "ellipse":
                b = point_at(s, ps[1])
                x, y = s.points[a]
                u, v = s.points[b]
                dx, dy = u-x, v-y
                major = math.hypot(dx, dy)
                qx, qy = (number(v) for v in ps[2]["uv"])
                minor = abs((-(qx-x)*dy+(qy-y)*dx)/major) if major > 1e-8 else 0
                if minor < 1e-8:
                    raise ValueError("Ellipse needs two non-zero axes")
                eid = s.add_ellipse(a, b, minor, construction)
                s.add_line(a, b, True)
                offers.append(("radius", [eid], "Вторая полуось"))
            elif tool in ("polygon", "polygon_out"):
                sides = number(req.get("sides", 6))
                if not sides.is_integer() or not 3 <= sides <= 64:
                    raise ValueError("Polygon needs 3 to 64 sides")
                sides = int(sides)
                x, y = s.points[a]
                u, v = (number(v) for v in ps[1]["uv"])
                d = (u-x, v-y)
                size = math.hypot(*d)
                inscribed = tool == "polygon"
                angle, level = OPS.polygon_angle(d, sides, inscribed)
                made = OPS.polygon(s, (x,y), angle, size, sides, inscribed, construction, a, level)
                offers.append(("diameter", [made["circle"]], "Диаметр" if inscribed else "Размер между гранями"))
            elif tool in ("spline","spline_cp"):
                ids = [a] + [point_at(s, p) for p in ps[1:]]
                closed = bool(req.get("closed"))
                if len(ids) < (3 if closed else 2):
                    raise ValueError("Invalid number of spline points")
                positions = [s.points[pid] for pid in ids]
                if closed:
                    positions.append(positions[0])
                if any(math.dist(p, q) < 1e-8 for p, q in zip(positions, positions[1:])):
                    raise ValueError("Consecutive spline points must differ")
                eid=s.add_spline(ids, closed, construction)
                if tool=="spline_cp":
                    s.entities[eid]["poles"]=True
            elif tool == "arc":
                # Desktop order: start, end, through.
                p,q,r = [item["uv"] for item in ps]
                x,y = p
                u,v = q
                w,z = r
                den = 2*(x*(v-z)+u*(z-y)+w*(y-v))
                if abs(den)<1e-10:
                    raise ValueError("Arc needs three non-collinear points")
                pp,qq,rr = x*x+y*y,u*u+v*v,w*w+z*z
                center = [(pp*(v-z)+qq*(z-y)+rr*(y-v))/den,
                          (pp*(w-u)+qq*(x-w)+rr*(u-x))/den]
                c = s.add_point(*center)
                b = point_at(s,ps[1])
                if den > 0:
                    a,b = b,a
                eid = s.add_arc(c,a,b,construction)
                m = point_at(s,ps[2])
                if m in (a,b,c):
                    raise ValueError("Arc needs three distinct points")
                s.add_constraint("point_on",m,eid)
                if not any(m in s.entity_points(i) for i in s.entities):
                    s.add_point_entity(m)
            else:
                raise ValueError("Unsupported sketch tool")
        elif op in ("sketch_import_dxf", "sketch_import_svg"):
            construction = bool(req.get("construction"))
            format_name = "DXF" if op == "sketch_import_dxf" else "SVG"
            try:
                if format_name == "DXF":
                    from freeshape.dxf_import import import_dxf
                    added = import_dxf(s, DXF_UPLOAD_PATH, construction=construction)["added"]
                else:
                    from freeshape.svg_import import import_svg
                    added = import_svg(s, SVG_UPLOAD_PATH, construction=construction)
            except Exception as exc:
                raise ValueError(f"Не удалось прочитать {format_name}") from exc
            if not added:
                raise ValueError(f"В {format_name} нет геометрии, которую можно вставить в эскиз")
        elif op == "sketch_operation":
            sketch_operation(s,req)
        elif op == "sketch_modify":
            tool, eid = req["tool"], req["id"]
            e = s.entities.get(eid, {})
            kinds=("line","arc","circle","ellipse","ellipse_arc","spline","text") if tool=="trim" else ("line","arc")
            if e.get("helper") or e.get("type") not in kinds:
                raise ValueError("Select a curve supported by this tool")
            at = [number(v) for v in req["uv"]]
            if tool == "trim":
                OPS.trim(s,eid,at)
            elif tool == "split":
                OPS.split(s,eid,at)
            elif tool == "extend":
                OPS.extend(s,eid,at)
            else:
                raise ValueError("Unknown modification tool")
        elif op == "sketch_drag":
            drag_geometry(s,req,old_bad)
        elif op == "sketch_use_edge":
            item = projected_model_geometry(req["ref"])
            if item["kind"] == "point":
                s.add_point_entity(fixed_point(s, item["uv"]))
            else:
                add_fixed_model_curve(s, item, bool(req.get("construction")))
        elif op == "sketch_use_intersect":
            ref = req["ref"]
            part = draft["model_parts"].get(ref["part"])
            index = ref["index"]
            if part is None or part.id in doc.hidden_parts or type(index) is not int:
                raise ValueError("Выберите видимую грань модели / Select a visible model face")
            faces = K.faces(part.shape)
            if not 0 <= index < len(faces):
                raise ValueError("Выберите видимую грань модели / Select a visible model face")
            plane = K.Plane.from_dict(draft["frame"])
            edges = K.plane_section(faces[index], plane)
            if not OPS.add_section_edges(s, plane, edges):
                raise ValueError("Грань не пересекает плоскость эскиза / No usable intersection with the sketch plane")
        elif op == "sketch_dimension_ref":
            picked_dimension_ref = dimension_ref(s, req["ref"])
        elif op == "sketch_dimension_pos":
            c=next(c for c in s.constraints if c["id"]==req["id"])
            if c["type"] not in ("distance","hdistance","vdistance","radius","diameter","angle"):
                raise ValueError("Not a dimension")
            c["pos"]=[number(v) for v in req["uv"]]
        elif op == "sketch_offer_dimension":
            kind, refs = req["kind"], req["refs"]
            if len(refs)==2:
                valid=kind=="distance" and refs[0] in s.points and s.entities.get(refs[1],{}).get("type")=="line"
            else:
                typ=s.entities.get(refs[0],{}).get("type") if len(refs)==1 else None
                valid=(kind=="distance" and typ=="line") or (kind in ("radius","diameter") and typ in ("circle","arc","ellipse","ellipse_arc"))
            if not valid:
                raise ValueError("Invalid drawing dimension")
            initial_dimension_dof=s.status.get("dof")
            set_dimension(s,kind,refs,req["value"],req.get("pos"))
        elif op == "sketch_dimension":
            c = next(c for c in s.constraints if c["id"] == req["id"])
            if c["type"] not in ("distance","hdistance","vdistance","radius","diameter","angle"):
                raise ValueError("This dimension cannot be edited here")
            c["value"],raw = parse_dimension(req["value"],c["type"])
            if has_vars(str(raw)):c["expr"]=str(raw)
            else:c.pop("expr",None)
            old_bad.discard(c["id"])
        elif op == "sketch_delete":
            s.delete(req["ids"])
        elif op == "sketch_construction":
            for eid in dict.fromkeys(req["ids"]):
                e=s.entities[eid]
                e["construction"]=not e.get("construction",False)
        elif op == "sketch_constraint":
            kind = req["kind"]
            refs = req["refs"]
            ents = s.entities
            if kind in ("horizontal","vertical","fix","coincident","point_on","midpoint",
                        "concentric","parallel","perpendicular","equal","tangent","normal","symmetric"):
                if len(refs) != len(set(refs)) or any(r not in s.points and r not in ents for r in refs):
                    raise ValueError("Invalid selection")
                if not SketchConstraintSelection(s).apply(kind, refs):
                    raise ValueError("Invalid selection for " + kind)
                solve_all_constraints = True
            elif kind in ("distance","hdistance","vdistance","radius","diameter","angle","auto"):
                initial_dimension_dof=s.status.get("dof")
                set_dimension(s,kind,refs,req.get("value"),req.get("pos"))
            else:
                raise ValueError("Unsupported constraint")
        # Keep a conflicting manual constraint visible so it can be inspected or removed.
        solved = s.solve(weights=weights, ignore=None if solve_all_constraints else old_bad)
        if not solved and not solve_all_constraints and set(s.status.get("bad", [])) - old_bad:
            raise ValueError("Constraint cannot be solved")
        if initial_dimension_dof is not None and s.status["dof"]>=initial_dimension_dof:
            raise ValueError("Этот размер уже задан другими размерами или ограничениями")
        # Build the browser geometry before recording the change. If OCP cannot
        # render a new entity, the sketch and its history must stay unchanged.
        result = sketch_view()
        if picked_dimension_ref is not None:
            result["dimension_ref"] = picked_dimension_ref
    except Exception:
        restore_sketch_snapshot(before)
        raise
    if sketch_snapshot() == before:
        return result
    draft["undo"].append(before)
    del draft["undo"][:-100]
    draft["redo"].clear()
    result.update(undo=True, redo=False, chain_end=chain_end)
    result["offers"] = []
    for kind, refs, label in offers:
        if len(refs)==2:
            value=set_dimension(s.copy(),kind,refs,None)["value"]
        else:
            e=s.entities[refs[0]]
            value = math.dist(s.points[e["p1"]],s.points[e["p2"]]) if kind == "distance" else s.radius(refs[0]) * (2 if kind == "diameter" else 1)
        result["offers"].append({"kind": kind, "refs": refs, "label": label, "value": value})
    return result


def finish_sketch():
    global draft
    s = draft["sketch"]
    if draft.get("fonts_changed"):
        doc.rebuild()
    # Match desktop: discard an empty new sketch, but save edits to an existing one.
    if not s.entities and not draft["id"]:
        draft = None
        return
    f = copy.deepcopy(doc.feature(draft["id"])) if draft["id"] else doc.make_feature("sketch")
    f["params"].update(plane=draft["plane"],sketch=s.to_dict())
    if draft["pending_variables"]:
        def commit():
            index=draft["index"]
            feats=[]
            for params in draft["pending_variables"]:
                v=doc.make_feature("measure_value")
                v["params"].update(copy.deepcopy(params))
                v["name"]="#"+params["name"]
                feats.append(v)
            doc.checkpoint()
            doc.features[index:index]=feats
            index+=len(feats)
            if draft["id"]:
                doc.features[index]=f
                if doc.rollback is not None and doc.rollback>=draft["index"]:
                    doc.rollback+=len(feats)
            else:
                doc.features.insert(index,f)
                if doc.rollback is not None:
                    doc.rollback=index+1 if index+1<len(doc.features) else None
            doc.rebuild()
        transaction(commit)
    else:
        transaction(lambda: doc.replace_feature(f) if draft["id"] else doc.add_feature(f))
    draft = None


REPLICATION_KINDS = ("mirror", "linear_pattern", "circular_pattern")
BODY_TOOL_KINDS = ("split", "move", *REPLICATION_KINDS)
SOLID_KINDS=("extrude","revolve","fillet","chamfer","hole","thread","shell","draft","sweep","loft","spur_gear","standard_part",*BODY_TOOL_KINDS)


def solid_base(req):
    fid=req.get("id")
    if fid:
        f=doc.feature(fid)
        if f is None or f["type"] not in SOLID_KINDS or f["type"]!=req.get("kind",f["type"]):
            raise ValueError("Invalid operation to edit")
        index=next(i for i,x in enumerate(doc.features) if x["id"]==fid)
        return doc.state_before(index),index,f
    return doc.state,doc.insert_index(),None


def ref_for_pick(state,pick,kind):
    part=state.parts[pick["part"]]
    seq=K.faces(part.shape) if kind=="face" else K.edges(part.shape)
    index=int(pick["index"])
    if not 0<=index<len(seq):
        raise ValueError("Invalid geometry selection")
    return F.make_ref(part.id,seq[index],kind,part.shape)


def measure_selection(picks):
    if not isinstance(picks, list) or not 1 <= len(picks) <= 2:
        raise ValueError("Выберите один или два объекта")
    items = []
    for pick in picks:
        kind, part_id = pick.get("kind"), pick.get("part")
        part = doc.state.parts.get(part_id)
        if part is None:
            raise ValueError("Выбранное тело больше недоступно")
        if kind == "part":
            items.append((kind, part.shape))
            continue
        if kind == "face":
            shapes = K.faces(part.shape)
        elif kind == "edge":
            shapes = K.edges(part.shape)
        elif kind == "vertex":
            shapes = K.vertex_points(part.shape)
        else:
            raise ValueError("Выберите тело, грань, ребро или вершину")
        index = pick.get("index")
        if type(index) is not int or not 0 <= index < len(shapes):
            raise ValueError("Выбранная геометрия больше недоступна")
        shape = MV._vertex(shapes[index]) if kind == "vertex" else shapes[index]
        items.append((kind, shape))
    result = measure.measure(items, unit=doc.units)
    line = result["line"]
    return {"rows": result["rows"], "line": [p.tolist() for p in line] if line is not None else None}


def target_ref(state,pick,end):
    if not pick:raise ValueError("Select end target")
    kind=pick["kind"]
    if end=="up_to_face" and kind=="face":
        return {"kind":"face","ref":ref_for_pick(state,pick,"face")}
    if end=="up_to_face" and kind=="plane":
        ref={"kind":"std","name":pick["name"]} if "name" in pick else {"kind":"plane","fid":pick["id"]}
        F.resolve_plane(state,ref)
        return {"kind":"plane","ref":ref}
    if end=="up_to_part" and kind=="part" and pick["id"] in state.parts:
        return {"kind":"part","id":pick["id"]}
    if end=="up_to_vertex" and kind=="vertex":
        part=state.parts[pick["part"]]
        pts=K.vertex_points(part.shape);i=int(pick["index"])
        if not 0<=i<len(pts):raise ValueError("Invalid vertex")
        return {"kind":"vertex","ref":F.make_vertex_ref(part.id,pts[i],part.shape)}
    if end=="up_to_vertex" and kind=="sketch_point":
        sr=state.sketches[pick["sketch"]]
        return {"kind":"vertex","ref":F.sketch_point_ref(sr,pick["sketch"],pick["point"])}
    raise ValueError("Invalid end target")


def solid_catalog(state, *, thread=False, body_faces=False):
    result={"sketches":{},"parts":[],"planes":[]}
    for fid,sr in state.sketches.items():
        curves=[]
        for eid,e in sr.sketch.entities.items():
            if e.get("helper") or e["type"] in ("point","text","image"):continue
            paths=[[list(map(float,sr.plane.to_world(*q))) for q in path] for path in sr.sketch.polylines(eid,64)]
            ends=OPS._ends(e)
            connected=[eid]
            if ends:
                # The native surface chain includes branches; construction/helper curves are excluded.
                todo=list(ends);seen=set()
                while todo:
                    pt=todo.pop()
                    if pt in seen:continue
                    seen.add(pt)
                    for k,v in sr.sketch.entities.items():
                        if v.get("construction") or v.get("helper"):continue
                        ee=OPS._ends(v)
                        if ee and pt in ee and k not in connected:
                            connected.append(k);todo.extend(ee)
            curves.append({"id":eid,"type":e["type"],"construction":bool(e.get("construction")),"paths":paths,"chain":connected,"ends":list(ends or [])})
        result["sketches"][fid]={"curves":curves,"points":{i:list(map(float,sr.plane.to_world(*q))) for i,q in sr.sketch.points.items()},"regions":len(sr.regions),"region_edges":[len(K.edges(f)) for f in sr.regions]}
    for p in state.parts.values():
        faces = K.faces(p.shape)
        part = {"id":p.id,"name":p.name,
             "faces":[{"index":i,"planar":K.planar_face_plane(f) is not None,"edges":[j for j,e in enumerate(K.edges(p.shape)) if any(e.IsSame(x) for x in K.edges(f))]} for i,f in enumerate(faces)],
             "edges":[{"index":i,"axis":K.edge_line(e) is not None or "axis" in K.edge_info(e)} for i,e in enumerate(K.edges(p.shape))],
             "vertices":len(K.vertex_points(p.shape))}
        if body_faces:
            part["solid"] = bool(K.solids(p.shape))
        if thread:
            part["thread_faces"] = []
            if K.solids(p.shape):
                for i, face in enumerate(faces):
                    radius = K.face_info(face).get("r")
                    if radius is not None:
                        part["thread_faces"].append({"index": i, "diameter": 2 * radius})
        result["parts"].append(part)
    planes={**{name:K.std_plane(name) for name in ("Top","Front","Right")},**state.planes}
    result["planes"]={key:[list(map(float,p)) for p in (plane.origin,plane.xdir,plane.ydir)]
                      for key,plane in planes.items()}
    return result


def saved_solid_picks(state,p,kind):
    """Resolve saved native references against the model BEFORE the feature."""
    missing=[]
    def pick(ref,kind):
        pid,shape=F.resolve(state,ref,kind)
        seq=K.faces(state.parts[pid].shape) if kind=="face" else K.edges(state.parts[pid].shape)
        return {"part":pid,"index":next(i for i,e in enumerate(seq) if e.IsSame(shape))}
    def blend_edge(ref):
        edge=pick(ref,"edge")
        if math.dist(ref.get("c", (0,0,0)), ref_for_pick(state,edge,"edge")["c"])>1e-5:
            edge["ref"]=ref
        return edge
    def region(ref):
        sr=state.sketches[ref["sketch"]]
        face=F.resolve_regions(state,[ref])[0]
        return {"sketch":ref["sketch"],"index":next(i for i,e in enumerate(sr.regions) if e.IsSame(face))}
    def target(t):
        if not t:return None
        k=t["kind"]
        if k=="part":
            if t["id"] not in state.parts:raise ValueError("Missing part")
            return {"kind":k,"id":t["id"]}
        r=t["ref"]
        if k=="face":return {"kind":k,**pick(r,"face")}
        if k=="plane":
            if r["kind"]=="std":return {"kind":k,"name":r["name"]}
            if r["kind"]=="plane":
                if r["fid"] not in state.planes:raise ValueError("Missing plane")
                return {"kind":k,"id":r["fid"]}
            if r["kind"]=="face":return {"kind":"face",**pick(r["face"],"face")}
        if k=="vertex":
            if r["kind"]=="sketch_point":
                if r["point"] not in state.sketches[r["sketch"]].sketch.points:raise ValueError("Missing point")
                return {"kind":"sketch_point","sketch":r["sketch"],"point":r["point"]}
            q=F.resolve_point(state,r)
            return {"kind":"vertex","part":r["part"],"index":min(range(len(K.vertex_points(state.parts[r["part"]].shape))),key=lambda i:math.dist(q,K.vertex_points(state.parts[r["part"]].shape)[i]))}
        raise ValueError("Unsupported saved target")
    def recover(fn,label,r):
        try:return fn(r)
        except (K.KernelError,KeyError,IndexError,ValueError,TypeError,StopIteration):
            missing.append(label);return None
    def neutral(r):
        F.resolve_plane(state, r)
        return target({"kind": "plane", "ref": r})
    def curve(r):
        result=curve_pick(r)
        src=r.get("from")
        if src:
            origin=recover(
                region if src["of"]=="region" else lambda ref:pick(ref,"face"),
                "profile origin",src["ref"])
            if origin is not None:
                result["from"]={"of":src["of"],"ref":origin,"n":src["n"]}
        return result
    def curve_pick(r):
        k=r["kind"]
        if k=="sketch_chain":
            sr=state.sketches[r["sketch"]]
            if r["entity"] not in sr.sketch.entities or any(x not in sr.sketch.entities for x in r.get("only",[])):raise ValueError("Missing curve")
            return {"kind":k,"sketch":r["sketch"],"entity":r["entity"],**({"only":r["only"]} if r.get("only") else {})}
        if k=="edge":return {"kind":k,**pick(r["edge"],"edge")}
        if k=="outline":return {"kind":"outline_region",**region(r["ref"])} if r["of"]=="region" else {"kind":"outline_face",**pick(r["ref"],"face")}
        if k=="region_edge":
            rr=region(r["region"]);face=F.resolve_regions(state,[r["region"]])[0];edge=F.region_edge(state,r)
            return {"kind":k,**rr,"edge":next(i for i,e in enumerate(K.edges(face)) if e.IsSame(edge))}
        raise ValueError("Unsupported saved curve")
    def axis_pick(r):
        F.resolve_axis(state,r)
        return {"kind":"edge",**pick(r["edge"],"edge")} if r["kind"]=="edge" else r
    def section(item):
        kind, ref = item["kind"], item["ref"]
        if kind == "region":
            return {"kind": kind, **region(ref)}
        if kind == "face":
            return {"kind": kind, **pick(ref, "face")}
        return curve(ref)
    def batch(fn,label,items):
        return [x for r in items if (x:=recover(fn,label,r)) is not None]
    old_scope=p.get("scope") or []
    scope=[pid for pid in old_scope if pid in state.parts]
    missing.extend(["merge scope"]*(len(old_scope)-len(scope)))
    result = {"profiles":batch(region,"region",p.get("regions",[])),
            "faces":batch(lambda r:pick(r,"face"),"face",p.get("faces",[])),
            "curves":batch(curve,"curve",p.get("curves",[])),
            "edges":batch(blend_edge,"edge",p.get("edges",[])),
            "scope":scope,
            "axis":recover(axis_pick,"axis",p["axis"]) if p.get("axis") else None,
            "target":recover(target,"target",p["up_to"]) if p.get("up_to") else None,
            "target2":recover(target,"target2",p["up_to2"]) if p.get("up_to2") else None,
            "neutral":recover(neutral,"neutral",p["neutral"]) if p.get("neutral") else None,
            "sections":batch(section,"section",p.get("profiles") or []),
            "path":batch(curve,"path",p.get("path") or []),
            "guide":batch(curve,"guide",p.get("guide") or []),
            "support":batch(lambda r:pick(r,"face"),"face",p.get("support") or []),
            "lock_dir":recover(axis_pick,"axis",p["lock_dir"]) if p.get("lock_dir") else None,
            "missing":missing}

    if kind in ("spur_gear", "standard_part"):
        result["plane"] = recover(neutral, "plane", p["plane"])
    if kind in BODY_TOOL_KINDS:
        def existing(id_, choices):
            if id_ not in choices:
                raise ValueError("Missing reference")
            return id_
        result["parts"] = batch(lambda pid: existing(pid, state.parts), "part", p.get("parts") or [])
        if kind in REPLICATION_KINDS:
            result["features"] = batch(lambda fid: existing(fid, state.history), "feature", p.get("features") or [])
        if kind == "mirror":
            result["plane"] = recover(neutral, "plane", p["plane"]) if p.get("plane") else None
        elif kind == "linear_pattern":
            for key in ("direction", "direction2"):
                if p.get(key) and (key == "direction" or p.get("second")):
                    result[key] = recover(axis_pick, "axis", p[key])
        elif kind == "move":
            for key in ("from_point", "to_point", "about"):
                if p.get(key):
                    result[key] = recover(lambda r: target({"kind": "vertex", "ref": r}), "point", p[key])
            if p.get("type") == "mates":
                for key in ("from_mc", "to_mc"):
                    result[key] = recover(lambda fid: existing(fid, state.connectors), "connector", p.get(key))
        elif kind == "split":
            def tool(t):
                k, ref = t["kind"], t["ref"]
                if k == "plane":
                    selected = neutral(ref)
                elif k == "face":
                    selected = {"kind": k, **pick(ref, "face")}
                else:
                    selected = curve(ref)
                result = {"pick": selected, "both": t.get("both", True), "flip": t.get("flip", False)}
                if k == "plane" and selected["kind"] == "face":
                    result["as_plane"] = True
                return result
            result["tools"] = batch(tool, "split tool", F.split_tools(p))
    return result


def solid_context(req):
    state,index,f=solid_base(req)
    kind=f["type"] if f else req.get("kind")
    result={"catalog":solid_catalog(state, thread=kind=="thread", body_faces=kind in ("shell", "draft", *BODY_TOOL_KINDS)),"variables":dict(state.vars),"variable_kinds":dict(state.var_kinds),"units":doc.units,
            "defaults":F.default_params(kind,state) if kind in SOLID_KINDS else {}}
    if kind == "thread":
        result["thread_sizes"] = list(K.ISO_PITCH)
    if kind == "move":
        result["connectors"] = list(state.connectors)
    if kind == "standard_part":
        result["standard_parts"] = {family: {"sizes": sizes, "length": lengths is not None,
            "pitches": {size: K.ISO_PITCH[size] for size in sizes} if family in SP.THREAD_FAMILIES else {}}
            for family, (_, sizes, lengths, _) in SP.FAMILIES.items()}
    if kind in REPLICATION_KINDS:
        feature_key = "mirror_features" if kind == "mirror" else "pattern_features"
        result[feature_key] = [fid for fid, (before, after) in state.history.items()
                                     if any(pid not in before.parts or before.parts[pid].shape is not part.shape
                                            for pid, part in after.parts.items())]
    if f:
        # Preserve the document, including the final history, while editing its earlier operation.
        result.update(params=copy.deepcopy(f["params"]),picks=saved_solid_picks(state,f["params"],kind),
                      meshes=state_meshes(state,doc.hidden_parts),
                      sketch_regions={fid:sketch_regions_view(sr) for fid,sr in state.sketches.items()},sketch_curves=model_sketch_curves(state))
    return result


def hole_context(req):
    state, _, old = solid_base({**req, "kind": "hole"})
    if old and not editable_web_hole(old["params"]):
        raise ValueError("Этот тип отверстия пока редактируется только в FreeShape / Edit these hole parameters in FreeShape")
    sketches = []
    for fid, result in state.sketches.items():
        centres, _ = F.hole_centres(result.sketch)
        if centres:
            feature = doc.feature(fid)
            host = feature["params"]["plane"].get("face", {}).get("part")
            sketches.append({"id": fid, "name": feature["name"], "host": host,
                             "centres": len(centres)})
    params = F.default_params("hole", state)
    if old:
        params.update(old["params"])
    return {"params": params, "sketches": sketches, "sizes": F.HOLE_SIZES, "units": doc.units,
            "parts": [{"id": p.id, "name": p.name} for p in state.parts.values() if K.solids(p.shape)]}


def solid_pending(state,req):
    state=state.copy();extra=[]
    for item in req.get("new_variables",[]):
        name=str(item.get("name",""));expr=str(item.get("expr",""));kind=item.get("kind")
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}",name) or name in state.vars or kind not in ("length","angle","number") or len(expr)>256:
            raise ValueError("Invalid new variable")
        f=doc.make_feature("measure_value",state)
        f["name"]="#"+name
        f["params"].update(name=name,expr=expr,mtype="fixed_"+kind,unit=doc.units,aunit="deg")
        F.RUNNERS["measure_value"](state,F.prepare(f,state))
        extra.append(f)
    return state,extra


def build_solid(req,base=None):
    kind=req["kind"]
    if kind not in SOLID_KINDS:raise ValueError("Unsupported feature")
    state,index,old=base if base is not None else solid_base(req)
    if old and not req.get("replace_missing") and saved_solid_picks(state,old["params"],kind)["missing"]:
        raise ValueError("Укажите замену утраченных ссылок перед применением")
    f=copy.deepcopy(old) if old else doc.make_feature(kind,state)
    p=f["params"]
    def choice(key,options,default):
        v=req.get(key,default)
        if v not in options:raise ValueError("Invalid "+key)
        return v
    def val(key,default,minval=None,angle=False,dimensionless=False):
        raw=req.get(key,default)
        quantity = "number" if dimensionless else "angle" if angle else "length"
        if isinstance(raw,str):
            if len(raw)>256:raise ValueError("Expression too long")
            if quantity == "length":raw=with_unit(raw,doc.units,state.var_kinds)
            why=text_problem(raw,state.vars) or check_units(raw,quantity,state.var_kinds)
            if why:raise ValueError(key+": "+why)
        n=parse_number(raw,angle=angle,variables=state.vars)
        if n is None:raise ValueError("Invalid "+key)
        n=number(n,minval)
        return raw if isinstance(raw,str) and has_vars(raw) else n
    def region(pick):
        sr=state.sketches[pick["sketch"]];i=int(pick["index"])
        if not 0<=i<len(sr.regions):raise ValueError("Invalid sketch region")
        return F.region_ref(sr,pick["sketch"],sr.regions[i])
    def curve_ref(r):
        k=r["kind"]
        if k=="sketch_chain":
            sr=state.sketches[r["sketch"]];e=sr.sketch.entities[r["entity"]]
            if e["type"] in ("point","text","image") or e.get("helper"):raise ValueError("Invalid sketch curve")
            ref={"kind":k,"sketch":r["sketch"],"entity":r["entity"]}
            if r.get("only"):
                if any(x not in sr.sketch.entities for x in r["only"]):raise ValueError("Unknown curve")
                ref["only"]=list(r["only"])
        elif k=="edge":ref={"kind":k,"edge":ref_for_pick(state,r,"edge")}
        elif k=="outline_region":ref={"kind":"outline","of":"region","ref":region(r)}
        elif k=="outline_face":ref={"kind":"outline","of":"face","ref":ref_for_pick(state,r,"face")}
        elif k=="region_edge":
            rr=region(r);face=F.resolve_regions(state,[rr])[0];i=int(r["edge"]);es=K.edges(face)
            if not 0<=i<len(es):raise ValueError("Invalid region edge")
            ref={"kind":k,"region":rr,"c":K.edge_info(es[i])["c"]}
        else:raise ValueError("Invalid profile curve")
        src=r.get("from")
        if src:
            of=src["of"]
            n=number(src["n"],1)
            if n!=int(n):
                raise ValueError("Invalid profile edge count")
            if k=="region_edge" and of=="region" and region(src["ref"])==ref["region"]:
                original=ref["region"]
            elif k=="edge" and of=="face":
                original=ref_for_pick(state,src["ref"],"face")
                owner,face=F.resolve(state,original,"face")
                pid,edge=F.resolve(state,ref["edge"],"edge")
                if pid!=owner or not any(edge.IsSame(e) for e in K.edges(face)):
                    raise ValueError("Edge does not belong to its source face")
            else:
                raise ValueError("Invalid profile edge origin")
            ref["from"]={"of":of,"ref":original,"n":int(n)}
        return ref
    def plane_ref(pick):
        target = target_ref(state, pick, "up_to_face")
        ref = {"kind": "face", "face": target["ref"]} if target["kind"] == "face" else target["ref"]
        F.resolve_plane(state, ref)
        return ref
    def selected_parts(key):
        parts = list(dict.fromkeys(req.get(key, [])))
        if any(pid not in state.parts for pid in parts):
            raise ValueError("Выбранное тело больше недоступно")
        return parts
    def axis_ref(raw):
        if not raw:
            raise ValueError("Выберите ось или направление")
        ref = {"kind": "std", "name": raw} if isinstance(raw, str) else dict(raw)
        if ref["kind"] == "edge":
            ref = {"kind": "edge", "edge": ref_for_pick(state, ref, "edge")}
        F.resolve_axis(state, ref)
        return ref
    def replicate_targets(mode):
        p.update(type=mode, parts=[], faces=[], features=[], scope=[])
        if mode == "parts":
            p["parts"] = selected_parts("parts")
            if not p["parts"] or any(not K.solids(state.parts[pid].shape) for pid in p["parts"]):
                raise ValueError("Выберите твёрдые тела")
            p["op"] = choice("operation", ("new", "add", "remove", "intersect"), "new")
            p["scope"] = selected_parts("scope") if p["op"] != "new" else []
        elif mode == "faces":
            p["faces"] = [ref_for_pick(state, pick, "face") for pick in req.get("faces", [])]
            if not p["faces"]:
                raise ValueError("Выберите грани")
        else:
            p["features"] = list(dict.fromkeys(req.get("features", [])))
            if not p["features"] or any(fid not in state.history for fid in p["features"]):
                raise ValueError("Выберите предшествующие операции")
    def count(key,default,minimum=1):
        raw = val(key, default, minimum, dimensionless=True)
        current = parse_number(raw, variables=state.vars)
        if current != int(current):
            raise ValueError("Число экземпляров должно быть целым")
        p[key] = raw if isinstance(raw, str) else int(current)
        return int(current)
    if kind == "hole":
        if old and not editable_web_hole(p):
            raise ValueError("Этот тип отверстия пока редактируется только в FreeShape / Edit these hole parameters in FreeShape")
        sketch = req.get("sketch")
        if not isinstance(sketch, str) or sketch not in state.sketches or not F.hole_centres(state.sketches[sketch].sketch)[0]:
            raise ValueError("Выберите эскиз с точками или окружностями / Select a sketch with points or circles")
        scope = req.get("scope")
        if not isinstance(scope, list) or len(scope) > 1 or any(not isinstance(pid, str) or pid not in state.parts for pid in scope):
            raise ValueError("Выберите тело для отверстия / Select a body for the hole")
        standard = choice("standard", ("custom", "clearance", "sketch", "tapped"), "custom")
        style = choice("style", ("simple", "counterbore", "countersink"), "simple")
        end = choice("end", ("through", "blind"), "through")
        p.update(sketch=sketch, scope=scope, standard=standard, style=style, end=end,
                 model_thread=False, tip=bool(req.get("tip", True)))
        if standard == "custom":
            p["diameter"] = val("diameter", 5, 1e-8)
        elif standard in ("clearance", "tapped"):
            p["size"] = choice("size", F.HOLE_SIZES, "M4")
            p["fit"] = choice("fit", ("close", "normal", "loose"), "normal")
        if end == "blind":
            p["depth"] = val("depth", 10, 1e-8)
        if standard in ("custom", "sketch") and style == "counterbore":
            p["counterbore_dia"] = val("counterbore_dia", 9, 1e-8)
            p["counterbore_depth"] = val("counterbore_depth", 3, 1e-8)
        elif standard in ("custom", "sketch") and style == "countersink":
            p["countersink_dia"] = val("countersink_dia", 10, 1e-8)
        return f
    if kind == "thread":
        faces = req.get("faces", [])
        if not faces:
            raise ValueError("Выберите цилиндрическую грань")
        refs = []
        for pick in faces:
            ref = ref_for_pick(state, pick, "face")
            part = state.parts[pick["part"]]
            if "r" not in ref or not K.solids(part.shape):
                raise ValueError("Выберите цилиндрическую грань твёрдого тела")
            if ref not in refs:
                refs.append(ref)
        size = choice("size", ("auto", *K.ISO_PITCH, "custom"), "auto")
        length_mode = choice("length_mode", ("full", "length"), "full")
        p.update(faces=refs, size=size, length_mode=length_mode, left_hand=bool(req.get("left_hand")),
                 clearance=val("clearance", 0))
        if size == "custom":
            p.update(major=val("major", 6, 1e-3), pitch=val("pitch", 1, 1e-3))
        if length_mode == "length":
            p["length"] = val("length", 10, 1e-3)
    elif kind == "spur_gear":
        p.update(plane=plane_ref(req.get("plane")), module=val("module", p["module"], 1e-8),
                 teeth=val("teeth", p["teeth"], dimensionless=True), thickness=val("thickness", p["thickness"], 1e-8),
                 bore=val("bore", p["bore"], 0), pressure_angle=val("pressure_angle", p["pressure_angle"], angle=True))
        if old is None:
            f["name"] = "Шестерня"
    elif kind == "standard_part":
        family = choice("family", SP.FAMILIES, p["family"])
        size = choice("size", SP.FAMILIES[family][1], p["size"])
        threaded = bool(req.get("threaded"))
        if threaded and family not in SP.THREAD_FAMILIES:
            raise ValueError("Для этой детали нет моделируемой резьбы")
        p.update(plane=plane_ref(req.get("plane")), family=family, size=size, offset=val("offset", 0),
                 length=val("length", p["length"] or 10, 1e-8) if SP.FAMILIES[family][2] is not None else None,
                 threaded=threaded, left_hand=threaded and bool(req.get("left_hand")),
                 clearance=val("clearance", 0, 0) if threaded else 0)
        if old is None:
            f["name"] = "Стандартная деталь"
    elif kind in ("shell", "draft"):
        refs = []
        for pick in req.get("faces", []):
            ref = ref_for_pick(state, pick, "face")
            if not K.solids(state.parts[pick["part"]].shape):
                raise ValueError("Выберите грань твёрдого тела")
            if ref not in refs:
                refs.append(ref)
        if not refs:
            raise ValueError("Выберите грани твёрдого тела")
        p["faces"] = refs
        if kind == "shell":
            p.update(thickness=val("value", 2, 1e-8), outward=bool(req.get("outward")))
        else:
            p.update(neutral=plane_ref(req.get("neutral")), angle=val("value", 3, angle=True),
                     flip=bool(req.get("flip")))
    elif kind == "split":
        parts = selected_parts("parts")
        if not parts or any(not K.solids(state.parts[pid].shape) for pid in parts):
            raise ValueError("Выберите твёрдые тела для разбиения")
        tools = []
        for tool in req.get("tools", []):
            pick = tool["pick"]
            if pick["kind"] == "plane" or pick["kind"] == "face" and tool.get("as_plane"):
                k, ref = "plane", plane_ref(pick)
            elif pick["kind"] == "face":
                k, ref = "face", ref_for_pick(state, pick, "face")
            elif pick["kind"] == "sketch_chain":
                k, ref = "path", curve_ref(pick)
            else:
                raise ValueError("Для разбиения выберите плоскость, грань или кривую эскиза")
            if any(item["kind"] == k and item["ref"] == ref for item in tools):
                raise ValueError("Один инструмент разбиения можно выбрать только один раз")
            tools.append({"kind": k, "ref": ref, "both": bool(tool.get("both", True)), "flip": bool(tool.get("flip"))})
        if not tools:
            raise ValueError("Выберите инструмент разбиения")
        p.update(parts=parts, tools=tools)
        p.pop("plane", None)
        p.pop("keep", None)
    elif kind in REPLICATION_KINDS:
        mode = choice("mirror_type", ("parts", "faces", "features"), "parts")
        replicate_targets(mode)
        if kind == "mirror":
            p["plane"] = plane_ref(req.get("plane"))
        elif kind == "linear_pattern":
            second = bool(req.get("second"))
            n = count("count", 3, 1 if second else 2)
            p.update(direction=axis_ref(req.get("axis", "X")), spacing=val("spacing", 30),
                     flip=bool(req.get("flip")), second=second)
            if second:
                n2 = count("count2", 2)
                number(n * n2, 2)
                p.update(direction2=axis_ref(req.get("axis2", "Y")), spacing2=val("spacing2", 30),
                         flip2=bool(req.get("flip2")))
        else:
            p.update(axis=axis_ref(req.get("axis", "Z")), angle=val("pattern_angle", 360, angle=True))
            count("count", 6, 2)
    elif kind == "move":
        mode = choice("move_type", tuple(key for key, _ in F.MOVE_TYPES), "xyz")
        parts = selected_parts("parts")
        if not parts:
            raise ValueError("Выберите тела для преобразования")
        p.update(type=mode, parts=parts, copy=bool(req.get("copy")), flip=bool(req.get("flip")),
                 axis=None, from_point=None, to_point=None, about=None, from_mc="", to_mc="")
        if mode == "xyz":
            p.update(dx=val("dx", 0), dy=val("dy", 0), dz=val("dz", 0), rotate=val("rotation", 0, angle=True),
                     axis=axis_ref(req.get("axis") or "Z"))
        elif mode in ("line", "distance", "rotate"):
            p["axis"] = axis_ref(req.get("axis"))
            if mode == "distance":
                p["distance"] = val("move_distance", 10)
            elif mode == "rotate":
                p["rotate"] = val("rotation", 0, angle=True)
        elif mode == "points":
            for key in ("from_point", "to_point"):
                p[key] = target_ref(state, req.get(key), "up_to_vertex")["ref"]
        elif mode == "scale":
            p["scale"] = val("scale", 1, 1e-9, dimensionless=True)
            if req.get("about"):
                p["about"] = target_ref(state, req["about"], "up_to_vertex")["ref"]
        elif mode == "mates":
            for key in ("from_mc", "to_mc"):
                connector = req.get(key)
                if connector not in state.connectors:
                    raise ValueError("Выберите два соединителя")
                p[key] = connector
    elif kind in ("sweep", "loft"):
        creation = choice("creation", ("solid", "surface", "thin"), "solid")
        scope = list(dict.fromkeys(req.get("scope", [])))
        if any(pid not in state.parts for pid in scope):
            raise ValueError("Invalid merge scope")
        p.update(creation=creation, scope=scope,
                 op=choice("operation", ("new", "add", "remove", "intersect"), "new"),
                 surface_op=choice("surface_op", ("new", "add"), "new"),
                 thickness=val("thickness", 2, 1e-8), thickness2=val("thickness2", 1, 0),
                 thin_side=choice("thin_side", ("mid", "one", "other", "two"), "mid"),
                 path=[curve_ref(pick) for pick in req.get("path", [])])
        sections = []
        for pick in req.get("sections", []):
            if pick["kind"] == "region":
                item = {"kind": "region", "ref": region(pick)}
            elif pick["kind"] == "face":
                ref = ref_for_pick(state, pick, "face")
                if K.planar_face_plane(F.resolve(state, ref, "face")[1]) is None:
                    raise ValueError("Выберите плоскую грань для сечения")
                item = {"kind": "face", "ref": ref}
            else:
                item = {"kind": "path", "ref": curve_ref(pick)}
            if item not in sections:
                sections.append(item)
        if kind == "loft":
            if len(sections) < 2:
                raise ValueError("Выберите минимум два разных сечения")
            p.update(profiles=sections, ruled=bool(req.get("ruled")))
        else:
            if not sections:
                raise ValueError("Выберите профиль")
            if creation == "solid" and any(item["kind"] == "path" for item in sections):
                raise ValueError("Для твёрдого тела выберите область эскиза или плоскую грань")
            if not p["path"]:
                raise ValueError("Выберите траекторию")
            control = choice("control", tuple(key for key, _ in K.SWEEP_CONTROLS), "none")
            p.update(regions=[i["ref"] for i in sections if i["kind"] == "region"],
                     faces=[i["ref"] for i in sections if i["kind"] == "face"],
                     curves=[i["ref"] for i in sections if i["kind"] == "path"],
                     control=control, lock_dir=None, support=[], guide=[])
            if control == "lock_direction":
                p["lock_dir"] = axis_ref(req.get("lock_dir"))
            elif control == "lock_faces":
                p["support"] = [ref_for_pick(state, pick, "face") for pick in req.get("support", [])]
            elif control == "guide":
                p["guide"] = [curve_ref(pick) for pick in req.get("guide", [])]
    elif kind in ("extrude","revolve"):
        creation=choice("creation",("solid","surface","thin"),"solid")
        profiles=req.get("profiles",[{"sketch":req.get("sketch"),"index":i} for i in req.get("regions",[])])
        p.update(creation=creation,regions=[region(r) for r in profiles],
                 faces=[ref_for_pick(state,r,"face") for r in req.get("faces",[])],curves=[])
        for r in req.get("curves",[]) if creation!="solid" else []:
            ref=curve_ref(r)
            if ref not in p["curves"]:p["curves"].append(ref)
        if not (p["regions"] or p["faces"] or p["curves"]):raise ValueError("Select profiles")
        p.update(op=choice("operation",("new","add","remove","intersect"),"new"),
                 surface_op=choice("surface_op",("new","add"),"new"),flip=bool(req.get("flip")),
                 thickness=val("thickness",2,1e-8),thickness2=val("thickness2",1,0),
                 thin_side=choice("thin_side",("mid","one","other","two"),"mid"))
        p["separate"]=bool(req.get("separate")) and creation=="solid" and p["op"]=="new"
        p["separate_colors"]=bool(req.get("separate_colors")) and p["separate"]
        p["scope"]=list(dict.fromkeys(req.get("scope",[])))
        if any(x not in state.parts for x in p["scope"]):raise ValueError("Invalid merge scope")
        if kind=="extrude":
            end=choice("end",("blind","symmetric","through")+F.UP_TO,"blind")
            second=bool(req.get("second")) and end not in ("symmetric","through")
            end2=choice("end2",("blind","symmetric","through")+F.UP_TO,"blind")
            p.update(end=end,depth=val("value",25,1e-8),second=second,end2=end2,
                     strict_direction=True,
                     depth2=val("depth2",10,1e-8),both=bool(req.get("both")),
                     draft=bool(req.get("draft")),draft_angle=val("draft_angle",3,angle=True),
                     draft2=bool(req.get("draft2")),draft_angle2=val("draft_angle2",3,angle=True))
        else:
            raw=req.get("axis","Z")
            if not raw:raise ValueError("Выберите ось вращения")
            axis={"kind":"std","name":raw} if isinstance(raw,str) else dict(raw or {})
            if axis.get("kind")=="edge":axis={"kind":"edge","edge":ref_for_pick(state,axis,"edge")}
            elif axis.get("kind")=="sketch_line":
                e=state.sketches[axis["sketch"]].sketch.entities[axis["line"]]
                if e["type"]!="line":raise ValueError("Select a straight sketch line")
            elif axis.get("kind")!="std" or axis.get("name") not in ("X","Y","Z"):raise ValueError("Invalid axis")
            F.resolve_axis(state,axis)
            angle=val("value",360,1e-8,True)
            end=choice("end",("full","one","blind","symmetric","two")+F.UP_TO,"full" if angle==360 else "one")
            angle2=val("angle2",90,1e-8,True)
            a1=parse_number(angle,angle=True,variables=state.vars);a2=parse_number(angle2,angle=True,variables=state.vars)
            if a1>360 or a2>360 or (end=="two" and a1+a2>360):raise ValueError("Invalid rotation angle")
            p.update(axis=axis,end="one" if end=="blind" else end,angle=angle,angle2=angle2,mirror_end=bool(req.get("mirror_end")))
        for suffix,active in (("",True),("2",kind=="extrude" and p.get("second"))):
            e=p.get("end"+suffix)
            p["up_to"+suffix]=target_ref(state,req.get("target"+suffix),e) if active and e in F.UP_TO and e!="up_to_next" else None
            p["offset"+suffix]=val("offset"+suffix,0) if active and e in ("up_to_face","up_to_vertex") else 0
    else:
        picks=list(req.get("edges",[]))
        for r in req.get("edge_faces",[]):
            part=state.parts[r["part"]];faces=K.faces(part.shape);i=int(r["index"])
            if not 0<=i<len(faces):raise ValueError("Invalid face")
            es=K.edges(part.shape)
            picks.extend({"part":part.id,"index":j} for j,e in enumerate(es) if any(e.IsSame(x) for x in K.edges(faces[i])))
        edges=[]
        for item in picks:
            ref=item.get("ref") or ref_for_pick(state,item,"edge")
            if ref not in edges:edges.append(ref)
        if not edges:raise ValueError("Select model edges or faces")
        p["edges"]=edges
        if kind=="fillet":p.update(radius=val("value",2,1e-8),variable=bool(req.get("variable")),radius2=val("radius2",1,1e-8))
        else:
            p.update(type=choice("chamfer_type",("equal","two","angle"),"equal"),distance=val("value",1,1e-8),
                     distance2=val("distance2",2,1e-8),angle=val("chamfer_angle",45,1e-8,True),
                     tangent=bool(req.get("tangent",True)),flip=bool(req.get("flip")))
    if req.get("name"):
        f["name"]=str(req["name"]).strip()[:128] or f["name"]
    infer_solid(state,f,req)
    return f


def infer_solid(state,f,req):
    """Same direction and contact inference used by the desktop dialog.
    Explicit user selections disable inference; commit repeats the exact calculation."""
    p=f["params"];kind=f["type"]
    if kind not in ("extrude","revolve"):return
    if req.get("auto_direction"):
        pp=F.prepare(f,state)["params"]
        side=F.up_to_side(state,kind,pp,1)
        if side:p["flip"]=side<0
        if kind=="extrude" and p.get("second"):
            cur=-1 if p.get("flip") else 1
            other=F.up_to_side(state,kind,pp,2)
            if other==cur and side!=cur:p["flip"]=not p.get("flip")
    if not req.get("auto_op") or p["creation"]=="surface" or p.get("separate"):return
    st=state.copy();before=set(st.parts)
    tool=copy.deepcopy(f);tool["params"].update(op="new",scope=[])
    try:
        F.RUNNERS[kind](st,F.prepare(tool,state))
        shapes=[pt.shape for pid,pt in st.parts.items() if pid not in before]
        touching=[pid for pid,pt in state.parts.items() if K.faces(pt.shape) and any(K.touches_or_intersects(pt.shape,t) for t in shapes)]
        p.update(op="add" if touching else "new",scope=touching)
    except (K.KernelError,ValueError,RuntimeError):
        pass


def solid_manipulators(state,f):
    p=F.prepare(f,state)["params"];kind=f["type"];out=[]
    def arrow(key,o,d,v,**kw):
        out.append({"key":key,"origin":list(map(float,o)),"dir":list(map(float,d)),"value":float(v),**kw})
    if kind == "split":
        tools = F.split_tools(p)
        if all(tool.get("both", True) for tool in tools):
            return out
        bounds = [K.bbox(state.parts[pid].shape) for pid in p["parts"]]
        low, high = np.min([low for low, _ in bounds], axis=0), np.max([high for _, high in bounds], axis=0)
        centre = (low + high) / 2
        diagonal = float(np.linalg.norm(high - low))
        for index, tool in enumerate(tools):
            if tool.get("both", True):
                continue
            try:
                cutter = F.split_tool_shape(state, tool, centre, diagonal * 2 + 10)
                normal = K._tool_normal_at(centre, cutter)
            except (K.KernelError, RuntimeError):
                continue
            if normal is not None:
                _, origin, direction = normal
                arrow("split", origin, -direction if tool.get("flip") else direction,
                      max(diagonal * .25, 1), drag=False, label=f"Сторона {index + 1}", split_index=index)
        return out
    try:
        if kind in ("extrude","revolve"):
            profs=F._profiles(state,p)
            if not profs:return []
            infos=[K.face_info(x) for x in profs];area=sum(x["area"] for x in infos) or 1
            o=sum(np.asarray(x["c"])*x["area"] for x in infos)/area
            end=p["end"]
            if kind=="extrude":
                if end=="through":return []
                n=np.asarray(F._profile_normal(state,p,profs))
                if p["op"] in ("remove","intersect") and not p["regions"]:n=-n
                symmetric=end=="symmetric";flip=p["flip"];depth=p["depth"]
                if end in F.UP_TO:arrow("flip",o,n,-1 if flip else 1,screen=True,drag=False,flip=True,label=end)
                else:arrow("value",o,n,depth/2 if symmetric else -depth if flip else depth,drag=True,flip=not symmetric,factor=2 if symmetric else 1,positive=symmetric,label=U.length(depth,4,doc.units))
                if p.get("second") and end not in ("symmetric","through") and p.get("end2")=="blind":
                    arrow("depth2",o,n if flip else -n,p["depth2"],drag=True,positive=True,factor=1,label=U.length(p["depth2"],4,doc.units))
            elif end in ("one","two")+F.UP_TO:
                a,d=F.resolve_axis(state,p["axis"]);d=np.asarray(d)/np.linalg.norm(d)
                if p["flip"]:d=-d
                r=o-np.asarray(a);r-=np.dot(r,d)*d
                if np.linalg.norm(r)>1e-9:arrow("flip",o,np.cross(d,r/np.linalg.norm(r)),1,screen=True,drag=False,flip=True,label=end if end in F.UP_TO else str(round(p["angle"],4))+"°")
        elif kind=="fillet":
            pid,e=F.resolve(state,p["edges"][0],"edge")
            fr=K.fillet_frame(state.parts[pid].shape,e)
            if fr:
                o,_t,n1,n2,convex=fr
                inward=-(n1+n2) if convex else n1+n2
                half=.5*(math.pi-math.acos(max(-1,min(1,float(n1@n2)))))
                k=1/max(math.sin(half),1e-6)-1
                if k>1e-6 and np.linalg.norm(inward)>1e-9:
                    arrow("value",o,inward/np.linalg.norm(inward),p["radius"]*k,drag=True,positive=True,factor=1/k,label=U.length(p["radius"],4,doc.units))
    except (K.KernelError,KeyError,IndexError,ValueError,TypeError):return []
    return out


def preview_solid(req):
    global solid_preview_pick_state
    solid_preview_pick_state=None
    counter=doc._counter
    try:
        base,index,old=solid_base(req)
        base,extra=solid_pending(base,req)
        f=build_solid(req,(base,index,old))
        state,error=doc.preview(f,index,extra)
        if error:
            if f["type"]=="fillet" and req.get("diagnostic"):
                outlines=[];p=F.prepare(f,base)["params"]
                for ref in p["edges"]:
                    pid,e=F.resolve(base,ref,"edge");shape=base.parts[pid].shape
                    outlines.extend({"points":np.asarray(poly).ravel().tolist(),"color":"purple"} for poly in K.fillet_outline(shape,e,p["radius"]))
                    outlines.append({"points":np.asarray(K.discretize_edge(e)).ravel().tolist(),"color":"red"})
                return {"error":str(error),"outlines":outlines,"manipulators":solid_manipulators(base,f)}
            if f["type"] == "extrude" and req.get("diagnostic"):
                message = str(error)
                if message == "Feature does not intersect any part":
                    message = "Выдавливание не пересекает выбранные тела. Проверьте направление и глубину."
                return {"error": message, "manipulators": solid_manipulators(base, f)}
            raise ValueError(str(error))
        if f["type"] in ("fillet","chamfer") and req.get("preview_token") is not None:
            solid_preview_pick_state=(doc,req["preview_token"],state)
        return {"meshes":state_meshes(state,doc.hidden_parts),"volume":sum(abs(float(K.volume(sol))) for p in state.parts.values() for sol in K.solids(p.shape)),
                "area":sum(K.face_info(face)["area"] for p in state.parts.values() for face in K.faces(p.shape)),
                "inferred":{"operation":f["params"].get("op"),"scope":f["params"].get("scope",[]),"flip":f["params"].get("flip",False)},
                "manipulators":solid_manipulators(base,f)}
    finally:doc._counter=counter


def preview_edge_ref(req):
    cached=solid_preview_pick_state
    if not cached or cached[0] is not doc or cached[1]!=req["preview_token"]:
        return {}
    return {"ref":ref_for_pick(cached[2],req,"edge")}


def add_solid(req):
    base,index,old=solid_base(req)
    base,extra=solid_pending(base,req)
    f=build_solid(req,(base,index,old))
    def commit():
        if not extra:
            if old:
                doc.replace_feature(f)
            else:
                doc.add_feature(f)
        else:
            doc.checkpoint()
            doc.features[index:index+bool(old)]=extra+[f]
            if doc.rollback is not None and doc.rollback>=index:
                doc.rollback+=len(extra)+(0 if old else 1)
                if doc.rollback>=len(doc.features):doc.rollback=None
            doc.rebuild()
        if not old and not doc.errors.get(f["id"]):
            p = f["params"]
            profiles = [*p.get("regions", ()), *p.get("curves", ()),
                        *p.get("profiles", ()), *p.get("path", ()), *p.get("guide", ())]
            sketches = {p["sketch"]} if f["type"] == "hole" else set()
            for profile in profiles:
                ref = profile.get("ref", profile.get("region", profile))
                if ref.get("sketch") in base.sketches:
                    sketches.add(ref["sketch"])
            if sketches:
                doc.set_features_hidden(sketches, True)
    transaction(commit, (f["id"],))


def reorder_history(request):
    features = doc.features
    active = doc.active_count()
    ids = request["ids"]
    if not isinstance(ids, list) or not ids or any(not isinstance(fid, str) or doc.feature(fid) is None for fid in ids):
        raise ValueError("Select existing features")
    moved = set(ids)
    target = request["target"]
    destination = (target["kind"], target["index"])
    # Keep headers and the rollback bar in the row order while moving the selected operations.
    rows = []
    previous_folder = None
    for index, feature in enumerate(features):
        if index == active:
            rows.append(("rollback", index))
        folder = feature.get("folder")
        if folder in doc.folders and folder != previous_folder:
            rows.append(("folder", index))
        rows.append(("feature", index))
        previous_folder = folder
    if active == len(features):
        rows.append(("rollback", active))
    moving = [row for row in rows if row[0] == "feature" and features[row[1]]["id"] in moved]
    moving_rows = set(moving)
    resting = [row for row in rows if row not in moving_rows]
    if destination in moving_rows:
        return
    if destination not in resting:
        raise ValueError("Invalid history drop position")
    position = resting.index(destination) + int(bool(target["after"]))
    reordered = resting[:position] + moving + resting[position:]
    rollback_index = reordered.index(("rollback", active))
    count = sum(kind == "feature" for kind, _ in reordered[:rollback_index])
    layout = [row for row in reordered if row[0] != "rollback"]
    order = [features[index] for kind, index in layout if kind == "feature"]
    next_folder = {}
    following = None
    for kind, index in reversed(layout):
        if kind == "feature":
            next_folder[index], following = following, features[index].get("folder")
    membership = {}
    previous, previous_kind = None, None
    for kind, index in layout:
        folder = features[index].get("folder")
        if kind == "feature":
            # The desktop puts rows below a header or between that folder's members into the folder.
            stays_in_folder = folder == previous or next_folder[index] == previous or previous_kind == "folder"
            folder = previous if previous and stays_in_folder else None
            membership[features[index]["id"]] = folder
        previous, previous_kind = folder, kind
    if order == features and count == active and all(f.get("folder") == membership[f["id"]] for f in order):
        return
    doc.checkpoint()
    for feature in order:
        folder = membership[feature["id"]]
        if folder:
            feature["folder"] = folder
        else:
            feature.pop("folder", None)
    doc.features = order
    doc.rollback = None if count == len(order) else count
    doc.rebuild()


def offset_plane_base(req):
    fid = req.get("id")
    feature = doc.feature(fid) if fid else None
    if fid and (feature is None or feature["type"] != "plane" or F.plane_type(feature.get("params", {})) != "offset"):
        raise ValueError("Выберите смещённую плоскость / Select an offset plane")
    index = doc.feature_index(fid) if feature else doc.insert_index()
    return doc.state_before(index), feature


def offset_plane_context(req):
    state, feature = offset_plane_base(req)
    bases = [{"key": name, "label": name, "ref": {"k": "plane", "ref": {"kind": "std", "name": name}}}
             for name in ("Top", "Front", "Right")]
    bases.extend({"key": f["id"], "label": f["name"],
                  "ref": {"k": "plane", "ref": {"kind": "plane", "fid": f["id"]}}}
                 for f in doc.features if f["id"] in state.planes)
    offset = 10
    key = req.get("base") or "Top"
    face = None
    if feature:
        params = feature["params"]
        offset = params.get("offset", 10) * (-1 if params.get("flip") else 1)
        items = [(kind, ref) for kind, ref in F.plane_items(params) if F.plane_role(kind, ref) == "plane"]
        if items:
            kind, ref = items[0]
            if kind == "face":
                face = ref
            else:
                key = ref.get("fid", ref.get("name"))
    elif req.get("face"):
        _, shape, ref = subref(req["face"], "face")
        if K.planar_face_plane(shape) is None:
            raise ValueError("Выберите плоскую грань / Select a planar face")
        face = ref
    if face is not None:
        key = "face"
        bases.append({"key": key, "label": "Плоская грань / Planar face", "ref": {"k": "face", "ref": face}})
    return {"bases": bases, "base": key, "offset": offset, "units": doc.units}


def apply_offset_plane(req):
    state, old = offset_plane_base(req)
    base = req["base"]
    kind, ref = base["k"], base["ref"]
    if kind == "plane" and ref.get("kind") in ("std", "plane"):
        F.resolve_plane(state, ref)
    elif kind == "face":
        F.resolve_plane(state, {"kind": "face", "face": ref})
    else:
        raise ValueError("Выберите плоскость или плоскую грань / Select a plane or planar face")
    offset = number(req["offset"])
    feature = copy.deepcopy(old) if old else doc.make_feature("plane", state)
    feature["params"].update(type="offset", refs=[base], offset=offset, flip=False)
    transaction(lambda: doc.replace_feature(feature) if old else doc.add_feature(feature), (feature["id"],))


def fixed_variable_feature(request):
    name = str(request["name"]).strip().lstrip("#")
    expr = str(request["expr"]).strip()
    if len(name) > 64 or len(expr) > TEXT_INPUT_LIMIT:
        raise ValueError("Variable is too long")
    fid = request.get("id")
    index = doc.feature_index(fid) if fid else doc.insert_index()
    if index is None:
        raise ValueError("Missing variable")
    state = doc.state_before(index)
    if fid:
        f = copy.deepcopy(doc.feature(fid))
        if f["type"] != "variable" and not (f["type"] == "measure_value" and f["params"].get("mtype") in MV.FIXED):
            raise ValueError("Select a fixed variable")
    else:
        kind = "measure_value" if request.get("mtype") or is_text_expr(expr, state.vars) else "variable"
        f = {"id": "", "type": kind, "suppressed": False, "params": F.default_params(kind, state)}
        if kind == "measure_value":
            f["params"]["mtype"] = "expression"
    mtype = request.get("mtype")
    if mtype is not None:
        if mtype not in MV.FIXED:
            raise ValueError("Unknown variable type")
        unit = request.get("unit", doc.units)
        aunit = request.get("aunit", "deg")
        if unit not in dict(MV.LENGTH_UNITS) or aunit not in dict(MV.ANGLE_UNITS):
            raise ValueError("Unknown variable unit")
        if f["type"] == "variable":
            f["params"] = F.default_params("measure_value", state)
        f["type"] = "measure_value"
        f["params"].update(mtype=mtype, unit=unit, aunit=aunit)
    f["params"].update(name=name, expr=expr)
    title = str(request.get("title", "")).strip()
    if len(title) > 128:
        raise ValueError("Variable title is too long")
    f["name"] = title or f.get("name") or "#" + name
    if f["type"] == "measure_value":
        MV.run(state, f)
    else:
        F.run_variable(state, f)
    return f, state


def import_step_file(filename, path=STEP_UPLOAD_PATH):
    if not isinstance(filename, str):
        raise ValueError("Выберите файл STEP")
    name = pathlib.PurePosixPath(filename.replace("\\", "/")).name
    if not name or not name.lower().endswith((".step", ".stp")):
        raise ValueError("Выберите файл .step или .stp")
    try:
        items = K.import_step_with_colors(path)
    except Exception:
        try:
            items = [(shape, None, None, {}) for shape in K.import_step(path)]
        except (K.KernelError, RuntimeError, OSError) as error:
            raise ValueError("Не удалось прочитать STEP") from error
    if not items or any(shape.IsNull() or not (K.faces(shape) or K.edges(shape)) for shape, *_ in items):
        raise ValueError("В STEP нет геометрии, которую можно добавить в модель")
    attach_import(name, items)


def import_stl_file(filename, path=STL_UPLOAD_PATH):
    if not isinstance(filename, str):
        raise ValueError("Выберите файл STL")
    name = pathlib.PurePosixPath(filename.replace("\\", "/")).name
    if not name or not name.lower().endswith(".stl"):
        raise ValueError("Выберите файл .stl")
    try:
        items = [(shape, None, None, {}) for shape in K.import_stl(path)]
    except (K.KernelError, RuntimeError, OSError) as exc:
        raise ValueError("Не удалось прочитать STL или построить из него геометрию") from exc
    attach_import(name, items)


def attach_import(name, items):
    brep, meta = K.pack_import(items)
    K.remember_step(K.saved_import_key(brep), items)

    def commit():
        feature = doc.make_feature("import")
        feature["name"] = "Импорт " + name[:120]
        feature["params"] = {"filename": name, "brep": brep, "meta": meta}
        doc.add_feature(feature)
    transaction(commit)


# The assembly lives alongside one Part Studio. Only its explicit .fasm download
# contains the assembly. It must not leak into .fshape saves or project drafts.
def resolve_component(source):
    if source.get("kind") != "studio" or source.get("uid") != doc.uid:
        raise ValueError("Откройте исходную модель")
    return doc.state.parts[doc.part_id(source["part"])]


def assembly_view(a):
    from freeshape import assembly as A
    instances, meshes, mates, keys = [], {}, [], {}
    for inst in a.instances:
        iid = inst["id"]
        part = a.parts[iid]
        key = keys.setdefault(id(part.shape), iid)
        if key not in meshes:
            m = K.tessellate(part.shape)
            meshes[key] = {"vertices": m.verts.ravel().tolist(), "normals": m.normals.ravel().tolist(),
                           "triangles": m.tris.ravel().tolist(), "faces": m.tri_face.tolist(),
                           "edges": [edge.ravel().tolist() for edge in m.edge_polys]}
        instances.append({"id": iid, "name": inst["name"], "fixed": inst["fixed"], "T": inst["T"],
                          "color": a.instance_color(inst), "hidden": inst.get("hidden", False),
                          "mesh": key, "copy": iid in a.errors})
    for m in a.mates:
        angle, slide = A.mate_position(a.world_frame(m["a"]), a.world_frame(m["b"]))
        mates.append({"id": m["id"], "type": m["type"], "a": m["a"]["inst"], "b": m["b"]["inst"],
                      "angle": math.degrees(angle), "slide": slide, "error": m["id"] in a.errors})
    return {"name": a.name, "instances": instances, "meshes": meshes, "mates": mates,
            "dof": a.dof, "undo": a.can_undo(), "redo": a.can_redo(), "dirty": a.dirty}


def assembly_command(req):
    from freeshape import assembly as A
    global assembly
    action = req["action"]
    a = assembly
    if action == "open":
        data = json.loads(req["content"])
        if (data.get("format") != A.FILE_FORMAT or data.get("version", 1) != A.FILE_VERSION
                or any(data.get(k) for k in ("subs", "patterns", "relations"))
                or any(i["source"].get("kind") != "studio" for i in data.get("instances", []))
                or any(m.get("suppressed") or m["type"] not in A.MATE_TYPES for m in data.get("mates", []))):
            raise ValueError("Поддерживаются сборки из деталей Part Studio без подсборок, массивов и зависимостей")
        ids = [i["id"] for i in data.get("instances", []) + data.get("mates", [])]
        if len(set(ids)) != len(ids) or not all(isinstance(i, str) and i for i in ids):
            raise ValueError("Некорректные идентификаторы в сборке")
        for inst in data.get("instances", []):
            matrix = np.asarray(inst["T"], dtype=float)
            if matrix.shape != (4, 4) or not np.isfinite(matrix).all():
                raise ValueError("Некорректное положение детали")
            inst["T"] = matrix.tolist()
        a = A.AssemblyDoc.from_dict(data, resolver=resolve_component)
        if any(i["id"] not in a.parts for i in a.instances):
            raise ValueError("Не найдена деталь или её встроенная копия")
        a.solve()
    elif action == "new" or a is None:
        a = A.AssemblyDoc()
        a.resolver = resolve_component
    if action == "refresh":
        previous = dict(a.parts)
        a.refresh()
        if any(i in previous and not p.shape.IsSame(previous[i].shape) for i, p in a.parts.items()):
            a.dirty = True
    elif action == "insert":
        if doc.errors:
            raise ValueError("Сначала исправьте ошибки перестроения")
        if req["part"] not in doc.state.parts:
            raise ValueError("Деталь не найдена")
        a.insert({"kind": "studio", "uid": doc.uid, "part": req["part"], "studio_name": doc.name})
    elif action in ("fixed", "remove", "move", "hidden"):
        iid = req["id"]
        inst = a.instance(iid)
        if not inst:
            raise ValueError("Деталь не найдена")
        if action == "fixed":
            a.set_fixed(iid, not inst["fixed"])
        elif action == "hidden":
            a.checkpoint()
            a.set_hidden(iid, not inst.get("hidden"))
        elif action == "remove":
            a.delete_instances([iid])
        else:
            if inst["fixed"] or len(req["delta"]) != 3:
                raise ValueError("Выберите подвижную деталь")
            a.move_instance(iid, A.translation([number(v) for v in req["delta"]]))
    elif action == "mate":
        if req["a"]["id"] == req["b"]["id"] or req["type"] not in A.MATE_TYPES:
            raise ValueError("Выберите геометрию двух разных деталей")
        m = a.make_mate(req["type"])
        for side in ("a", "b"):
            pick = req[side]
            if pick["kind"] not in ("edge", "face") or int(pick["index"]) < 0:
                raise ValueError("Выберите грань или ребро")
            m[side] = a.connector(pick["id"], pick["kind"], int(pick["index"]), pick.get("point"))
        m.update(flip=bool(req.get("flip")), offset=number(req.get("offset", 0)))
        a.add_mate(m)
    elif action == "unmate":
        a.delete_mates([req["id"]])
    elif action == "drive":
        m = a.mate(req["id"])
        value = number(req["amount"])
        if not m or m["type"] not in ("revolute", "slider", "cylindrical") or abs(value) > 3600:
            raise ValueError("Проверьте тип сопряжения и величину перемещения")
        if all(a.instance(m[k]["inst"])["fixed"] for k in ("a", "b")):
            raise ValueError("Обе детали закреплены")
        a.checkpoint()
        if m["type"] == "slider":
            a.turn_mate(m["id"], slide=value)
        else:
            a.turn_mate(m["id"], degrees=value)
    elif action in ("undo", "redo"):
        if action == "undo":
            a.undo()
        else:
            a.redo()
        # A placement snapshot may predate a Part Studio rebuild. Refresh its
        # connector frames against the current solids, keeping detached copies.
        for iid in list(a.parts):
            if iid not in a.errors:
                a.parts.pop(iid)
        a.refresh()
    elif action == "check":
        from freeshape.interference import overlaps
        shapes = {i["id"]: a.world_shape(i["id"]) for i in a.visible_instances()}
        unchecked = []
        hits = overlaps(shapes, on_error=lambda x, y: unchecked.append([x, y]))
        return {"pairs": [{"a": x, "b": y, "volume": v} for x, y, v, _ in hits], "unchecked": unchecked}
    elif action == "save":
        content = a.to_json()
        if any(not i.get("_brep") for i in json.loads(content)["instances"]):
            raise ValueError("Не удалось сохранить копию детали")
        a.dirty = False
        return {"file": content}
    elif action not in ("open", "new"):
        raise ValueError("Unknown assembly action")
    result = assembly_view(a)
    assembly = a
    return result


def _json_value(value):
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    return value


def _drawing_visible_parts():
    if doc.errors:
        raise ValueError("Сначала исправьте ошибки перестроения модели")
    parts = [p for p in doc.state.parts.values() if p.id not in doc.hidden_parts]
    if not parts:
        raise ValueError("Нет видимых деталей для чертежа")
    return parts


def _drawing_shape(source=None):
    global _drawing_shape_cache
    parts = _drawing_visible_parts()
    key = (doc.uid, tuple((p.id, id(p.shape)) for p in parts))
    if _drawing_shape_cache is None or _drawing_shape_cache[0] != key:
        _drawing_shape_cache = (key, K.compound(p.shape for p in parts))
    return _drawing_shape_cache[1]


def _drawing_ensure():
    from freeshape.drawing import DrawingDoc

    global drawing
    _drawing_visible_parts()
    if drawing is None:
        sheet = DrawingDoc()
        sheet.sheet["size"] = "A4"
        sheet.title.update(title=doc.name, tolerance="", rev="")
        sheet.source = {"kind": "studio", "name": doc.name, "uid": doc.uid}
        sheet.resolver = _drawing_shape
        sheet.refresh(notify=False)
        sheet.auto_layout()
        drawing = sheet
    else:
        sheet = drawing
        sheet.source = {"kind": "studio", "name": doc.name, "uid": doc.uid}
        sheet.resolver = _drawing_shape
        if sheet.title.get("title") != doc.name:
            sheet.title["title"] = doc.name
            sheet.changed(notify=False)
        sheet.refresh(notify=False)
    return sheet


def _drawing_payload(sheet):
    from freeshape.drawing import LAYER_STYLE, scale_label

    items = [item for item in sheet.items() if item[1] != "TRIM"]
    styles = {layer: LAYER_STYLE[layer][:2] for layer in {item[1] for item in items}}
    views = []
    for view in sheet.views:
        x0, y0, x1, y1 = sheet.view_box(view)
        views.append({"id": view["id"], "type": view.get("type", "base"), "parent": view.get("parent"),
                      "label": sheet.view_title(view), "box": [float(x0), float(y0), float(x1), float(y1)]})
    annotations = []
    for annot in sheet.annots:
        if annot.get("type") not in ("lin", "pl", "dia", "rad"):
            continue
        geometry = sheet.dim_geometry(annot)
        if geometry is None:
            continue
        value = float(geometry[2])
        lost = any(isinstance(annot.get(key), dict) and annot[key].get("lost") for key in ("a", "b", "b2"))
        annotations.append({"id": annot["id"], "type": annot["type"], "view": annot.get("view"),
                            "text": sheet.dim_text(annot, value), "value": value, "lost": lost})
    return {"size": [float(x) for x in sheet.sheet_size()], "scale": scale_label(sheet.sheet["scale"]),
            "format": sheet.sheet.get("size", "A3"), "projection": sheet.sheet.get("projection", "first"),
            "items": _json_value(items), "styles": styles, "views": views, "annotations": annotations,
            "undo": sheet.can_undo(), "redo": sheet.can_redo()}


def _drawing_view_at(sheet, point, pad=0.0):
    for view in reversed(sheet.views):
        x0, y0, x1, y1 = sheet.view_box(view)
        if x0 - pad <= point[0] <= x1 + pad and y0 - pad <= point[1] <= y1 + pad:
            return view
    return None


def _drawing_drawn_near(data, point, tolerance):
    """Nearest point on the drawn line segments under the cursor, or None."""
    A, B = data["SA"], data["SB"]
    if not len(A):
        return None
    AB = B - A
    length2 = np.maximum((AB * AB).sum(axis=1), 1e-24)
    t = np.clip(((point - A) * AB).sum(axis=1) / length2, 0, 1)
    Q = A + AB * t[:, None]
    distances = np.linalg.norm(Q - point, axis=1)
    index = int(np.argmin(distances))
    return (Q[index], A[index], B[index]) if distances[index] <= tolerance else None


def _drawing_find_snap(sheet, point, tolerance):
    point = np.asarray(point, float)
    view = _drawing_view_at(sheet, point, max(2.0, float(tolerance)))
    if view is None:
        return None, None
    data = sheet.snap_data(view)
    scale = sheet.view_scale(view)
    circle_count = len(sheet._snapdata()[1])

    best_circle = None
    if len(data["cC"]):
        # Only a circle that is actually drawn under the cursor can be picked, and the drawn piece there has to
        # follow that circle (not merely cross it): gear tooth flanks are arcs, their full circles aren't.
        near = _drawing_drawn_near(data, point, tolerance)
        if near is not None:
            Q, SA_, SB_ = near
            tight = 0.02 + 2e-3 * data["cR"]
            on = np.ones(len(data["cC"]), bool)
            for q in (Q, SA_, SB_, (SA_ + SB_) / 2):
                on &= np.abs(np.linalg.norm(data["cC"] - q, axis=1) - data["cR"]) <= tight
            distances = np.where(on, np.abs(np.linalg.norm(data["cC"] - point, axis=1) - data["cR"]), np.inf)
            index = int(np.argmin(distances))
            if distances[index] <= tolerance:
                position, radius, center, circle_index = data["circ"][index]
                best_circle = (float(distances[index]), {
                    "type": "circle", "view": view["id"], "c": center, "R": radius * scale, "p": position,
                    "r": radius, "full": sheet._snapdata()[1][circle_index][3], "i": circle_index,
                    "n": circle_count})

    candidate = None
    A, B = data["LA"], data["LB"]
    if len(A):
        AB = B - A
        length2 = np.maximum((AB * AB).sum(axis=1), 1e-24)
        t = np.clip(((point - A) * AB).sum(axis=1) / length2, 0, 1)
        distances = np.linalg.norm(A + AB * t[:, None] - point, axis=1)
        index = int(np.argmin(distances))
        if distances[index] <= tolerance:
            candidate = (float(distances[index]), ("line", A[index], B[index]))
    for center, radius, a0, a1 in data["hc"]:
        distance = abs(float(np.linalg.norm(point - center)) - radius)
        if distance > tolerance or (candidate is not None and distance >= candidate[0]):
            continue
        full = a1 - a0 >= 2 * math.pi - 1e-6
        angle = math.atan2(point[1] - center[1], point[0] - center[0])
        if not full and ((angle - a0) % (2 * math.pi)) > (a1 - a0) + 1e-6:
            continue
        candidate = (distance, ("circle", center, radius, full))

    if best_circle is not None and (candidate is None or best_circle[0] <= candidate[0] + 1e-9):
        return view, best_circle[1]
    if candidate is not None:
        geometry = candidate[1]
        if geometry[0] == "line":
            ends = []
            vertices = [(index, item) for index, item in enumerate(data["items"]) if item[0] == "vertex"]
            vertex_xy = np.array([item[2] for _index, item in vertices], float).reshape(-1, 2)
            for q in (geometry[1], geometry[2]):
                match = None
                if len(vertex_xy):
                    distances = np.linalg.norm(vertex_xy - q, axis=1)
                    index = int(np.argmin(distances))
                    if distances[index] < 1e-3 * max(scale, 1e-9) + 1e-6:
                        _kind, position, _xy, extra = vertices[index][1]
                        match = {"kind": "vertex", "p": [float(c) for c in position], "i": extra["i"],
                                 "n": extra["n"]}
                if match is None:
                    match = {"kind": "uv", "uv": [float(c) for c in sheet.from_paper(view, q)]}
                ends.append(match)
            return view, {"type": "line", "view": view["id"], "a": geometry[1], "b": geometry[2], "p3": ends}
        center, radius = geometry[1], geometry[2]
        for position, model_radius, xy, circle_index in data["circ"]:
            if (np.linalg.norm(xy - center) < 1e-3 + 1e-4 * radius and
                    abs(model_radius * scale - radius) < 1e-3 + 1e-4 * radius):
                return view, {"type": "circle", "view": view["id"], "c": center, "R": radius, "p": position,
                              "r": model_radius, "full": geometry[3], "i": circle_index, "n": circle_count}
        return view, {"type": "circle", "view": view["id"], "c": center, "R": radius, "p": None,
                      "r": radius / scale, "full": geometry[3]}

    # Clicking a hole's centre (when no rim is within reach) still picks its circle for a diameter/radius.
    if len(data["xy"]):
        distances = np.linalg.norm(data["xy"] - point, axis=1)
        index = int(np.argmin(distances))
        if distances[index] <= tolerance:
            kind, position, xy, extra = data["items"][index]
            if kind == "centre" and extra.get("r") is not None:
                circle_index = extra.get("i")
                circles = sheet._snapdata()[1]
                full = (bool(circles[circle_index][3]) if circle_index is not None and
                        0 <= circle_index < len(circles) else True)
                return view, {"type": "circle", "view": view["id"], "c": np.asarray(xy, float),
                              "R": float(extra["r"]) * scale, "p": position, "r": float(extra["r"]),
                              "full": full, "i": circle_index, "n": circle_count}
    return None, None

def _drawing_add_dimension(sheet, point, tolerance=4.0, offset=8.0):
    from freeshape.drawing import _unit

    point = np.asarray(point, float)
    view, pick = _drawing_find_snap(sheet, point, float(tolerance))
    if view is None or pick is None:
        raise ValueError("Нажмите на ребро или окружность на виде")
    box = sheet.view_box(view)
    center = np.array([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2])
    if pick["type"] == "point" and pick.get("kind") == "centre" and pick.get("r") is not None:
        paper_xy = np.asarray(pick["xy"], float)
        circle_index = pick.get("i")
        circles = sheet._snapdata()[1]
        full = bool(circles[circle_index][3]) if circle_index is not None and 0 <= circle_index < len(circles) else True
        pick = {"type": "circle", "view": view["id"], "c": paper_xy, "R": float(pick["r"]) * sheet.view_scale(view),
                "p": pick["p"], "r": pick["r"], "full": full, "i": circle_index, "n": pick.get("n")}
    elif pick["type"] == "point":
        raise ValueError("Нажмите на ребро или окружность на виде")
    if pick["type"] == "line":
        A, B = np.asarray(pick["a"], float), np.asarray(pick["b"], float)
        edge = B - A
        if np.linalg.norm(edge) < 1e-9:
            raise ValueError("Выберите ребро ненулевой длины")
        normal = _unit(np.array([-edge[1], edge[0]]))
        mid = (A + B) / 2
        side_value = float((point - mid) @ normal)
        if abs(side_value) > 1.0:
            side = 1.0 if side_value > 0 else -1.0
        else:
            side = 1.0 if float((mid - center) @ normal) >= 0 else -1.0
        placement = mid + normal * side * float(offset)
        dx, dy = abs(edge[0]), abs(edge[1])
        orient = "h" if dy < 1e-6 else "v" if dx < 1e-6 else "a"
        annot = {"type": "lin", "view": view["id"], "a": dict(pick["p3"][0]), "b": dict(pick["p3"][1]),
                 "orient": orient, "pos": [float(placement[0]), float(placement[1])]}
        # Oblique projections shorten edges. Only dimension an identifiable model edge.
        if np.max(np.abs(sheet.axes(view)[2])) < 1 - 1e-8:
            a, b = annot["a"].get("p"), annot["b"].get("p")
            if a is None or b is None or not _drawing_has_edge(sheet, a, b):
                raise ValueError("Выберите целое ребро на основном виде")
            annot["true_length"] = True
    else:
        if pick.get("p") is None or pick.get("r") is None:
            raise ValueError("Не удалось привязать окружность к модели")
        C = np.asarray(pick["c"], float)
        radius = float(pick["R"])
        away = C - center
        direction = _unit(away) if np.linalg.norm(away) > 1e-6 else _unit(np.array([0.7071, -0.7071]))
        placement = C + direction * (radius + float(offset))
        annot = {"type": "dia" if pick.get("full") else "rad", "view": view["id"],
                 "a": {"kind": "centre", "p": [float(c) for c in pick["p"]], "r": float(pick["r"]),
                       "i": pick.get("i"), "n": pick.get("n")},
                 "pos": [float(placement[0]), float(placement[1])]}
    sheet.add_annot(annot)
    return annot


def _drawing_has_edge(sheet, a, b):
    for edge in K.edges(sheet.shape):
        if K.edge_line(edge) is None:
            continue
        pts = K.discretize_edge(edge)
        if len(pts) == 2 and (np.allclose(pts, [a, b], rtol=1e-6, atol=1e-6)
                              or np.allclose(pts, [b, a], rtol=1e-6, atol=1e-6)):
            return True
    return False


def drawing_command(request):
    action = request.get("action", "show")
    if action == "show":
        sheet = _drawing_ensure()
    elif action == "reset":
        sheet = _drawing_ensure()
        sheet.checkpoint()
        sheet.auto_layout()
    elif action == "dimension":
        sheet = _drawing_ensure()
        at = request.get("at")
        if not isinstance(at, (list, tuple)) or len(at) != 2:
            raise ValueError("Укажите точку на листе")
        _drawing_add_dimension(sheet, at, request.get("tolerance", 4.0), request.get("offset", 8.0))
    elif action in ("projected", "add_projected"):
        sheet = _drawing_ensure()
        parent = sheet.view(request.get("parent"))
        at = request.get("at")
        if parent is None:
            raise ValueError("Укажите вид, из которого строится проекция")
        if not isinstance(at, (list, tuple)) or len(at) != 2:
            raise ValueError("Укажите положение проекции на листе")
        if sheet.add_projected(parent, [float(at[0]), float(at[1])]) is None:
            raise ValueError("Нажмите рядом с видом, а не на его центре")
    elif action in ("undo", "redo"):
        sheet = _drawing_ensure()
        getattr(sheet, action)()
        sheet._reattach()
    elif action == "delete":
        sheet = _drawing_ensure()
        ids = request.get("ids", [request.get("id")] if request.get("id") else [])
        if not isinstance(ids, list) or not ids:
            raise ValueError("Select something to delete")
        sheet.delete([str(item) for item in ids])
    elif action == "export":
        sheet = _drawing_ensure()
        fmt = str(request.get("format", "")).lower()
        if fmt not in ("dxf", "pdf"):
            raise ValueError("Unknown drawing export format")
        from freeshape.drawing import export_dxf, export_pdf

        path = pathlib.Path("/tmp/polden-drawing." + fmt)
        try:
            if fmt == "dxf":
                export_dxf(sheet, str(path), full_size=bool(request.get("full_size")))
            else:
                export_pdf(sheet, str(path))
            data = path.read_bytes()
            if not data:
                raise RuntimeError("Empty drawing export")
            mime = "application/dxf" if fmt == "dxf" else "application/pdf"
            return {"file": base64.b64encode(data).decode("ascii"), "name": "drawing." + fmt, "mime": mime}
        finally:
            path.unlink(missing_ok=True)
    else:
        raise ValueError("Unknown drawing action")
    return _drawing_payload(sheet)


def call(request):
    global doc, draft, assembly, drawing, _drawing_shape_cache
    start = time.perf_counter()
    op = request["op"]
    if op in ("new", "demo", "open"):
        sheet = None
        if op == "new":
            doc = Document()
        elif op == "demo":
            doc = demo()
        else:
            doc, sheet = open_document(request["content"])
        draft = assembly = None
        drawing = sheet
        _drawing_shape_cache = None
    elif doc is None:
        raise ValueError("Open or create a document first")
    elif op == "drawing":
        return drawing_command(request)
    elif op == "assembly":
        return assembly_command(request)
    elif op == "import_step":
        import_step_file(request.get("filename"))
    elif op == "import_stl":
        import_stl_file(request.get("filename"))
    elif op == "print_check":
        from freeshape.print_check import check
        if doc.errors:
            raise ValueError("Сначала исправьте ошибки перестроения модели")
        if not doc.state.parts:
            raise ValueError("Нет деталей для проверки")
        # Document.export includes hidden parts as well.
        return check(doc.state.parts.values(), doc.hidden_parts)
    elif op == "measure":
        return measure_selection(request.get("picks"))
    elif op == "feature_faces":
        return visible_feature_faces(doc, request["id"])
    elif op == "copy_features":
        return {"text": FC.to_text(FC.copy_features(doc, request["ids"]))}
    elif op == "paste_features":
        content = request.get("text")
        payload = FC.from_text(content) if isinstance(content, str) else None
        if not payload or not payload["features"]:
            raise ValueError("No FreeShape features to paste")
        ids = set()
        for f in payload["features"]:
            if (not isinstance(f, dict) or not isinstance(f.get("id"), str)
                    or not isinstance(f.get("type"), str) or not isinstance(f.get("params", {}), dict)
                    or f["id"] in ids or unsupported_feature(f)):
                raise ValueError("Unsupported feature in clipboard")
            ids.add(f["id"])
        index = request.get("index")
        if index is not None and (type(index) is not int or not 0 <= index <= len(doc.features)):
            raise ValueError("Invalid paste position")
        FC.paste(doc, payload, index)
    elif op == "hole_context":
        return hole_context(request)
    elif op == "datum_plane_context":
        return offset_plane_context(request)
    elif op == "datum_plane":
        apply_offset_plane(request)
    elif op in ("variable", "variable_preview"):
        f, state = fixed_variable_feature(request)
        name = f["params"]["name"]
        if op == "variable_preview":
            value = state.vars[name]
            kind = state.var_kinds.get(name)
            label = MV.value_text(f["params"] if f["type"] == "measure_value" else {"mtype": "expression"},
                                  value, kind)
            return {"label": f"#{name} = {label}", "value": value, "kind": kind}
        if f["id"]:
            transaction(lambda: doc.replace_feature(f), (f["id"],))
        else:
            f["id"] = doc.new_id()
            transaction(lambda: doc.add_feature(f), (f["id"],))
    elif op == "depth":
        value = float(request["value"])
        if not math.isfinite(value) or not 0 < value <= 100000:
            raise ValueError("Depth must be positive and finite")
        f = copy.deepcopy(doc.feature(request["id"]))
        if f["type"] != "extrude" or f.get("params", {}).get("end", "blind") != "blind":
            raise ValueError("Only blind extrusions can be edited in this prototype")
        f["params"]["depth"] = value
        transaction(lambda: doc.replace_feature(f))
    elif op == "begin_sketch":
        return begin_sketch(request)
    elif op in ("sketch_draw","sketch_delete","sketch_construction","sketch_constraint","sketch_drag","sketch_dimension","sketch_modify","sketch_offer_dimension","sketch_dimension_pos","sketch_dimension_ref","sketch_operation","sketch_use_edge","sketch_use_intersect","sketch_import_dxf","sketch_import_svg"):
        return sketch_edit(request)
    elif op in ("sketch_undo","sketch_redo"):
        source,target = ("undo","redo") if op=="sketch_undo" else ("redo","undo")
        if draft[source]:
            draft[target].append(sketch_snapshot())
            restore_sketch_snapshot(draft[source].pop())
        return sketch_view()
    elif op == "sketch_dimension_probe":
        original=draft["sketch"]
        trial=original.copy()
        c=set_dimension(trial,request["kind"],request["refs"],None,request.get("pos"))
        extra={"points":{k:v for k,v in trial.points.items() if k not in original.points},
               "entities":{k:v for k,v in trial.entities.items() if k not in original.entities}}
        if any(extra.values()):
            c["geometry"]=extra
        return {**c,"kind":c["type"]}
    elif op == "sketch_operation_preview":
        return sketch_operation_preview(request)
    elif op == "sketch_drag_preview":
        return drag_preview(request)
    elif op == "sketch_construction_preview":
        return construction_preview(request)
    elif op == "sketch_spline_preview":
        pts = [[number(v) for v in p] for p in request["points"]]
        return {"points": K.spline_sample(pts, bool(request.get("closed")), 24, poles=bool(request.get("poles"))).tolist()}
    elif op == "sketch_visibility":
        feature = doc.feature(request["id"])
        if feature is None or feature["type"] != "sketch":
            raise ValueError("Выберите эскиз")
        hidden = bool(request["hidden"])
        if (feature["id"] in doc.hidden_features) != hidden:
            doc.checkpoint()
            doc.set_features_hidden([feature["id"]], hidden)
    elif op == "sketch_finish":
        finish_sketch()
    elif op == "sketch_cancel":
        if draft and draft.get("fonts_changed"):
            doc.rebuild()
        draft = None
    elif op == "solid_variables":
        counter=doc._counter
        try:
            base,_,_=solid_base(request)
            base,_=solid_pending(base,request)
            return {"variables":dict(base.vars),"variable_kinds":dict(base.var_kinds)}
        finally:doc._counter=counter
    elif op == "solid_context":
        return solid_context(request)
    elif op == "solid_preview":
        return preview_solid(request)
    elif op == "solid_preview_edge":
        return preview_edge_ref(request)
    elif op == "solid":
        add_solid(request)
    elif op == "units":
        unit=request["unit"]
        if unit not in U.FACTORS:
            raise ValueError("Invalid document unit")
        if doc.units!=unit:
            doc.units=unit
            doc.dirty=True
    elif op == "undo":
        doc.undo()
    elif op == "redo":
        doc.redo()
    elif op == "suppress":
        doc.set_suppressed(request["id"],bool(request["value"]))
    elif op == "delete":
        ids = request.get("ids", [request.get("id")])
        if not isinstance(ids, list) or not ids or any(not isinstance(fid, str) or doc.feature(fid) is None for fid in ids):
            raise ValueError("Select existing features to delete")
        doc.delete_features(ids)
    elif op in ("new_folder", "remove_from_folder"):
        ids = request["ids"]
        if not isinstance(ids, list) or not ids or any(not isinstance(fid, str) or doc.feature(fid) is None for fid in ids):
            raise ValueError("Select existing features")
        if op == "new_folder":
            name = str(request.get("name", "")).strip()[:200]
            folder_id = doc.make_folder(ids)
            if name:
                doc.folders[folder_id]["name"] = name
        else:
            transaction(lambda: doc.remove_from_folder(ids))
    elif op == "folder":
        folder_id, action = request["id"], request["action"]
        if folder_id not in doc.folders:
            raise ValueError("Select an existing folder")
        if action == "open":
            doc.set_folder_open(folder_id, bool(request["value"]))
        elif action == "rename":
            name = str(request["name"]).strip()[:200]
            if name and name != doc.folders[folder_id]["name"]:
                doc.rename_folder(folder_id, name)
        elif action == "suppress":
            doc.set_folder_suppressed(folder_id, bool(request["value"]))
        elif action == "ungroup":
            doc.ungroup_folder(folder_id)
        else:
            raise ValueError("Unknown folder command")
    elif op == "rollback":
        position = request.get("position")
        if type(position) is not int or not 0 <= position <= len(doc.features):
            raise ValueError("Invalid position in feature history")
        if position != doc.active_count():
            doc.checkpoint()
            doc.set_rollback(position)
    elif op == "reorder_history":
        reorder_history(request)
    elif op == "rename":
        doc.rename_feature(request["id"],str(request["name"])[:200])
    elif op == "save":
        content = doc.to_json()
        if drawing is not None and (drawing.annots or len(drawing.views) != 4):
            model = json.loads(content)
            model["drawing"] = json.loads(drawing.to_json(embed=False))
            content = json.dumps(model, indent=1)
        return {"file": content, "name": "model.fshape"}
    elif op == "export":
        ext = request["format"]
        if ext not in ("step", "stl", "3mf"):
            raise ValueError("Unknown export format")
        if doc.errors:
            raise ValueError("Fix rebuild errors before exporting")
        path = pathlib.Path("/tmp/export." + ext)
        try:
            doc.export(str(path))
            data = path.read_bytes()
            if not data:
                raise RuntimeError("Empty export")
            return {"file": base64.b64encode(data).decode("ascii"), "name": "model." + ext}
        finally:
            path.unlink(missing_ok=True)
    elif op == "refresh_fonts":
        K.web_font_catalog.cache_clear()
        K._FONT_CACHE.clear()
        doc._cache.clear()
        if draft is not None:
            # Keep the draft's model plane and snap references until the editor closes.
            draft["fonts_changed"] = True
            return sketch_view()
        doc.rebuild()
    elif op == "rebuild":
        doc.rebuild()
    else:
        raise ValueError("Unknown command")
    result = summary(doc)
    result["ms"] = round((time.perf_counter() - start) * 1000)
    return result


def dispatch(payload):
    try:
        return json.dumps({"result": call(json.loads(payload))}, allow_nan=False)
    except Exception as exc:
        # Keep full diagnostic detail in the developer console, not the CAD UI.
        detail = traceback.format_exc()
        if isinstance(exc, (ValueError, K.KernelError, RuntimeError)):
            message = str(exc).strip() or type(exc).__name__
        else:
            message = "Внутренняя ошибка вычисления"
        return json.dumps({"error": message, "detail": detail}, ensure_ascii=False)


def runtime_info():
    import OCP
    import numpy
    return json.dumps({"freeshape": __version__, "python": sys.version.split()[0],
                       "numpy": numpy.__version__, "platform": sys.platform,
                       "ocp": getattr(OCP, "__version__", "available")})
