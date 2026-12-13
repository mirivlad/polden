"""Native regression for the same bridge imported by the browser worker."""
import math
import unittest
from unittest.mock import patch

from freeshape import sketch_ops
from webcad import bridge


class SketchTools(unittest.TestCase):
    def setUp(self):
        bridge.call({"op": "new"})
        bridge.call({"op": "begin_sketch", "plane": "Top"})

    def draw(self, tool, coords, **args):
        return bridge.call({"op": "sketch_draw", "tool": tool,
                            "points": [{"uv": p, "free": True} for p in coords], **args})

    def test_midline_and_three_point_rectangle(self):
        r=self.draw("line_mid",[(10,10),(15,13)])
        eid,e=next(iter(r["draft"]["entities"].items()))
        self.assertEqual(r["draft"]["points"][e["p1"]],[5,7])
        c=next(c for c in r["draft"]["constraints"] if c["type"]=="midpoint")
        self.assertEqual(c["refs"][1],eid)
        self.assertEqual(r["draft"]["points"][c["refs"][0]],[10,10])
        bridge.call({"op":"sketch_undo"})
        r=self.draw("rect3",[(10,10),(20,20),(15,25)])
        self.assertAlmostEqual(r["regions"][0]["area"],100,places=5)
        self.assertEqual(sum(c["type"]=="perpendicular" for c in r["draft"]["constraints"]),3)

    def test_ellipse_arc_rejects_distinct_points_with_the_same_direction(self):
        endpoints = []
        for uv in ((10, 0), (24, 0)):
            state = self.draw("point", [uv])["draft"]
            point = list(state["entities"].values())[-1]["p"]
            endpoints.append({"uv": uv, "ref": {"kind": "point", "id": point}})
        request = {"tool": "ellipse_arc", "points": [
            {"uv": (0, 0), "ref": {"kind": "point", "id": "origin"}},
            {"uv": (18, 0)}, {"uv": (0, 9)}, *endpoints,
        ]}
        before = bridge.sketch_snapshot()
        undo_count = len(bridge.draft["undo"])

        preview = bridge.call({"op": "sketch_construction_preview", **request})
        self.assertEqual(preview["paths"], [])
        with self.assertRaisesRegex(ValueError, "Ellipse arc ends must differ"):
            bridge.call({"op": "sketch_draw", **request})
        self.assertEqual(bridge.sketch_snapshot(), before)
        self.assertEqual(len(bridge.draft["undo"]), undo_count)

        request["points"][-1] = {"uv": (0, 9)}
        committed = bridge.call({"op": "sketch_draw", **request})["draft"]
        arc = next(e for e in committed["entities"].values() if e["type"] == "ellipse_arc")
        self.assertEqual(arc["p1"], endpoints[0]["ref"]["id"])
        self.assertEqual(len(bridge.draft["undo"]), undo_count + 1)

    def test_hexagon_across_flats_dimension(self):
        r=self.draw("hexagon",[(15,15),(21,15)])
        self.assertAlmostEqual(r["regions"][0]["area"],54*math.sqrt(3),places=5)
        self.assertEqual(len(r["draft"]["entities"]),7)
        offer=r["offers"][0]
        self.assertAlmostEqual(offer["value"],6*math.sqrt(3),places=5)
        r=bridge.call({"op":"sketch_offer_dimension","refs":offer["refs"],"kind":"distance","value":"20 mm"})
        self.assertAlmostEqual(r["regions"][0]["area"],200*math.sqrt(3),places=4)

    def test_hexagon_orients_the_same_side_as_desktop(self):
        for corner, kind, side in (((21, 15), "horizontal", 1), ((21, 18.5), "vertical", 5)):
            with self.subTest(kind=kind):
                self.setUp()
                points = [{"uv": (15, 15)}, {"uv": corner}]
                preview = bridge.call({"op": "sketch_construction_preview", "tool": "hexagon", "points": points})
                self.assertEqual(len(preview["paths"]), 6)
                draft = self.draw("hexagon", [(15, 15), corner])["draft"]
                sides = [eid for eid, entity in draft["entities"].items() if entity["type"] == "line"]
                relations = [c["refs"] for c in draft["constraints"] if c["type"] == kind]
                self.assertEqual(relations, [[sides[side]]])

    def test_center_arc_sweep_and_tangent_arc(self):
        for clockwise,angle in ((False,math.pi/2),(True,3*math.pi/2)):
            with self.subTest(clockwise=clockwise):
                self.setUp()
                r=self.draw("arc_center",[(30,20),(40,20),(30,35)],clockwise=clockwise)
                eid=next(iter(r["draft"]["entities"]))
                a,b=bridge.draft["sketch"].arc_angles(eid)
                self.assertAlmostEqual(b-a,angle)
        self.setUp()
        r=self.draw("line",[(2,0),(12,0)])
        line,e=next(iter(r["draft"]["entities"].items()))
        req={"tool":"arc_tan","points":[{"uv":[12,0],"ref":{"kind":"point","id":e["p2"]}},{"uv":[22,10]}]}
        before=bridge.sketch_snapshot()
        p=bridge.call({"op":"sketch_construction_preview",**req})
        self.assertEqual(bridge.sketch_snapshot(),before)
        self.assertTrue(p["paths"])
        r=bridge.call({"op":"sketch_draw",**req})
        arc,e=next((eid,e) for eid,e in r["draft"]["entities"].items() if e["type"]=="arc")
        self.assertAlmostEqual(r["draft"]["points"][e["c"]][0],12)
        self.assertAlmostEqual(r["draft"]["points"][e["c"]][1],10)
        self.assertTrue(any(c["type"]=="tangent" and c["refs"]==[arc,line] for c in r["draft"]["constraints"]))

    def test_tangent_arc_stays_tangent_after_editing_source_line(self):
        state = self.draw("line", [(-20, -8), (-8, 0)])["draft"]
        line, source = next(iter(state["entities"].items()))
        joint = source["p2"]
        state = bridge.call({"op": "sketch_draw", "tool": "arc_tan", "points": [
            {"uv": (-8, 0), "ref": {"kind": "point", "id": joint}}, {"uv": (6, 12)},
        ]})["draft"]
        arc, curve = next((eid, entity) for eid, entity in state["entities"].items() if entity["type"] == "arc")
        self.assertIn(joint, (curve["p1"], curve["p2"]))
        self.assertTrue(any(c["type"] == "normal_at" and c["refs"] == [arc, line, joint]
                            for c in state["constraints"]))

        target = (-20, 6)
        request = {"id": source["p1"], "uv": target}
        preview = bridge.call({"op": "sketch_drag_preview", **request})["draft"]
        self.assertEqual(bridge.draft["sketch"].to_dict(), state)
        points = preview["points"]
        self.assertLess(math.dist(points[source["p1"]], target), 1e-6)
        direction = [b - a for a, b in zip(points[source["p1"]], points[joint])]
        radius = [b - a for a, b in zip(points[curve["c"]], points[joint])]
        self.assertGreater(math.hypot(*direction), 1)
        self.assertGreater(math.hypot(*radius), 1)
        self.assertAlmostEqual(sum(a * b for a, b in zip(direction, radius)), 0, places=5)
        self.assertEqual(preview["constraints"], state["constraints"])

        self.assertEqual(bridge.call({"op": "sketch_drag", **request})["draft"], preview)
        self.assertEqual(bridge.call({"op": "sketch_undo"})["draft"], state)
        self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"], preview)
        bridge.call({"op": "sketch_finish"})
        sketch = bridge.doc.features[-1]["id"]
        bridge.call({"op": "open", "content": bridge.doc.to_json()})
        self.assertFalse(bridge.doc.errors)
        self.assertEqual(bridge.call({"op": "begin_sketch", "id": sketch})["draft"], preview)

    def test_tangent_preview_uses_native_directions_for_open_curve_endpoints(self):
        curves = [
            ("line", [(2, 0), (12, 0)], {}),
            ("arc_center", [(0, 0), (12, 0), (0, 12)], {}),
            ("ellipse_arc", [(0, 0), (12, 0), (0, 6), (12, 0), (0, 6)], {}),
            ("spline", [(0, 0), (10, 10), (20, 0)], {}),
            ("spline_cp", [(0, 0), (10, 10), (20, 0)], {}),
            ("spline_cp", [(0, 0), (10, 10), (20, 0)], {"closed": True}),
        ]
        for tool, points, options in curves:
            with self.subTest(tool=tool, options=options):
                self.setUp()
                result = self.draw(tool, points, **options)
                sketch = bridge.draft["sketch"]
                expected = {}
                for pid in sketch.points:
                    native = sketch_ops.end_direction(sketch, pid)
                    if native is not None:
                        expected[pid] = native[1].tolist()
                if options.get("closed"):
                    self.assertFalse(expected)
                else:
                    self.assertGreaterEqual(len(expected), 2)
                self.assertEqual(result["tangent_directions"], expected)
                if tool in ("spline", "spline_cp") and not options.get("closed"):
                    eid, spline = next(iter(sketch.entities.items()))
                    outline = sketch.polyline(eid, sketch_ops.TANGENT_SAMPLES)
                    for pid, delta in [(spline["pts"][0], outline[0] - outline[1]),
                                       (spline["pts"][-1], outline[-1] - outline[-2])]:
                        self.assertLess(math.dist(expected[pid], delta / math.hypot(*delta)), 1e-12)

    def test_conic_control_spline_and_ellipse_arc(self):
        req={"tool":"conic","points":[{"uv":[0,0]},{"uv":[10,0]},{"uv":[5,8]}],"value":"0.6"}
        r=bridge.call({"op":"sketch_operation",**req})
        c=next(iter(r["draft"]["entities"].values()))
        self.assertTrue(c["poles"])
        self.assertAlmostEqual(c["weights"][1],1.5)
        before=bridge.sketch_snapshot()
        with self.assertRaises(ValueError):
            bridge.call({"op":"sketch_operation",**{**req,"value":"1"}})
        self.assertEqual(bridge.sketch_snapshot(),before)
        eid=next(iter(r["draft"]["entities"]))
        r=bridge.call({"op":"sketch_operation","tool":"conic","id":eid,"value":"0.4"})
        self.assertAlmostEqual(r["draft"]["entities"][eid]["weights"][1],2/3)
        bridge.call({"op":"sketch_undo"})
        bridge.call({"op":"sketch_undo"})
        r=self.draw("spline_cp",[(2,0),(8,10),(12,0)],closed=True)
        self.assertTrue(next(iter(r["draft"]["entities"].values()))["closed"])
        self.assertTrue(next(iter(r["draft"]["entities"].values()))["poles"])
        r=self.draw("ellipse_arc",[(30,20),(40,20),(30,25),(45,20),(30,28)])
        eid,e=next((i,e) for i,e in r["draft"]["entities"].items() if e["type"]=="ellipse_arc")
        self.assertEqual(r["draft"]["points"][e["p1"]],[40,20])
        self.assertAlmostEqual(r["draft"]["points"][e["p2"]][1],25)
        a,b=bridge.draft["sketch"].ellipse_arc_params(eid)
        self.assertAlmostEqual(b-a,math.pi/2)
        bridge.call({"op":"sketch_finish"})
        self.assertFalse(bridge.doc.errors)

    def test_center_arc_previews_first_radius_and_keeps_snapped_point_on_commit(self):
        for fixed, expected_radius in ((False, 13), (True, 16)):
            with self.subTest(fixed=fixed):
                self.setUp()
                state = self.draw("point", [(0, 16)])
                point = next(iter(state["draft"]["entities"].values()))["p"]
                if fixed:
                    bridge.call({"op": "sketch_constraint", "kind": "fix", "refs": [point]})
                args = {
                    "tool": "arc_center",
                    "points": [
                        {"uv": [0, 0], "ref": {"kind": "point", "id": "origin"}},
                        {"uv": [10, 0]},
                        {"uv": [0, 16], "ref": {"kind": "point", "id": point}},
                    ],
                }
                before = bridge.sketch_snapshot()
                preview = bridge.call({"op": "sketch_construction_preview", **args})["paths"][0]
                self.assertEqual(bridge.sketch_snapshot(), before)
                state = bridge.call({"op": "sketch_draw", **args})
                arc_id, arc = next((eid, entity) for eid, entity in state["draft"]["entities"].items()
                                   if entity["type"] == "arc")
                self.assertEqual(arc["p2"], point)
                self.assertAlmostEqual(state["offers"][0]["value"], expected_radius, places=6)
                self.assertLess(math.dist(preview[0], (10, 0)), 1e-8)
                self.assertLess(math.dist(preview[-1], (0, 10)), 1e-8)
                bridge.call({"op": "sketch_undo"})
                self.assertEqual(bridge.sketch_snapshot(), before)
                restored = bridge.call({"op": "sketch_redo"})
                self.assertEqual(restored["draft"]["entities"][arc_id]["p2"], point)

    def test_center_arc_rejects_incompatible_fixed_endpoints(self):
        points = [{"uv": [0, 0], "ref": {"kind": "point", "id": "origin"}}]
        for coords in ((10, 0), (0, 16)):
            state = self.draw("point", [coords])
            point = list(state["draft"]["entities"].values())[-1]["p"]
            points.append({"uv": coords, "ref": {"kind": "point", "id": point}})
            bridge.call({"op": "sketch_constraint", "kind": "fix", "refs": [point]})
        args = {"tool": "arc_center", "points": points}
        before = bridge.sketch_snapshot()
        path = bridge.call({"op": "sketch_construction_preview", **args})["paths"][0]
        self.assertLess(math.dist(path[0], (10, 0)), 1e-8)
        self.assertLess(math.dist(path[-1], (0, 10)), 1e-8)
        with self.assertRaisesRegex(ValueError, "Constraint cannot be solved"):
            bridge.call({"op": "sketch_draw", **args})
        self.assertEqual(bridge.sketch_snapshot(), before)
        undone = bridge.call({"op": "sketch_undo"})
        self.assertEqual(len(undone["draft"]["constraints"]), 1)

    def test_center_arc_returns_to_start_after_full_turn(self):
        for shared, clockwise in ((False, False), (True, True)):
            with self.subTest(shared=shared, clockwise=clockwise):
                self.setUp()
                endpoint = {"uv": [10, 0], "free": True}
                if shared:
                    state = self.draw("point", [(10, 0)])
                    point = next(iter(state["draft"]["entities"].values()))["p"]
                    endpoint = {"uv": [10, 0], "ref": {"kind": "point", "id": point}}
                args = {"tool": "arc_center", "points": [{"uv": [0, 0]}, endpoint, endpoint],
                        "clockwise": clockwise}
                before = bridge.sketch_snapshot()
                preview = bridge.call({"op": "sketch_construction_preview", **args})["paths"]
                self.assertEqual(len(preview), 1)
                self.assertLess(math.dist(preview[0][0], preview[0][-1]), 1e-8)
                self.assertLess(min(math.dist(uv, (-10, 0)) for uv in preview[0]), 1)
                self.assertEqual(bridge.sketch_snapshot(), before)
                state = bridge.call({"op": "sketch_draw", **args})
                eid, arc = next((eid, entity) for eid, entity in state["draft"]["entities"].items()
                                if entity["type"] == "arc")
                start, end = bridge.draft["sketch"].arc_angles(eid)
                self.assertAlmostEqual(end - start, math.tau)
                self.assertAlmostEqual(state["offers"][0]["value"], 10)
                self.assertEqual(arc["p1"] == arc["p2"], shared)
                if shared:
                    self.assertEqual(arc["p1"], point)
                bridge.call({"op": "sketch_undo"})
                self.assertEqual(bridge.sketch_snapshot(), before)
                restored = bridge.call({"op": "sketch_redo"})
                self.assertEqual(restored["draft"]["entities"][eid], arc)

    def test_center_arc_preview_on_radius_skips_solver(self):
        state = self.draw("point", [(0, 10)])
        point = next(iter(state["draft"]["entities"].values()))["p"]
        args = {
            "tool": "arc_center",
            "points": [
                {"uv": [0, 0], "ref": {"kind": "point", "id": "origin"}},
                {"uv": [10, 0]},
                {"uv": [0, 10], "ref": {"kind": "point", "id": point}},
            ],
        }
        before = bridge.sketch_snapshot()
        with patch.object(bridge.Sketch, "solve", side_effect=AssertionError("Arc already has equal radii")):
            path = bridge.call({"op": "sketch_construction_preview", **args})["paths"][0]
        self.assertEqual(bridge.sketch_snapshot(), before)
        self.assertLess(math.dist(path[0], (10, 0)), 1e-8)
        self.assertLess(math.dist(path[-1], (0, 10)), 1e-8)

    def test_native_cad_text_expression_and_extrusion(self):
        bridge.call({"op":"sketch_cancel"})
        bridge.call({"op":"variable","name":"mark","expr":'"Ф8"'})
        bridge.call({"op":"begin_sketch","plane":"Top"})
        req={"tool":"text","point":{"uv":[5,5]},"text":"#mark","expression":True,
             "font":"Liberation Serif","bold":True,"italic":True,"size":"10","angle":"15"}
        before=bridge.sketch_snapshot()
        r=bridge.call({"op":"sketch_operation_preview",**req})
        self.assertEqual(bridge.sketch_snapshot(),before)
        self.assertGreater(len(r["text_boxes"]),0)
        result=bridge.call({"op":"sketch_operation",**req})
        self.assertEqual(result["draft"],r["draft"])
        eid,e=next(iter(result["draft"]["entities"].items()))
        self.assertEqual(e["text"],"Ф8")
        self.assertEqual(e["expr"],"#mark")
        self.assertTrue(e["bold"] and e["italic"])
        self.assertGreater(len(result["curves"][eid]),4)
        self.assertEqual(len(result["regions"]),2)
        bridge.call({"op":"sketch_finish"})
        sketch=bridge.doc.features[-1]["id"]
        r=bridge.call({"op":"solid","kind":"extrude","sketch":sketch,"regions":[0,1],"value":2})
        expected=2*sum(region["area"] for region in result["regions"])
        self.assertAlmostEqual(r["volume"],expected,places=4)
        bridge.call({"op":"open","content":bridge.doc.to_json()})
        self.assertFalse(bridge.doc.errors)
        variable=bridge.doc.features[0]["id"]
        changed=bridge.call({"op":"variable","id":variable,"name":"mark","expr":'"Ф9"'})
        self.assertFalse(bridge.doc.errors)
        self.assertNotAlmostEqual(changed["volume"],expected,places=2)
        reopened=bridge.call({"op":"begin_sketch","id":sketch})
        self.assertEqual(reopened["draft"]["entities"][eid]["text"],"Ф9")

    def test_cad_text_preserves_literal_spacing_and_long_sources(self):
        literal = "   Ф8  "
        request = {"op": "sketch_operation", "tool": "text", "point": {"uv": [5, 5]},
                   "text": literal, "font": "Liberation Sans"}
        result = bridge.call(request)
        eid, text = next(iter(result["draft"]["entities"].items()))
        self.assertEqual(text["text"], literal)

        expr = ' "Ф"' + ' + ""' * 65 + ' + "8" '
        result = bridge.call({**request, "id": eid, "text": expr, "expression": True})
        text = result["draft"]["entities"][eid]
        self.assertEqual((text["text"], text["expr"]), ("Ф8", expr))

        before = bridge.sketch_snapshot()
        for source in ('""', '" "', ' ' * 32767 + expr):
            with self.assertRaises(ValueError):
                bridge.call({**request, "id": eid, "text": source, "expression": True})
        self.assertEqual(bridge.sketch_snapshot(), before)
        bridge.call({"op": "sketch_finish"})
        saved = bridge.doc.features[-1]["params"]["sketch"]
        self.assertEqual(saved["entities"][eid]["expr"], expr)

    def test_cad_text_builds_and_rotates_long_contours(self):
        text = "AB12" * 66
        bridge.call({"op": "sketch_cancel"})
        bridge.call({"op": "variable", "name": "label", "mtype": "expression", "expr": f'"{text}"'})
        variable_id = bridge.doc.features[-1]["id"]
        bridge.call({"op": "begin_sketch", "plane": "Top"})
        req = {"op": "sketch_operation", "tool": "text", "point": {"uv": [5, 5]},
               "font": "Liberation Sans", "size": 1, "text": text}
        created = bridge.call(req)
        eid = next(iter(created["draft"]["entities"]))
        self.assertEqual(len(created["regions"]), len(text))
        bridge.call({"op": "sketch_finish"})
        fid = bridge.doc.features[-1]["id"]
        bridge.call({"op": "open", "content": bridge.doc.to_json()})
        bridge.call({"op": "begin_sketch", "id": fid})
        source = "#label"
        before = bridge.sketch_snapshot()
        edit = {**req, "id": eid, "angle": 15, "text": source, "expression": True}
        preview = bridge.call({**edit, "op": "sketch_operation_preview"})
        self.assertEqual(bridge.sketch_snapshot(), before)
        result = bridge.call(edit)
        self.assertEqual(preview["draft"], result["draft"])
        self.assertEqual(len(result["regions"]), len(text))
        after = result["draft"]["entities"][eid]
        self.assertEqual((after["text"], after["expr"], after["angle"]), (text, source, 15))
        self.assertEqual(bridge.call({"op": "sketch_undo"})["draft"], before["sketch"])
        self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"], result["draft"])
        bridge.call({"op": "sketch_finish"})
        changed = text.replace("B", "P")
        bridge.call({"op": "variable", "id": variable_id, "name": "label", "expr": f'"{changed}"'})
        bridge.call({"op": "open", "content": bridge.doc.to_json()})
        self.assertFalse(bridge.doc.errors)
        opened = bridge.call({"op": "begin_sketch", "id": fid})
        self.assertEqual(opened["draft"]["entities"][eid]["text"], changed)
        self.assertEqual(len(opened["regions"]), len(changed))

    def test_engrave_text_with_native_cut(self):
        bridge.call({"op":"sketch_cancel"})
        bridge.call({"op":"demo"})
        bridge.call({"op":"begin_sketch","plane":"Top"})
        r=bridge.call({"op":"sketch_operation","tool":"text","point":{"uv":[5,5]},
                       "text":"Ф8","font":"Liberation Sans","size":"10","angle":"0"})
        area=sum(region["area"] for region in r["regions"])
        bridge.call({"op":"sketch_finish"})
        sketch=bridge.doc.features[-1]["id"]
        cut=bridge.call({"op":"solid","kind":"extrude","operation":"remove","sketch":sketch,
                         "regions":list(range(len(r["regions"]))),"value":"2"})
        self.assertAlmostEqual(cut["volume"],12000-2*area,places=4)

    def test_ellipse(self):
        result = self.draw("ellipse", [(0, 0), (20, 0), (0, 10)])
        eid, e = next((i, e) for i, e in result["draft"]["entities"].items() if e["type"] == "ellipse")
        self.assertEqual(e["r"], 10)
        self.assertEqual(len(result["regions"]), 1)
        result = bridge.call({"op": "sketch_constraint", "kind": "radius", "refs": [eid], "value": 8})
        self.assertAlmostEqual(result["draft"]["entities"][eid]["r"], 8, places=6)
        self.assertEqual(len(bridge.call({"op": "sketch_undo"})["regions"]), 1)
        self.assertAlmostEqual(bridge.call({"op": "sketch_redo"})["draft"]["entities"][eid]["r"], 8, places=6)
        bridge.call({"op": "sketch_finish"})
        self.assertFalse(bridge.doc.errors)

    def test_polygons(self):
        for tool, radius in [("polygon", 10), ("polygon_out", 10 / math.cos(math.pi / 6))]:
            with self.subTest(tool=tool):
                self.setUp()
                result = self.draw(tool, [(0, 0), (10, 0)], sides=6)
                ents = result["draft"]["entities"]
                lines = [e for e in ents.values() if e["type"] == "line"]
                self.assertEqual(len(lines), 6)
                self.assertEqual(len(result["regions"]), 1)
                self.assertFalse(result["bad"])
                pts = result["draft"]["points"]
                for line in lines:
                    self.assertAlmostEqual(math.dist(pts[line["p1"]], pts[line["p2"]]), radius, places=5)
                self.assertEqual(sum(c["type"] == "equal" for c in result["draft"]["constraints"]), 5)
                self.assertTrue(all(e["construction"] for e in ents.values() if e["type"] == "circle"))
                bridge.call({"op": "sketch_finish"})
                self.assertFalse(bridge.doc.errors)

    def test_spline(self):
        result = self.draw("spline", [(0, 0), (10, 10), (20, 0)])
        self.assertEqual(len(result["regions"]), 0)
        self.assertEqual(len(result["draft"]["entities"]), 1)
        self.assertGreater(len(next(iter(result["curves"].values()))[0]), 3)
        bridge.call({"op": "sketch_undo"})
        result = self.draw("spline", [(0, 0), (20, 0), (20, 20), (0, 20)], closed=True)
        self.assertEqual(len(result["regions"]), 1)
        bridge.call({"op": "sketch_finish"})
        self.assertFalse(bridge.doc.errors)

    def test_spline_can_reuse_a_nonconsecutive_point(self):
        for tool in ("spline", "spline_cp"):
            with self.subTest(tool=tool):
                self.setUp()
                point = self.draw("point", [(-8, 4)])
                pid = next(e["p"] for e in point["draft"]["entities"].values() if e["type"] == "point")
                shared = {"uv": [-8, 4], "ref": {"kind": "point", "id": pid}}
                points = [{"uv": [-19, -7]}, shared, {"uv": [4, -3]}, shared, {"uv": [14, 9]}]
                req = {"op": "sketch_draw", "tool": tool, "points": points}
                result = bridge.call(req)
                eid, spline = next((eid, e) for eid, e in result["draft"]["entities"].items()
                                   if e["type"] == "spline")
                self.assertEqual(len(spline["pts"]), 5)
                self.assertEqual((spline["pts"][1], spline["pts"][3]), (pid, pid))
                self.assertGreater(len(result["curves"][eid][0]), 5)

                before = bridge.sketch_snapshot()
                with self.assertRaisesRegex(ValueError, "Consecutive spline points"):
                    bridge.call({**req, "points": [points[0], shared, shared, points[-1]]})
                self.assertEqual(bridge.sketch_snapshot(), before)
                self.assertEqual(bridge.call({"op": "sketch_undo"})["draft"], point["draft"])
                self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"], result["draft"])

    def test_long_control_point_spline_previews_and_commits(self):
        points = [(1.25 * i, 3 * math.sin(i * .08)) for i in range(130)]
        before = bridge.sketch_snapshot()
        preview = bridge.call({"op": "sketch_spline_preview", "points": points, "poles": True})
        self.assertGreater(len(preview["points"]), len(points))
        self.assertEqual(bridge.sketch_snapshot(), before)
        result = self.draw("spline_cp", points)
        spline = next(iter(result["draft"]["entities"].values()))
        self.assertTrue(spline["poles"])
        self.assertEqual([result["draft"]["points"][pid] for pid in spline["pts"]],
                         [list(point) for point in points])

    def modify(self, tool, eid, uv):
        return bridge.call({"op": "sketch_modify", "tool": tool, "id": eid, "uv": uv})

    def test_trim_between_intersections(self):
        result = self.draw("line", [(0, 0), (30, 0)])
        eid = next(iter(result["draft"]["entities"]))
        bridge.call({"op": "sketch_constraint", "kind": "horizontal", "refs": [eid]})
        self.draw("line", [(10, -5), (10, 5)])
        second = self.draw("line", [(20, -5), (20, 5)])["draft"]
        cutter = next(reversed(second["entities"]))
        before = bridge.call({"op": "sketch_constraint", "kind": "vertical", "refs": [cutter]})["draft"]
        result = self.modify("trim", eid, (15, 0))
        ents, pts = result["draft"]["entities"], result["draft"]["points"]
        self.assertEqual(len(ents), 4)
        self.assertNotIn(eid, ents)
        horizontal = sorted(tuple(sorted([pts[e["p1"]][0], pts[e["p2"]][0]]))
                            for e in ents.values() if abs(pts[e["p1"]][1]-pts[e["p2"]][1]) < 1e-6)
        self.assertEqual(horizontal, [(0, 10), (20, 30)])
        expected = [c for c in before["constraints"] if eid not in c["refs"]]
        self.assertEqual(result["draft"]["constraints"], expected)
        self.assertEqual(bridge.call({"op": "sketch_undo"})["draft"], before)
        self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"], result["draft"])

    def test_trim_line_against_circle(self):
        result = self.draw("line", [(0, 0), (30, 0)])
        eid = next(iter(result["draft"]["entities"]))
        self.draw("circle", [(15, 0), (15, 5)])
        result = self.modify("trim", eid, (15, 0))
        pts = result["draft"]["points"]
        intervals = sorted(tuple(sorted([pts[e["p1"]][0], pts[e["p2"]][0]]))
                           for e in result["draft"]["entities"].values() if e["type"] == "line")
        self.assertEqual(intervals, [(0, 10), (20, 30)])
        self.assertEqual(result["draft"]["constraints"], [])

    def test_split_and_extend(self):
        result = self.draw("line", [(0, 0), (10, 0)])
        eid = next(iter(result["draft"]["entities"]))
        result = self.modify("split", eid, (4, 0))
        lines = list(result["draft"]["entities"].values())
        self.assertEqual(len(lines), 2)
        self.assertEqual(lines[0]["p2"], lines[1]["p1"])
        result = bridge.call({"op": "sketch_undo"})
        self.assertEqual(len(result["draft"]["entities"]), 1)
        self.draw("line", [(20, -5), (20, 5)])
        result = self.modify("extend", eid, (9, 0))
        endpoint = result["draft"]["entities"][eid]["p2"]
        self.assertAlmostEqual(result["draft"]["points"][endpoint][0], 20, places=6)
        self.assertTrue(any(c["type"] == "point_on" for c in result["draft"]["constraints"]))

    def test_modify_failures_preserve_history(self):
        result = self.draw("line", [(0, 0), (10, 0)])
        eid = next(iter(result["draft"]["entities"]))
        before = bridge.draft["sketch"].to_dict()
        for tool, point in [("split", (0, 0)), ("extend", (9, 0))]:
            with self.assertRaises(ValueError):
                self.modify(tool, eid, point)
            self.assertEqual(bridge.draft["sketch"].to_dict(), before)
            self.assertEqual(len(bridge.draft["undo"]), 1)
        result = self.draw("circle", [(15, 15), (15, 20)])
        circle = next(i for i,e in result["draft"]["entities"].items() if e["type"] == "circle")
        with self.assertRaises(ValueError):
            self.modify("split", circle, (15, 20))
        self.assertIn(circle, bridge.draft["sketch"].entities)

    def test_failed_geometry_serialization_rolls_back(self):
        before = bridge.draft["sketch"].to_dict()
        with patch.object(bridge, "sketch_view", side_effect=RuntimeError("Kernel error")):
            with self.assertRaises(RuntimeError):
                self.draw("line", [(0, 0), (10, 0)])
        self.assertEqual(bridge.draft["sketch"].to_dict(), before)
        self.assertFalse(bridge.draft["undo"])
        self.assertFalse(bridge.draft["redo"])

    def test_chain_and_dimension_offer(self):
        first = bridge.call({"op":"sketch_draw","tool":"line","points":[{"uv":[0,0],"ref":{"kind":"point","id":"origin"}},{"uv":[10,0]}]})
        end = first["chain_end"]
        self.assertIn(end, first["draft"]["points"])
        offer = first["offers"][0]
        self.assertEqual(offer["label"], "Длина")
        result = bridge.call({"op": "sketch_offer_dimension", "kind": offer["kind"],
                              "refs": offer["refs"], "value": 20})
        self.assertAlmostEqual(bridge.draft["sketch"].length(offer["refs"][0]) if hasattr(bridge.draft["sketch"], "length") else math.dist(*[result["draft"]["points"][result["draft"]["entities"][offer["refs"][0]][k]] for k in ("p1","p2")]),20,places=6)
        result = bridge.call({"op": "sketch_draw", "tool": "line", "points": [
            {"uv": result["draft"]["points"][end], "ref": {"kind": "point", "id": end}},
            {"uv": [20, 15]}]})
        lines = list(result["draft"]["entities"].values())
        self.assertEqual(lines[0]["p2"], lines[1]["p1"])
        result = bridge.call({"op": "sketch_draw", "tool": "line", "points": [
            {"uv": result["draft"]["points"][result["chain_end"]], "ref": {"kind":"point","id":result["chain_end"]}},
            {"uv": [0,0], "ref":{"kind":"point","id":"origin"}}]})
        self.assertIsNone(result["chain_end"])
        self.assertEqual(len(result["regions"]),1)

    def test_arc_third_point_is_parametric(self):
        result = bridge.call({"op":"sketch_draw","tool":"arc","points":[{"uv":[0,0],"ref":{"kind":"point","id":"origin"}},{"uv":[20,0]},{"uv":[10,10]}]})
        ents = result["draft"]["entities"]
        eid, arc = next((i,e) for i,e in ents.items() if e["type"]=="arc")
        mid = next(e["p"] for e in ents.values() if e["type"]=="point")
        self.assertTrue(any(c["type"]=="point_on" and c["refs"]==[mid,eid] for c in result["draft"]["constraints"]))
        self.assertAlmostEqual(bridge.draft["sketch"].radius(eid),10,places=6)
        for pid in (arc["p1"],arc["p2"]):
            if pid!="origin":
                bridge.call({"op":"sketch_constraint","kind":"fix","refs":[pid]})
        result = bridge.call({"op":"sketch_drag","id":mid,"uv":[10,5]})
        self.assertAlmostEqual(bridge.draft["sketch"].radius(eid),12.5,delta=.1)
        self.assertFalse(result["bad"])
        self.assertEqual(len(result["draft"]["entities"]),2)

    def test_dimension_offers(self):
        for tool,coords,args,labels in [
            ("rect",[(0,0),(10,20)],{},["Ширина","Высота"]),
            ("center_rect",[(0,0),(10,20)],{},["Ширина","Высота"]),
            ("circle",[(0,0),(10,0)],{},["Диаметр"]),
            ("ellipse",[(0,0),(20,0),(0,10)],{},["Вторая полуось"]),
            ("polygon",[(0,0),(10,0)],{"sides":6},["Диаметр"]),
            ("polygon_out",[(0,0),(10,0)],{"sides":6},["Размер между гранями"])]:
            with self.subTest(tool=tool):
                self.setUp()
                result=self.draw(tool,coords,**args)
                self.assertEqual([o["label"] for o in result["offers"]],labels)
                for offer in result["offers"]:
                    result=bridge.call({"op":"sketch_offer_dimension","kind":offer["kind"],"refs":offer["refs"],"value":offer["value"]*1.25})
                    self.assertFalse(result["bad"])
                self.assertEqual(len(result["regions"]),1)

    def test_spline_preview_is_native_and_read_only(self):
        before=bridge.draft["sketch"].to_dict()
        for closed in (False,True):
            r=bridge.call({"op":"sketch_spline_preview","points":[[0,0],[10,10],[20,0],[10,-10]],"closed":closed})
            self.assertGreater(len(r["points"]),4)
            self.assertEqual(bridge.draft["sketch"].to_dict(),before)
            self.assertFalse(bridge.draft["undo"])

    def geometric(self, kind, *refs):
        return bridge.call({"op":"sketch_constraint","kind":kind,"refs":list(refs)})

    def test_group_hv_and_replacement(self):
        first=self.draw("line",[(10,10),(10,20)])
        a=next(iter(first["draft"]["entities"]))
        b=next(i for i in self.draw("line",[(30,10),(30,25)])["draft"]["entities"] if i!=a)
        self.geometric("vertical",a,b)
        result=self.geometric("horizontal",a,b)
        sk=bridge.draft["sketch"]
        self.assertFalse(result["bad"])
        for eid,length in ((a,10),(b,15)):
            e=sk.entities[eid]
            p,q=sk.P(e["p1"]),sk.P(e["p2"])
            self.assertAlmostEqual(p[1],q[1],places=6)
            self.assertAlmostEqual(math.dist(p,q),length,places=6)
        self.assertFalse(any(c["type"]=="vertical" for c in sk.constraints))
        undo=len(bridge.draft["undo"])
        self.geometric("horizontal",a,b)
        self.assertEqual(len(bridge.draft["undo"]),undo)
        bridge.call({"op":"sketch_undo"})
        self.assertEqual(sum(c["type"]=="vertical" for c in bridge.draft["sketch"].constraints),2)

    def test_fix_geometry_and_equal_radii(self):
        a=next(iter(self.draw("circle",[(0,0),(5,0)])["draft"]["entities"]))
        b=next(i for i in self.draw("circle",[(20,0),(28,0)])["draft"]["entities"] if i!=a)
        self.geometric("fix",a)
        result=self.geometric("equal",a,b)
        sk=bridge.draft["sketch"]
        self.assertAlmostEqual(sk.radius(b),5,places=6)
        self.assertFalse(result["bad"])
        self.assertTrue(any(c["type"]=="radius" and c["refs"]==[a] for c in sk.constraints))

    def test_tangent_normal_and_coincidence(self):
        a=next(iter(self.draw("circle",[(0,0),(5,0)])["draft"]["entities"]))
        b=next(i for i in self.draw("line",[(-10,6),(10,6)])["draft"]["entities"] if i!=a)
        self.geometric("fix",a)
        self.geometric("horizontal",b)
        result=self.geometric("tangent",a,b)
        sk=bridge.draft["sketch"]
        self.assertAlmostEqual(abs(sk.P(sk.entities[b]["p1"])[1]),5,places=6)
        self.assertFalse(result["bad"])
        bridge.call({"op":"sketch_undo"})
        result=self.geometric("normal",a,b)
        self.assertAlmostEqual(bridge.draft["sketch"].P(bridge.draft["sketch"].entities[b]["p1"])[1],0,places=6)
        self.assertFalse(result["bad"])
        c=next(i for i,e in self.draw("point",[(3,4)])["draft"]["entities"].items() if e["type"]=="point")
        result=self.geometric("coincident",c,a)
        self.assertTrue(any(k["type"]=="point_on" for k in result["draft"]["constraints"]))

    def test_tangent_internal_external_and_concentric(self):
        for x,expected in ((12,1),(2,-1)):
            with self.subTest(x=x):
                self.setUp()
                a=next(iter(self.draw("circle",[(0,0),(8,0)])["draft"]["entities"]))
                b=next(i for i in self.draw("circle",[(x,0),(x+3,0)])["draft"]["entities"] if i!=a)
                r=self.geometric("tangent",a,b)
                c=next(c for c in r["draft"]["constraints"] if c["type"]=="tangent")
                self.assertEqual(c["value"],expected)
                self.assertFalse(r["bad"])
                bridge.call({"op":"sketch_undo"})
                r=self.geometric("coincident",a,b)
                self.assertTrue(any(c["type"]=="concentric" for c in r["draft"]["constraints"]))

    def test_symmetry_points_lines_and_circles(self):
        for tool,coords1,coords2 in [
            ("point",[(-5,5)],[(6,5)]),
            ("line",[(-5,5),(-5,10)],[(6,10),(6,5)]),
            ("circle",[(-5,5),(-3,5)],[(6,5),(8,5)])]:
            with self.subTest(tool=tool):
                self.setUp()
                axis=next(iter(self.draw("line",[(0,-20),(0,20)])["draft"]["entities"]))
                self.geometric("fix",axis)
                a=next(i for i in self.draw(tool,coords1)["draft"]["entities"] if i!=axis)
                b=next(i for i in self.draw(tool,coords2)["draft"]["entities"] if i not in (a,axis))
                r=self.geometric("symmetric",a,b,axis)
                self.assertFalse(r["bad"])
                self.assertEqual(sum(c["type"]=="symmetric" for c in r["draft"]["constraints"]),2 if tool=="line" else 1)
                if tool=="circle":
                    self.assertTrue(any(c["type"]=="equal" for c in r["draft"]["constraints"]))

    def test_normal_ellipse_and_invalid_selection(self):
        e=next(i for i,e in self.draw("ellipse",[(0,0),(20,0),(0,10)])["draft"]["entities"].items() if e["type"]=="ellipse")
        l=next(i for i,e in self.draw("line",[(19,1),(30,2)])["draft"]["entities"].items() if e["type"]=="line" and not e.get("construction"))
        r=self.geometric("perpendicular",e,l)
        c=next(c for c in r["draft"]["constraints"] if c["type"]=="normal")
        self.assertEqual(c["refs"][:2],[l,e])
        self.assertEqual(len(c["refs"]),3)
        before=bridge.draft["sketch"].to_dict()
        count=len(bridge.draft["undo"])
        with self.assertRaises(ValueError):
            self.geometric("tangent",e,l)
        self.assertEqual(bridge.draft["sketch"].to_dict(),before)
        self.assertEqual(len(bridge.draft["undo"]),count)

    def test_unconstrained_arc_drag_exact_target(self):
        result=bridge.call({"op":"sketch_draw","tool":"arc","points":[{"uv":[0,0],"ref":{"kind":"point","id":"origin"}},{"uv":[-20,0]},{"uv":[-10,10]}]})
        mid=next(e["p"] for e in result["draft"]["entities"].values() if e["type"]=="point")
        r=bridge.call({"op":"sketch_drag","id":mid,"uv":[-10,6]})
        self.assertLess(math.dist(r["draft"]["points"][mid],[-10,6]),1e-6)
        self.assertEqual(len(r["draft"]["constraints"]),1)
        self.assertFalse(r["bad"])
        self.geometric("fix",mid)
        r=bridge.call({"op":"sketch_drag","id":mid,"uv":[-10,4]})
        self.assertLess(math.dist(r["draft"]["points"][mid],[-10,6]),1e-6)
        self.assertFalse(r["bad"])

    def test_snap_rectangle_center_and_virtual_guides(self):
        r=self.draw("rect",[(10,10),(30,30)])
        rc=r["rectangle_centres"][0]
        r=bridge.call({"op":"sketch_draw","tool":"point","points":[{"uv":rc["uv"],"ref":{"kind":"rect_center","diagonal":rc["diagonal"]}}]})
        sk=bridge.draft["sketch"]
        diag=next(i for i,e in sk.entities.items() if e.get("helper"))
        center=next(c["refs"][0] for c in sk.constraints if c["type"]=="midpoint" and c["refs"][1]==diag)
        self.assertAlmostEqual(sk.points[center][0],20,places=6)
        side=next(i for i,e in sk.entities.items() if e["type"]=="line" and not e.get("helper"))
        a,b=sk.entities[side]["p1"],sk.entities[side]["p2"]
        mid=((sk.P(a)+sk.P(b))/2).tolist()
        r=bridge.call({"op":"sketch_draw","tool":"point","points":[{"uv":[mid[0],40],"alignments":[{"axis":"vertical","source":{"uv":mid,"ref":{"kind":"mid","id":side}}}]}]})
        self.assertFalse(r["bad"])
        self.assertTrue(any(c["type"]=="midpoint" and c["refs"][1]==side for c in r["draft"]["constraints"]))
        self.assertTrue(any(c["type"]=="vertical" and len(c["refs"])==2 for c in r["draft"]["constraints"]))
        self.assertEqual(len(r["regions"]),1)

    def test_rectangle_opposite_diagonal_is_virtual_until_picked(self):
        r=self.draw("center_rect",[(0,0),(30,20)])
        rect=r["rectangle_centres"][0]
        self.assertEqual(len(r["draft"]["entities"]),5)
        self.assertTrue(set(rect["diagonal"]).isdisjoint(rect["guide"]))
        ref={"kind":"rect_diagonal","diagonal":rect["guide"]}
        r=bridge.call({"op":"sketch_draw","tool":"point","points":[{"uv":[15,-10],"ref":ref}]})
        self.assertFalse(r["bad"])
        self.assertEqual(len(r["regions"]),1)
        self.assertNotIn("guide",r["rectangle_centres"][0])
        sk=r["draft"]
        diagonal=next(e for e in sk["entities"].values() if e.get("helper") and {e["p1"],e["p2"]}==set(ref["diagonal"]))
        self.assertTrue(diagonal["construction"])
        self.assertEqual(sk["constraints"][-1]["type"],"point_on")
        self.assertEqual(bridge.call({"op":"sketch_undo"})["rectangle_centres"][0]["guide"],rect["guide"])

    def test_snap_relations_persist(self):
        r=self.draw("line",[(10,10),(20,20)])
        line=next(iter(r["draft"]["entities"]))
        for kind,uv in (("parallel",[50,50]),("perpendicular",[50,30]),("equal",[50,50])):
            r=bridge.call({"op":"sketch_draw","tool":"line","points":[{"uv":[40,40]},{"uv":uv,"relation":{"kind":kind,"id":line}}]})
            self.assertFalse(r["bad"])
            self.assertTrue(any(c["type"]==kind and line in c["refs"] for c in r["draft"]["constraints"]))
        r=self.draw("circle",[(0,0),(5,0)])
        circle=next(i for i,e in r["draft"]["entities"].items() if e["type"]=="circle")
        r=bridge.call({"op":"sketch_draw","tool":"circle","points":[{"uv":[20,0]},{"uv":[25,0],"relation":{"kind":"equal","id":circle}}]})
        self.assertFalse(r["bad"])
        self.assertTrue(any(c["type"]=="equal" and circle in c["refs"] for c in r["draft"]["constraints"]))
        r=bridge.call({"op":"sketch_draw","tool":"line","points":[{"uv":[-10,5]},{"uv":[0,5],"ref":{"kind":"on","id":circle},"relation":{"kind":"tangent","id":circle}}]})
        self.assertFalse(r["bad"])
        self.assertTrue(any(c["type"]=="tangent" and circle in c["refs"] for c in r["draft"]["constraints"]))

    def test_model_snap_only_coplanar_and_helper_reuse(self):
        bridge.call({"op":"demo"})
        r=bridge.call({"op":"begin_sketch","plane":"Top"})
        self.assertEqual(len(r["model_edges"]),4)
        e=r["model_edges"][0]
        self.assertEqual(e["kind"],"line")
        mid=next(p["uv"] for p in e["points"] if "Середина" in p["label"])
        r=bridge.call({"op":"sketch_draw","tool":"point","points":[{"uv":mid,"ref":{"kind":"model_edge","id":e["id"]}}]})
        self.assertFalse(r["bad"])
        self.assertEqual(len(r["draft"]["entities"]),2)
        r=bridge.call({"op":"sketch_draw","tool":"point","points":[{"uv":mid,"ref":{"kind":"model_edge","id":e["id"]}}]})
        self.assertEqual(sum(bool(x.get("model_snap")) for x in r["draft"]["entities"].values()),1)
        self.assertEqual(len(r["regions"]),0)
        bridge.call({"op":"sketch_cancel"})
        r=bridge.call({"op":"begin_sketch","id":bridge.doc.features[0]["id"]})
        self.assertFalse(r["model_edges"]) # future extrusion is not a reference

    def test_entity_drag_preview_is_read_only_and_matches_commit(self):
        r=self.draw("line",[(10,10),(30,10)])
        eid=next(iter(r["draft"]["entities"]))
        before=bridge.draft["sketch"].to_dict()
        count=len(bridge.draft["undo"])
        req={"id":eid,"start":[20,10],"uv":[25,20]}
        preview=bridge.call({"op":"sketch_drag_preview",**req})
        self.assertEqual(bridge.draft["sketch"].to_dict(),before)
        self.assertEqual(len(bridge.draft["undo"]),count)
        self.assertAlmostEqual(preview["draft"]["points"][preview["draft"]["entities"][eid]["p1"]][0],15,places=6)
        committed=bridge.call({"op":"sketch_drag",**req})
        self.assertEqual(preview["draft"],committed["draft"])
        self.assertEqual(len(bridge.draft["undo"]),count+1)
        bridge.call({"op":"sketch_undo"})
        self.assertEqual(bridge.draft["sketch"].to_dict(),before)

    def test_dragging_three_point_rectangle_keeps_four_perpendicular_sides(self):
        for offset in (8, 24):
            with self.subTest(offset=offset):
                self.setUp()
                state = self.draw("rect3", [(-12, 4), (12, 4), (8, 14)])
                before = state["draft"]
                edges = list(before["entities"].values())
                corner = edges[0]["p2"]
                target = (12, 4 + offset)
                request = {"id": corner, "uv": target}
                preview = bridge.call({"op": "sketch_drag_preview", **request})
                self.assertEqual(bridge.draft["sketch"].to_dict(), before)
                points = preview["draft"]["points"]
                self.assertLess(math.dist(points[corner], target), 1e-6)
                lengths = [math.dist(points[edge["p1"]], points[edge["p2"]]) for edge in edges]
                self.assertGreater(min(lengths), 1)
                self.assertAlmostEqual(lengths[0], lengths[2], places=6)
                self.assertAlmostEqual(lengths[1], lengths[3], places=6)
                self.assertEqual(len(preview["regions"]), 1)
                self.assertAlmostEqual(preview["regions"][0]["area"], lengths[0] * lengths[1], places=5)

                committed = bridge.call({"op": "sketch_drag", **request})
                self.assertEqual(committed["draft"], preview["draft"])
                self.assertEqual(committed["draft"]["constraints"], before["constraints"])
                self.assertEqual(bridge.call({"op": "sketch_undo"})["draft"], before)
                self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"], committed["draft"])

    def test_dragging_rectangle_corner_to_fixed_corner_leaves_sketch_unchanged(self):
        state = self.draw("rect3", [(-12, 4), (12, 4), (8, 14)])
        edge = next(iter(state["draft"]["entities"].values()))
        fixed, corner = edge["p1"], edge["p2"]
        before = bridge.call({"op": "sketch_constraint", "kind": "fix", "refs": [fixed]})["draft"]
        request = {"id": corner, "uv": before["points"][fixed]}
        history = len(bridge.draft["undo"])
        self.assertEqual(bridge.call({"op": "sketch_drag_preview", **request})["draft"], before)
        self.assertEqual(bridge.call({"op": "sketch_drag", **request})["draft"], before)
        self.assertEqual(len(bridge.draft["undo"]), history)

    def test_point_drag_retains_offset_from_cursor(self):
        r=self.draw("point",[(10,10)])
        pid=next(p for p in r["draft"]["points"] if p!="origin")
        req={"id":pid,"start":[11,11],"uv":[21,31]}
        preview=bridge.call({"op":"sketch_drag_preview",**req})
        self.assertEqual(preview["draft"]["points"][pid],[20,30])
        self.assertEqual(r["draft"]["points"][pid],[10,10])
        committed=bridge.call({"op":"sketch_drag",**req})
        self.assertEqual(preview["draft"],committed["draft"])

    def test_solver_freedom_is_exposed_for_points_and_curves(self):
        r=self.draw("line",[(10,10),(30,13)])
        eid,e=next(iter(r["draft"]["entities"].items()))
        self.assertTrue({eid,e["p1"],e["p2"]}.issubset(r["free"]))
        r=self.geometric("fix",eid)
        self.assertEqual(r["dof"],0)
        self.assertFalse(r["free"])

    def test_circle_drag_radius_and_fixed_fallback(self):
        r=self.draw("circle",[(10,10),(15,10)])
        eid=next(iter(r["draft"]["entities"]))
        req={"id":eid,"start":[15,10],"uv":[18,10]}
        p=bridge.call({"op":"sketch_drag_preview",**req})
        self.assertAlmostEqual(p["draft"]["entities"][eid]["r"],8,places=6)
        bridge.call({"op":"sketch_drag",**req})
        self.geometric("fix",eid)
        p=bridge.call({"op":"sketch_drag_preview",**{**req,"uv":[30,10]}})
        self.assertAlmostEqual(p["draft"]["entities"][eid]["r"],8,places=6)

    def test_dimension_point_line_angle_and_position(self):
        r=self.draw("line",[(10,10),(30,10)])
        a=next(iter(r["draft"]["entities"]))
        b=next(i for i,e in self.draw("line",[(40,10),(50,20)])["draft"]["entities"].items() if i!=a)
        r=bridge.call({"op":"sketch_constraint","kind":"angle","refs":[a,b],"value":"60","pos":[35,30]})
        c=r["draft"]["constraints"][-1]
        self.assertEqual(c["value"],60)
        r=bridge.call({"op":"sketch_dimension_pos","id":c["id"],"uv":[33,22]})
        self.assertEqual(r["draft"]["constraints"][-1]["pos"],[33,22])
        point=next(i for i,e in self.draw("point",[(20,25)])["draft"]["entities"].items() if e["type"]=="point")
        r=bridge.call({"op":"sketch_constraint","kind":"distance","refs":[point,a],"value":"2*10"})
        c=r["draft"]["constraints"][-1]
        self.assertEqual(c["value"],20)
        self.assertEqual(c["refs"][1],a)
        self.assertFalse(r["bad"])

    def test_dimension_preview_and_redundancy_in_document_units(self):
        bridge.doc.units="in"
        r=self.draw("line",[(10,10),(30,10)])
        eid=next(iter(r["draft"]["entities"]))
        req={"refs":[eid],"pos":[20,30]}
        before=bridge.sketch_snapshot()
        count=len(bridge.draft["undo"])
        probe=bridge.call({"op":"sketch_dimension_probe","kind":"auto",**req})
        self.assertEqual((probe["type"],probe["value"],probe["pos"]),("distance",20,[20,30]))
        self.assertEqual(bridge.sketch_snapshot(),before)
        r=bridge.call({"op":"sketch_constraint","kind":"distance","value":"2",**req})
        self.assertAlmostEqual(r["draft"]["constraints"][-1]["value"],50.8)
        before=bridge.sketch_snapshot()
        with self.assertRaisesRegex(ValueError,"уже задан"):
            bridge.call({"op":"sketch_constraint","kind":"distance","value":"50.8 mm",**req})
        self.assertEqual(bridge.sketch_snapshot(),before)
        self.assertEqual(len(bridge.draft["undo"]),count+1)
        with self.assertRaises(ValueError):
            bridge.call({"op":"sketch_constraint","kind":"distance","value":"90 deg",**req})

    def test_trim_removes_a_whole_curved_entity(self):
        for tool,pts in [
            ("circle",[(10,10),(20,10)]),
            ("ellipse",[(10,10),(20,10),(10,16)]),
            ("spline",[(10,10),(15,13),(20,10)]),
        ]:
            with self.subTest(tool=tool):
                bridge.call({"op":"begin_sketch","plane":"Top"})
                r=self.draw(tool,pts)
                eid=next(eid for eid,e in r["draft"]["entities"].items() if not e.get("helper"))
                before=bridge.sketch_snapshot()
                r=bridge.call({"op":"sketch_modify","tool":"trim","id":eid,"uv":[20,10]})
                self.assertNotIn(eid,r["draft"]["entities"])
                bridge.call({"op":"sketch_undo"})
                self.assertEqual(bridge.sketch_snapshot(),before)

    def test_dimension_against_model_edge_is_one_transaction(self):
        bridge.call({"op":"sketch_cancel"})
        bridge.call({"op":"demo"})
        r=bridge.call({"op":"begin_sketch","plane":"Top"})
        edge=next(e for e in r["model_edges"] if e.get("kind")=="line" and e["a"][0]==e["b"][0]==0)
        r=self.draw("point",[(-8,15)])
        point=next(e["p"] for e in r["draft"]["entities"].values() if e["type"]=="point")
        req={"kind":"auto","refs":[point,{"kind":"model_edge","id":edge["id"]}],"pos":[-5,20]}
        before=bridge.sketch_snapshot()
        count=len(bridge.draft["undo"])
        probe=bridge.call({"op":"sketch_dimension_probe",**req})
        self.assertEqual(probe["type"],"distance")
        self.assertAlmostEqual(probe["value"],8)
        helper=probe["refs"][1]
        self.assertEqual(probe["geometry"]["entities"][helper]["model_snap"],edge["id"])
        self.assertEqual(bridge.sketch_snapshot(),before)
        r=bridge.call({"op":"sketch_constraint",**req,"value":"12"})
        self.assertEqual(r["draft"]["constraints"][-1]["refs"],[point,helper])
        self.assertAlmostEqual(r["draft"]["points"][point][0],-12)
        self.assertEqual(len(bridge.draft["undo"]),count+1)
        bridge.call({"op":"sketch_undo"})
        self.assertEqual(bridge.sketch_snapshot(),before)
        bridge.call({"op":"sketch_redo"})
        bridge.call({"op":"sketch_finish"})
        bridge.call({"op":"open","content":bridge.doc.to_json()})
        saved=bridge.doc.features[-1]["params"]["sketch"]
        self.assertAlmostEqual(saved["points"][point][0],-12)
        self.assertTrue(saved["entities"][helper]["construction"])

    def test_use_model_edges_as_a_fixed_closed_profile(self):
        bridge.call({"op": "demo"})
        bridge.call({"op": "begin_sketch", "plane": "Top"})
        part = next(iter(bridge.draft["model_parts"].values()))
        indices = []
        for index, edge in enumerate(bridge.K.edges(part.shape)):
            info = bridge.K.edge_info(edge)
            if "p0" in info and info["p0"][2] == info["p1"][2] == 10:
                indices.append(index)
        self.assertEqual(len(indices), 4)

        def use(index, construction=False):
            return bridge.call({"op": "sketch_use_edge", "ref": {"part": part.id, "index": index},
                                "construction": construction})

        draft = use(indices[0], construction=True)["draft"]
        self.assertTrue(next(iter(draft["entities"].values()))["construction"])
        bridge.call({"op": "sketch_undo"})
        for index in indices:
            result = use(index)
        self.assertEqual(result["dof"], 0)
        self.assertEqual(len(result["regions"]), 1)
        self.assertAlmostEqual(result["regions"][0]["area"], 1200)
        self.assertTrue(all(not e.get("helper") and not e["construction"]
                            for e in result["draft"]["entities"].values()))
        before = bridge.sketch_snapshot(), len(bridge.draft["undo"])
        with self.assertRaisesRegex(ValueError, "Выберите видимое ребро"):
            use(-1)
        self.assertEqual((bridge.sketch_snapshot(), len(bridge.draft["undo"])), before)
        self.assertFalse(bridge.call({"op": "sketch_undo"})["regions"])
        self.assertAlmostEqual(bridge.call({"op": "sketch_redo"})["regions"][0]["area"], 1200)
        bridge.call({"op": "sketch_finish"})
        saved = bridge.doc.to_json()
        bridge.call({"op": "open", "content": saved})
        feature = bridge.doc.features[-1]
        rebuilt = bridge.doc.state.sketches[feature["id"]]
        self.assertEqual(len(rebuilt.regions), 1)
        self.assertAlmostEqual(bridge.K.face_info(rebuilt.regions[0])["area"], 1200)

    def test_use_intersect_rebuilds_a_profile_on_a_tilted_plane(self):
        bridge.call({"op": "demo"})
        document = bridge.doc
        part = next(iter(document.state.parts.values()))
        axis = next(edge for edge in bridge.K.edges(part.shape)
                    if (info := bridge.K.edge_info(edge)).get("p0") == [0, 0, 0]
                    and info.get("p1") == [40, 0, 0])
        plane = document.make_feature("plane")
        plane["params"].update(type="line_angle", angle=10,
                               refs=[{"k": "edge", "ref": bridge.F.make_ref(part.id, axis, "edge", part.shape)},
                                     {"k": "plane", "ref": {"kind": "std", "name": "Top"}}])
        document.add_feature(plane)
        feature = document.make_feature("sketch")
        feature["params"]["plane"] = {"kind": "plane", "fid": plane["id"]}
        document.add_feature(feature)
        view = bridge.call({"op": "begin_sketch", "id": feature["id"]})
        self.assertAlmostEqual(abs(view["frame"]["n"][1]), math.sin(math.radians(10)))

        def intersect(index):
            return bridge.call({"op": "sketch_use_intersect", "ref": {"part": part.id, "index": index}})

        faces = [(i, bridge.K.face_info(face)["c"][2]) for i, face in enumerate(bridge.K.faces(part.shape))]
        for index, height in faces:
            if math.isclose(height, 5):
                view = intersect(index)
        entities = view["draft"]["entities"]
        self.assertEqual(len(entities), 4)
        self.assertTrue(all(entity["type"] == "line" and entity["construction"] for entity in entities.values()))
        self.assertEqual(view["dof"], 0)
        self.assertFalse(view["regions"])
        before = bridge.sketch_snapshot(), len(bridge.draft["undo"])
        top = next(index for index, height in faces if math.isclose(height, 10))
        with self.assertRaisesRegex(ValueError, "не пересекает плоскость"):
            intersect(top)
        self.assertEqual((bridge.sketch_snapshot(), len(bridge.draft["undo"])), before)
        view = bridge.call({"op": "sketch_undo"})
        self.assertEqual(len(view["draft"]["entities"]), 3)
        self.assertEqual(bridge.call({"op": "sketch_redo"})["draft"]["entities"], entities)
        view = bridge.call({"op": "sketch_construction", "ids": list(entities)})
        expected_area = 1200 / math.cos(math.radians(10))
        self.assertEqual(len(view["regions"]), 1)
        self.assertAlmostEqual(view["regions"][0]["area"], expected_area, places=4)
        bridge.call({"op": "sketch_finish"})
        bridge.call({"op": "open", "content": document.to_json()})
        reopened = bridge.doc.state.sketches[feature["id"]]
        self.assertAlmostEqual(bridge.K.face_info(reopened.regions[0])["area"], expected_area, places=4)

    def test_projected_model_dimension_references(self):
        bridge.call({"op":"sketch_cancel"})
        bridge.call({"op":"demo"})
        context=bridge.call({"op":"begin_sketch","plane":"Top"})
        part=next(iter(bridge.draft["model_parts"].values()))

        def find(shape, predicate):
            return next(i for i,edge in enumerate(bridge.K.edges(shape))
                        if predicate(bridge.K.edge_info(edge)))

        def pick(part_id, index, uv):
            return bridge.call({"op":"sketch_dimension_ref","ref":{
                "kind":"projected_model_edge","part":part_id,"index":index,
                "uv":uv,"pixels":[8,0,0,-8]}})

        upper=find(part.shape, lambda info: "p0" in info and
                   all(point[0]==40 and point[2]==10 for point in (info["p0"],info["p1"])))
        self.assertNotIn(f"{part.id}:{upper}", [e["id"] for e in context["model_edges"]])
        r=pick(part.id,upper,[40,0])
        self.assertEqual(r["draft"]["points"][r["dimension_ref"]],[40,0])
        self.assertEqual([c["type"] for c in r["draft"]["constraints"]],["fix","fix"])
        r=pick(part.id,upper,[40,15])
        eid=r["dimension_ref"]
        self.assertEqual(r["draft"]["entities"][eid]["type"],"line")
        self.assertEqual(len(bridge.draft["undo"]),1)
        bridge.call({"op":"sketch_undo"})
        vertical=find(part.shape, lambda info: "p0" in info and info["p0"][:2]==[40,0]
                      and info["p1"][:2]==[40,0])
        r=pick(part.id,vertical,[40,0])
        self.assertEqual(r["draft"]["points"][r["dimension_ref"]],[40,0])
        self.assertFalse(r["draft"]["entities"])

        for axis, expected in (((0,0,1),"circle"),((0,1,0),"line"),((0,1,1),None)):
            with self.subTest(axis=axis):
                shape=bridge.K.cylinder((5,7,10),axis,4,8)
                bridge.draft["model_parts"]["test-cylinder"]=bridge.F.Part("test-cylinder","Cylinder",shape)
                index=find(shape, lambda info: "r" in info and math.dist(info["center"],(5,7,10))<1e-6)
                before=bridge.sketch_snapshot(),len(bridge.draft["undo"])
                if expected is None:
                    with self.assertRaisesRegex(ValueError, "Проекция ребра"):
                        pick("test-cylinder",index,[5,7])
                    self.assertEqual((bridge.sketch_snapshot(),len(bridge.draft["undo"])),before)
                    continue
                r=pick("test-cylinder",index,[5,7])
                entity=r["draft"]["entities"][r["dimension_ref"]]
                self.assertEqual(entity["type"],expected)
                if expected=="circle":
                    self.assertEqual(r["draft"]["points"][entity["c"]],[5,7])
                    self.assertEqual(entity["r"],4)
                else:
                    a,b=(r["draft"]["points"][entity[p]] for p in ("p1","p2"))
                    self.assertAlmostEqual(math.dist(a,b),8,delta=.1)
                bridge.call({"op":"sketch_undo"})
                self.assertEqual((bridge.sketch_snapshot(),len(bridge.draft["undo"])),before)

        plane=bridge.K.std_plane("Top").offset(10)
        arc,=bridge.K.make_sketch_edges(plane,[{
            "type":"arc","p1":[9,7],"pm":[5,11],"p2":[1,7]}])
        bridge.draft["model_parts"]["test-arc"]=bridge.F.Part("test-arc","Arc",arc)
        r=pick("test-arc",0,[5,11])
        eid=r["dimension_ref"]
        self.assertEqual(r["draft"]["entities"][eid]["type"],"arc")
        sketch=bridge.draft["sketch"]
        start,end=sketch.arc_angles(eid)
        self.assertAlmostEqual(end-start,math.pi)
        self.assertAlmostEqual(sketch.radius(eid),4)

    def test_variable_driven_dimension_rebuild_and_invalid_expression(self):
        bridge.call({"op":"new"})
        bridge.call({"op":"variable","name":"width","expr":"20"})
        vid=bridge.doc.features[0]["id"]
        bridge.call({"op":"begin_sketch","plane":"Top"})
        r=self.draw("line",[(10,10),(25,10)])
        eid=next(iter(r["draft"]["entities"]))
        r=bridge.call({"op":"sketch_constraint","kind":"distance","refs":[eid],"value":"#width + 5 mm"})
        c=r["draft"]["constraints"][-1]
        self.assertEqual(c["value"],25)
        self.assertEqual(c["expr"],"#width + 5 mm")
        before=bridge.draft["sketch"].to_dict()
        with self.assertRaises(ValueError):
            bridge.call({"op":"sketch_dimension","id":c["id"],"value":"#missing"})
        self.assertEqual(bridge.draft["sketch"].to_dict(),before)
        bridge.call({"op":"sketch_finish"})
        fid=bridge.doc.features[1]["id"]
        bridge.call({"op":"variable","id":vid,"name":"width","expr":"30"})
        sk=bridge.doc.state.sketches[fid].sketch
        e=sk.entities[eid]
        self.assertAlmostEqual(math.dist(sk.P(e["p1"]),sk.P(e["p2"])),35,places=6)

    def test_inline_variable_is_atomic_with_dimension_and_document(self):
        r=self.draw("line",[(10,10),(30,10)])
        eid=next(iter(r["draft"]["entities"]))
        before=bridge.draft["sketch"].to_dict()
        req={"op":"sketch_offer_dimension","kind":"distance","refs":[eid],"value":"#width + 5 mm",
             "new_variable":{"name":"width","expr":"20"}}
        r=bridge.call(req)
        self.assertEqual(r["variables"]["width"],20)
        self.assertEqual(r["variable_kinds"]["width"],"length")
        self.assertEqual(r["draft"]["constraints"][-1]["value"],25)
        self.assertFalse(bridge.doc.features)
        r=bridge.call({"op":"sketch_undo"})
        self.assertEqual(r["draft"],before)
        self.assertNotIn("width",r["variables"])
        self.assertFalse(r["pending_variables"])
        r=bridge.call({"op":"sketch_redo"})
        self.assertEqual(r["variables"]["width"],20)
        self.assertEqual(len(r["pending_variables"]),1)
        bridge.call({"op":"sketch_finish"})
        v,f=bridge.doc.features
        self.assertEqual(v["type"],"measure_value")
        self.assertEqual(v["params"]["mtype"],"fixed_length")
        self.assertEqual(f["params"]["sketch"]["constraints"][-1]["expr"],"#width + 5 mm")
        self.assertEqual(len(bridge.doc._undo),1)
        bridge.call({"op":"undo"})
        self.assertFalse(bridge.doc.features)
        bridge.call({"op":"redo"})
        bridge.call({"op":"variable","id":v["id"],"name":"width","expr":"30"})
        r=bridge.call({"op":"begin_sketch","id":f["id"]})
        self.assertEqual(r["draft"]["constraints"][-1]["value"],35)

    def test_inline_variable_rejects_invalid_and_cancel_discards(self):
        r=self.draw("line",[(10,10),(30,10)])
        eid=next(iter(r["draft"]["entities"]))
        before=bridge.sketch_snapshot()
        req={"op":"sketch_offer_dimension","kind":"distance","refs":[eid],"value":"#width"}
        for new in ({"name":"wrong","expr":"20"},{"name":"width","expr":"invalid"},{"name":"width","expr":"-1"},{"name":"width","expr":"30 deg"}):
            with self.subTest(new=new):
                with self.assertRaises((ValueError,bridge.K.KernelError)):
                    bridge.call({**req,"new_variable":new})
                self.assertEqual(bridge.sketch_snapshot(),before)
                self.assertEqual(len(bridge.draft["undo"]),1)
        r=bridge.call({**req,"new_variable":{"name":"width","expr":"20"}})
        self.assertEqual(r["variables"]["width"],20)
        bridge.call({"op":"sketch_cancel"})
        self.assertFalse(bridge.doc.features)
        self.assertFalse(bridge.doc._undo)

    def test_inline_angle_variable_insert_before_existing_sketch(self):
        r=self.draw("line",[(10,10),(30,10)])
        a=next(iter(r["draft"]["entities"]))
        b=next(i for i in self.draw("line",[(40,10),(50,20)])["draft"]["entities"] if i!=a)
        r=bridge.call({"op":"sketch_constraint","kind":"angle","refs":[a,b],"value":45})
        cid=r["draft"]["constraints"][-1]["id"]
        bridge.call({"op":"sketch_finish"})
        fid=bridge.doc.features[0]["id"]
        bridge.call({"op":"variable","name":"later","expr":"8"})
        later=bridge.doc.features[-1]["id"]
        r=bridge.call({"op":"begin_sketch","id":fid})
        self.assertNotIn("later",r["variables"])
        r=bridge.call({"op":"sketch_dimension","id":cid,"value":"#turn","new_variable":{"name":"turn","expr":"60 deg"}})
        self.assertEqual(r["variables"]["turn"],60)
        self.assertEqual(r["variable_kinds"]["turn"],"angle")
        bridge.call({"op":"sketch_finish"})
        self.assertEqual(bridge.doc.features[0]["params"]["mtype"],"fixed_angle")
        self.assertEqual([f["id"] for f in bridge.doc.features[1:]],[fid,later])
        bridge.call({"op":"undo"})
        self.assertEqual([f["id"] for f in bridge.doc.features],[fid,later])
        bridge.call({"op":"redo"})
        self.assertEqual(bridge.doc.state.vars["turn"],60)

    def test_bad_inputs_roll_back(self):
        for tool, points, args in [
            ("ellipse", [(0, 0), (10, 0), (5, 0)], {}),
            ("polygon", [(0, 0), (10, 0)], {"sides": 2}),
            ("spline", [(0, 0), (0, 0)], {}),
        ]:
            with self.subTest(tool=tool):
                with self.assertRaises(ValueError):
                    self.draw(tool, points, **args)
                self.assertFalse(bridge.draft["sketch"].entities)
                self.assertFalse(bridge.draft["undo"])


if __name__ == "__main__":
    unittest.main()
