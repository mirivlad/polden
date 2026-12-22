"""Compare geometry recorded by the GUI runs and index their paired captures."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path


def sketch_curves(sketch):
    """Read curve geometry from the saved sketch, independent of its entity IDs."""
    points = sketch["points"]
    curves = []
    for entity in sketch["entities"].values():
        kind = entity["type"]
        key = kind, bool(entity.get("construction")), bool(entity.get("helper")), bool(entity.get("virtual"))
        if kind == "line":
            a, b = points[entity["p1"]], points[entity["p2"]]
            curves.append((key, (a, b), (b, a)))
        elif kind == "arc":
            curves.append((key, tuple(points[entity[k]] for k in ("c", "p1", "p2")), None))
        elif kind == "ellipse_arc":
            outline = tuple(points[entity[k]] for k in ("c", "a", "p1", "p2"))
            curves.append((key, (*outline, (entity["r"],)), None))
        elif kind == "circle":
            curves.append((key, (points[entity["c"]], (entity["r"],)), None))
        elif kind == "point":
            curves.append((key, (points[entity["p"]],), None))
        elif kind == "spline":
            controls = tuple(points[pid] for pid in entity["pts"])
            key += bool(entity.get("poles")), bool(entity.get("closed")), len(controls)
            curves.append((key, controls, None))
        else:
            raise ValueError(f"Unsupported editing fixture entity {kind}")
    return curves


def geometry_matches(qt, web):
    # Coordinates come from mouse positions rounded to pixels in each viewport.
    tolerance_mm = .3
    remaining = sketch_curves(web)
    for key, location, reverse in sketch_curves(qt):
        for index, (candidate_key, candidate, _) in enumerate(remaining):
            if key == candidate_key and any(
                all(math.dist(a, b) <= tolerance_mm for a, b in zip(order, candidate))
                for order in (location, reverse) if order is not None
            ):
                remaining.pop(index)
                break
        else:
            return False
    return not remaining


def compare(output):
    desktop = json.loads((output / "desktop.json").read_text(encoding="utf-8"))
    browser = json.loads((output / "browser.json").read_text(encoding="utf-8"))
    assert desktop["valid_gl"] and desktop["platform"] == "xcb"
    lines = ["# FreeShape GUI comparison"]
    if "toolbars" in desktop or "toolbars" in browser:
        assert desktop["toolbars"] == browser["toolbars"], (desktop["toolbars"], browser["toolbars"])
        toolbars = desktop["toolbars"]
        lines += ["", "## Toolbar buttons and menus", "",
                  "Modeling: " + ", ".join(toolbars["model"]) + ".",
                  "Sketch: " + ", ".join(toolbars["sketch"]) + ".",
                  "", "| Button | Menu actions in order |", "| --- | --- |"]
        for primary, variants in toolbars["groups"].items():
            lines.append(f"| {primary} | {', '.join(variants)} |")
    if "cube_turns" in desktop or "cube_turns" in browser:
        qt_turns, web_turns = desktop["cube_turns"], browser["cube_turns"]
        assert qt_turns.keys() == web_turns.keys()
        lines += ["", "## Navigation cube", "", "| Arrow | Camera back | Screen up |", "| --- | --- | --- |"]
        for name, qt in qt_turns.items():
            web = web_turns[name]
            assert math.dist(qt["back"], web["back"]) < 1e-5, (name, qt, web)
            assert math.dist(qt["up"], web["up"]) < 1e-5, (name, qt, web)
            lines.append(f"| {name} | {list(map(round, qt['back']))} | {list(map(round, qt['up']))} |")
    if "sloped_face_sketch" in desktop or "sloped_face_sketch" in browser:
        qt, web = desktop["sloped_face_sketch"], browser["sloped_face_sketch"]
        assert math.dist(qt["normal"], web["normal"]) < 1e-5, (qt, web)
        assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (qt, web)
        lines += ["", f"Sketch on a tapered face: matching plane normals and retained volume {qt['volume_mm3']:.3f} mm³."]
    if "sketch_orbit" in desktop or "sketch_orbit" in browser:
        qt, web = desktop["sketch_orbit"], browser["sketch_orbit"]
        for name in ("back", "up", "normal"):
            assert math.dist(qt[name], web[name]) < 1e-5, (name, qt, web)
        assert math.dist(qt["point"], web["point"]) < .3, (qt, web)
        lines += ["", "Sketch orbit: matching camera, return to normal with N and point within 0.3 mm."]
    if "tilted_sketch_picking" in desktop or "tilted_sketch_picking" in browser:
        qt, web = desktop["tilted_sketch_picking"], browser["tilted_sketch_picking"]
        assert geometry_matches(qt, web)
        assert Counter(c["type"] for c in qt["constraints"]) == Counter(c["type"] for c in web["constraints"])
        lines += ["", "Tilted sketch: the same curve is deleted and the same endpoint moved within 0.3 mm."]
    if "tilted_sketch_snapping" in desktop or "tilted_sketch_snapping" in browser:
        qt, web = desktop["tilted_sketch_snapping"], browser["tilted_sketch_snapping"]
        for key in ("start", "end", "corner", "edge"):
            assert math.dist(qt[key], web[key]) < .3, (key, qt, web)
        lines += ["", "Both tilted sketches snap to the same sketch point, vertical guide, model corner and edge."]
        assert web["shift_disables_snap"]
        if qt["shift_disables_snap"]:
            assert math.dist(qt["free"], web["free"]) < .3, (qt, web)
            lines.append("Shift leaves the final point free in both workbenches.")
        else:
            lines.append("Chromium leaves the final point free with Shift. The reference Qt revision still snaps it to the edge.")
    if browser.get("snap_settings"):
        web = browser["snap_settings"]
        assert not web["low"]["midpoint"] and not web["low"]["vertical"]
        assert web["medium"]["midpoint"] and web["medium"]["vertical"]
        assert web["high"]["midpoint"] and web["high"]["vertical"]
        assert math.dist(web["corner"], (40, 30)) < 1e-6
        qt = desktop.get("snap_settings")
        if qt:
            for name in ("low", "medium", "high"):
                assert qt[name]["midpoint"] == web[name]["midpoint"] and qt[name]["vertical"] == web[name]["vertical"]
                for key in ("point", "end"):
                    assert math.dist(qt[name][key], web[name][key]) < .3, (name, key, qt, web)
            assert math.dist(qt["corner"], web["corner"]) < 1e-6
            lines += ["", "Qt and Chromium match at all three snap sensitivities and retain model corners with special points off."]
        else:
            lines += ["", "Chromium retains snap settings after reload. The reference Qt revision predates these settings."]
    if "chamfer_modes" in desktop or "chamfer_modes" in browser:
        lines += ["", "## Chamfer modes", "", "| Mode | Qt, mm³ | Chromium, mm³ | Field order |",
                  "| --- | --- | --- | --- |"]
        qt_modes, web_modes = desktop["chamfer_modes"], browser["chamfer_modes"]
        assert qt_modes.keys() == web_modes.keys()
        for name, qt in qt_modes.items():
            web = web_modes[name]
            assert qt["order"] == web["order"], (name, qt["order"], web["order"])
            assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (name, qt, web)
            lines.append(f"| {name} | {qt['volume_mm3']:.3f} | {web['volume_mm3']:.3f} | {', '.join(qt['order'])} |")
        for mode in ("two", "angle"):
            assert math.dist(qt_modes[mode]["centroid"], qt_modes[mode + "-flip"]["centroid"]) > .0001
    for key, selection in (
        ("model_edge_dimension", "The coplanar model corner and edge can be selected 5 pixels away."),
        ("raised_model_edge_dimension", "The visible model edge 10 mm above the sketch plane is projected into the sketch."),
    ):
        if key in desktop or key in browser:
            qt, web = desktop[key], browser[key]
            assert qt["length"] == web["length"] == 12 and qt["constraints"] == web["constraints"]
            assert math.dist(qt["point"], web["point"]) < .3, (qt, web)
            lines += ["", f"{selection} Both workbenches solve the 12 mm dimension and undo the reference, placement and value separately."]
    if "raised_rim_dimension" in desktop or "raised_rim_dimension" in browser:
        qt, web = desktop["raised_rim_dimension"], browser["raised_rim_dimension"]
        assert qt["length"] == web["length"] == 18 and qt["radius"] == web["radius"] == 12
        assert math.dist(qt["point"], web["point"]) < .3, (qt, web)
        lines += ["", "Both workbenches project the raised cylinder rim and place the sketch point 18 mm from its center."]
    if "edge_on_rim_dimension" in desktop or "edge_on_rim_dimension" in browser:
        qt, web = desktop["edge_on_rim_dimension"], browser["edge_on_rim_dimension"]
        assert qt["length"] == web["length"] == 8 and math.isclose(qt["span"], web["span"], abs_tol=.02)
        assert math.dist(qt["point"], web["point"]) < .3, (qt, web)
        lines += ["", "Both workbenches project the edge-on cylinder rim to a line and solve the 8 mm dimension."]
    if "adjacent_model_edges" in desktop or "adjacent_model_edges" in browser:
        qt, web = desktop["adjacent_model_edges"], browser["adjacent_model_edges"]
        assert math.isclose(qt["edgeX"], web["edgeX"], abs_tol=1e-6)
        assert math.isclose(qt["length"], web["length"], abs_tol=.3), (qt, web)
        lines += ["", "Both workbenches use the closest edge when two visible edges are less than one pixel apart."]
    if "coincident_model_edges" in desktop or "coincident_model_edges" in browser:
        qt, web = desktop["coincident_model_edges"], browser["coincident_model_edges"]
        for name, expected in (("inside", "F2:p1"), ("outside", "F2:p1"), ("front-hidden", "F4:p1")):
            assert qt[name]["part"] == web[name]["part"] == expected, (name, qt, web)
            assert math.isclose(qt[name]["length"], web[name]["length"], abs_tol=.3), (name, qt, web)
        lines += ["", "Both workbenches choose the front of two coincident projected edges and choose the rear edge when the front part is hidden."]
    if "slot_model_guide" in desktop or "slot_model_guide" in browser:
        qt, web = desktop["slot_model_guide"], browser["slot_model_guide"]
        assert qt["width"] == web["width"] == 6
        for key in ("start", "end"):
            assert math.dist(qt[key], web[key]) < .3, (key, qt, web)
        lines += ["", "Both slots use the sketch point and the intersection of its horizontal guide with the model edge. Width is 6 mm."]
    if "overlapping_sketch_curves" in desktop or "overlapping_sketch_curves" in browser:
        qt, web = desktop["overlapping_sketch_curves"], browser["overlapping_sketch_curves"]
        assert geometry_matches(qt, web)
        assert Counter(c["type"] for c in qt["constraints"]) == Counter(c["type"] for c in web["constraints"])
        lines += ["", "Split and Extend reject the closer circle and apply to the line when it is clicked directly."]
    if "offset_rejection" in desktop or "offset_rejection" in browser:
        qt, web = desktop["offset_rejection"], browser["offset_rejection"]
        assert geometry_matches(qt, web)
        lines += ["", "Enter discards the rejected offset. Reselecting the circle and entering −2 mm commits one new circle."]
    if "trim_text" in desktop or "trim_text" in browser:
        assert geometry_matches(desktop["trim_text"], browser["trim_text"])
        lines += ["", "Trim deletes the text under the pointer and leaves the nearby line intact through undo and redo."]
    if "trim_line_beside_text" in desktop or "trim_line_beside_text" in browser:
        assert desktop["trim_line_beside_text"] == browser["trim_line_beside_text"]
        lines += ["", "A line within two pixels takes priority inside the text box. Trim preserves the text through undo and redo."]
    if "arc_model_snaps" in desktop or "arc_model_snaps" in browser:
        qt, web = desktop["arc_model_snaps"], browser["arc_model_snaps"]
        for end in ("start", "end"):
            assert math.dist(qt["tangent"][end], web["tangent"][end]) < .3
        assert geometry_matches(qt["ellipse"], web["ellipse"])
        assert Counter(c["type"] for c in qt["ellipse"]["constraints"]) == Counter(
            c["type"] for c in web["ellipse"]["constraints"])
        lines += ["", "The tangent arc joins the existing line and ends on the model edge.",
                  "The ellipse arc uses a fixed model corner and an axis point on the edge."]
        if "center" in qt or "center" in web:
            assert geometry_matches(qt["center"], web["center"])
            assert Counter(c["type"] for c in qt["center"]["constraints"]) == Counter(
                c["type"] for c in web["center"]["constraints"])
            lines.append("The center arc has a fixed model corner, an attached start and a radius-projected end.")
    if "conic_expression" in desktop or "conic_expression" in browser:
        qt, web = desktop["conic_expression"], browser["conic_expression"]
        assert geometry_matches(qt, web)
        qt_curve, web_curve = (next(e for e in sketch["entities"].values() if e["type"] == "spline")
                               for sketch in (qt, web))
        assert qt_curve["rho"] == web_curve["rho"]
        assert qt_curve["weights"] == web_curve["weights"]
        lines += ["", "Both conics accept a variable as rho and reject rho = 1.",
                  f"The final conic weights match at rho = {web_curve['rho']}."]
    if "hexagons" in desktop or "hexagons" in browser:
        assert desktop["hexagons"].keys() == browser["hexagons"].keys()
        for name in desktop["hexagons"]:
            qt, web = desktop["hexagons"][name], browser["hexagons"][name]
            assert abs(qt["offered"] - web["offered"]) < .2
            assert geometry_matches(qt["sketch"], web["sketch"]), name
            if "offerPos" in qt:
                assert math.dist(qt["offerPos"], web["offerPos"]) < .3, name
            assert Counter(c["type"] for c in qt["sketch"]["constraints"]) == Counter(
                c["type"] for c in web["sketch"]["constraints"])
        lines += ["", "Both hexagons recover from a repeated center click or finish on release, with the same across-flats size."]
    if "midline_model" in desktop or "midline_model" in browser:
        qt, web = desktop["midline_model"], browser["midline_model"]
        assert abs(qt["offered"] - web["offered"]) < .2
        assert geometry_matches(qt["sketch"], web["sketch"])
        assert Counter(c["type"] for c in qt["sketch"]["constraints"]) == Counter(
            c["type"] for c in web["sketch"]["constraints"])
        lines += ["", "Both midpoint lines keep the first point after a repeated click and accept a length of 34 mm.",
                  "Their saved endpoints, horizontal constraint and attachment to the model edge match."]
    if "spline_model_guide" in desktop or "spline_model_guide" in browser:
        qt, web = desktop["spline_model_guide"], browser["spline_model_guide"]
        assert geometry_matches(qt, web)
        assert Counter(c["type"] for c in qt["constraints"]) == Counter(c["type"] for c in web["constraints"])
        lines += ["", "Both control-point splines keep the sketch point and the guided model edge through drag and history."]
    if "text_engrave" in desktop or "text_engrave" in browser:
        qt, web = desktop["text_engrave"], browser["text_engrave"]
        assert qt["defaults"] == web["defaults"] == [12, 12, 10]
        assert abs(qt["area"] - web["area"]) < .005
        assert abs(qt["volume"] - web["volume"]) < .01
        if "resolved_text" in qt or "resolved_text" in web:
            assert qt["resolved_text"] == web["resolved_text"] == "Ф8"
            lines += ["", "Both workbenches show the resolved CAD text expression before applying it."]
        lines += ["", "Both workbenches remember text size within a sketch and cut the same volume for Ф8."]
    if "center_arc_preview" in desktop or "center_arc_preview" in browser:
        qt, web = desktop["center_arc_preview"], browser["center_arc_preview"]
        assert qt["initial"] == web["initial"] == 10
        assert qt["solved_visible"] is web["solved_visible"] is False
        assert abs(qt["radius"] - web["radius"]) < .15
        lines += ["", "The center arc previews the first radius and joins the existing endpoint on click."]
    for key, label, expected in (("ellipse_radius", "Ellipse", 8), ("ellipse_arc_radius", "Ellipse arc", 10)):
        if key in desktop or key in browser:
            qt, web = desktop[key], browser[key]
            assert qt["value"] == web["value"] == expected
            offset = math.dist(qt["pos"], web["pos"])
            assert offset < .3, (qt, web)
            lines += ["", f"{label} radius matches at {expected} mm. Dragged labels differ by {offset:.3f} mm."]
    if "blend_preview_edges" in desktop or "blend_preview_edges" in browser:
        lines += ["", "## Blend preview edges", "", "| Tool | Selected edges | Volume, mm³ | Edited volume, mm³ |",
                  "| --- | --- | --- | --- |"]
        for name, qt in desktop["blend_preview_edges"].items():
            web = browser["blend_preview_edges"][name]
            assert len(qt["edges"]) == len(web["edges"]) == 2
            assert all(math.dist(a, b) < 1e-5 for a, b in zip(qt["edges"], web["edges"]))
            for key in ("volume_mm3", "edited_mm3"):
                assert math.isclose(qt[key], web[key], abs_tol=.01), (name, key, qt, web)
            lines.append(f"| {name} | 2 | {qt['volume_mm3']:.3f} | {qt['edited_mm3']:.3f} |")
    if "dimensions_mm" in desktop:
        assert desktop["dimensions_mm"] == browser["dimensions_mm"]
        lines += ["", "| Recorded rectangle | Qt | Chromium |", "| --- | --- | --- |"]
        for key in ("area_mm2", "volume_mm3", "rebuilt_mm3"):
            if key not in desktop:
                continue
            assert math.isclose(desktop[key], browser[key], rel_tol=1e-7), key
        assert Counter(desktop["constraints"]) == Counter(browser["constraints"])
        for key in ("dimensions_mm", "area_mm2", "volume_mm3"):
            lines.append(f"| {key} | {desktop[key]} | {browser[key]} |")
    lines += ["", "## Sketch tools", "", "| Tool | Entity types match | Constraints match | Geometry within 0.3 mm |",
              "| --- | --- | --- | --- |"]
    qt_drawing, web_drawing = desktop.get("drawing", {}), browser.get("drawing", {})
    for name in sorted(qt_drawing.keys() | web_drawing.keys()):
        qt, web = qt_drawing.get(name), web_drawing.get(name)
        if qt is None or web is None:
            lines.append(f"| {name} | Only {'Qt' if web is None else 'Chromium'} captured | — | — |")
            continue
        for key in ("types", "constraints"):
            qt[key], web[key] = Counter(qt[key]), Counter(web[key])
        types = "Yes" if qt["types"] == web["types"] else f"Qt {dict(qt['types'])}, Web {dict(web['types'])}"
        constraints = ("Yes" if qt["constraints"] == web["constraints"]
                       else f"Qt {dict(qt['constraints'])}, Web {dict(web['constraints'])}")
        if name.startswith("trim") or name == "arc-tangent-recover":
            assert constraints == "Yes", (name, constraints)
        geometry = "—"
        if "sketch" in qt and "sketch" in web:
            geometry = "Yes" if geometry_matches(qt["sketch"], web["sketch"]) else "Different"
            assert geometry == "Yes" and types == "Yes", name
        if "text_settings" in qt:
            assert qt["text_settings"] == web["text_settings"], name
        if "box_counts" in qt:
            assert qt["box_counts"] == web["box_counts"], name
        if "selection" in qt:
            assert qt["selection"] == web["selection"], name
        lines.append(f"| {name} | {types} | {constraints} | {geometry} |")

    if desktop.get("click_away") and browser.get("click_away"):
        for name, qt in desktop["click_away"].items():
            web = browser["click_away"][name]
            assert geometry_matches(qt, web), name
            assert Counter(c["type"] for c in qt["constraints"]) == Counter(c["type"] for c in web["constraints"]), name
        lines += ["", "A click on the next corner opens its radius field after a valid or rejected fillet."]

    if desktop.get("projects") and browser.get("projects"):
        lines += ["", "## Project transfer", "", "| Project | Parts | Before, mm³ | After, mm³ |", "| --- | --- | --- | --- |"]
        for name, qt in desktop["projects"].items():
            web = browser["projects"][name]
            assert qt["parts"] == web["parts"], name
            for key in ("before_mm3", "after_mm3"):
                assert math.isclose(qt[key], web[key], abs_tol=.01), (name, key)
            lines.append(f"| {name} | {qt['parts']} | {qt['before_mm3']:.3f} | {qt['after_mm3']:.3f} |")

    if desktop.get("plate") and browser.get("plate"):
        lines += ["", "## Mounting plate built from scratch", "",
                  "| Stage | Qt, mm³ | Chromium, mm³ |", "| --- | --- | --- |"]
        for key, qt in desktop["plate"].items():
            web = browser["plate"][key]
            assert math.isclose(qt, web, abs_tol=.01), (key, qt, web)
            lines.append(f"| {key} | {qt:.3f} | {web:.3f} |")

    if desktop.get("history") and browser.get("history"):
        lines += ["", "## Feature history", "", "| Stage | Active features | Total | Volume, mm³ | Reference errors |",
                  "| --- | --- | --- | --- | --- |"]
        for stage, qt in desktop["history"].items():
            if stage == "highlighted_faces":
                continue
            web = browser["history"][stage]
            assert qt["features"] == web["features"] and qt["errors"] == web["errors"], (stage, qt, web)
            assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (stage, qt, web)
            assert qt.get("active_features") == web.get("active_features"), stage
            active = qt.get("active_features", "—")
            lines.append(f"| {stage} | {active} | {qt['features']} | {qt['volume_mm3']:.3f} | {', '.join(qt['errors']) or '—'} |")
        qt_faces = desktop["history"].get("highlighted_faces")
        if qt_faces is not None:
            assert qt_faces == browser["history"]["highlighted_faces"]
            lines += ["", "| Feature | Highlighted faces |", "| --- | --- |"]
            for name, faces in qt_faces.items():
                lines.append(f"| {name} | {sum(map(len, faces.values()))} |")

    if "folders" in desktop or browser.get("folders"):
        qt_cases, web_cases = desktop["folders"], browser["folders"]
        assert qt_cases.keys() == web_cases.keys()
        lines += ["", "## History folders", "", "| Stage | Active | Total | Volume, mm³ | Errors |",
                  "| --- | --- | --- | --- | --- |"]
        for stage, qt in qt_cases.items():
            web = web_cases[stage]
            assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (stage, qt, web)
            for key in ("errors", "features", "active_features"):
                assert qt[key] == web[key], (stage, key, qt, web)
            lines.append(f"| {stage} | {qt['active_features']} | {qt['features']} | {qt['volume_mm3']:.3f} | {', '.join(qt['errors']) or '—'} |")
    if "reorder" in desktop or browser.get("reorder"):
        qt_cases, web_cases = desktop["reorder"], browser["reorder"]
        assert qt_cases.keys() == web_cases.keys()
        lines += ["", "## History reorder", "", "| Stage | Order | Active | Volume, mm³ | Errors |",
                  "| --- | --- | --- | --- | --- |"]
        for stage, qt in qt_cases.items():
            web = web_cases[stage]
            assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (stage, qt, web)
            for key in ("errors", "ids", "active", "folders"):
                assert qt[key] == web[key], (stage, key, qt, web)
            lines.append(f"| {stage} | {', '.join(qt['ids'])} | {qt['active']} | {qt['volume_mm3']:.3f} | {', '.join(qt['errors']) or '—'} |")
    if "variables" in desktop or "variables" in browser:
        qt_values, web_values = desktop["variables"], browser["variables"]
        assert qt_values.keys() == web_values.keys()
        lines += ["", "## Variables", "", "| Case | Type | Qt | Chromium |", "| --- | --- | --- | --- |"]
        for name, qt in qt_values.items():
            web = web_values[name]
            assert qt["kind"] == web["kind"], (name, qt, web)
            if isinstance(qt["value"], str):
                assert qt["value"] == web["value"], (name, qt, web)
            else:
                assert math.isclose(qt["value"], web["value"], abs_tol=1e-7), (name, qt, web)
            lines.append(f"| {name} | {qt['kind']} | {qt['value']} | {web['value']} |")

    if "manual_constraints" in desktop or "manual_constraints" in browser:
        qt_cases, web_cases = desktop["manual_constraints"], browser["manual_constraints"]
        assert qt_cases.keys() == web_cases.keys()
        lines += ["", "## Manual sketch constraints", "", "| Case | Constraints | Geometry within 0.3 mm |",
                  "| --- | --- | --- |"]
        for name, qt in qt_cases.items():
            web = web_cases[name]
            constraints = Counter(c["type"] for c in qt["constraints"])
            assert constraints == Counter(c["type"] for c in web["constraints"]), name
            assert geometry_matches(qt, web), name
            kinds = ", ".join(constraints.elements())
            lines.append(f"| {name} | {kinds} | Yes |")

    if desktop.get("manual_dimensions") and browser.get("manual_dimensions"):
        lines += ["", "## Manual dimensions", "", "| Kind | Qt | Chromium |", "| --- | --- | --- |"]
        for name, value in desktop["manual_dimensions"].items():
            web = browser["manual_dimensions"][name]
            assert math.isclose(value, web, abs_tol=1e-5), (name, value, web)
            lines.append(f"| {name} | {value:g} | {web:g} |")

    if "angle_placement" in desktop or "angle_placement" in browser:
        qt_angles, web_angles = desktop["angle_placement"], browser["angle_placement"]
        assert qt_angles.keys() == web_angles.keys()
        lines += ["", "## Angular dimension placement", "",
                  "| Case | Qt, ° | Chromium, ° | Label difference, mm |",
                  "| --- | --- | --- | --- |"]
        for name, qt in qt_angles.items():
            web = web_angles[name]
            offset = math.dist(qt["pos"], web["pos"])
            assert abs(qt["value"] - web["value"]) < .5 and offset < .3, (name, qt, web)
            lines.append(f"| {name} | {qt['value']:.2f} | {web['value']:.2f} | {offset:.3f} |")

    if desktop.get("extrude_targets") and browser.get("extrude_targets"):
        lines += ["", "## Extrude end conditions and manipulator", "", "| Step | Qt, mm³ | Chromium, mm³ |", "| --- | --- | --- |"]
        for end, qt in desktop["extrude_targets"].items():
            web = browser["extrude_targets"][end]
            assert math.isclose(qt, web, abs_tol=.01), (end, qt, web)
            lines.append(f"| {end} | {qt:.3f} | {web:.3f} |")

    for case, tool in (("open_profile", "Extrude"), ("open_revolve", "Revolve")):
        if desktop.get(case) and browser.get(case):
            lines += ["", f"## Open-profile {tool}", "", "| Result | Qt | Chromium |", "| --- | --- | --- |"]
            for key, qt in desktop[case].items():
                web = browser[case][key]
                assert math.isclose(qt, web, abs_tol=.01), (tool, key, qt, web)
                lines.append(f"| {key} | {qt:.3f} | {web:.3f} |")

    if desktop.get("revolve_references") and browser.get("revolve_references"):
        lines += ["", "## Revolve by sketch axis and plane", "", "| Step | Qt, mm³ | Chromium, mm³ |", "| --- | --- | --- |"]
        for key, qt in desktop["revolve_references"].items():
            web = browser["revolve_references"][key]
            assert math.isclose(qt, web, abs_tol=.01), (key, qt, web)
            lines.append(f"| {key} | {qt:.3f} | {web:.3f} |")

    if "face_repair" in desktop or "face_repair" in browser:
        qt, web = desktop["face_repair"], browser["face_repair"]
        assert math.isclose(qt["volume_mm3"], web["volume_mm3"], abs_tol=.01), (qt, web)
        assert qt["offset_mm"] == web["offset_mm"], (qt, web)
        lines += ["", f"Extrude face reference repaired: {qt['volume_mm3']:.3f} mm³, offset {qt['offset_mm']:g} mm."]
    if "blend_faces" in desktop or "blend_faces" in browser:
        qt_cases, web_cases = desktop["blend_faces"], browser["blend_faces"]
        assert qt_cases.keys() == web_cases.keys()
        lines += ["", "## Blend by clicking a face", "", "| Case | Qt, mm³ | Chromium, mm³ |", "| --- | --- | --- |"]
        for key, qt in qt_cases.items():
            web = web_cases[key]
            assert math.isclose(qt, web, abs_tol=.01), (key, qt, web)
            lines.append(f"| {key} | {qt:.3f} | {web:.3f} |")
    if desktop.get("fillet_modes") and browser.get("fillet_modes"):
        qt = desktop["fillet_modes"]["variable_mm3"]
        web = browser["fillet_modes"]["variable_mm3"]
        assert math.isclose(qt, web, abs_tol=.01), (qt, web)
        lines += ["", f"Variable-radius fillet: Qt {qt:.3f} mm³, Chromium {web:.3f} mm³."]

    if desktop.get("reference_repair") and browser.get("reference_repair"):
        qt = desktop["reference_repair"]["repaired_mm3"]
        web = browser["reference_repair"]["repaired_mm3"]
        assert math.isclose(qt, web, abs_tol=.01), (qt, web)
        lines += ["", f"Repaired edge reference: Qt {qt:.3f} mm³, Chromium {web:.3f} mm³."]

    if desktop.get("revolve") and browser.get("revolve"):
        lines += ["", "## Revolve", "", "| End | Preview, mm³ | Result, mm³ |", "| --- | --- | --- |"]
        for end, qt in desktop["revolve"].items():
            if end.startswith("chamfer_"):
                continue
            web = browser["revolve"][end]
            for key in ("preview_mm3", "volume_mm3"):
                assert math.isclose(qt[key], web[key], abs_tol=.01), (end, key, qt, web)
            lines.append(f"| {end} | {qt['preview_mm3']:.3f} | {qt['volume_mm3']:.3f} |")
        if "chamfer_equal" in desktop["revolve"]:
            lines += ["", "## Bushing chamfer", "", "| Mode | Qt, mm³ | Chromium, mm³ |", "| --- | --- | --- |"]
            for mode in ("equal", "two", "angle"):
                qt = desktop["revolve"]["chamfer_" + mode]
                web = browser["revolve"]["chamfer_" + mode]
                for key, value in qt.items():
                    assert math.isclose(value, web[key], abs_tol=.01), (mode, key, qt, web)
                lines.append(f"| {mode} | {qt['preview_mm3']:.3f} | {web['preview_mm3']:.3f} |")

    lines += ["", "## Captures", "", "| Stage | Qt | Chromium |", "| --- | --- | --- |"]
    reloads = {p.name.removesuffix("-qt.png") for p in output.glob("*-from-web-qt.png")}
    for stage in sorted(set(desktop["actions"]) | set(browser["actions"]) | reloads):
        cells = []
        for app in ("qt", "web"):
            image = f"{stage}-{app}.png"
            cells.append(f"[{app}]({image})" if (output / image).is_file() else "—")
        lines.append(f"| {stage} | {' | '.join(cells)} |")
    (output / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Capture index: {output / 'index.md'}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    compare(parser.parse_args().output)
