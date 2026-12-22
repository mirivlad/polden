"""Capture the real FreeShape window after comparable GUI actions."""
import argparse
import json
import math
from pathlib import Path
import shutil
import subprocess

from PySide6.QtCore import QPoint, Qt, QTimer
from PySide6.QtGui import QContextMenuEvent, QFont, QSurfaceFormat
from PySide6.QtTest import QTest
from PySide6.QtWidgets import (QApplication, QCheckBox, QDialogButtonBox, QDoubleSpinBox, QFontComboBox, QLabel, QLineEdit,
                               QMenu, QMessageBox, QPushButton, QToolButton)

from freeshape.__main__ import _snapshot
from freeshape import kernel as K
from freeshape.i18n import initialize, tr
from freeshape.ui.mainwindow import MainWindow, ROLE_ID


def run(output, reload_web=False, edit_only=False, history_only=False, solids_only=False, dimensions_only=False,
        projects_only=False, toolbar_only=False, navigation_only=False, folders_only=False, reorder_only=False,
        blend_faces_only=False, face_repair_only=False, drawing_only=False):
    fmt = QSurfaceFormat()
    fmt.setSamples(4)
    fmt.setDepthBufferSize(24)
    QSurfaceFormat.setDefaultFormat(fmt)
    app = QApplication([])
    app.setApplicationName("FreeShape")
    initialize(app)
    window = MainWindow()
    window.resize(1400, 900)
    window.show()
    QTest.qWaitForWindowExposed(window)
    view = window.viewport
    actions = []

    def capture(stage):
        QTest.qWait(220)
        path = output / f"{stage}-qt.png"
        _snapshot(window, str(path))
        assert path.is_file(), stage
        actions.append(stage)

    def toolbar(name):
        return next(b for b in window.findChildren(QToolButton)
                    if b.isVisible() and b.property("icon_name") == name)

    def new_document():
        button = next(b for b in window.findChildren(QToolButton, "menuButton")
                      if b.isVisible() and b.text().startswith("☰"))
        menu = button.menu()
        action = next(a for a in menu.actions() if a.shortcut().toString() == "Ctrl+N")
        QTimer.singleShot(100, lambda: QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center()))
        button.showMenu()
        QTest.qWait(150)
        assert not window.doc.features

    def choose_feature(name, edit=False):
        tree = window.left.features
        for index in range(tree.count()):
            item = tree.item(index)
            if item.data(ROLE_ID) == name:
                tree.scrollToItem(item)
                point = tree.visualItemRect(item).center()
                QTest.mouseClick(tree.viewport(), Qt.LeftButton, pos=point)
                if edit:
                    QTest.mouseDClick(tree.viewport(), Qt.LeftButton, pos=point)
                    QTest.qWait(200)
                return
        raise AssertionError(f"Tree row {name} not found")

    def dialog_action(kind):
        assert window.dialog is not None
        button = window.dialog.findChild(QToolButton, kind + "Button")
        assert button is not None and button.isEnabled()
        QTest.mouseClick(button, Qt.LeftButton)
        QTest.qWait(400)

    def type_value(editor, value):
        QTest.mouseClick(editor, Qt.LeftButton)
        QTest.keyClick(editor, Qt.Key_A, Qt.ControlModifier)
        QTest.keyClicks(editor, str(value))

    def volume():
        return sum(K.volume(part.shape) for part in window.doc.state.parts.values())

    def sketch_setup(plane="Top"):
        choose_feature(plane)
        button = toolbar("sketch")
        window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
        QTest.mouseClick(button, Qt.LeftButton)
        QTest.qWait(550)
        assert window.sketcher is not None
        view.cam.scale = 1 / 7.5
        view.update()

    def pixel(uv):
        return QPoint(*(round(v) for v in window.sketcher.scr(view, uv)))

    def click_at(uv):
        point = pixel(uv)
        QTest.mouseMove(view, point)
        QTest.mouseClick(view, Qt.LeftButton, pos=point)

    def activate_tool(name):
        button = window._sketch_buttons[name]
        menu = button.menu()
        if menu is not None and button.property("current") != name:
            action = next(a for a, key in window._menu_actions if key == name and a in menu.actions())
            QTimer.singleShot(100, lambda: QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center()))
            button.showMenu()
        else:
            QTest.mouseClick(button, Qt.LeftButton)
        assert window.sketcher.tool == name, (name, window.sketcher.tool)

    def toolbar_cases():
        def visible_buttons():
            layout = window.tool_stack.currentWidget().inner.layout()
            return [layout.itemAt(i).widget() for i in range(layout.count())
                    if isinstance(layout.itemAt(i).widget(), QToolButton)]

        supported = {"undo", "redo", "sketch", "extrude", "revolve", "fillet", "chamfer", "variable"}
        model = [b.property("icon_name") for b in visible_buttons() if b.property("icon_name") in supported]
        capture("A-model-toolbar")
        sketch_setup()
        names = dict(window._menu_actions)
        tools, groups = [], {}
        for button in visible_buttons():
            icon = button.property("icon_name")
            if not icon and button.text().strip().startswith("✓"):
                tools.append("finish")
            if not icon or icon in ("use", "insert_dxf"):
                continue
            icon = "select" if icon == "__arrow" else icon
            tools.append(icon)
            if button.menu():
                groups[icon] = [names[action] for action in button.menu().actions() if names[action] != "sweep"]
        capture("A-sketch-toolbar")
        for alternate in ("line_mid", "center_rect", "polygon_out", "ellipse", "arc_tan", "spline_cp",
                          "sk_chamfer", "slot", "sk_copy", "sk_cpattern", "sk_extend"):
            activate_tool(alternate)
            remembered = window._sketch_buttons[alternate]
            assert remembered.property("icon_name") == alternate
            activate_tool("select")
            QTest.mouseClick(remembered, Qt.LeftButton)
            assert window.sketcher.tool == alternate
        capture("A-sketch-toolbar-variant")
        for kind in ("extrude", "revolve"):
            activate_tool("rect")
            click_at((10, 3))
            click_at((20, 13))
            for size in (10, 10):
                editor = window.sketcher._editor
                type_value(editor, size)
                QTest.keyClick(editor, Qt.Key_Return)
            transition = next(b for b in visible_buttons() if b.property("icon_name") == "extrude")
            window.tool_stack.currentWidget().area.ensureWidgetVisible(transition)
            if kind == "extrude":
                QTest.mouseClick(transition, Qt.LeftButton)
            else:
                menu = transition.menu()
                action = next(a for a in menu.actions() if names[a] == kind)
                QTimer.singleShot(100, lambda: QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center()))
                transition.showMenu()
            assert window.mode == "dialog" and window.dialog.ftype == kind
            assert len(window.dialog.feature["params"]["regions"]) == 1
            capture(f"E-toolbar-{kind}")
            dialog_action("cancel")
            new_document()
            if kind == "extrude":
                sketch_setup()
        sketch_setup()
        finish_button = next(b for b in visible_buttons() if b.text().strip().startswith("✓"))
        window.tool_stack.currentWidget().area.ensureWidgetVisible(finish_button)
        QTest.mouseClick(finish_button, Qt.LeftButton)
        assert window.mode == "idle" and not window.doc.features
        return {"model": model, "sketch": tools, "groups": groups}

    def accept_cad_text(case, prefix):
        dialog = app.activeModalWidget()
        assert dialog is not None
        try:
            buttons = dialog.findChild(QDialogButtonBox)
            editor = dialog.findChild(QLineEdit)
            dialog.findChild(QFontComboBox).setCurrentFont(QFont(case["font"]))
            app.clipboard().setText(case["text"])
            QTest.mouseClick(editor, Qt.LeftButton)
            QTest.keyClick(editor, Qt.Key_A, Qt.ControlModifier)
            QTest.keyClick(editor, Qt.Key_V, Qt.ControlModifier)
            if expression := case.get("textExpression"):
                dialog.findChildren(QCheckBox)[0].setChecked(True)
                editor.setText("#missing")
                assert any("missing" in label.text() for label in dialog.findChildren(QLabel))
                editor.setText(expression)
                assert any(label.text() == f"Shows: {case['text']}" for label in dialog.findChildren(QLabel))
            if style := case.get("textStyle"):
                size, angle = dialog.findChildren(QDoubleSpinBox)
                size.setValue(style["size"])
                angle.setValue(style["angle"])
                _, bold, italic = dialog.findChildren(QCheckBox)
                for checkbox, key in ((bold, "bold"), (italic, "italic")):
                    if checkbox.isChecked() != style[key]:
                        QTest.mouseClick(checkbox, Qt.LeftButton)
            stage = f"{prefix}-parameters"
            assert dialog.grab().save(str(output / f"{stage}-qt.png"))
            actions.append(stage)
            if style:
                editor.setFocus()
                QTest.keyClick(editor, Qt.Key_Return)
            else:
                QTest.mouseClick(buttons.button(QDialogButtonBox.Ok), Qt.LeftButton)
        finally:
            if dialog.isVisible():
                dialog.reject()

    def drawing_cases():
        results = {}
        for case in json.loads(Path(__file__).with_name("drawing.json").read_text(encoding="utf-8")):
            if case.get("webOnly"):
                continue
            if edit_only and case.get("stage") != "D":
                continue
            name = case["tool"]
            case_id = case.get("id", name)
            prefix = f"{case.get('stage', 'B')}-{case_id}"
            sketch_setup()
            setup = case.get("setup", [])
            if "line" in case:
                setup = [{"tool": "line", "points": case["line"]}]
            for shape in setup:
                activate_tool(shape.get("qtTool", shape["tool"]))
                construction = shape.get("construction", False)
                if construction:
                    QTest.mouseClick(toolbar("construction"), Qt.LeftButton)
                for point in shape["points"]:
                    click_at(point)
                if shape.get("enter"):
                    QTest.keyClick(view, Qt.Key_Return)
                if window.sketcher._editor:
                    QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
                if construction:
                    QTest.mouseClick(toolbar("construction"), Qt.LeftButton)
            if case.get("select"):
                activate_tool("select")
                for point in case["select"]:
                    click_at(point)
            if case.get("tiltedSplineFinish"):
                tilt_sketch_horizontally()
            activate_tool(case.get("qtTool", name))
            capture(f"{prefix}-ready")
            if invalid := case.get("invalidEllipseArc"):
                before = window.sketcher.sk.to_dict()
                undo_count = len(window.sketcher.undo_stack)
                for point in invalid:
                    click_at(point)
                assert window.sketcher.sk.to_dict() == before, case_id
                assert not window.sketcher.temp and window.sketcher._editor is None, case_id
                assert len(window.sketcher.undo_stack) == undo_count, case_id
                capture(f"{prefix}-reject-coincident-rays")
            if invalid := case.get("invalidTangent"):
                interior, start, straight = invalid
                before = window.sketcher.sk.to_dict()
                undo_count = len(window.sketcher.undo_stack)
                click_at(interior)
                assert window.sketcher._flashing and not window.sketcher.temp, case_id
                capture(f"{prefix}-reject-interior")
                click_at(start)
                assert window.sketcher.temp and not window.sketcher._flashing, case_id
                click_at(straight)
                assert window.sketcher._flashing and not window.sketcher.temp, case_id
                capture(f"{prefix}-reject-straight-end")
                assert window.sketcher._editor is None, case_id
                assert window.sketcher.sk.to_dict() == before, case_id
                assert len(window.sketcher.undo_stack) == undo_count, case_id
            if invalid := case.get("invalidConic"):
                before = window.sketcher.sk.to_dict()
                for point in invalid:
                    click_at(point)
                capture(f"{prefix}-reject-coincident-ends")
                assert window.sketcher._editor is None, case_id
                assert window.sketcher.sk.to_dict() == before, case_id
            selection = []
            for step, (point, expected) in enumerate(case.get("selection", []), 1):
                click_at(point)
                capture(f"{prefix}-selection-{step}")
                selection.append(len(window.sketcher.selection))
                assert selection[-1] == expected, (name, step, selection)
            box_counts = []
            for i, box in enumerate(case.get("boxes", []), 1):
                start, end = map(pixel, box["points"])
                press = Qt.ShiftModifier if box.get("shiftStart") else Qt.NoModifier
                release = Qt.ShiftModifier if box.get("shiftEnd") else Qt.NoModifier
                QTest.mousePress(view, Qt.LeftButton, press, pos=start)
                QTest.mouseMove(view, end)
                capture(f"{prefix}-preview-{i}")
                QTest.mouseRelease(view, Qt.LeftButton, release, pos=end)
                capture(f"{prefix}-selected-{i}")
                box_counts.append(len(window.sketcher.selection))
                assert box_counts[-1] == box["selected"], (name, i, box_counts)
            if case.get("drag"):
                start, end = map(pixel, case["drag"])
                QTest.mousePress(view, Qt.LeftButton, pos=start)
                QTest.mouseMove(view, end)
                capture(f"{prefix}-drag-preview")
                QTest.mouseRelease(view, Qt.LeftButton, pos=end)
                assert len(window.sketcher.selection) == selection[-1]
            if case.get("drawDrag"):
                if case.get("drawStart"):
                    click_at(case["drawStart"])
                start, end = map(pixel, case["points"])
                QTest.mousePress(view, Qt.LeftButton, pos=start)
                QTest.mouseMove(view, end)
                capture(f"{prefix}-draw-preview")
                QTest.mouseRelease(view, Qt.LeftButton, pos=end)
                assert window.sketcher._editor is not None, name
            else:
                for step, point in enumerate(case["points"], 1):
                    if step == len(case["points"]):
                        for waypoint in case.get("movesBeforeLast", []):
                            QTest.mouseMove(view, pixel(waypoint))
                            QTest.qWait(35)
                    QTest.mouseMove(view, pixel(point))
                    capture(f"{prefix}-{step:02}-move")
                    if "text" in case:
                        QTimer.singleShot(200, lambda: accept_cad_text(case, prefix))
                    if case.get("tiltedSplineFinish"):
                        QTest.mouseClick(view, Qt.LeftButton, Qt.ShiftModifier, pixel(point))
                    else:
                        click_at(point)
                    if case.get("invalidTangent") and step == 1:
                        assert window.sketcher.temp and not window.sketcher._flashing, case_id
                    capture(f"{prefix}-{step:02}-click")
            if finish := case.get("tiltedSplineFinish"):
                index, offset = finish
                position = pixel(case["points"][index]) + QPoint(offset, 0)
                QTest.mouseMove(view, position)
                capture(f"{prefix}-finish-move")
                QTest.mouseClick(view, Qt.LeftButton, Qt.ShiftModifier, position)
            if "qtParameter" in case:
                editor = window.sketcher._editor
                assert editor is not None, name
                capture(f"{prefix}-parameters")
                type_value(editor, case["qtParameter"])
                QTest.keyClick(editor, Qt.Key_Return)
            for key, value in case.get("parameters", []):
                editor = window.sketcher._editor
                assert editor is not None, (name, key)
                capture(f"{prefix}-parameter-{key}")
                type_value(editor, value)
                capture(f"{prefix}-preview-{key}")
                QTest.keyClick(editor, Qt.Key_Return)
            if case.get("enter"):
                QTest.keyClick(view, Qt.Key_Return)
            if case.get("escape"):
                QTest.keyClick(view, Qt.Key_Escape)
            if case.get("rect3Offers"):
                for step in (1, 2):
                    editor = window.sketcher._editor
                    assert editor is not None, (case_id, step)
                    capture(f"{prefix}-offer-{step}")
                    QTest.keyClick(editor, Qt.Key_Return)
                dimensions = [c for c in window.sketcher.sk.constraints if c["type"] == "distance"]
                assert len(dimensions) == 2, (case_id, dimensions)
            if window.sketcher._editor:
                capture(f"{prefix}-offer")
                QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
            if control := case.get("editPoint"):
                activate_tool("select")
                index = control["index"]
                source, target = case["points"][index], control["target"]
                def control_point():
                    sketch = window.sketcher.sk
                    info = next(e for e in sketch.entities.values() if e["type"] == "spline")
                    return sketch.points[info["pts"][index]]

                start, end = pixel(source), pixel(target)
                QTest.mousePress(view, Qt.LeftButton, pos=start)
                QTest.mouseMove(view, end)
                capture(f"{prefix}-control-preview")
                QTest.mouseRelease(view, Qt.LeftButton, pos=end)
                assert math.dist(control_point(), target) < .3
                QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
                assert math.dist(control_point(), source) < .3
                QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
                assert math.dist(control_point(), target) < .3
            if edit := case.get("textEdit"):
                activate_tool("select")
                point = pixel(edit["point"])
                QTest.mouseMove(view, point)
                QTimer.singleShot(200, lambda: accept_cad_text({**case, **edit}, f"{prefix}-edit"))
                QTest.mouseDClick(view, Qt.LeftButton, pos=point)
                def get_text():
                    return next(e for e in window.sketcher.sk.entities.values() if e["type"] == "text")["text"]

                assert get_text() == edit["text"]
                QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
                assert get_text() == case["text"]
                QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
                assert get_text() == edit["text"]
            capture(f"{prefix}-result")
            sketch = window.sketcher.sk
            types = [e["type"] for e in sketch.entities.values()]
            assert case["type"] in types, (name, types)
            if "count" in case:
                assert types.count(case["type"]) == case["count"], (name, types)
            if "text" in case:
                expected = case.get("textEdit", case)
                entity = next(e for e in sketch.entities.values() if e.get("text") == expected["text"])
                if style := expected.get("textStyle"):
                    assert all(entity[k] == value for k, value in style.items()), entity
                if edit:
                    results[case_id] = {"text_settings": {k: entity[k] for k in ("text", "size", "angle", "bold", "italic")}}
            if "closed" in case:
                assert any(e["type"] == "spline" and e["closed"] == case["closed"] for e in sketch.entities.values())
            if case.get("poles"):
                assert any(e["type"] == "spline" and e.get("poles") for e in sketch.entities.values())
            if case.get("alignedExisting"):
                points = [e["p"] for e in sketch.entities.values() if e["type"] == "point"]
                edge = next(e for e in sketch.entities.values() if e["type"] == "line")
                assert len(points) == 2 and edge["p2"] == points[1], case_id
                if name == "rect3":
                    assert edge["p1"] == points[0], case_id
                else:
                    assert any(c["type"] == "midpoint" and c["refs"][0] == points[0] for c in sketch.constraints), case_id
                assert not any(c["type"] in ("horizontal", "vertical") for c in sketch.constraints), case_id
            if axis := case.get("inferredAxis"):
                eid = next(i for i, e in sketch.entities.items() if e["type"] == "line")
                axes = [c for c in sketch.constraints if c["type"] in ("horizontal", "vertical")]
                assert [(c["type"], c["refs"]) for c in axes] == [(axis, [eid])], case_id
            if case.get("tiltedSplineFinish"):
                spline = next(e for e in sketch.entities.values() if e["type"] == "spline")
                assert len(spline["pts"]) == len(case["points"]), (case_id, spline)
            if shared := case.get("sharedSplinePoint"):
                spline = next(e for e in sketch.entities.values() if e["type"] == "spline")
                point = next(e for e in sketch.entities.values() if e["type"] == "point")
                assert len(spline["pts"]) == len(case["points"]), (case_id, spline)
                assert all(math.dist(sketch.points[pid], expected) < .3
                           for pid, expected in zip(spline["pts"], case["points"])), case_id
                assert all(spline["pts"][index] == point["p"] for index in shared), (case_id, spline, point)
            if source_type := case.get("tangentSource"):
                source = next(e for e in sketch.entities.values() if e["type"] == source_type)
                arc = next(e for e in sketch.entities.values() if e["type"] == "arc")
                ends = (source["pts"][0], source["pts"][-1]) if source_type == "spline" else (source["p1"], source["p2"])
                assert set(ends).intersection((arc["p1"], arc["p2"])), (case_id, arc, source)
            if "arcSweep" in case:
                aid = next(eid for eid, entity in sketch.entities.items() if entity["type"] == "arc")
                start, end = sketch.arc_angles(aid)
                assert abs(math.degrees(end - start) - case["arcSweep"]) < 2, (case_id, start, end)
                if case.get("sharedEnd"):
                    point = next(e for e in sketch.entities.values() if e["type"] == "point")
                    arc = sketch.entities[aid]
                    assert point["p"] in (arc["p1"], arc["p2"]), (case_id, arc, point)
                    if case["arcSweep"] == 360:
                        assert arc["p1"] == arc["p2"], (case_id, arc)
            results.setdefault(case_id, {}).update(types=types, constraints=[c["type"] for c in sketch.constraints])
            if case.get("stage") == "D" or any(key in case for key in ("poles", "sharedSplinePoint", "drawDrag", "arcSweep", "alignedExisting")) or name in ("arc_tan", "rect3", "ellipse_arc"):
                results[case_id]["sketch"] = sketch.to_dict()
            if case.get("selection"):
                results[case_id]["selection"] = selection
            if box_counts:
                results[case_id]["box_counts"] = box_counts
            dialog_action("cancel")
        return results

    def projects():
        results = {}
        for name in ("bracket", "hinge_parts"):
            source = Path.cwd() / "examples" / f"{name}.fshape"
            copy = output / f"{name}-qt.fshape"
            shutil.copyfile(source, copy)
            window.open_any(str(copy))
            assert not window.doc.errors
            before = volume()
            capture(f"G-{name}-opened")
            operations = (("F3", "fillet", None), ("F8", "chamfer", None), ("F2", "extrude", 42)) \
                if name == "bracket" else (("F6", "extrude", 25),)
            for feature, tool, depth in operations:
                choose_feature(feature, edit=True)
                assert window.dialog is not None and window.dialog.ftype == tool
                QTest.qWait(650)
                capture(f"G-{name}-{tool}-edit")
                if depth is not None:
                    type_value(window.dialog.widgets["depth"], depth)
                    QTest.qWait(450)
                    dialog_action("ok")
                    assert window.doc.feature(feature)["params"]["depth"] == depth
                else:
                    dialog_action("cancel")
            assert not window.doc.errors
            window.save()
            after = volume()
            capture(f"G-{name}-saved")
            results[name] = {"before_mm3": before, "after_mm3": after, "parts": len(window.doc.state.parts)}
        return results

    def tree_command(fid, action, stage, accept=None):
        tree = window.left.features
        item = next(tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == fid)
        tree.scrollToItem(item)
        point = tree.visualItemRect(item).center()
        if not item.isSelected():
            QTest.mouseClick(tree.viewport(), Qt.LeftButton, pos=point)
        position = tree.viewport().mapToGlobal(point)
        errors = []

        def choose():
            menu = app.activePopupWidget()
            try:
                assert isinstance(menu, QMenu)
                QTest.qWait(120)
                frame = window.frameGeometry()
                shot = menu.screen().grabWindow(0, frame.x(), frame.y(), frame.width(), frame.height())
                assert shot.save(str(output / f"F-{stage}-menu-qt.png"))
                actions.append(f"F-{stage}-menu")
                entry = next(a for a in menu.actions() if a.text().replace("&", "") in action)
                if accept is not None:
                    QTimer.singleShot(150, respond)
                QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(entry).center())
            except Exception as exc:
                errors.append(exc)
                if menu is not None:
                    menu.close()

        def respond():
            dialog = app.activeModalWidget()
            try:
                assert dialog is not None
                accept(dialog)
            except Exception as exc:
                errors.append(exc)
                if dialog is not None:
                    dialog.reject()

        QTimer.singleShot(200, choose)
        event = QContextMenuEvent(QContextMenuEvent.Mouse, point, position)
        QApplication.sendEvent(tree.viewport(), event)
        assert not errors, errors
        QTest.qWait(250)

    def history():
        window.open_any(str(Path.cwd() / "examples" / "bracket.fshape"))
        assert not window.doc.errors
        results = {}

        def record(stage):
            capture(f"F-{stage}")
            results[stage] = {"volume_mm3": volume(), "errors": sorted(window.doc.errors),
                              "features": len(window.doc.features), "active_features": window.doc.active_count()}

        def command(fid, action, stage, accept=None):
            tree_command(fid, action, stage, accept)
            record(stage)

        def rename(dialog):
            editor = dialog.findChild(QLineEdit)
            type_value(editor, "Bracket base")
            QTest.keyClick(editor, Qt.Key_Return)

        record("10-history-opened")
        face_map = {}
        for fid in ("F2", "F3", "F8"):
            choose_feature(fid)
            QTest.qWait(180)
            faces = view.feature_sel["faces"]
            assert faces and any(faces.values()), fid
            face_map[fid] = {pid: sorted(indices) for pid, indices in faces.items()}
            capture(f"F-feature-faces-{fid}")
            QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(view.width() - 40, view.height() - 40))
            assert view.feature_sel is None
        results["highlighted_faces"] = face_map
        choose_feature("F2")
        choose_feature("F3")
        tree = window.left.features
        assert tree.selected_feature_ids() == ["F2", "F3"]
        merged = {pid: sorted(indices) for pid, indices in view.feature_sel["faces"].items()}
        assert sum(map(len, merged.values())) == 9
        face_map["F2+F3"] = merged
        capture("F-feature-multi-selected")
        choose_feature("F2")
        assert tree.selected_feature_ids() == ["F3"]
        empty_point = QPoint(view.width() - 40, view.height() - 40)
        QTest.mouseClick(view, Qt.LeftButton, pos=empty_point)
        choose_feature("F2")
        last = next(tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == "F4")
        QTest.mouseClick(tree.viewport(), Qt.LeftButton, Qt.ShiftModifier, tree.visualItemRect(last).center())
        assert tree.selected_feature_ids() == ["F2", "F3", "F4"]
        capture("F-feature-range-selected")
        QTest.mouseClick(view, Qt.LeftButton, pos=empty_point)
        choose_feature("F7")
        choose_feature("F8")
        command("F8", {"Delete", "Удалить"}, "22-multi-delete",
                lambda dialog: QTest.mouseClick(dialog.button(QMessageBox.Yes), Qt.LeftButton))
        assert [f["id"] for f in window.doc.features] == ["F1", "F2", "F3", "F4", "F5", "F6"]
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert len(window.doc.features) == 8
        record("23-multi-delete-undo")
        QTest.mouseClick(view, Qt.LeftButton, pos=empty_point)
        choose_feature("F1")
        choose_feature("F2")
        command("F2", {"Copy 2 features\tCtrl+C"}, "24-copy-features")
        clipboard = app.clipboard().text()
        (output / "bracket-features-qt.txt").write_text(clipboard, encoding="utf-8")
        assert [f["id"] for f in json.loads(clipboard)["features"]] == ["F1", "F2"]
        command("F2", {"Paste after this\tCtrl+V", "Вставить после этого\tCtrl+V"}, "25-paste-features")
        copied_sketch, copied_solid = window.doc.features[2:4]
        assert copied_sketch["id"] != "F1" and copied_solid["id"] != "F2"
        assert copied_solid["params"]["regions"][0]["sketch"] == copied_sketch["id"]
        assert not window.doc.errors and abs(volume() - 44719.022309) < .01, (window.doc.errors, volume())
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert len(window.doc.features) == 8
        record("26-paste-undo")
        command("F2", {"Roll to here", "Откатить до этой операции"}, "17-rollback-here")
        assert window.doc.active_count() == 2 and abs(volume() - 23760) < .001
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert window.doc.rollback is None
        record("18-rollback-undo")
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        assert window.doc.active_count() == 2
        record("19-rollback-redo")
        command("F2", {"Roll to end", "Перейти в конец истории"}, "20-rollback-end")
        assert window.doc.rollback is None and len(window.doc.features) == 8
        command("F2", {"Rename…", "Переименовать…"}, "11-renamed", rename)
        assert window.doc.feature("F2")["name"] == "Bracket base"
        command("F2", {"Suppress", "Подавить"}, "12-suppressed")
        assert window.doc.feature("F2")["suppressed"] and window.doc.errors
        command("F2", {"Unsuppress", "Восстановить"}, "13-restored")
        assert not window.doc.feature("F2").get("suppressed") and not window.doc.errors
        command("F2", {"Delete", "Удалить"}, "14-deleted",
                lambda dialog: QTest.mouseClick(dialog.button(QMessageBox.Yes), Qt.LeftButton))
        assert window.doc.feature("F2") is None and window.doc.errors
        for icon, stage, broken in (("undo", "15-history-undo", False), ("redo", "16-history-redo", True)):
            QTest.mouseClick(toolbar(icon), Qt.LeftButton)
            assert bool(window.doc.errors) == broken
            record(stage)
        return results

    def folder_cases():
        source = output / "bracket-folder-input.fshape"
        shutil.copyfile(Path.cwd() / "examples" / "bracket.fshape", source)
        window.open_any(str(source))
        tree = window.left.features
        results = {}

        def find(fid):
            return next((tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == fid), None)

        def name_folder(dialog, name):
            editor = dialog.findChild(QLineEdit)
            type_value(editor, name)
            QTest.keyClick(editor, Qt.Key_Return)

        def record(stage):
            capture(f"F-folder-{stage}")
            results[stage] = {"volume_mm3": volume(), "errors": sorted(window.doc.errors),
                              "features": len(window.doc.features), "active_features": window.doc.active_count()}

        QTest.mouseClick(window.left.new_folder_btn, Qt.LeftButton)
        assert not window.doc.folders and "Select the features" in window.status.currentMessage()
        choose_feature("F1")
        choose_feature("F2")
        assert tree.selected_feature_ids() == ["F1", "F2"]
        QTimer.singleShot(170, lambda: name_folder(app.activeModalWidget(), "Mounting history"))
        QTest.mouseClick(window.left.new_folder_btn, Qt.LeftButton)
        assert len(window.doc.folders) == 1
        folder_id, folder = next(iter(window.doc.folders.items()))
        assert folder["name"] == "Mounting history" and window.doc.folder_members(folder_id) == ["F1", "F2"]
        record("created")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert not window.doc.folders
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        row = find(folder_id)
        QTest.mouseClick(tree.viewport(), Qt.LeftButton, pos=QPoint(5, tree.visualItemRect(row).center().y()))
        assert not window.doc.folders[folder_id]["open"] and find("F1").isHidden() and find("F2").isHidden()
        record("collapsed")
        filename = output / "bracket-folders-qt.fshape"
        window.doc.path = str(filename)
        assert window.save()
        window.open_any(str(filename))
        assert find("F1").isHidden() and window.doc.folder_members(folder_id) == ["F1", "F2"]
        type_value(window.left.filter, "Bracket profile")
        assert not find("F1").isHidden() and find("F2") is None
        tree_command("F1", {"Roll to here", "Откатить до этой операции"}, "folder-rollback")
        window.left.filter.clear()
        assert window.doc.active_count() == 1 and not find("F1").isHidden() and not find("F2").isHidden()
        record("rollback")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert window.doc.active_count() == 8 and find("F1").isHidden()
        tree_command(folder_id, {"Rename…", "Переименовать…"}, "folder-renamed",
                     lambda dialog: name_folder(dialog, "Bracket base history"))
        assert window.doc.folders[folder_id]["name"] == "Bracket base history"
        tree_command(folder_id, {"Suppress all"}, "folder-suppressed")
        assert all(window.doc.feature(fid)["suppressed"] for fid in ("F1", "F2"))
        record("suppressed")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert not window.doc.errors
        tree_command(folder_id, {"Ungroup (keep the features)", "Разгруппировать"}, "folder-ungrouped")
        assert not window.doc.folders and len(window.doc.features) == 8
        record("ungrouped")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        tree_command(folder_id, {"Expand"}, "folder-expanded")
        tree_command("F1", {"Remove from folder"}, "folder-remove-member")
        assert window.doc.folder_members(folder_id) == ["F2"]
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        tree_command(folder_id, {"Delete folder and its 2 feature(s)"}, "folder-deleted",
                     lambda dialog: QTest.mouseClick(dialog.button(QMessageBox.Yes), Qt.LeftButton))
        assert not window.doc.folders and len(window.doc.features) == 6
        record("deleted")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert not window.doc.errors and window.doc.folder_members(folder_id) == ["F1", "F2"]
        record("restored")
        QTest.keyClick(view, Qt.Key_Space)
        choose_feature("F1")
        choose_feature("F3")
        assert tree.selected_feature_ids() == ["F1", "F3"]
        QTimer.singleShot(170, lambda: app.activeModalWidget().accept())
        QTest.mouseClick(window.left.new_folder_btn, Qt.LeftButton)
        assert len(window.doc.folders) == 1 and window.doc.folder_members(folder_id) == ["F1", "F2"]
        return results

    def reorder_cases():
        source = output / "bracket-reorder-input.fshape"
        shutil.copyfile(Path.cwd() / "examples" / "bracket.fshape", source)
        window.open_any(str(source))
        tree = window.left.features
        results = {}

        def find(fid):
            return next(tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == fid)

        def move(fid, before):
            start = tree.visualItemRect(find(fid)).center()
            end = QPoint(start.x(), tree.visualItemRect(find(before)).top() + 1)
            a, b = [tree.viewport().mapToGlobal(point) for point in (start, end)]
            process = subprocess.Popen(["xdotool", "mousemove", "--sync", str(a.x()), str(a.y()), "mousedown", "1",
                                        "sleep", ".19", "mousemove", "--sync", str(a.x() + 10), str((a.y() + b.y()) // 2),
                                        "sleep", ".19", "mousemove", "--sync", str(b.x()), str(b.y()),
                                        "sleep", ".35", "mouseup", "1"])
            for _ in range(160):
                if process.poll() is not None:
                    break
                QTest.qWait(30)
            assert process.poll() == 0
            QTest.qWait(350)

        def record(stage):
            capture(f"F-reorder-{stage}")
            results[stage] = {"ids": [f["id"] for f in window.doc.features], "active": window.doc.active_count(),
                              "volume_mm3": volume(), "errors": sorted(window.doc.errors),
                              "folders": {fo: window.doc.folder_members(fo) for fo in window.doc.folders}}

        original = [f"F{i}" for i in range(1, 9)]
        independent = ["F1", "F4", "F2", "F3", "F5", "F6", "F7", "F8"]
        move("F4", "F2")
        record("independent")
        assert results["independent"]["ids"] == independent and not window.doc.errors
        move("F3", "F2")
        record("dependent")
        assert results["dependent"]["ids"] == ["F1", "F4", "F3", "F2", "F5", "F6", "F7", "F8"]
        assert sorted(window.doc.errors) == ["F3"]
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        record("undo")
        assert results["undo"] == results["independent"]
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        assert sorted(window.doc.errors) == ["F3"]
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert [f["id"] for f in window.doc.features] == original
        tree_command("F2", {"Roll to here", "Откатить до этой операции"}, "reorder-enter-rollback")
        assert window.doc.active_count() == 2
        move("F4", "F2")
        record("rollback")
        assert results["rollback"]["ids"] == independent and window.doc.active_count() == 3
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert window.doc.active_count() == 2
        folder_source = output / "bracket-reorder-folder-input.fshape"
        shutil.copyfile(output / "bracket-folders-qt.fshape", folder_source)
        window.open_any(str(folder_source))
        fo = next(iter(window.doc.folders))
        tree_command(fo, {"Expand"}, "reorder-enter-folder")
        move("F4", "F2")
        record("folder")
        assert results["folder"]["ids"] == independent and window.doc.folder_members(fo) == ["F1", "F4", "F2"]
        return results

    def click_away():
        results = {}
        for name, initial, count in (("valid", 3, 2), ("invalid", 100, 1)):
            sketch_setup()
            activate_tool("rect")
            click_at((-24, -12))
            click_at((-4, 8))
            if window.sketcher._editor:
                QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
            activate_tool("sk_fillet")
            click_at((-24, -12))
            first = window.sketcher._editor
            type_value(first, initial)
            capture(f"D-fillet-first-radius-{name}")
            click_at((-4, 8))
            second = window.sketcher._editor
            capture(f"D-fillet-click-next-corner-{name}")
            assert second is not None and second is not first
            type_value(second, 3)
            QTest.keyClick(second, Qt.Key_Return)
            sk = window.sketcher.sk.to_dict()
            assert sum(e["type"] == "arc" for e in sk["entities"].values()) == count
            capture(f"D-fillet-after-click-{name}")
            results[name] = sk
            dialog_action("cancel")
        return results

    def offset_rejection():
        new_document()
        sketch_setup()
        activate_tool("circle")
        click_at((-18, 0))
        click_at((-12, 0))
        if window.sketcher._editor:
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("offset")
        sketcher = window.sketcher
        initial = sketcher.sk.to_dict()
        undo_count = len(sketcher.undo_stack)
        click_at((-12, 0))
        editor = sketcher._editor
        type_value(editor, -7)
        assert "larger than the circle" in sketcher._prompt_label
        capture("D-offset-limit-rejected")
        QTest.keyClick(editor, Qt.Key_Return)
        assert sketcher._editor is None
        assert sketcher.sk.to_dict() == initial and len(sketcher.undo_stack) == undo_count
        click_at((-12, 0))
        editor = sketcher._editor
        type_value(editor, -2)
        QTest.keyClick(editor, Qt.Key_Return)
        capture("D-offset-limit-recovered")
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        radii = sorted(e["r"] for e in sketch["entities"].values() if e["type"] == "circle")
        assert len(radii) == 2 and math.isclose(radii[1] - radii[0], 2)
        return sketch

    def trim_overlapping_text(fid="F1", coordinates=(15, 4.6), remaining="l4"):
        window.open_any(str(Path(__file__).with_name("trim_overlapping_text.fshape")))
        choose_feature(fid, edit=True)
        activate_tool("trim")
        QTest.qWait(700)
        view.cam.scale = 1 / 7.5
        view.update()
        target = pixel(coordinates)
        stage = "D-trim-overlapping-text" if remaining == "l4" else "D-trim-line-beside-text"
        QTest.mouseMove(view, target)
        capture(stage + "-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        assert list(window.sketcher.sk.entities) == [remaining]
        capture(stage + "-result")
        for action, expected in (("undo", {"l4", "t5"}), ("redo", {remaining})):
            QTest.mouseClick(toolbar(action), Qt.LeftButton)
            assert window.sketcher.sk.entities.keys() == expected
        dialog_action("ok")
        return window.doc.feature(fid)["params"]["sketch"]

    def extrude_targets():
        window.open_any(str(Path(__file__).with_name("stop_slab.fshape")))
        assert not window.doc.errors
        QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
        QTest.qWait(350)
        choose_feature(window.doc.features[-1]["id"])
        assert window.dialog.feature["params"]["regions"]
        new_part = next(b for b in window.dialog.findChildren(QToolButton,"segment")
                             if b.isVisible() and b.property("value") == "new")
        QTest.mouseClick(new_part, Qt.LeftButton)
        end = window.dialog.widgets["end"]
        results = {}
        targets = {}

        def choose_end(value, combo=end):
            QTest.keyClick(combo, Qt.Key_Home)
            for _ in range(next(i for i in range(combo.count()) if combo.itemData(i) == value)):
                QTest.keyClick(combo, Qt.Key_Down)

        def select_view(shortcut):
            button = next(b for b in window.findChildren(QToolButton, "menuButton")
                          if b.isVisible() and b.text() in ("View", "Вид"))
            menu = button.menu()
            action = next(a for a in menu.actions() if a.shortcut().toString() == shortcut)
            QTimer.singleShot(100, lambda: QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center()))
            button.showMenu()
            QTest.qWait(550)

        for mode, target, reach in (
            ("up_to_next", None, 30), ("up_to_part", "part", 30),
            ("up_to_face", "face", 26), ("up_to_vertex", "vertex", 40)
        ):
            choose_end(mode)
            QTest.qWait(400)
            assert end.currentData() == mode
            if target == "part":
                listing = window.left.parts
                item = listing.item(0)
                QTest.mouseClick(listing.viewport(), Qt.LeftButton, pos=listing.visualItemRect(item).center())
            if target == "face":
                select_view("Shift+6")
                x, y = view.cam.to_screen((30,14,30))[:2]
                QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
                type_value(window.dialog.widgets["offset"], 4)
            if target == "vertex":
                QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
                QTest.qWait(550)
                x, y = view.cam.to_screen((40,0,40))[:2]
                QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
                type_value(window.dialog.widgets["offset"], 0)
            if target:
                targets[mode] = dict(window.dialog.feature["params"]["up_to"])
            capture(f"E-extrude-{mode}")
            assert not window.dialog.err.isVisible(), window.dialog.err.text()
            preview = sum(K.volume(shape) for shape in view.part_shapes.values())
            expected = 12000 + 25 * math.pi * reach
            assert abs(preview - expected) < .01, (mode,preview,expected)
            results[mode] = preview

        def record(name, reach):
            capture("E-extrude-" + name)
            assert not window.dialog.err.isVisible(), window.dialog.err.text()
            observed = sum(K.volume(shape) for shape in view.part_shapes.values())
            assert abs(observed - (12000 + 25 * math.pi * reach)) < .01, (name, observed)
            results[name] = observed

        for mode, offset, reach in (("up_to_face", 4, 26), ("up_to_part", None, 30), ("up_to_vertex", 0, 40)):
            choose_end(mode)
            assert window.dialog.feature["params"]["up_to"] == targets[mode]
            if offset is not None:
                type_value(window.dialog.widgets["offset"], offset)
            record("restore-" + mode, reach)

        choose_end("symmetric")
        type_value(window.dialog.widgets["depth"], 10)
        record("symmetric", 10)

        choose_end("through")
        through = 2 * math.sqrt(2600) + 10
        record("through", through)
        QTest.mouseClick(window.dialog.widgets["both"], Qt.LeftButton)
        record("through-both", 2 * through)

        choose_end("blind")
        type_value(window.dialog.widgets["depth"], 5)
        QTest.mouseClick(window.dialog.widgets["second"], Qt.LeftButton)
        type_value(window.dialog.widgets["depth2"], 7)
        record("two-blind-ends", 12)

        widgets = window.dialog.widgets
        choose_end("up_to_face", widgets["end2"])
        select_view("Shift+5")
        x, y = view.cam.to_screen((30, 14, 40))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        type_value(widgets["offset2"], 4)
        second_face = dict(window.dialog.feature["params"]["up_to2"])
        assert second_face != targets["up_to_face"]
        record("second-up-to-face", 41)
        choose_end("up_to_part", widgets["end2"])
        QTest.qWait(350)
        listing = window.left.parts
        item = listing.item(0)
        QTest.mouseClick(listing.viewport(), Qt.LeftButton, pos=listing.visualItemRect(item).center())
        record("second-up-to-part", 35)
        choose_end("up_to_face", widgets["end2"])
        assert window.dialog.feature["params"]["up_to2"] == second_face
        record("restore-second-up-to-face", 41)
        choose_end("blind", widgets["end2"])
        QTest.mouseClick(window.dialog.widgets["second"], Qt.LeftButton)
        choose_end("up_to_face")
        assert window.dialog.feature["params"]["up_to"] == targets["up_to_face"]
        type_value(widgets["offset"], 4)
        record("restore-first-face-after-second", 26)
        choose_end("blind")
        type_value(window.dialog.widgets["depth"], 10)
        QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
        QTest.qWait(550)
        record("before-depth-drag", 10)
        m = next(manip for manip in view.manipulators if manip.get("drag", True))
        base, tip, direction = view._manip_screen(m)
        distance = math.dist(base, tip) / 2
        start = QPoint(*(round(v) for v in tip + direction * 10))
        finish = QPoint(*(round(v) for v in tip + direction * (10 + distance)))
        QTest.mousePress(view, Qt.LeftButton, pos=start)
        QTest.mouseMove(view, finish)
        QTest.mouseRelease(view, Qt.LeftButton, pos=finish)
        measured = float(window.dialog.feature["params"]["depth"])
        assert 14 <= measured <= 16, measured
        record("depth-drag", measured)

        widgets = window.dialog.widgets
        type_value(widgets["depth"], 10)
        QTest.mouseClick(widgets["draft"], Qt.LeftButton)
        type_value(widgets["draft_angle"], 5)

        def taper_reach(height, angle):
            radius = 5 - height * math.tan(math.radians(angle))
            return height * (25 + 5 * radius + radius ** 2) / 75

        first = taper_reach(10, 5)
        record("draft", first)
        QTest.mouseClick(widgets["second"], Qt.LeftButton)
        type_value(widgets["depth2"], 7)
        QTest.mouseClick(widgets["draft2"], Qt.LeftButton)
        type_value(widgets["draft_angle2"], -3)
        record("draft-two-ends", first + taper_reach(7, -3))
        choose_end("symmetric", widgets["end2"])
        record("draft-mirror-end", 2 * first)
        choose_end("up_to_next")
        record("mirror-up-to-next", 60)

        dialog_action("cancel")
        return results

    def extrude_scope():
        results = {}
        fixture = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        fixture["features"][2]["params"]["copy"] = True
        filename = output / "scope-slab-qt.fshape"
        filename.write_text(json.dumps(fixture), encoding="utf-8")
        window.open_any(str(filename))
        for mode, wanted in (("add", 24000 + 750 * math.pi), ("remove", 24000 - 125 * math.pi),
                             ("intersect", 12000 + 125 * math.pi)):
            assert not window.doc.errors and abs(volume() - 24000) < 1e-5
            QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
            QTest.qWait(350)
            choose_feature(window.doc.features[-1]["id"])
            button = next(b for b in window.dialog.findChildren(QToolButton, "segment")
                          if b.isVisible() and b.property("value") == mode)
            QTest.mouseClick(button, Qt.LeftButton)
            type_value(window.dialog.widgets["depth"], 35)
            field = window.dialog.fields["scope_sel"]
            listing = window.left.parts
            upper = next(listing.item(i) for i in range(listing.count())
                         if listing.item(i).data(ROLE_ID) == "F3:p1")
            if field.items:
                QTest.mouseClick(field.clear_btn, Qt.LeftButton)
            QTest.mouseClick(field, Qt.LeftButton, pos=QPoint(5, 4))
            QTest.mouseClick(listing.viewport(), Qt.LeftButton, pos=listing.visualItemRect(upper).center())
            capture(f"E-extrude-scope-{mode}")
            assert any(key == "scope_sel" for (key, _), _ in window.dialog.overlays())
            QTest.mouseClick(window.dialog.fields["profiles"], Qt.LeftButton, pos=QPoint(5, 4))
            assert all(key != "scope_sel" for (key, _), _ in window.dialog.overlays())
            capture(f"E-extrude-scope-{mode}-preview")
            assert window.dialog.feature["params"]["scope"] == ["F3:p1"], field.items
            assert not window.dialog.err.isVisible(), window.dialog.err.text()
            measured = sum(K.volume(shape) for shape in view.part_shapes.values())
            assert abs(measured - wanted) < .01, (mode, measured, wanted)
            dialog_action("ok")
            assert window.doc.features[-1]["params"]["scope"] == ["F3:p1"]
            assert abs(volume() - wanted) < .01
            results["scope-" + mode] = measured
            QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
            QTest.qWait(250)
        return results

    def open_profile_cases(tool="extrude"):
        new_document()
        sketch_setup()
        activate_tool("line")
        click_at((10, -10))
        click_at((10, 10))
        editor = window.sketcher._editor
        type_value(editor, 20)
        QTest.keyClick(editor, Qt.Key_Return)
        if tool == "revolve":
            activate_tool("dimension")
            for point in ((0, 0), (10, 0), (5, 5)):
                click_at(point)
            editor = window.sketcher._editor
            type_value(editor, 10)
            QTest.keyClick(editor, Qt.Key_Return)
        point = pixel((10, 0))
        dialog_action("ok")
        QTest.mouseClick(toolbar(tool), Qt.LeftButton)
        QTest.qWait(400)

        def creation(value):
            segment = next(b for b in window.dialog.widgets["creation"].buttons if b.property("value") == value)
            QTest.mouseClick(segment, Qt.LeftButton)

        creation("surface")
        QTest.mouseClick(view, Qt.LeftButton, pos=point)
        if tool == "revolve":
            axis = window.dialog.widgets["axis_std"]
            QTest.keyClick(axis, Qt.Key_Home)
            for _ in range(next(i for i in range(axis.count()) if axis.itemData(i) == "Y")):
                QTest.keyClick(axis, Qt.Key_Down)
            expected_area = 400 * math.pi
        else:
            type_value(window.dialog.widgets["depth"], 5)
            expected_area = 100
        capture(f"E-{tool}-open-surface")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        area = sum(K.face_info(face)["area"] for shape in view.part_shapes.values() for face in K.faces(shape))
        assert abs(area - expected_area) < .01, area
        creation("thin")
        type_value(window.dialog.widgets["thickness"], 2)
        capture(f"E-{tool}-open-thin")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        preview = sum(K.volume(shape) for shape in view.part_shapes.values())
        assert abs(preview - 2 * expected_area) < .01, preview
        dialog_action("ok")
        assert abs(volume() - preview) < 1e-5
        capture(f"E-{tool}-open-thin-committed")
        return {"surface_mm2": area, "thin_mm3": volume()}

    def revolve_references():
        new_document()
        sketch_setup("Front")
        activate_tool("rect")
        click_at((10, 0))
        click_at((20, 10))
        for size in (10, 10):
            editor = window.sketcher._editor
            type_value(editor, size)
            QTest.keyClick(editor, Qt.Key_Return)
        activate_tool("line")
        QTest.mouseClick(toolbar("construction"), Qt.LeftButton)
        click_at((0, 0))
        click_at((0, 15))
        if window.sketcher._editor:
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("dimension")
        click_at((0, 5))
        click_at((10, 5))
        click_at((5, 13))
        editor = window.sketcher._editor
        type_value(editor, 10)
        QTest.keyClick(editor, Qt.Key_Return)
        axis_point = pixel((0, 3))
        dialog_action("ok")
        QTest.mouseClick(toolbar("revolve"), Qt.LeftButton)
        QTest.qWait(300)
        choose_feature(window.doc.features[-1]["id"])
        axis_field = window.dialog.fields["axis_sel"]
        QTest.mouseClick(axis_field, Qt.LeftButton, pos=axis_field.rect().center())
        QTest.mouseClick(view, Qt.LeftButton, pos=axis_point)
        assert window.dialog.feature["params"]["axis"]["kind"] == "sketch_line"
        capture("E-revolve-axis-line")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()

        def preview_volume():
            return sum(K.volume(shape) for shape in view.part_shapes.values())

        full = preview_volume()
        assert abs(full - 3000 * math.pi) < .01, full
        axis = window.dialog.feature["params"]["axis"]
        QTest.mouseClick(axis_field.clear_btn, Qt.LeftButton)
        capture("E-revolve-axis-cleared")
        assert not axis_field.items and window.dialog.err.isVisible()
        QTest.mouseClick(axis_field, Qt.LeftButton, pos=axis_field.rect().center())
        QTest.mouseClick(view, Qt.LeftButton, pos=axis_point)
        capture("E-revolve-axis-repicked")
        assert window.dialog.feature["params"]["axis"] == axis
        assert not window.dialog.err.isVisible() and abs(preview_volume() - full) < .01
        ending = window.dialog.widgets["end"]
        plane_index = next(i for i in range(ending.count()) if ending.itemData(i) == "up_to_face")

        def select_plane_end():
            QTest.keyClick(ending, Qt.Key_Home)
            for _ in range(plane_index):
                QTest.keyClick(ending, Qt.Key_Down)

        select_plane_end()
        target = window.dialog.fields["upto_face"]
        QTest.mouseClick(target, Qt.LeftButton, pos=target.rect().center())
        choose_feature("Right")
        capture("E-revolve-axis-plane")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        quarter = preview_volume()
        assert abs(quarter - full / 4) < .01, quarter
        selected_plane = dict(window.dialog.feature["params"]["up_to"])
        QTest.keyClick(ending, Qt.Key_Home)
        capture("E-revolve-axis-full-again")
        assert not window.dialog.err.isVisible() and abs(preview_volume() - full) < .01
        select_plane_end()
        capture("E-revolve-axis-plane-restored")
        assert not window.dialog.err.isVisible() and window.dialog.feature["params"]["up_to"] == selected_plane
        restored = preview_volume()
        assert abs(restored - quarter) < .01, restored
        QTest.mouseClick(window.dialog.widgets["mirror_end"], Qt.LeftButton)
        capture("E-revolve-axis-plane-symmetric")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        both = preview_volume()
        assert abs(both - full / 2) < .01, both
        dialog_action("ok")
        assert not window.doc.errors and abs(volume() - both) < .001
        return {"line_axis_mm3": full, "plane_mm3": quarter, "restored_plane_mm3": restored, "mirrored_mm3": both}

    def revolve_edge_axis():
        window.open_any(str(output / "scope-slab-qt.fshape"))
        assert not window.doc.errors and abs(volume() - 24000) < 1e-5
        sketch_setup("Front")
        activate_tool("rect")
        click_at((10, 12))
        click_at((20, 22))
        for size in (10, 10):
            editor = window.sketcher._editor
            type_value(editor, size)
            QTest.keyClick(editor, Qt.Key_Return)
        activate_tool("dimension")
        click_at((0, 0))
        click_at((10, 12))
        click_at((5, -5))
        editor = window.sketcher._editor
        type_value(editor, 10)
        QTest.keyClick(editor, Qt.Key_Return)
        dialog_action("ok")
        QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
        QTest.qWait(550)
        QTest.mouseClick(toolbar("revolve"), Qt.LeftButton)
        QTest.qWait(350)
        choose_feature(window.doc.features[-1]["id"])
        axis_field = window.dialog.fields["axis_sel"]
        QTest.mouseClick(axis_field, Qt.LeftButton, pos=axis_field.rect().center())
        x, y = view.cam.to_screen((0, 0, 35))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        capture("E-revolve-model-edge-axis")
        axis = window.dialog.feature["params"]["axis"]
        assert axis["kind"] == "edge" and axis["edge"]["part"] == "F3:p1", axis
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        expected = 24000 + 3000 * math.pi
        ending = window.dialog.widgets["end"]
        QTest.keyClick(ending, Qt.Key_End)
        assert ending.currentData() == "up_to_vertex"
        QTest.qWait(300)
        x, y = view.cam.to_screen((0, 30, 40))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        capture("E-revolve-edge-axis-to-vertex")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        vertex_volume = sum(K.volume(shape) for shape in view.part_shapes.values())
        assert abs(vertex_volume - (24000 + 750 * math.pi)) < .01, vertex_volume
        QTest.keyClick(ending, Qt.Key_Home)
        dialog_action("ok")
        assert not window.doc.errors and abs(volume() - expected) < .01
        return volume()

    def revolve_cases():
        new_document()
        sketch_setup()
        activate_tool("rect")
        click_at((10, -8))
        click_at((20, 8))
        for value in (10, 16):
            editor = window.sketcher._editor
            type_value(editor, value)
            QTest.keyClick(editor, Qt.Key_Return)
        profile = pixel((15, 0))
        dialog_action("ok")
        results = {}

        def choice(key, value):
            combo = window.dialog.widgets[key]
            wanted = next(i for i in range(combo.count()) if combo.itemData(i) == value)
            QTest.keyClick(combo, Qt.Key_Home)
            for _ in range(wanted):
                QTest.keyClick(combo, Qt.Key_Down)
            assert combo.currentData() == value

        for end, angle, back in (("full", 360, 0), ("one", 90, 0),
                                 ("symmetric", 120, 0), ("two", 60, 30)):
            if end == "full":
                QTest.mouseClick(toolbar("revolve"), Qt.LeftButton)
                QTest.qWait(300)
                QTest.mouseClick(view, Qt.LeftButton, pos=profile)
                capture("E-revolve-missing-axis")
                assert window.dialog.err.isVisible()
                choice("axis_std", "Y")
            else:
                choose_feature(window.doc.features[-1]["id"], edit=True)
            assert window.dialog.ftype == "revolve"
            choice("end", end)
            if end != "full":
                type_value(window.dialog.widgets["angle"], angle)
            if back:
                type_value(window.dialog.widgets["angle2"], 330)
                capture("E-revolve-invalid-two")
                assert window.dialog.err.isVisible()
                type_value(window.dialog.widgets["angle2"], back)
            capture(f"E-revolve-{end}-preview")
            assert not window.dialog.err.isVisible(), window.dialog.err.text()
            preview = sum(K.volume(shape) for shape in view.part_shapes.values())
            assert abs(preview - math.radians(angle + back) * 2400) < .01, (end, preview)
            dialog_action("ok")
            assert not window.doc.errors and abs(preview - volume()) < 1e-4
            feature = window.doc.features[-1]
            assert feature["params"]["end"] == end and feature["params"]["axis"] == {"kind": "std", "name": "Y"}
            capture(f"E-revolve-{end}-committed")
            results[end] = {"volume_mm3": volume(), "preview_mm3": preview}
            assert len(window.doc.features) == 2
        choose_feature(window.doc.features[-1]["id"], edit=True)
        choice("end", "full")
        dialog_action("ok")
        QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
        QTest.qWait(550)
        QTest.mouseClick(toolbar("chamfer"), Qt.LeftButton)
        QTest.qWait(350)
        radial = 20 / math.sqrt(2)
        x, y = view.cam.to_screen((radial, -8, radial))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        type_value(window.dialog.widgets["distance"], 1)
        for kind in ("equal", "two", "angle"):
            choice("type", kind)
            if kind == "two":
                type_value(window.dialog.widgets["distance2"], 2)
            elif kind == "angle":
                type_value(window.dialog.widgets["angle"], 60)
            capture(f"G-bushing-{kind}-preview")
            assert not window.dialog.err.isVisible(), window.dialog.err.text()
            preview = sum(K.volume(shape) for shape in view.part_shapes.values())
            removed = {"equal": 59 / 3, "two": 116 / 3, "angle": 20 * math.sqrt(3) - 1}[kind] * math.pi
            assert abs(preview - (results["full"]["volume_mm3"] - removed)) < .01, (kind, preview)
            results["chamfer_" + kind] = {"preview_mm3": preview}
        choice("type", "equal")
        dialog_action("ok")
        assert not window.doc.errors
        rounded = volume()
        assert abs(rounded - results["chamfer_equal"]["preview_mm3"]) < 1e-4
        window.doc.path = str(output / "bushing-qt.fshape")
        assert window.save()
        capture("G-bushing-saved")
        results["chamfer_equal"]["volume_mm3"] = rounded
        return results

    def mounting_plate():
        new_document()
        QTest.mouseClick(toolbar("variable"), Qt.LeftButton)
        QTest.qWait(250)
        assert window.dialog.ftype == "measure_value"
        kind = window.dialog.widgets["mtype"]
        QTest.keyClick(kind, Qt.Key_Home)
        for _ in range(next(i for i in range(kind.count()) if kind.itemData(i) == "fixed_length")):
            QTest.keyClick(kind, Qt.Key_Down)
        type_value(window.dialog.widgets["name"], "mounting_hole")
        type_value(window.dialog.widgets["expr"], 4)
        dialog_action("ok")
        assert abs(window.doc.state.vars["mounting_hole"] - 4) < 1e-6
        sketch_setup()
        activate_tool("rect")
        click_at((-30, -18))
        click_at((30, 18))
        for mm in (60, 36):
            editor = window.sketcher._editor
            type_value(editor, mm)
            QTest.keyClick(editor, Qt.Key_Return)
        activate_tool("circle")
        click_at((-20, -10))
        click_at((-18, -10))
        editor = window.sketcher._editor
        type_value(editor, "#mounting_hole")
        QTest.keyClick(editor, Qt.Key_Return)
        assert any("mounting_hole" in c.get("expr", "") for c in window.sketcher.sk.constraints)
        activate_tool("line")
        QTest.mouseClick(toolbar("construction"), Qt.LeftButton)
        click_at((-27, 12))
        click_at((27, 12))
        if window.sketcher._editor:
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        QTest.mouseClick(toolbar("construction"), Qt.LeftButton)
        activate_tool("select")
        click_at((-22, -10))
        assert len(window.sketcher.selection) == 1, window.sketcher.selection
        activate_tool("sk_lpattern")
        click_at((12, 12))
        for value in (3, 20):
            editor = window.sketcher._editor
            assert editor is not None
            type_value(editor, value)
            QTest.keyClick(editor, Qt.Key_Return)
        assert sum(e["type"] == "circle" for e in window.sketcher.sk.entities.values()) == 3
        capture("G-mount-pattern")
        holes = [pixel((x, -10)) for x in (-20, 0, 20)]
        dialog_action("ok")
        QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
        QTest.qWait(300)
        choose_feature(window.doc.features[-1]["id"])
        assert len(window.dialog.feature["params"]["regions"]) == 4
        for hole in holes:
            QTest.mouseClick(view, Qt.LeftButton, pos=hole)
        assert len(window.dialog.feature["params"]["regions"]) == 1
        type_value(window.dialog.widgets["depth"], 8)
        capture("G-mount-extrude")
        dialog_action("ok")
        extruded = volume()
        assert abs(extruded - (2160 - 12*math.pi)*8) < .001, extruded
        QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
        QTest.qWait(550)
        QTest.mouseClick(toolbar("fillet"), Qt.LeftButton)
        QTest.qWait(350)
        x, y = view.cam.to_screen((30, -18, 4))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        type_value(window.dialog.widgets["radius"], 3)
        capture("G-mount-fillet")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        dialog_action("ok")
        shaped = volume()
        assert abs(shaped - (extruded-9*8*(1-math.pi/4))) < .001, shaped
        assert not window.doc.errors
        window.doc.path = str(output / "mounting_plate-qt.fshape")

        assert [f["type"] for f in window.doc.features] == ["measure_value", "sketch", "extrude", "fillet"]
        assert window.doc.features[0]["params"]["name"] == "mounting_hole"
        assert window.save()
        view.cam.scale = 1 / 7.5
        view.update()
        capture("G-mount-saved")
        QTest.keyClick(view, Qt.Key_5, Qt.ShiftModifier)
        QTest.qWait(550)
        x, y = view.cam.to_screen((0, 0, 8))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
        QTest.qWait(550)
        assert window.sketcher is not None and abs(window.sketcher.plane.origin[2] - 8) < 1e-5
        capture("A-face-sketch")
        dialog_action("ok")
        assert len(window.doc.features) == 4 and abs(volume() - shaped) < 1e-5
        capture("A-face-sketch-finished")
        QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
        assert window.sketch_waiting_for_plane
        x, y = view.cam.to_screen((0, 0, 8))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        QTest.qWait(550)
        assert window.sketcher is not None and abs(window.sketcher.plane.origin[2] - 8) < 1e-5
        capture("A-face-after-sketch-command")
        dialog_action("cancel")
        assert len(window.doc.features) == 4 and abs(volume() - shaped) < 1e-5
        return {"extruded_mm3": extruded, "finished_mm3": shaped}

    def fillet_modes():
        window.open_any(str(output / "mounting_plate-qt.fshape"))
        assert not window.doc.errors
        fid = window.doc.features[-1]["id"]
        choose_feature(fid, edit=True)
        assert window.dialog.ftype == "fillet"
        editor = window.dialog.widgets["radius"]
        type_value(editor, 100)
        capture("E-fillet-overlimit")
        assert window.dialog.err.isVisible() and view.outlines
        type_value(editor, 3)
        variable = window.dialog.widgets["variable"]
        QTest.mouseClick(variable, Qt.LeftButton)
        type_value(window.dialog.widgets["radius2"], 1)
        capture("E-fillet-variable")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        assert window.dialog.feature["params"]["variable"]
        expected = sum(K.volume(shape) for shape in view.part_shapes.values())
        assert 16962 < expected < 16978, expected
        dialog_action("ok")
        assert not window.doc.errors and abs(volume() - expected) < 1e-4
        capture("E-fillet-variable-committed")
        return {"variable_mm3": volume()}

    def reference_repair():

        source = output / "mounting_plate-qt.fshape"
        damaged = json.loads(source.read_text(encoding="utf-8"))
        damaged["features"][-1]["params"]["edges"][0].update(part="missing-part", len=1000000)
        filename = output / "broken-plate-qt.fshape"
        filename.write_text(json.dumps(damaged), encoding="utf-8")
        window.open_any(str(filename))
        fid = window.doc.features[-1]["id"]
        assert fid in window.doc.errors
        capture("F-repair-broken")
        choose_feature(fid, edit=True)
        assert window.dialog.ftype == "fillet"
        refs = window.dialog.fields["edges"]
        capture("F-repair-missing-edge")
        assert window.dialog.err.isVisible(), window.dialog.err.text()
        QTest.mouseClick(refs.clear_btn, Qt.LeftButton)
        QTest.mouseClick(toolbar("iso"), Qt.LeftButton)
        QTest.qWait(400)
        x, y = view.cam.to_screen((30, -18, 4))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        capture("F-repair-preview")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        dialog_action("ok")
        assert not window.doc.errors and abs(volume() - 16962.955773) < .01
        capture("F-repair-result")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert fid in window.doc.errors
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        assert not window.doc.errors
        return {"repaired_mm3": volume()}

    def face_reference_repair():
        filename = output / "missing-face-qt.fshape"
        shutil.copyfile(Path(__file__).with_name("missing-face.fshape"), filename)
        window.open_any(str(filename))
        QTest.qWait(550)
        fid = window.doc.features[-1]["id"]
        assert window.doc.errors == {fid: "Missing face reference"}
        choose_feature(fid, edit=True)
        assert window.dialog.ftype == "extrude"
        field = window.dialog.fields["upto_face"]
        assert field.items[0][1]["part"] == "missing-part"
        capture("F-repair-missing-face")
        QTest.mouseClick(field.clear_btn, Qt.LeftButton)
        QTest.mouseClick(field, Qt.LeftButton, pos=QPoint(6, 5))
        assert window.dialog.active_field is field
        view.set_standard_view("Bottom", animate=False)
        x, y = view.cam.to_screen((30, 14, 30))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        capture("F-repair-face-preview")
        expected = 12000 + 25 * math.pi * 26
        assert math.isclose(sum(K.volume(shape) for shape in view.part_shapes.values()), expected, abs_tol=.01)
        dialog_action("ok")
        params = window.doc.feature(fid)["params"]
        assert params["end"] == "up_to_face" and params["offset"] == 4 and len(params["regions"]) == 1
        assert params["up_to"]["ref"]["part"] != "missing-part"
        assert not window.doc.errors and math.isclose(volume(), expected, abs_tol=.01)
        capture("F-repair-face-result")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert window.doc.errors == {fid: "Missing face reference"} and math.isclose(volume(), 12000)
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        assert not window.doc.errors and math.isclose(volume(), expected, abs_tol=.01)
        return {"volume_mm3": volume(), "offset_mm": params["offset"]}

    def blend_faces():
        results = {}
        for kind in ("fillet", "chamfer"):
            for preselect in (False, True):
                name = kind + ("-before" if preselect else "-after")
                filename = output / f"slab-{name}-qt.fshape"
                shutil.copyfile(Path(__file__).with_name("stop_slab.fshape"), filename)
                window.open_any(str(filename))
                QTest.qWait(550)
                assert math.isclose(volume(), 12000)
                view.set_standard_view("Top", animate=False)
                assert math.dist(view.cam.back, (0, 0, 1)) < .001
                view.cam.target[:] = (20, 15, 35)
                view.cam.scale = 1.45 * math.hypot(40, 30, 10) / view.height()
                view.update()

                def click(point):
                    x, y = view.cam.to_screen(point)[:2]
                    QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
                    QTest.qWait(240)

                face, edge = (30, 14, 40), (40, 14, 40)
                if preselect:
                    click(face)
                button = toolbar(kind)
                window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
                QTest.mouseClick(button, Qt.LeftButton)
                QTest.qWait(250)
                assert window.dialog.ftype == kind
                field = window.dialog.fields["edges"]
                parameter = window.dialog.widgets["radius" if kind == "fillet" else "distance"]
                type_value(parameter, 1.5)
                QTest.qWait(240)
                if not preselect:
                    x, y = view.cam.to_screen(face)[:2]
                    QTest.mouseMove(view, QPoint(round(x), round(y)))
                    capture(f"E-blend-{kind}-face-hover")
                    click(face)
                assert len(field.items) == 4, (name, field.items)
                click(edge)
                assert len(field.items) == 3, (name, field.items)
                click(edge)
                assert len(field.items) == 4, (name, field.items)
                QTest.mouseClick(field.clear_btn, Qt.LeftButton)
                QTest.qWait(240)
                assert not field.items, (name, field.items)
                click(face)
                assert len(field.items) == 4
                capture(f"E-blend-{name}-preview")
                assert not window.dialog.err.isVisible(), window.dialog.err.text()
                dialog_action("ok")
                assert not window.doc.errors and len(window.doc.features[-1]["params"]["edges"]) == 4
                assert 11000 < volume() < 12000, volume()
                results[name] = volume()
        return results

    def blend_preview_edges():
        results = {}
        for kind in ("fillet", "chamfer"):
            filename = output / f"preview-edge-{kind}-qt.fshape"
            shutil.copyfile(Path(__file__).with_name("stop_slab.fshape"), filename)
            window.open_any(str(filename))
            QTest.qWait(550)
            view.set_standard_view("Top", animate=False)
            view.cam.target[:] = (20, 15, 35)
            view.cam.scale = 1.45 * math.hypot(40, 30, 10) / view.height()
            button = toolbar(kind)
            window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
            QTest.mouseClick(button, Qt.LeftButton)
            QTest.qWait(250)
            field = window.dialog.fields["edges"]
            type_value(window.dialog.widgets["radius" if kind == "fillet" else "distance"], 2)
            for i, world in enumerate(((40, 15, 40), (38, 6, 40)), 1):
                point = QPoint(*(round(v) for v in view.cam.to_screen(world)[:2]))
                QTest.mouseMove(view, point)
                if i == 2:
                    assert view.pick(point.x(), point.y(), kinds={"edge"}).kind == "edge"
                    capture(f"E-{kind}-preview-generated-hover")
                QTest.mouseClick(view, Qt.LeftButton, pos=point)
                QTest.qWait(240)
                assert len(field.items) == i and not window.dialog.err.isVisible(), (kind, field.items)
            capture(f"E-{kind}-preview-generated-selected")
            dialog_action("ok")
            f = window.doc.features[-1]
            refs = [r["c"] for r in f["params"]["edges"]]
            assert len(refs) == 2 and not window.doc.errors
            first = volume()
            choose_feature(f["id"], edit=True)
            assert len(window.dialog.fields["edges"].items) == 2
            type_value(window.dialog.widgets["radius" if kind == "fillet" else "distance"], 1.7)
            dialog_action("ok")
            assert not window.doc.errors and first < volume() < 12000
            results[kind] = {"edges": refs, "volume_mm3": first, "edited_mm3": volume()}
        return results

    def chamfer_modes():
        results = {}
        for name, mode, flip, tangent in (
            ("two", "two", False, True), ("two-flip", "two", True, True),
            ("angle", "angle", False, True), ("angle-flip", "angle", True, True),
            ("local", "equal", False, False), ("tangent", "equal", False, True),
        ):
            source = "rounded_slab.fshape" if mode == "equal" else "stop_slab.fshape"
            filename = output / f"chamfer-{name}-qt.fshape"
            shutil.copyfile(Path(__file__).with_name(source), filename)
            window.open_any(str(filename))
            QTest.qWait(550)
            view.set_standard_view("Top", animate=False)
            view.cam.target[:] = (20, 15, 35)
            view.cam.scale = 1.45 * math.hypot(40, 30, 10) / view.height()
            button = toolbar("chamfer")
            window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
            QTest.mouseClick(button, Qt.LeftButton)
            QTest.qWait(250)
            assert window.dialog.ftype == "chamfer"
            field = window.dialog.fields["edges"]
            widgets = window.dialog.widgets
            choice = widgets["type"]
            choice.setFocus()
            QTest.keyClick(choice, Qt.Key_Home)
            for _ in range(("equal", "two", "angle").index(mode)):
                QTest.keyClick(choice, Qt.Key_Down)
            type_value(widgets["distance"], 1.5)
            if mode != "equal":
                type_value(widgets["distance2" if mode == "two" else "angle"], 3 if mode == "two" else 30)
            for key, value in (("flip", flip), ("tangent", tangent)):
                if widgets[key].isChecked() != value:
                    check = widgets[key]
                    QTest.mouseClick(check, Qt.LeftButton, pos=QPoint(7, check.height() // 2))
                    assert check.isChecked() == value, key
            x, y = view.cam.to_screen((40, 15, 40))[:2]
            QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
            capture(f"E-chamfer-{name}")
            assert len(field.items) == 1 and not window.dialog.err.isVisible(), window.dialog.err.text()
            active = {"edges": field, **{k: widgets[k] for k in ("type", "distance", "distance2", "angle", "flip", "tangent")}}
            order = sorted((k for k, w in active.items() if w.isVisible()), key=lambda k: active[k].mapToGlobal(QPoint()).y())
            preview = sum(K.volume(shape) for shape in view.part_shapes.values())
            dialog_action("ok")
            shape = next(iter(window.doc.state.parts.values())).shape
            assert not window.doc.errors and math.isclose(preview, volume(), abs_tol=.01)
            p = window.doc.features[-1]["params"]
            assert p["type"] == mode and p["flip"] == flip and p["tangent"] == tangent, (name, p)
            results[name] = {"order": order, "volume_mm3": volume(), "centroid": K.mass_props(shape)["centroid"].tolist()}
        return results

    def manual_constraints():
        cases = json.loads(Path(__file__).with_name("manual-constraints.json").read_text(encoding="utf-8"))
        results = {}
        runs = [(case, order) for order in ("before", "after") for case in cases]
        runs += [(case, "mixed") for case in cases if case["kind"] in ("parallel", "symmetric")]
        for case, order in runs:
            kind = case["kind"]
            name = case.get("id", kind) + (f"-{order}" if order != "before" else "")
            new_document()
            sketch_setup()
            for tool, points in case["shapes"]:
                activate_tool(tool)
                for point in points:
                    click_at(point)
                if window.sketcher._editor:
                    QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
            activate_tool("select")
            picks = case["picks"]
            preselected = len(picks) if order == "before" else int(order == "mixed")
            for point in picks[:preselected]:
                click_at(point)
            assert len(window.sketcher.selection) == preselected, name
            capture(f"C-manual-{name}-selected")
            QTest.mouseClick(toolbar(kind), Qt.LeftButton)
            assert len(window.sketcher.selection) == (preselected if order != "before" else 0), name
            for point in picks[preselected:]:
                click_at(point)
            sketch = window.sketcher.sk.to_dict()
            constraints = [c["type"] for c in sketch["constraints"]]
            assert all(t in constraints for t in case["expected"]), (kind, constraints)
            assert not window.sketcher.sk.status["bad"]
            capture(f"C-manual-{name}-solved")
            results[name] = sketch
            dialog_action("cancel")
        return results

    def variable_cases():
        new_document()

        def open_dialog():
            button = toolbar("variable")
            window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
            QTest.mouseClick(button, Qt.LeftButton)
            QTest.qWait(250)
            assert window.dialog.ftype == "measure_value"
            return window.dialog.widgets

        def choose(combo, value):
            QTest.keyClick(combo, Qt.Key_Home)
            for _ in range(next(i for i in range(combo.count()) if combo.itemData(i) == value)):
                QTest.keyClick(combo, Qt.Key_Down)

        results = {}
        for name, kind, expression, unit, expected in (
            ("span", "fixed_length", "2.5", "cm", 25), ("turn", "fixed_angle", str(math.pi / 2), "rad", 90),
            ("pieces", "fixed_number", "2*3", None, 6), ("half", "expression", "#span/2", None, 12.5),
            ("mark", "expression", '"Label A"', None, "Label A"),
        ):
            fields = open_dialog()
            type_value(fields["name"], name)
            choose(fields["mtype"], kind)
            if unit:
                choose(fields["unit" if kind == "fixed_length" else "aunit"], unit)
            type_value(fields["expr"], expression)
            capture(f"C-variable-{name}")
            assert window.dialog.err.isVisible() and window.dialog.err.text().startswith(f"#{name} = "), window.dialog.err.text()
            dialog_action("ok")
            value = window.doc.state.vars[name]
            assert value == expected if isinstance(expected, str) else math.isclose(value, expected, abs_tol=1e-7)
            results[name] = {"value": value, "kind": window.doc.state.var_kinds[name]}
        fields = open_dialog()
        type_value(fields["expr"], "#missing")
        capture("C-variable-invalid")
        assert window.dialog.err.isVisible() and "missing" in window.dialog.err.text(), window.dialog.err.text()
        dialog_action("cancel")
        choose_feature(window.doc.features[0]["id"], edit=True)
        type_value(window.dialog.widgets["expr"], 3)
        dialog_action("ok")
        assert window.doc.state.vars["span"] == 30 and window.doc.state.vars["half"] == 15
        results["recomputed"] = {"value": window.doc.state.vars["half"], "kind": window.doc.state.var_kinds["half"]}
        choose_feature(window.doc.features[3]["id"], edit=True)
        capture("C-variable-edit-result")
        dialog_action("cancel")
        assert open_dialog()["name"].text() == "v"
        dialog_action("ok")
        assert open_dialog()["name"].text() == "v2"
        dialog_action("cancel")
        return results

    def model_origin_axes():
        for view_name, suffix in (("Isometric", "iso"), ("Top", "top")):
            view.set_standard_view(view_name, animate=False)
            capture(f"A-model-origin-{suffix}")

    def cube_turns():
        cube = view.cube
        center = cube._centre(view.width())
        results = {}
        for key, shape in cube._arrows(center):
            view.set_standard_view("Front", animate=False)
            QTest.qWait(70)
            point = shape.pointAtPercent(.5) if key.startswith("roll") else shape.boundingRect().center()
            point = QPoint(round(point.x()), round(point.y()))
            assert cube.pick(view.cam, view.width(), point.x(), point.y()) == key
            QTest.mouseMove(view, point)
            QTest.mouseClick(view, Qt.LeftButton, pos=point)
            QTest.qWait(470)
            results[key] = {"back": view.cam.back.tolist(), "up": view.cam.R[1].tolist()}
            capture(f"A-cube-{key}")
        view.set_standard_view("Isometric", animate=False)
        return results

    def tilted_sketch_picking():
        new_document()
        sketch_setup()
        for y in (-10, -7):
            activate_tool("line")
            for x in (-18, 17):
                click_at((x, y))
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("select")
        center = QPoint(view.width() // 2, view.height() // 2)
        QTest.mousePress(view, Qt.RightButton, pos=center)
        QTest.mouseMove(view, center + QPoint(0, 145))
        QTest.mouseRelease(view, Qt.RightButton, pos=center + QPoint(0, 145))
        assert .3 < view.cam.back[2] < .5, view.cam.back
        lower, upper = pixel((-8, -10)), pixel((-8, -7))
        gap = upper.y() - lower.y()
        assert 7 < abs(gap) < 12, gap
        between = lower + QPoint(0, round(gap * .4))
        ids = list(window.sketcher.sk.entities)
        QTest.mouseMove(view, between)
        capture("A-tilted-sketch-hover")
        assert window.sketcher.hover == ids[0], window.sketcher.hover
        QTest.mouseClick(view, Qt.LeftButton, pos=between)
        assert window.sketcher.selection == [ids[0]], window.sketcher.selection
        capture("A-tilted-sketch-selection")
        QTest.keyClick(view, Qt.Key_Delete)
        start = pixel((-18, -7)) - QPoint(0, 6)
        end = pixel((-15, -7)) - QPoint(0, 6)
        QTest.mousePress(view, Qt.LeftButton, pos=start)
        QTest.mouseMove(view, end)
        QTest.qWait(120)
        QTest.mouseRelease(view, Qt.LeftButton, pos=end)
        capture("A-tilted-sketch-endpoint")
        sketch = window.sketcher.sk
        assert list(sketch.entities) == ids[1:], sketch.entities
        line = sketch.entities[ids[1]]
        assert math.dist(sketch.points[line["p1"]], (-15, -7)) < .3
        assert math.dist(sketch.points[line["p2"]], (17, -7)) < .3
        result = sketch.to_dict()
        dialog_action("cancel")
        return result

    def orbit_in_sketch():
        new_document()
        sketch_setup()
        start = QPoint(view.width() // 2, view.height() // 2)
        end = start + QPoint(70, 45)
        QTest.mousePress(view, Qt.RightButton, pos=start)
        QTest.mouseMove(view, end)
        QTest.mouseRelease(view, Qt.RightButton, pos=end)
        assert math.dist(view.cam.back, (0, 0, 1)) > .2
        back, up = view.cam.back.tolist(), view.cam.R[1].tolist()
        button = toolbar("point")
        window.tool_stack.currentWidget().area.ensureWidgetVisible(button)
        activate_tool("point")
        click_at((14, -8))
        capture("A-sketch-orbit")
        window.activateWindow()
        view.setFocus()
        QTest.qWait(120)
        QTest.keyClick(view, Qt.Key_N)
        QTest.qWait(450)
        normal = view.cam.back.tolist()
        assert math.dist(normal, (0, 0, 1)) < .001
        capture("A-sketch-orbit-normal")
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        point = next(e for e in sketch["entities"].values() if e["type"] == "point")
        coords = sketch["points"][point["p"]]
        assert math.dist(coords, (14, -8)) < .3
        return {"back": back, "up": up, "point": coords, "normal": normal}

    def sloped_face_sketch():
        new_document()
        sketch_setup()
        activate_tool("rect")
        click_at((-10, -10))
        click_at((10, 10))
        if window.sketcher._editor:
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        dialog_action("ok")
        QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
        QTest.qWait(300)
        assert window.dialog.ftype == "extrude"
        if not window.dialog.feature["params"]["regions"]:
            x, y = view.cam.to_screen((0, 0, 0))[:2]
            QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        widgets = window.dialog.widgets
        type_value(widgets["depth"], 10)
        QTest.mouseClick(widgets["draft"], Qt.LeftButton)
        type_value(widgets["draft_angle"], 15)
        capture("A-sloped-extrude")
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        dialog_action("ok")
        shaped = volume()
        assert shaped > 0 and len(window.doc.features) == 2 and not window.doc.errors, (
            shaped, window.doc.features, window.doc.errors)
        view.set_standard_view("Front", animate=False)
        QTest.keyClick(view, Qt.Key_Space)
        assert not view.selection, view.selection
        QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
        QTest.qWait(180)
        assert window.sketch_waiting_for_plane, (window.mode, view.selection)
        angle = math.radians(15)
        x, y = view.cam.to_screen((0, -10 + 5 * math.tan(angle), 5))[:2]
        QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(round(x), round(y)))
        QTest.qWait(550)
        assert window.sketcher is not None
        assert window.sk_ctx["feature"]["params"]["plane"]["kind"] == "face"
        normal = view.cam.back.tolist()
        assert math.dist(normal, (0, -math.cos(angle), math.sin(angle))) < 1e-5, normal
        capture("A-sketch-sloped-face")
        dialog_action("cancel")
        assert len(window.doc.features) == 2 and math.isclose(volume(), shaped)
        return {"normal": normal, "volume_mm3": shaped}

    def tilt_sketch_horizontally():
        center = QPoint(view.width() // 2, view.height() // 2)
        QTest.mousePress(view, Qt.RightButton, pos=center)
        QTest.mouseMove(view, center - QPoint(145, 0))
        QTest.mouseRelease(view, Qt.RightButton, pos=center - QPoint(145, 0))
        assert view.cam.back[0] > 0 and .3 < view.cam.back[2] < .5, view.cam.back

    def tilted_sketch_snapping():
        data = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        data["features"] = data["features"][:2]
        filename = output / "tilted-snap-box-qt.fshape"
        filename.write_text(json.dumps(data), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and math.isclose(volume(), 12000)
        sketch_setup()
        activate_tool("point")
        click_at((32, 22))
        tilt_sketch_horizontally()
        for u, v, dx, name in ((40, 30, 6, "corner"), (40, 18, 5, "edge")):
            at = pixel((u, v)) + QPoint(dx, 0)
            QTest.mouseMove(view, at)
            capture(f"A-tilted-snap-{name}")
            QTest.mouseClick(view, Qt.LeftButton, pos=at)
        activate_tool("line")
        start, end = (pixel(uv) + QPoint(5, 0) for uv in ((32, 22), (32, 7)))
        QTest.mouseMove(view, start)
        capture("A-tilted-snap-sketch-point")
        QTest.mouseClick(view, Qt.LeftButton, pos=start)
        QTest.mouseMove(view, end)
        capture("A-tilted-snap-guide")
        QTest.mouseClick(view, Qt.LeftButton, pos=end)
        QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("point")
        shift_disables_snap = hasattr(window.sketcher, "snap_enabled")
        at = pixel((40, 6)) + QPoint(5, 0)
        QTest.mouseClick(view, Qt.LeftButton, Qt.ShiftModifier, pos=at)
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        start_id, corner_id, edge_id, free_id = (e["p"] for e in sketch["entities"].values() if e["type"] == "point")
        (line_id, line), = ((i, e) for i, e in sketch["entities"].items() if e["type"] == "line" and not e["construction"])
        coords = sketch["points"]
        constraints = sketch["constraints"]
        assert line["p1"] == start_id, (line, start_id)
        assert any(c["type"] == "vertical" and c["refs"] == [line_id] for c in constraints), constraints
        assert any(c["type"] == "fix" and c["refs"] == [corner_id] for c in constraints), constraints
        assert any(c["type"] == "point_on" and c["refs"][0] == edge_id for c in constraints), constraints
        assert math.dist(coords[corner_id], (40, 30)) < .01
        assert math.dist(coords[edge_id], (40, 18)) < .3
        if shift_disables_snap:
            assert all(free_id not in c["refs"] for c in constraints), constraints
            assert coords[free_id][0] > 41, coords[free_id]
        else:
            assert any(c["type"] == "point_on" and c["refs"][0] == free_id for c in constraints), constraints
            assert abs(coords[free_id][0]-40) < 1e-6, coords[free_id]
        return {"start": coords[start_id], "end": coords[line["p2"]], "corner": coords[corner_id],
                "edge": coords[edge_id], "free": coords[free_id], "shift_disables_snap": shift_disables_snap}

    def snap_settings_cases():
        menu = next((m for m in window.findChildren(QMenu) if m.title() == tr("Smart snapping")), None)
        if menu is None:
            return None
        sensitivity = next(a.menu() for a in menu.actions() if a.menu() and a.text() == tr("Snap sensitivity"))
        levels = {a.text(): a for a in sensitivity.actions()}
        special = next(a for a in menu.actions() if a.text() == tr("Special points"))

        def draw_line(start, end, offset=0):
            activate_tool("line")
            click_at(start)
            target = pixel(end) + QPoint(offset, 0)
            QTest.mouseMove(view, target)
            QTest.mouseClick(view, Qt.LeftButton, pos=target)
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)

        results = {}
        try:
            for name, title, point_offset, guide_offset in (("low", "Low", 8, 6), ("medium", "Medium", 8, 6), ("high", "High", 10, 8)):
                new_document()
                sketch_setup()
                levels[tr(title)].trigger()
                draw_line((-22, -14), (10, -14))
                activate_tool("point")
                target = pixel((-6, -14)) - QPoint(0, point_offset)
                QTest.mouseMove(view, target)
                QTest.mouseClick(view, Qt.LeftButton, pos=target)
                draw_line((16, 8), (16, -16), guide_offset)
                capture(f"A-snap-sensitivity-{name}")
                dialog_action("ok")
                sketch = window.doc.features[-1]["params"]["sketch"]
                point = next(e["p"] for e in sketch["entities"].values() if e["type"] == "point")
                (source, _), (line_id, line) = ((i, e) for i, e in sketch["entities"].items() if e["type"] == "line")
                midpoint = any(c["type"] == "midpoint" and c["refs"] == [point, source] for c in sketch["constraints"])
                vertical = any(c["type"] == "vertical" and c["refs"] == [line_id] for c in sketch["constraints"])
                assert midpoint == vertical == (name != "low"), sketch["constraints"]
                if name == "low":
                    assert all(point not in c["refs"] for c in sketch["constraints"]), sketch["constraints"]
                results[name] = {"midpoint": midpoint, "vertical": vertical, "point": sketch["points"][point],
                                 "end": sketch["points"][line["p2"]]}
            data = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
            data["features"] = data["features"][:2]
            filename = output / "snap-settings-box-qt.fshape"
            filename.write_text(json.dumps(data), encoding="utf-8")
            window.open_any(str(filename))
            QTest.qWait(550)
            assert not window.doc.errors and math.isclose(volume(), 12000)
            sketch_setup()
            assert levels[tr("High")].isChecked() and special.isChecked()
            special.trigger()
            activate_tool("point")
            QTest.mouseClick(view, Qt.LeftButton, pos=pixel((40, 30)) + QPoint(5, 0))
            capture("A-snap-special-points-disabled")
            dialog_action("ok")
            sketch = window.doc.features[-1]["params"]["sketch"]
            point = next(e["p"] for e in sketch["entities"].values() if e["type"] == "point")
            assert [c["type"] for c in sketch["constraints"]] == ["fix"]
            results["corner"] = sketch["points"][point]
            assert math.dist(results["corner"], (40, 30)) < 1e-6
        finally:
            levels[tr("Medium")].trigger()
            special.setChecked(True)
        return results

    def text_engrave():
        fixture = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        fixture["features"] = fixture["features"][:2]
        filename = output / "engraving-blank-qt.fshape"
        filename.write_text(json.dumps(fixture), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and abs(volume() - 12000) < 1e-5
        sketch_setup()
        activate_tool("text")
        expression = ' "Ф"' + ' + ""' * 65 + ' + "8" '
        text = {"text": "Ф8", "textExpression": expression, "font": "Liberation Sans",
                "textStyle": {"size": 12, "angle": 0, "bold": False, "italic": False}}
        QTimer.singleShot(200, lambda: accept_cad_text(text, "G-text-engrave"))
        click_at((5, 5))
        defaults = []

        def check_size(expected):
            def cancel_text():
                dialog = app.activeModalWidget()
                try:
                    size = dialog.findChildren(QDoubleSpinBox)[0]
                    defaults.append(size.value())
                    size.setValue(24)
                finally:
                    dialog.reject()
            QTimer.singleShot(200, cancel_text)
            click_at((27, 17))
            assert defaults[-1] == expected, defaults

        check_size(12)
        check_size(12)
        dialog_action("ok")
        feature = window.doc.features[-1]
        saved_text = next(e for e in feature["params"]["sketch"]["entities"].values() if e["type"] == "text")
        assert saved_text["expr"] == expression and saved_text["text"] == "Ф8"
        sketch_id = feature["id"]
        sketch = window.doc.state.sketches[sketch_id]
        assert len(sketch.regions) == 2
        area = sum(K.face_info(face)["area"] for face in sketch.regions)
        wanted = 12000 - 2*area
        QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
        QTest.qWait(350)
        choose_feature(sketch_id)
        button = next(b for b in window.dialog.findChildren(QToolButton, "segment")
                      if b.isVisible() and b.property("value") == "remove")
        QTest.mouseClick(button, Qt.LeftButton)
        type_value(window.dialog.widgets["depth"], 2)
        QTest.qWait(550)
        assert not window.dialog.err.isVisible(), window.dialog.err.text()
        measured = sum(K.volume(shape) for shape in view.part_shapes.values())
        assert abs(measured - wanted) < .01, (measured, wanted)
        capture("G-text-engrave-preview")
        dialog_action("ok")
        assert abs(volume() - wanted) < .01 and not window.doc.errors, (volume(), wanted, window.doc.errors)
        view.set_standard_view("Bottom", animate=False)
        QTest.qWait(120)
        capture("G-text-engrave-result")
        sketch_setup()
        activate_tool("text")
        check_size(10)
        dialog_action("cancel")
        return {"defaults": defaults, "area": area, "volume": volume(), "resolved_text": saved_text["text"]}

    def center_arc_preview():
        new_document()
        sketch_setup()
        activate_tool("point")
        click_at((0, 16))
        activate_tool("arc_center")
        click_at((0, 0))
        click_at((10, 0))
        before = view.grabFramebuffer()
        QTest.mouseMove(view, pixel((0, 16)))
        QTest.qWait(250)
        after = view.grabFramebuffer()

        def changed(radius):
            q = radius / math.sqrt(2)
            pos = pixel((q, q))
            for i in range(-2, 3):
                for j in range(-2, 3):
                    a = before.pixelColor(pos.x() + i, pos.y() + j)
                    b = after.pixelColor(pos.x() + i, pos.y() + j)
                    if sum(abs(x - y) for x, y in zip(a.getRgb()[:3], b.getRgb()[:3])) > 90:
                        return True
            return False

        assert changed(10) and not changed(13)
        capture("B-center-arc-preview-radius")
        click_at((0, 16))
        sketch = window.sketcher.sk
        arc_id, arc = next((i, e) for i, e in sketch.entities.items() if e["type"] == "arc")
        point = next(e["p"] for e in sketch.entities.values() if e["type"] == "point")
        assert arc["p2"] == point
        dialog_action("ok")
        saved = window.doc.features[-1]["params"]["sketch"]
        arc = saved["entities"][arc_id]
        assert arc["p2"] == point
        radius = math.dist(saved["points"][arc["c"]], saved["points"][arc["p1"]])
        assert abs(radius - 13) < .15
        return {"initial": 10, "solved_visible": False, "radius": radius}

    def arc_model_snaps():
        def start_on_model(name):
            data = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
            data["features"] = data["features"][:2]
            filename = output / f"{name}-model-box-qt.fshape"
            filename.write_text(json.dumps(data), encoding="utf-8")
            window.open_any(str(filename))
            QTest.qWait(550)
            assert not window.doc.errors and math.isclose(volume(), 12000)
            sketch_setup()

        def finish():
            if window.sketcher._editor:
                QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
            dialog_action("ok")
            return window.doc.features[-1]["params"]["sketch"]

        start_on_model("tangent")
        activate_tool("line")
        click_at((6, 8))
        click_at((22, 8))
        QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("arc_tan")
        click_at((22, 8))
        end = pixel((40, 8)) + QPoint(4, -5)
        QTest.mouseMove(view, end)
        capture("B-tangent-model-edge-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=end)
        if window.sketcher._editor:
            QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        for action, count in (("undo", 0), ("redo", 1)):
            QTest.mouseClick(toolbar(action), Qt.LeftButton)
            assert sum(c["type"] == "point_on" for c in window.sketcher.sk.constraints) == count
        capture("B-tangent-model-edge-result")
        sketch = finish()
        arc = next(e for e in sketch["entities"].values() if e["type"] == "arc" and not e.get("helper"))
        line = next(e for e in sketch["entities"].values() if e["type"] == "line" and not e["construction"])
        assert arc["p1"] == line["p2"]
        constraints = sketch["constraints"]
        assert any(c["type"] == "normal_at" and c["refs"][2] == arc["p1"] for c in constraints)
        assert any(c["type"] == "point_on" and c["refs"][0] == arc["p2"] and
                   sketch["entities"][c["refs"][1]].get("helper") for c in constraints)
        tangent = {name: sketch["points"][arc[pid]] for name, pid in (("start", "p1"), ("end", "p2"))}
        assert abs(tangent["end"][0] - 40) < 1e-6 and tangent["end"][1] > tangent["start"][1] + .4

        start_on_model("ellipse")
        activate_tool("ellipse_arc")
        for u, v, dx in ((40, 30, 4), (40, 19, 4), (49, 30, 0), (40, 19, 0), (49, 30, 0)):
            at = pixel((u, v)) + QPoint(dx, 0)
            QTest.mouseMove(view, at)
            QTest.mouseClick(view, Qt.LeftButton, pos=at)
        capture("B-ellipse-arc-model-anchors")
        ellipse = finish()
        arc = next(e for e in ellipse["entities"].values() if e["type"] == "ellipse_arc")
        assert any(c["type"] == "fix" and c["refs"][0] == arc["c"] for c in ellipse["constraints"])
        assert any(c["type"] == "point_on" and c["refs"][0] == arc["a"] for c in ellipse["constraints"])

        start_on_model("center")
        activate_tool("arc_center")
        for u, v, dx, dy in ((40, 30, 4, 0), (40, 20, 4, 0), (30, 30, 0, -4)):
            at = pixel((u, v)) + QPoint(dx, dy)
            QTest.mouseMove(view, at)
            if u == 30:
                capture("B-center-arc-model-preview")
            QTest.mouseClick(view, Qt.LeftButton, pos=at)
        center = finish()
        arc = next(e for e in center["entities"].values() if e["type"] == "arc" and not e.get("helper"))
        assert any(c["type"] == "fix" and c["refs"][0] == arc["c"] for c in center["constraints"])
        ends = {arc["p1"], arc["p2"]}
        (attached,) = [c["refs"] for c in center["constraints"] if c["type"] == "point_on" and c["refs"][0] in ends]
        assert center["entities"][attached[1]].get("helper")
        assert abs(center["points"][attached[0]][0] - 40) < 1e-6
        projected = next(iter(ends - {attached[0]}))
        assert math.dist(center["points"][projected], (30, 30)) < .3
        return {"tangent": tangent, "ellipse": ellipse, "center": center}

    def conic_expression():
        new_document()
        feature = window.doc.make_feature("variable")
        feature["params"].update(name="rho", expr="0.6")
        window.doc.add_feature(feature)
        assert not window.doc.errors
        sketch_setup()
        activate_tool("conic")
        for point in ((-16, -6), (14, -6), (-1, 11)):
            click_at(point)
        field = window.sketcher._editor
        assert field is not None and float(field.text()) == .5
        type_value(field, "#rho")
        QTest.keyClick(field, Qt.Key_Return)

        def conic():
            return next(e for e in window.sketcher.sk.entities.values() if e["type"] == "spline")

        assert conic()["rho"] == .6 and abs(conic()["weights"][1] - 1.5) < 1e-8
        activate_tool("select")
        QTest.mouseDClick(view, Qt.LeftButton, pos=pixel((-1, 4.2)))
        field = window.sketcher._editor
        assert field is not None and float(field.text()) == .6
        type_value(field, 1)
        assert "Rho must" in window.sketcher._prompt_label
        assert conic()["rho"] == .6
        capture("B-conic-invalid-edit")
        type_value(field, .5)
        QTest.keyClick(field, Qt.Key_Return)
        assert conic()["rho"] == .5
        capture("B-conic-recovered-edit")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert conic()["rho"] == .6
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        for current, value in ((.5, "0.000001"), (.000001, "0.999999")):
            QTest.mouseDClick(view, Qt.LeftButton, pos=pixel((-1, -6+17*current)))
            field = window.sketcher._editor
            assert field is not None and conic()["rho"] == current
            type_value(field, value)
            QTest.keyClick(field, Qt.Key_Return)
            assert conic()["rho"] == float(value)
        QTest.mouseDClick(view, Qt.LeftButton, pos=pixel((-1, -6+17*.999999)))
        field = window.sketcher._editor
        assert field is not None and conic()["rho"] == .999999
        capture("B-conic-precise-rho")
        QTest.keyClick(field, Qt.Key_Return)
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        curve = next(e for e in sketch["entities"].values() if e["type"] == "spline")
        assert curve["rho"] == .999999 and curve["weights"] == [1, curve["rho"]/(1-curve["rho"]), 1] and curve["poles"]
        return sketch

    def hexagon_cases():
        results = {}
        for name, corner, angle, orientation, side in (
            ("click", (12, 0), 0.0, "horizontal", 1),
            ("drag", (12, 7), math.pi/6, "vertical", 5),
            ("free", (-12, -4), math.atan2(-4, -12), None, None),
        ):
            new_document()
            sketch_setup()
            # This dedicated native tool is available to the sketcher, while the toolbar exposes Polygon.
            window._sk_tool("hexagon")
            assert window.sketcher.tool == "hexagon"
            if name == "drag":
                start, end = pixel((0, 0)), pixel(corner)
                QTest.mouseMove(view, start)
                QTest.mousePress(view, Qt.LeftButton, pos=start)
                QTest.mouseMove(view, end)
                capture(f"B-hexagon-{name}-live-size")
                QTest.mouseRelease(view, Qt.LeftButton, pos=end)
            else:
                click_at((0, 0))
                click_at((0, 0))
                assert not window.sketcher.sk.entities
                QTest.mouseMove(view, pixel(corner))
                capture(f"B-hexagon-{name}-live-size")
                click_at(corner)
            editor = window.sketcher._editor
            assert editor is not None
            offered = float(editor.text())
            assert abs(offered - math.hypot(*corner)*math.sqrt(3)) < .2
            capture(f"B-hexagon-{name}-dimension")
            type_value(editor, 24)
            QTest.keyClick(editor, Qt.Key_Return)
            capture(f"B-hexagon-{name}-result")
            dialog_action("ok")
            sketch = window.doc.features[-1]["params"]["sketch"]
            sides = [eid for eid, entity in sketch["entities"].items() if entity["type"] == "line"]
            assert len(sides) == 6
            level = [(c["type"], c["refs"]) for c in sketch["constraints"] if c["type"] in ("horizontal", "vertical")]
            assert level == ([(orientation, [sides[side]])] if orientation else [])
            size = next(c for c in sketch["constraints"] if c["type"] == "distance")
            assert size["value"] == 24
            bisector = angle + math.pi/6
            x, y = size["pos"]
            assert abs(math.atan2(y, x) - math.atan2(math.sin(bisector), math.cos(bisector))) < .03
            results[name] = {"offered": offered, "offerPos": size["pos"], "sketch": sketch}
        return results

    def midline_model():
        fixture = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        fixture["features"] = fixture["features"][:2]
        filename = output / "midline-blank-qt.fshape"
        filename.write_text(json.dumps(fixture), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and abs(volume() - 12000) < 1e-5
        sketch_setup()
        middle = (24, 10)
        activate_tool("point")
        click_at(middle)
        activate_tool("line_mid")
        click_at(middle)
        click_at(middle)
        target = pixel((40, 10)) + QPoint(4, -5)
        QTest.mouseMove(view, target)
        capture("B-midline-model-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        editor = window.sketcher._editor
        assert editor is not None
        offered = float(editor.text())
        assert abs(offered - 32) < .2, offered
        type_value(editor, 34)
        QTest.keyClick(editor, Qt.Key_Return)
        capture("B-midline-model-dimension")
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        point = next(e["p"] for e in sketch["entities"].values() if e["type"] == "point")
        line_id, line = next((key, e) for key, e in sketch["entities"].items()
                             if e["type"] == "line" and not e.get("construction"))
        end, edge_id = next(c["refs"] for c in sketch["constraints"]
                            if c["type"] == "point_on" and c["refs"][0] in (line["p1"], line["p2"]))
        assert sketch["entities"][edge_id]["helper"]
        assert abs(sketch["points"][end][0] - 40) < 1e-6
        assert any(c["type"] == "midpoint" and c["refs"] == [point, line_id] for c in sketch["constraints"])
        assert any(c["type"] == "horizontal" and c["refs"] == [line_id] for c in sketch["constraints"])
        assert any(c["type"] == "distance" and c["refs"] == [line_id] and c["value"] == 34
                   for c in sketch["constraints"])
        return {"offered": offered, "sketch": sketch}

    def spline_model_guide():
        fixture = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        fixture["features"] = fixture["features"][:2]
        filename = output / "spline-blank-qt.fshape"
        filename.write_text(json.dumps(fixture), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and abs(volume() - 12000) < 1e-5
        sketch_setup()
        activate_tool("point")
        click_at((16, 18))
        activate_tool("spline_cp")
        for point in ((16, 18), (24, 24), (31, 23)):
            click_at(point)
        QTest.mouseMove(view, pixel((16, 18)) + QPoint(4, 0))
        target = pixel((40, 18)) + QPoint(4, -5)
        QTest.mouseMove(view, target)
        capture("B-control-spline-model-guide-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        QTest.keyClick(view, Qt.Key_Return)
        sketch = window.sketcher.sk
        spline = next(e for e in sketch.entities.values() if e["type"] == "spline")
        moved = spline["pts"][1]
        origin = tuple(sketch.points[moved])
        activate_tool("select")
        start, finish = pixel(origin), pixel((25, 11))
        QTest.mouseMove(view, start)
        QTest.mousePress(view, Qt.LeftButton, pos=start)
        QTest.mouseMove(view, finish)
        QTest.mouseRelease(view, Qt.LeftButton, pos=finish)
        assert math.dist(window.sketcher.sk.points[moved], (25, 11)) < .3
        capture("B-control-spline-model-guide-dragged")
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        assert math.dist(window.sketcher.sk.points[moved], origin) < .01
        QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        spline = next(e for e in sketch["entities"].values() if e["type"] == "spline")
        assert spline["poles"] and not spline["closed"] and len(spline["pts"]) == 4
        start, moved, _, end = spline["pts"]
        point = next(e for e in sketch["entities"].values() if e["type"] == "point")
        assert start == point["p"]
        assert any(c["type"] == "horizontal" and {start, end} <= set(c["refs"]) for c in sketch["constraints"])
        edge = next(sketch["entities"][c["refs"][1]] for c in sketch["constraints"]
                    if c["type"] == "point_on" and c["refs"][0] == end)
        assert edge["helper"] and all(abs(sketch["points"][edge[key]][0] - 40) < 1e-6 for key in ("p1", "p2"))
        assert math.dist(sketch["points"][moved], (25, 11)) < .3
        return sketch

    def slot_model_guide():
        data = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        data["features"] = data["features"][:2]
        filename = output / "slot-guide-qt.fshape"
        filename.write_text(json.dumps(data), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and math.isclose(volume(), 12000)
        sketch_setup()
        activate_tool("point")
        click_at((16, 18))
        activate_tool("slot")
        QTest.mouseClick(view, Qt.LeftButton, pos=pixel((16, 18)) + QPoint(4, 0))
        target = pixel((40, 18)) + QPoint(4, -5)
        QTest.mouseMove(view, target)
        capture("D-slot-model-guide-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        editor = window.sketcher._editor
        assert editor is not None
        type_value(editor, 6)
        QTest.keyClick(editor, Qt.Key_Return)
        capture("D-slot-model-guide-result")
        for action, expected in (("undo", 0), ("redo", 1)):
            QTest.mouseClick(toolbar(action), Qt.LeftButton)
            assert sum(c["type"] == "point_on" for c in window.sketcher.sk.constraints) == expected
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        start = next(e["p"] for e in sketch["entities"].values() if e["type"] == "point")
        axis = next(e for e in sketch["entities"].values() if e["type"] == "line" and e["construction"] and e["p1"] == start)
        a, b = (sketch["points"][axis[key]] for key in ("p1", "p2"))
        radius = next(c["value"] for c in sketch["constraints"] if c["type"] == "radius")
        assert radius == 3 and abs(a[1]-b[1]) < .02 and abs(b[0]-40) < 1e-6
        return {"start": a, "end": b, "width": 2*radius}

    def overlapping_sketch_curves():
        new_document()
        sketch_setup()
        for tool, points in (
            ("line", ((-23, 10.7), (22, 10.7))),
            ("circle", ((-4, -2), (8, -2))),
            ("line", ((29, 3), (29, 18))),
        ):
            activate_tool(tool)
            for point in points:
                click_at(point)
            if window.sketcher._editor:
                QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        sk = window.sketcher.sk
        for tool, point, rejected in (
            ("split", (-4, 10), True),
            ("extend", (20, 10.7), False),
            ("extend", (-4, 10), True),
            ("split", (14, 10.7), False),
        ):
            activate_tool(f"sk_{tool}")
            target = pixel(point)
            QTest.mouseMove(view, target)
            if rejected:
                before = sk.to_dict()
                capture(f"D-{tool}-overlapping-circle-hover")
            QTest.mouseClick(view, Qt.LeftButton, pos=target)
            if rejected:
                assert sk.to_dict() == before, tool
                assert window.sketcher._flashing, tool
                capture(f"D-{tool}-overlapping-circle-rejected")
        assert sum(e["type"] == "line" for e in sk.entities.values()) == 3
        assert sum(c["type"] == "point_on" for c in sk.constraints) == 1
        dialog_action("ok")
        return window.doc.features[-1]["params"]["sketch"]

    def model_edge_dimension(raised=False):
        stage = "C-raised-model-edge" if raised else "C-model-edge"
        data = json.loads(Path(__file__).with_name("stop_slab.fshape").read_text(encoding="utf-8"))
        data["features"] = data["features"][:2]
        filename = output / ("raised-dimension-box-qt.fshape" if raised else "dimension-box-qt.fshape")
        filename.write_text(json.dumps(data), encoding="utf-8")
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and len(window.doc.features) == 2 and math.isclose(volume(), 12000)
        sketch_setup()
        assert len(view.parts) == 1
        if not raised:
            capture("A-sketch-model-context")
        activate_tool("point")
        click_at((32, 15))
        tilt_sketch_horizontally()
        if not raised:
            activate_tool("dimension")
            QTest.mouseClick(view, Qt.LeftButton, pos=pixel((40, 30)) + QPoint(5, 0))
            sk = window.sketcher.sk
            [fixed] = sk.constraints
            assert fixed["type"] == "fix" and math.dist(sk.points[fixed["refs"][0]], (40, 30)) < 1e-6
            capture("C-tilted-model-corner-picked")
            activate_tool("select")
            QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
            assert not window.sketcher.sk.constraints
        activate_tool("dimension")
        click_at((32, 15))
        target = pixel((40, 18)) + QPoint(5, 0)
        if raised:
            x, y = view.cam.to_screen((40, 18, 10))[:2]
            target = QPoint(round(x), round(y))
            assert abs(target.x() - pixel((40, 18)).x()) > 30
            hit = view.pick(target.x(), target.y(), kinds={"edge"})
            assert hit is not None, target
            part, index = hit.key
            samples = K.discretize_edge(K.edges(view.part_shapes[part])[index])
            assert all(abs(q[0] - 40) < 1e-6 and abs(q[2] - 10) < 1e-6 for q in samples), samples
            QTest.mouseMove(view, target)
            capture(f"{stage}-hovered")
            assert view.hover == hit, (view.hover, hit)
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        sk = window.sketcher.sk
        assert [c["type"] for c in sk.constraints] == ["fix", "fix"]
        capture(f"{stage}-picked")
        QTest.mouseMove(view, pixel((35, 23)))
        capture(f"{stage}-dim-preview")
        click_at((35, 23))
        editor = window.sketcher._editor
        assert editor is not None
        type_value(editor, 12)
        QTest.keyClick(editor, Qt.Key_Return)
        capture(f"{stage}-dim-result")

        def counts():
            return [c["type"] for c in window.sketcher.sk.constraints]

        for expected in (["fix", "fix", "distance"], ["fix", "fix"], []):
            QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
            assert counts() == expected
        for expected in (["fix", "fix"], ["fix", "fix", "distance"], ["fix", "fix", "distance"]):
            QTest.mouseClick(toolbar("redo"), Qt.LeftButton)
            assert counts() == expected
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        dimension = next(c for c in sketch["constraints"] if c["type"] == "distance")
        point = sketch["points"][dimension["refs"][0]]
        assert dimension["value"] == 12 and math.dist(point, (28, 15)) < .3
        return {"length": dimension["value"], "point": point,
                "constraints": [c["type"] for c in sketch["constraints"]]}

    def raised_rim_dimension(edge_on=False):
        stage = "C-edge-on-rim" if edge_on else "C-raised-rim"
        start, label, value = ((6, 16), (16, 14), 8) if edge_on else ((22, 0), (12, -10), 18)
        filename = Path(__file__).with_name("raised_rim.fshape")
        if edge_on:
            copy = output / "edge-on-rim-qt.fshape"
            shutil.copyfile(filename, copy)
            filename = copy
        window.open_any(str(filename))
        QTest.qWait(550)
        assert not window.doc.errors and math.isclose(volume(), 1440*math.pi)
        sketch_setup("Front" if edge_on else "Top")
        activate_tool("point")
        click_at(start)
        if not edge_on:
            tilt_sketch_horizontally()
        activate_tool("dimension")
        click_at(start)
        q = 12/math.sqrt(2)
        x, y = view.cam.to_screen((6, 0, 10) if edge_on else (q, q, 10))[:2]
        target = QPoint(round(x), round(y))
        hit = view.pick(target.x(), target.y(), kinds={"edge"})
        assert hit is not None, target
        part, index = hit.key
        info = K.edge_info(K.edges(view.part_shapes[part])[index])
        assert info.get("r") == 12 and math.dist(info["center"], (0, 0, 10)) < 1e-6, info
        QTest.mouseMove(view, target)
        capture(f"{stage}-hover")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        assert [c["type"] for c in window.sketcher.sk.constraints] == ["fix", "fix" if edge_on else "radius"]
        click_at(label)
        editor = window.sketcher._editor
        assert editor is not None
        type_value(editor, value)
        QTest.keyClick(editor, Qt.Key_Return)
        capture(f"{stage}-dimension")
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        dimension = next(c for c in sketch["constraints"] if c["type"] == "distance")
        point = sketch["points"][dimension["refs"][0]]
        assert dimension["value"] == value
        if edge_on:
            line = sketch["entities"][dimension["refs"][1]]
            a, b = (sketch["points"][line[key]] for key in ("p1", "p2"))
            assert line["construction"] and line["type"] == "line"
            assert abs(a[1]-10) < 1e-6 and abs(b[1]-10) < 1e-6 and abs(abs(a[0]-b[0])-24) < .1
            assert math.dist(point, (6, 18)) < .3, point
            return {"length": dimension["value"], "span": abs(a[0]-b[0]), "point": point}
        circle = next(e for e in sketch["entities"].values() if e["type"] == "circle" and e["construction"])
        assert circle["r"] == 12 and dimension["refs"][1] == circle["c"]
        assert math.dist(point, (18, 0)) < .3, point
        return {"length": dimension["value"], "radius": circle["r"], "point": point}

    def adjacent_model_edges():
        window.open_any(str(Path(__file__).with_name("adjacent_edges.fshape")))
        QTest.qWait(550)
        assert not window.doc.errors and math.isclose(volume(), 13500)
        sketch_setup()
        activate_tool("point")
        click_at((5, 18))
        activate_tool("dimension")
        click_at((5, 18))
        a, y = view.cam.to_screen((10, 18, 10))[:2]
        target = QPoint(round(a), round(y))
        view.cam.pan(target.x()-.3-a, 0)
        view.update()
        QTest.qWait(100)
        a = view.cam.to_screen((10, 18, 10))[0]
        b = view.cam.to_screen((10.1, 18, 35))[0]
        assert .05 < target.x()-a < b-target.x() < .5, (a, b, target)
        hit = view.pick(target.x(), target.y(), kinds={"edge"})
        assert hit is not None, target
        part, index = hit.key
        samples = K.discretize_edge(K.edges(view.part_shapes[part])[index])
        assert all(abs(q[0]-10) < 1e-6 for q in samples), (part, samples)
        QTest.mouseMove(view, target)
        capture("C-adjacent-edge-hovered")
        QTest.mouseClick(view, Qt.LeftButton, pos=target)
        click_at((15, 24))
        editor = window.sketcher._editor
        assert editor is not None
        QTest.keyClick(editor, Qt.Key_Escape)
        capture("C-adjacent-edge-dimension")
        dialog_action("ok")
        sketch = window.doc.features[-1]["params"]["sketch"]
        dimension = next(c for c in sketch["constraints"] if c["type"] == "distance")
        line = sketch["entities"][dimension["refs"][1]]
        edge_x = sketch["points"][line["p1"]][0]
        assert abs(edge_x-10) < 1e-6, edge_x
        return {"edgeX": edge_x, "length": dimension["value"]}

    def coincident_model_edges():
        source = json.loads(Path(__file__).with_name("coincident_edges.fshape").read_text(encoding="utf-8"))
        results = {}
        for name, offset, expected in (("inside", -2, "F2:p1"), ("outside", 2, "F2:p1"), ("front-hidden", -2, "F4:p1")):
            data = {**source, "hidden": ["F2:p1"]} if name == "front-hidden" else source
            filename = output / f"coincident-edge-{name}-qt.fshape"
            filename.write_text(json.dumps(data), encoding="utf-8")
            window.open_any(str(filename))
            QTest.qWait(550)
            assert not window.doc.errors and math.isclose(volume(), 24000)
            sketch_setup()
            activate_tool("point")
            click_at((32, 15))
            activate_tool("dimension")
            click_at((32, 15))
            target = pixel((40, 18)) + QPoint(offset, 0)
            QTest.mouseMove(view, target)
            capture(f"C-coincident-edge-{name}-hover")
            hit = view.hover
            assert hit is not None and hit.kind == "edge" and hit.key[0] == expected, hit
            QTest.mouseClick(view, Qt.LeftButton, pos=target)
            click_at((36, 24))
            editor = window.sketcher._editor
            assert editor is not None
            QTest.keyClick(editor, Qt.Key_Escape)
            dialog_action("ok")
            sketch = window.doc.features[-1]["params"]["sketch"]
            dimension = next(c for c in sketch["constraints"] if c["type"] == "distance")
            assert abs(dimension["value"]-8) < .3, dimension
            results[name] = {"part": hit.key[0], "length": dimension["value"]}
        return results

    def dimension_cases():
        new_document()
        sketch_setup()
        for tool, points in (
            ("circle", ((-25, 10), (-19, 10))),
            ("arc3", ((-2, 8), (10, 8), (4, 14))),
            ("line", ((-26, -18), (-12, -18))),
            ("line", ((5, -20), (16, -12))),
        ):
            activate_tool(tool)
            for point in points:
                click_at(point)
            if window.sketcher._editor:
                QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        results = {}
        for kind, points, expression, expected in (
            ("diameter", ((-19, 10), (-16, 19)), "2 * 7", 14),
            ("radius", ((8.24, 12.24), (15, 20)), "7", 7),
            ("angle", ((-20, -18), (11, -16), (0, -5)), "90 / 2", 45),
        ):
            activate_tool("dimension")
            for point in points[:-1]:
                click_at(point)
            QTest.mouseMove(view, pixel(points[-1]))
            capture(f"C-{kind}-preview")
            click_at(points[-1])
            editor = window.sketcher._editor
            assert editor is not None, kind
            constraint = window.sketcher.sk.constraints[-1]
            assert constraint["type"] == kind, constraint
            type_value(editor, expression)
            capture(f"C-{kind}-editor")
            QTest.keyClick(editor, Qt.Key_Return)
            capture(f"C-{kind}-result")
            constraint = next(c for c in window.sketcher.sk.constraints if c["id"] == constraint["id"])
            assert abs(constraint["value"] - expected) < 1e-5, constraint
            results[kind] = constraint["value"]
        angle_id = constraint["id"]

        def angle_value():
            return next(c["value"] for c in window.sketcher.sk.constraints if c["id"] == angle_id)

        activate_tool("select")
        position = window.sketcher._dim_rects[angle_id].center().toPoint()
        QTest.mouseClick(view, Qt.LeftButton, pos=position)
        assert angle_id in window.sketcher.selection
        capture("C-angle-selected")
        QTest.mouseDClick(view, Qt.LeftButton, pos=position)
        editor = window.sketcher._editor
        assert editor is not None
        type_value(editor, "60 + 10")
        QTest.keyClick(editor, Qt.Key_Return)
        assert abs(angle_value() - 70) < 1e-5
        capture("C-angle-edited")
        for action, expected in (("undo", 45), ("redo", 70)):
            QTest.mouseClick(toolbar(action), Qt.LeftButton)
            assert abs(angle_value() - expected) < 1e-5
        results["angle"] = angle_value()
        sk = window.sketcher.sk
        before = sk.to_dict()
        activate_tool("dimension")
        click_at((-32, 10))
        click_at((-35, 20))
        assert window.sketcher._editor is None and window.sketcher._flashing
        assert sk.to_dict() == before
        capture("C-diameter-overdefined")
        activate_tool("circle")
        click_at((25, -7))
        click_at((29, -7))
        editor = window.sketcher._editor
        type_value(editor, 8)
        QTest.keyClick(editor, Qt.Key_Return)
        activate_tool("select")
        click_at((-32, 10))
        click_at((21, -7))
        assert len(window.sketcher.selection) == 2
        QTest.mouseClick(toolbar("equal"), Qt.LeftButton)
        conflict = next(c for c in sk.constraints if c["type"] == "equal")
        assert sk.status["bad"]
        capture("C-manual-conflict")
        activate_tool("select")
        badge = next(rect for rect, cid in window.sketcher._glyph_rects if cid == conflict["id"])
        QTest.mouseClick(view, Qt.LeftButton, pos=badge.center().toPoint())
        QTest.keyClick(view, Qt.Key_Delete)
        assert all(c["id"] != conflict["id"] for c in sk.constraints) and not sk.status["bad"]
        capture("C-manual-conflict-removed")
        return results

    def angle_placement_cases():
        results = {}
        for angle, direction in ((45, ((4, 0), (16, 12))), (135, ((16, 12), (4, 0)))):
            for side, position in (("upper", (0, 18)), ("lower", (0, -22))):
                new_document()
                sketch_setup()
                for points in (((-22, -12), (-8, -12)), direction):
                    activate_tool("line")
                    for point in points:
                        click_at(point)
                    QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
                activate_tool("dimension")
                for pick in ((-15, -12), (10, 6)):
                    click_at(pick)
                QTest.mouseMove(view, pixel(position))
                name = f"C-angle-placement-{angle}-{side}"
                capture(name)
                click_at(position)
                editor = window.sketcher._editor
                initial = window.sketcher.sk.constraints[-1]["value"]
                assert abs(initial - angle) < .5, (angle, initial)
                limit = 0 if angle == 45 else 180
                if side == "lower":
                    type_value(editor, f"{limit} deg")
                    QTest.keyClick(editor, Qt.Key_Return)
                    capture(f"C-angle-limit-{limit}")
                else:
                    QTest.keyClick(editor, Qt.Key_Escape)
                dialog_action("ok")
                sketch = window.doc.features[-1]["params"]["sketch"]
                dimension = next(c for c in sketch["constraints"] if c["type"] == "angle")
                if side == "lower":
                    assert dimension["value"] == limit, dimension
                    vectors = []
                    for ref in dimension["refs"]:
                        line = sketch["entities"][ref]
                        start, end = (sketch["points"][line[key]] for key in ("p1", "p2"))
                        vectors.append([b - a for a, b in zip(start, end)])
                    a, b = vectors
                    assert min(math.hypot(*a), math.hypot(*b)) > 5
                    measured = math.degrees(math.atan2(abs(a[0] * b[1] - a[1] * b[0]), a[0] * b[0] + a[1] * b[1]))
                    assert abs(measured - limit) < .0001, (limit, measured)
                    results[f"C-angle-limit-{limit}"] = {"value": dimension["value"], "pos": dimension["pos"]}
                else:
                    assert abs(dimension["value"] - angle) < .5, dimension
                results[name] = {"value": initial, "pos": dimension["pos"]}
        return results

    def ellipse_radius(arc=False):
        tool = "ellipse_arc" if arc else "ellipse"
        stage = "C-ellipse-arc-radius" if arc else "C-ellipse-radius"
        definition = [(0, 0), (12, 9), (-4.8, 6.4)]
        if arc:
            definition.extend(((12, 9), (-12, -9)))
        new_document()
        sketch_setup()
        activate_tool(tool)
        for point in definition:
            click_at(point)
        QTest.keyClick(window.sketcher._editor, Qt.Key_Escape)
        activate_tool("dimension")
        click_at((-4.8, 6.4))
        QTest.mouseMove(view, pixel((12, -9)))
        capture(f"{stage}-preview")
        click_at((12, -9))
        editor = window.sketcher._editor
        assert editor is not None
        expected = 10 if arc else 8
        type_value(editor, "4 + 6" if arc else "4 + 4")
        QTest.keyClick(editor, Qt.Key_Return)
        activate_tool("select")
        sketch = window.sketcher.sk
        radius = next(c for c in sketch.constraints if c["type"] == "radius")
        start = window.sketcher._dim_rects[radius["id"]].center().toPoint()
        end = pixel((12, 16))
        QTest.mousePress(view, Qt.LeftButton, pos=start)
        QTest.mouseMove(view, end)
        QTest.mouseRelease(view, Qt.LeftButton, pos=end)
        QTest.keyClick(view, Qt.Key_Space)
        clear = pixel((17, -13))
        QTest.mouseMove(view, clear)
        capture(f"{stage}-moved")
        if arc:
            assert window.sketcher.hover != radius["id"]
            QTest.mouseMove(view, window.sketcher._dim_rects[radius["id"]].center().toPoint())
            capture(f"{stage}-hovered")
            assert window.sketcher.hover == radius["id"] and radius["id"] not in window.sketcher.selection, (
                window.sketcher.hover, window.sketcher.selection, radius["id"])
            QTest.mouseMove(view, clear)
            QTest.qWait(50)
            assert window.sketcher.hover != radius["id"]
        dialog_action("ok")
        saved = window.doc.features[-1]["params"]["sketch"]
        radius = next(c for c in saved["constraints"] if c["type"] == "radius")
        curve = saved["entities"][radius["refs"][0]]
        assert radius["value"] == expected and curve["type"] == tool, radius
        assert abs(curve["r"] - expected) < 1e-6, curve
        assert math.dist(radius["pos"], (12, 16)) < .3, radius
        return {"value": radius["value"], "pos": radius["pos"]}

    if reload_web:
        results = json.loads((output / "browser.json").read_text(encoding="utf-8"))
        recorded = results.get("projects", {})
        if "plate" in results:
            recorded["mounting_plate"] = {"parts": 1, "after_mm3": results["plate"]["finished_mm3"]}

        bushing = results.get("revolve", {}).get("chamfer_equal")
        if bushing:
            recorded["bushing"] = {"parts": 1, "after_mm3": bushing["volume_mm3"]}
        folder_file = output / "bracket-folders-web.fshape"
        assert recorded or folder_file.is_file(), "Run the browser audit before reloading web files"
        for name, result in recorded.items():
            path = output / f"{name}-web.fshape"
            assert path.is_file(), path
            window.open_any(str(path))
            assert not window.doc.errors
            assert len(window.doc.state.parts) == result["parts"]
            assert abs(volume() - result["after_mm3"]) < .01
            if name == "mounting_plate":
                assert [f["type"] for f in window.doc.features] == ["measure_value", "sketch", "extrude", "fillet"]
                assert window.doc.features[0]["params"]["name"] == "mounting_hole"
            if name == "bushing":
                assert [f["type"] for f in window.doc.features] == ["sketch", "revolve", "chamfer"]
            capture(f"G-{name}-from-web")
        if recorded:
            print(f"Qt rebuilt {len(recorded)} browser files")
        if folder_file.is_file():
            window.open_any(str(folder_file))
            assert not window.doc.errors and abs(volume() - 22426.812) < .01
            folder_id, folder = next(iter(window.doc.folders.items()))
            assert folder == {"name": "Mounting history", "open": False}
            assert window.doc.folder_members(folder_id) == ["F1", "F2"]
            tree = window.left.features
            member = next(tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == "F1")
            assert member.isHidden()
            capture("F-folder-from-web")
            print("Qt opened the collapsed folder saved by Chromium")
        clip = output / "bracket-features-web.txt"
        if clip.is_file():
            new_document()
            sketch_setup()
            activate_tool("point")
            click_at((-30, -20))
            dialog_action("ok")
            app.clipboard().setText(clip.read_text(encoding="utf-8"))
            tree = window.left.features
            item = next(tree.item(i) for i in range(tree.count()) if tree.item(i).data(ROLE_ID) == "F1")
            at = tree.visualItemRect(item).center()

            def paste_after():
                menu = app.activePopupWidget()
                if isinstance(menu, QMenu):
                    action = next((a for a in menu.actions() if a.text() in
                                   ("Paste after this\tCtrl+V", "Вставить после этого\tCtrl+V")), None)
                    if action:
                        QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center())
                    else:
                        menu.close()

            QTimer.singleShot(150, paste_after)
            event = QContextMenuEvent(QContextMenuEvent.Mouse, at, tree.viewport().mapToGlobal(at))
            QApplication.sendEvent(tree.viewport(), event)
            assert [f["type"] for f in window.doc.features] == ["sketch", "sketch", "extrude"]
            assert window.doc.features[2]["params"]["regions"][0]["sketch"] == window.doc.features[1]["id"]
            assert abs(volume() - 23760) < .01
            capture("F-clipboard-from-web")
            print("Qt pasted and rebuilt the browser clipboard")
        return

    capture("A-00-launch")
    start = window.home.findChild(QPushButton, "homePrimary")
    QTest.mouseClick(start, Qt.LeftButton)
    QTest.qWait(250)
    assert window.doc is not None and view.isVisible()
    capture("A-01-document")
    if drawing_only:
        data = {"actions": actions, "drawing": drawing_cases(), "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if face_repair_only:
        data = {"actions": actions, "face_repair": face_reference_repair(),
                "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if blend_faces_only:
        data = {"actions": actions, "blend_faces": blend_faces(), "chamfer_modes": chamfer_modes(), "blend_preview_edges": blend_preview_edges(), "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if folders_only or reorder_only:
        data = {"actions": actions, "folders": folder_cases(), "valid_gl": view.isValid(), "platform": app.platformName()}
        if reorder_only:
            data["reorder"] = reorder_cases()
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if navigation_only:
        model_origin_axes()
        data = {"actions": actions, "cube_turns": cube_turns(),
                "sloped_face_sketch": sloped_face_sketch(), "sketch_orbit": orbit_in_sketch(),
                "tilted_sketch_picking": tilted_sketch_picking(),
                "tilted_sketch_snapping": tilted_sketch_snapping(),
                "snap_settings": snap_settings_cases(),
                "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if projects_only:
        data = {"actions": actions, "plate": mounting_plate(), "valid_gl": view.isValid(),
                "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if dimensions_only:
        data = {"actions": actions, "variables": variable_cases(), "manual_constraints": manual_constraints(),
                "manual_dimensions": dimension_cases(), "model_edge_dimension": model_edge_dimension(),
                "raised_model_edge_dimension": model_edge_dimension(raised=True), "raised_rim_dimension": raised_rim_dimension(),
                "edge_on_rim_dimension": raised_rim_dimension(edge_on=True), "adjacent_model_edges": adjacent_model_edges(),
                "coincident_model_edges": coincident_model_edges(),
                "ellipse_radius": ellipse_radius(), "ellipse_arc_radius": ellipse_radius(arc=True),
                "angle_placement": angle_placement_cases(),
                "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if solids_only:
        data = {"actions": actions, "revolve": revolve_cases(), "extrude_targets": extrude_targets() | extrude_scope(),
                "open_profile": open_profile_cases(), "open_revolve": open_profile_cases("revolve"),
                "revolve_references": revolve_references() | {"edge_axis_mm3": revolve_edge_axis()},
                "valid_gl": view.isValid(),
                "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if history_only:
        data = {"actions": actions, "history": history(), "valid_gl": view.isValid(),
                "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    if edit_only:
        data = {"actions": actions, "drawing": drawing_cases(), "click_away": click_away(),
                "slot_model_guide": slot_model_guide(),
                "overlapping_sketch_curves": overlapping_sketch_curves(),
                "offset_rejection": offset_rejection(), "trim_text": trim_overlapping_text(),
                "trim_line_beside_text": trim_overlapping_text("F2", (16.57, 2), "t5"),
                "arc_model_snaps": arc_model_snaps(), "center_arc_preview": center_arc_preview(),
                "text_engrave": text_engrave(), "spline_model_guide": spline_model_guide(), "hexagons": hexagon_cases(),
                "conic_expression": conic_expression(), "midline_model": midline_model(),
                "valid_gl": view.isValid(),
                "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    panel_toolbar = toolbar_cases()
    if toolbar_only:
        data = {"actions": actions, "toolbars": panel_toolbar, "valid_gl": view.isValid(), "platform": app.platformName()}
        (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
        return
    model_origin_axes()
    navigation = cube_turns()
    sloped = sloped_face_sketch()
    sketch_orbit = orbit_in_sketch()
    new_document()
    QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
    QTest.qWait(150)
    assert window.sketch_waiting_for_plane and window.sketcher is None
    capture("A-sketch-choose-plane")
    dialog_action("cancel")
    assert window.mode == "idle" and not window.doc.features
    QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
    choose_feature("Front")
    QTest.qWait(550)
    assert window.sketcher is not None and math.dist(view.cam.back, K.std_plane("Front").normal) < .001
    capture("A-sketch-plane-from-tree")
    dialog_action("cancel")
    view_button = next(b for b in window.findChildren(QToolButton, "menuButton")
                       if b.isVisible() and b.text() in ("View", "Вид"))
    menu = view_button.menu()
    action = next(a for a in menu.actions() if a.shortcut().toString() == "Shift+5")
    QTimer.singleShot(100, lambda: QTest.mouseClick(menu, Qt.LeftButton, pos=menu.actionGeometry(action).center()))
    view_button.showMenu()
    QTest.qWait(550)
    assert math.dist(view.cam.back, K.std_plane("Top").normal) < .001
    QTest.mouseClick(toolbar("sketch"), Qt.LeftButton)
    QTest.mouseClick(view, Qt.LeftButton, pos=QPoint(view.width() // 2 + 60, view.height() // 2 + 55))
    QTest.qWait(550)
    assert window.sketcher is not None and window.sk_ctx["feature"]["params"]["plane"]["name"] == "Top"
    capture("A-sketch-plane-from-viewport")
    dialog_action("cancel")
    sketch_setup()
    capture("A-02-sketch")
    dialog_action("ok")
    assert window.mode == "idle" and not window.doc.features
    capture("A-03-finish-empty")
    sketch_setup()
    dialog_action("cancel")
    assert window.mode == "idle" and not window.doc.features
    capture("A-04-cancel-sketch")
    for plane in ("Front", "Right"):
        sketch_setup(plane)
        normal = K.std_plane(plane).normal
        assert math.dist(view.cam.back, normal) < .001, plane
        assert window.sketcher.tool == "line" and not window.sketcher.construction, plane
        capture(f"A-{plane.lower()}-sketch")
        if plane == "Front":
            QTest.keyClick(view, Qt.Key_Q)
            assert window.sketcher.construction
        dialog_action("cancel")
        assert window.mode == "idle" and not window.doc.features
        assert math.dist(view.cam.back, normal) < .001, plane
    sketch_setup()
    QTest.mouseClick(toolbar("rect"), Qt.LeftButton)
    capture("B-01-rectangle-ready")
    click_at((-16, -10))
    QTest.mouseMove(view, pixel((14, 10)))
    capture("B-02-rectangle-preview")
    click_at((14, 10))
    capture("B-03-rectangle-width")
    dims = []
    for value, stage in (("30", "B-04-rectangle-height"), ("20", "B-05-rectangle-dimensioned")):
        editor = window.sketcher._editor
        assert editor is not None
        type_value(editor, value)
        QTest.keyClick(editor, Qt.Key_Return)
        capture(stage)
        dims.append(float(value))
    assert len(window.sketcher.sk.entities) == 4
    sketch = window.sketcher.sk.to_dict()
    activate_tool("select")
    capture("C-01-constraints")
    width = next(c for c in sketch["constraints"] if c.get("value") == 30)
    previous_pos = list(width["pos"])
    assert not view.parts
    position = window.sketcher._dim_rects[width["id"]].center().toPoint()
    shifted = position + QPoint(20, -25)
    QTest.mousePress(view, Qt.LeftButton, pos=position)
    QTest.mouseMove(view, shifted)
    QTest.mouseRelease(view, Qt.LeftButton, pos=shifted)
    capture("C-02-dimension-moved")
    moved = next(c for c in window.sketcher.sk.constraints if c["id"] == width["id"])
    assert list(moved["pos"]) != previous_pos
    QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
    capture("C-03-dimension-undo")
    restored_label = window.sketcher._dim_rects[width["id"]].center().toPoint()
    QTest.mouseClick(view, Qt.LeftButton, pos=restored_label)
    assert width["id"] in window.sketcher.selection and window.sketcher._editor is None
    QTest.keyClick(view, Qt.Key_Delete)
    assert all(c["id"] != width["id"] for c in window.sketcher.sk.constraints)
    capture("C-dimension-deleted-from-label")
    QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
    QTest.qWait(200)
    badge_rect, badge_id = window.sketcher._glyph_rects[0]
    QTest.mouseClick(view, Qt.LeftButton, pos=badge_rect.center().toPoint())
    assert badge_id in window.sketcher.selection
    QTest.keyClick(view, Qt.Key_Delete)
    assert all(c["id"] != badge_id for c in window.sketcher.sk.constraints)
    capture("C-04-constraint-removed")
    QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
    capture("C-05-constraint-restored")
    dialog_action("ok")
    assert [f["type"] for f in window.doc.features] == ["sketch"]
    area = sum(K.face_info(face)["area"] for result in window.doc.state.sketches.values()
               for face in result.regions)
    capture("F-01-sketch-committed")
    QTest.mouseClick(toolbar("extrude"), Qt.LeftButton)
    QTest.qWait(650)
    capture("E-01-extrude-dialog")
    QTest.mouseClick(view, Qt.LeftButton, pos=view.rect().center() + QPoint(-44, 38))
    type_value(window.dialog.widgets["depth"], 10)
    capture("E-02-extrude-preview")
    dialog_action("ok")
    assert abs(volume() - 6000) < 1e-4
    capture("E-03-extrude-committed")
    for control, expected, stage in (("undo", 0, "F-02-undo"), ("redo", 6000, "F-03-redo")):
        QTest.mouseClick(toolbar(control), Qt.LeftButton)
        QTest.qWait(250)
        assert abs(volume() - expected) < 1e-4
        capture(stage)
    data = {"platform": app.platformName(), "viewport": [view.width(), view.height()],
            "valid_gl": view.isValid(), "actions": actions, "dimensions_mm": dims,
            "area_mm2": area, "volume_mm3": volume(), "constraints": [c["type"] for c in sketch["constraints"]]}
    assert data["valid_gl"] and abs(area - 600) < 1e-4
    choose_feature(window.doc.features[0]["id"], edit=True)
    assert window.sketcher is not None
    QTest.qWait(250)
    assert not view.parts
    position = window.sketcher._dim_rects[width["id"]].center().toPoint()
    QTest.mouseDClick(view, Qt.LeftButton, pos=position)
    editor = window.sketcher._editor
    assert editor is not None
    type_value(editor, 36)
    capture("F-04-early-sketch-dimension")
    QTest.keyClick(editor, Qt.Key_Return)
    dialog_action("ok")
    assert not window.doc.errors and abs(volume() - 7200) < 1e-4
    data["rebuilt_mm3"] = volume()
    capture("F-05-early-sketch-rebuilt")
    QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
    QTest.qWait(200)
    assert abs(volume() - 6000) < 1e-4
    for _ in range(2):
        QTest.mouseClick(toolbar("undo"), Qt.LeftButton)
        QTest.qWait(180)
    assert not window.doc.features
    data["drawing"] = drawing_cases()
    data["slot_model_guide"] = slot_model_guide()
    data["overlapping_sketch_curves"] = overlapping_sketch_curves()
    data["click_away"] = click_away()
    data["offset_rejection"] = offset_rejection()
    data["trim_text"] = trim_overlapping_text()
    data["trim_line_beside_text"] = trim_overlapping_text("F2", (16.57, 2), "t5")
    data["arc_model_snaps"] = arc_model_snaps()
    data["center_arc_preview"] = center_arc_preview()
    data["text_engrave"] = text_engrave()
    data["spline_model_guide"] = spline_model_guide()
    data["hexagons"] = hexagon_cases()
    data["conic_expression"] = conic_expression()
    data["midline_model"] = midline_model()
    data["projects"] = projects()
    data["plate"] = mounting_plate()
    data["fillet_modes"] = fillet_modes()
    data["blend_faces"] = blend_faces()
    data["chamfer_modes"] = chamfer_modes()
    data["blend_preview_edges"] = blend_preview_edges()
    data["reference_repair"] = reference_repair()
    data["face_repair"] = face_reference_repair()
    data["history"] = history()
    data["folders"] = folder_cases()
    data["reorder"] = reorder_cases()
    data["revolve"] = revolve_cases()
    data["extrude_targets"] = extrude_targets() | extrude_scope()
    data["open_profile"] = open_profile_cases()
    data["open_revolve"] = open_profile_cases("revolve")
    data["revolve_references"] = revolve_references() | {"edge_axis_mm3": revolve_edge_axis()}
    data["toolbars"] = panel_toolbar
    data["cube_turns"] = navigation
    data["sloped_face_sketch"] = sloped
    data["sketch_orbit"] = sketch_orbit
    data["tilted_sketch_picking"] = tilted_sketch_picking()
    data["tilted_sketch_snapping"] = tilted_sketch_snapping()
    data["snap_settings"] = snap_settings_cases()
    data["variables"] = variable_cases()
    data["manual_constraints"] = manual_constraints()
    data["manual_dimensions"] = dimension_cases()
    data["model_edge_dimension"] = model_edge_dimension()
    data["raised_model_edge_dimension"] = model_edge_dimension(raised=True)
    data["raised_rim_dimension"] = raised_rim_dimension()
    data["edge_on_rim_dimension"] = raised_rim_dimension(edge_on=True)
    data["adjacent_model_edges"] = adjacent_model_edges()
    data["coincident_model_edges"] = coincident_model_edges()
    data["ellipse_radius"] = ellipse_radius()
    data["ellipse_arc_radius"] = ellipse_radius(arc=True)
    data["angle_placement"] = angle_placement_cases()
    (output / "desktop.json").write_text(json.dumps(data, indent=2), encoding="utf-8")
    print(json.dumps(data))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--reload-web", action="store_true")
    parser.add_argument("--edit-only", action="store_true")
    parser.add_argument("--history-only", action="store_true")
    parser.add_argument("--solids-only", action="store_true")
    parser.add_argument("--dimensions-only", action="store_true")
    parser.add_argument("--projects-only", action="store_true")
    parser.add_argument("--toolbar-only", action="store_true")
    parser.add_argument("--navigation-only", action="store_true")
    parser.add_argument("--folders-only", action="store_true")
    parser.add_argument("--reorder-only", action="store_true")
    parser.add_argument("--blend-faces-only", action="store_true")
    parser.add_argument("--face-repair-only", action="store_true")
    parser.add_argument("--drawing-only", action="store_true")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    run(args.output, args.reload_web, args.edit_only, args.history_only, args.solids_only, args.dimensions_only,
        args.projects_only, args.toolbar_only, args.navigation_only, args.folders_only, args.reorder_only,
        args.blend_faces_only, args.face_repair_only, args.drawing_only)
