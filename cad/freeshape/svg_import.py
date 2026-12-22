"""Import SVG vector contours as native XY sketch geometry, in millimeters."""
from __future__ import annotations

import math
import re
import xml.etree.ElementTree as ET

import numpy as np
from fontTools.misc.transform import Identity, Transform
from fontTools.svgLib.path import parse_path
from fontTools.svgLib.path.arc import EllipticalArc


_NUMBER = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
_LENGTH = re.compile(rf"\s*({_NUMBER})([a-z%]*)\s*", re.IGNORECASE)
_PX = {"": 1., "px": 1., "in": 96., "cm": 96. / 2.54, "mm": 96. / 25.4,
       "q": 96. / 101.6, "pt": 96. / 72., "pc": 16.}
_MM_PER_PX = 25.4 / 96.
_NS = "{http://www.w3.org/2000/svg}"
_CONTOURS = {"path", "line", "polygon", "polyline", "rect", "circle", "ellipse"}


def _numbers(text):
    if re.sub(_NUMBER + r"|[\s,]+", "", text):
        raise ValueError("Invalid SVG numbers")
    values = [float(x) for x in re.findall(_NUMBER, text)]
    if not all(map(math.isfinite, values)):
        raise ValueError("Invalid SVG numbers")
    return values


def _length(text, default=None, reference=None):
    if text is None:
        return default
    match = _LENGTH.fullmatch(text)
    if not match:
        raise ValueError("Invalid SVG length")
    unit = match[2].lower()
    if unit == "%" and reference is not None:
        value = float(match[1]) * reference / 100.
    elif unit in _PX:
        value = float(match[1]) * _PX[unit]
    else:
        raise ValueError("Unsupported SVG length unit")
    if not math.isfinite(value):
        raise ValueError("Invalid SVG length")
    return value


def _transform(text):
    if text.strip() == "none":
        return Identity
    result = Identity
    end = 0
    for match in re.finditer(r"([a-zA-Z]+)\s*\(([^()]*)\)", text):
        kind, values = match[1], _numbers(match[2])
        if text[end:match.start()].strip(" ,\t\r\n"):
            raise ValueError("Invalid SVG transform list")
        end = match.end()
        if kind == "matrix" and len(values) == 6:
            result = result.transform(Transform(*values))
        elif kind == "translate" and len(values) in (1, 2):
            result = result.translate(*values)
        elif kind == "scale" and len(values) in (1, 2):
            result = result.scale(*values)
        elif kind == "rotate" and len(values) in (1, 3):
            angle, *center = values
            x, y = center or (0, 0)
            result = result.translate(x, y).rotate(math.radians(angle)).translate(-x, -y)
        elif kind == "skewX" and len(values) == 1:
            result = result.skew(math.radians(values[0]), 0)
        elif kind == "skewY" and len(values) == 1:
            result = result.skew(0, math.radians(values[0]))
        else:
            raise ValueError("Invalid SVG transform")
    if text[end:].strip(" ,\t\r\n"):
        raise ValueError("Invalid SVG transform list")
    return result


def _view_box(element):
    if "viewBox" in element.attrib:
        x, y, w, h = _numbers(element.attrib["viewBox"])
        if min(w, h) <= 0:
            raise ValueError("Invalid SVG viewBox")
        return x, y, w, h
    return None


def _root_size(root, box):
    # With no surrounding page, the viewBox supplies the intrinsic size in CSS pixels.
    width, height = (root.get(axis) for axis in ("width", "height"))
    width = _length(width) if width and not width.strip().endswith("%") else None
    height = _length(height) if height and not height.strip().endswith("%") else None
    if box is None:
        return 300. if width is None else width, 150. if height is None else height
    w, h = box[2:]
    if width is None:
        width = w if height is None else height * w / h
    if height is None:
        height = width * h / w
    return width, height


def _viewport(element, box, size):
    width, height = size
    if min(width, height) <= 0:
        raise ValueError("Invalid SVG viewport size")
    if box is None:
        return Identity, size
    x, y, w, h = box
    sx, sy = width / w, height / h
    aspect = element.get("preserveAspectRatio", "xMidYMid").split()
    if aspect == ["none"]:
        return Identity.scale(sx, sy).translate(-x, -y), (w, h)
    align, *mode = aspect
    if not re.fullmatch(r"x(Min|Mid|Max)Y(Min|Mid|Max)", align) or mode not in ([], ["meet"], ["slice"]):
        raise ValueError("Invalid SVG preserveAspectRatio")
    scale = max(sx, sy) if mode == ["slice"] else min(sx, sy)
    alignments = {"Min": 0., "Mid": .5, "Max": 1.}
    dx = (width - w * scale) * alignments[align[1:4]]
    dy = (height - h * scale) * alignments[align[5:8]]
    return Identity.translate(dx, dy).scale(scale).translate(-x, -y), (w, h)


class _SketchPen:
    """FontTools segment pen. Lines, splines and conics retain their CAD types."""

    def __init__(self, sketch, construction):
        self.sketch = sketch
        self.construction = construction
        self.ends = {}
        self.transform = Identity

    def point(self, xy, shared=False):
        x, y = self.transform.transformPoint(xy)
        if not (math.isfinite(x) and math.isfinite(y)):
            raise ValueError("Invalid SVG point")
        if not shared:
            return self.sketch.add_point(x, y)
        key = round(x, 8), round(y, 8)
        if key not in self.ends:
            self.ends[key] = self.sketch.add_point(x, y)
        return self.ends[key]

    def moveTo(self, xy):
        self.current = self.start = xy

    def lineTo(self, xy):
        if math.dist(self.transform.transformPoint(self.current), self.transform.transformPoint(xy)) > 1e-8:
            a, b = self.point(self.current, True), self.point(xy, True)
            if a != b:
                self.sketch.add_line(a, b, self.construction)
        self.current = xy

    def curveTo(self, *points):
        *controls, end = points
        if not all(p == self.current for p in points):
            ids = [self.point(self.current, True), *(self.point(p) for p in controls), self.point(end, True)]
            eid = self.sketch.add_spline(ids, construction=self.construction)
            self.sketch.entities[eid]["poles"] = True
        self.current = end

    qCurveTo = curveTo

    def closePath(self):
        self.lineTo(self.start)

    def endPath(self):
        pass

    def ellipse(self, center, rx, ry, angle=0., ends=None):
        # SVD gives the principal axes after scale, rotation, shear and the Y flip.
        basis = self.transform.rotate(angle).scale(rx, ry)
        axes, (major, minor), _ = np.linalg.svd(((basis.xx, basis.yx), (basis.xy, basis.yy)))
        if minor <= 1e-8:
            return
        sk = self.sketch
        c = self.point(center)
        x, y = sk.points[c]
        circle = math.isclose(major, minor, rel_tol=1e-9)
        a = None if circle else sk.add_point(x + major * axes[0, 0], y + major * axes[1, 0])
        if ends is None:
            if circle:
                sk.add_circle(c, major, self.construction)
            else:
                sk.add_ellipse(c, a, minor, self.construction)
        elif circle:
            sk.add_arc(c, *ends, self.construction)
        else:
            sk.add_ellipse_arc(c, a, minor, *ends, self.construction)

    def arcTo(self, rx, ry, rotation, large, sweep, xy):
        if not rx or not ry:
            self.lineTo(xy)
            return
        a, b = self.point(self.current, True), self.point(xy, True)
        if a != b:
            arc = EllipticalArc(complex(*self.current), abs(rx), abs(ry), rotation, large, sweep, complex(*xy))
            if arc._parametrize():
                change = Identity.rotate(arc.angle).scale(arc.rx, arc.ry)
                center = change.transformPoint((arc.center_point.real, arc.center_point.imag))
                determinant = self.transform.xx * self.transform.yy - self.transform.xy * self.transform.yx
                ends = (a, b) if (determinant > 0) == bool(sweep) else (b, a)
                self.ellipse(center, arc.rx, arc.ry, arc.angle, ends)
        self.current = xy


def _draw(element, kind, pen, viewport):
    width, height = viewport
    diagonal = math.hypot(width, height) / math.sqrt(2.)

    def length(key, default=0.):
        reference = diagonal if key == "r" else height if key.startswith("y") or key in ("cy", "ry", "height") else width
        return _length(element.get(key), default, reference)

    if kind == "path":
        parse_path(element.get("d", ""), pen)
    elif kind == "line":
        pen.moveTo((length("x1"), length("y1")))
        pen.lineTo((length("x2"), length("y2")))
    elif kind in ("polygon", "polyline"):
        values = _numbers(element.get("points", ""))
        points = list(zip(values[::2], values[1::2], strict=True))
        if points:
            pen.moveTo(points[0])
            for point in points[1:]:
                pen.lineTo(point)
            if kind == "polygon":
                pen.closePath()
    elif kind in ("circle", "ellipse"):
        rx, ry = (length("r"),) * 2 if kind == "circle" else (length("rx"), length("ry"))
        if min(rx, ry) > 0:
            pen.ellipse((length("cx"), length("cy")), rx, ry)
    elif kind == "rect":
        x, y, w, h = (length(key) for key in ("x", "y", "width", "height"))
        if min(w, h) <= 0:
            return
        rx, ry = length("rx", None), length("ry", None)
        rx, ry = rx if rx is not None else ry or 0., ry if ry is not None else rx or 0.
        rx, ry = min(max(rx, 0.), w / 2), min(max(ry, 0.), h / 2)
        if not rx or not ry:
            rx = ry = 0.
        pen.moveTo((x + rx, y))
        for straight, corner in (((x + w - rx, y), (x + w, y + ry)),
                                 ((x + w, y + h - ry), (x + w - rx, y + h)),
                                 ((x + rx, y + h), (x, y + h - ry)),
                                 ((x, y + ry), (x + rx, y))):
            pen.lineTo(straight)
            if rx:
                pen.arcTo(rx, ry, 0., False, True, corner)
        pen.closePath()


def import_svg(sketch, path, construction=False):
    root = ET.parse(path).getroot()
    if root.tag not in ("svg", _NS + "svg"):
        raise ValueError("Expected an SVG document")
    ids = {e.attrib["id"]: e for e in root.iter() if "id" in e.attrib}
    pen = _SketchPen(sketch, construction)

    def walk(element, transform, size, referenced, instance=None):
        kind = element.tag.removeprefix(_NS)
        if element.get("display") == "none" or kind not in _CONTOURS | {"svg", "symbol", "g", "a", "use"}:
            return
        transform = transform.transform(_transform(element.get("transform", "")))
        if kind in ("svg", "symbol"):
            box = _view_box(element)
            if element is root:
                dimensions = _root_size(root, box)
            elif kind == "svg" or instance is not None:
                source = element if instance is None else instance
                x, y = (_length(element.get(axis), 0., limit) for axis, limit in zip(("x", "y"), size))
                transform = transform.translate(x, y)
                dimensions = tuple(_length(source.get(axis, element.get(axis)), limit, limit)
                                   for axis, limit in zip(("width", "height"), size))
                if min(dimensions) <= 0:
                    return
            else:
                return
            mapping, size = _viewport(element, box, dimensions)
            transform = transform.transform(mapping)
        if kind in ("svg", "symbol", "g", "a"):
            for child in element:
                walk(child, transform, size, referenced)
        elif kind == "use":
            ref = element.get("href", element.get("{http://www.w3.org/1999/xlink}href", ""))
            target = ids.get(ref[1:]) if ref.startswith("#") else None
            if target is not None and target not in referenced:
                x, y = (_length(element.get(axis), 0., limit) for axis, limit in zip(("x", "y"), size))
                walk(target, transform.translate(x, y), size, referenced | {target}, element)
        else:
            if transform.xx * transform.yy != transform.xy * transform.yx:
                pen.transform = transform
                _draw(element, kind, pen, size)

    before = len(sketch.entities)
    walk(root, Identity.scale(_MM_PER_PX, -_MM_PER_PX), None, {root})
    return len(sketch.entities) - before
