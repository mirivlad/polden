import math
from collections import Counter
from types import SimpleNamespace
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import numpy as np
import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeSphere
from OCP.gp import gp_Pnt

from freeshape import kernel as K
from freeshape.export_3mf import write


NS = {'m': 'http://schemas.microsoft.com/3dmanufacturing/core/2015/02'}


def contents(path):
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        relationship, = ET.fromstring(archive.read('_rels/.rels'))
        target = relationship.attrib['Target'].lstrip('/')
        assert target == '3D/3dmodel.model'
        assert any(node.get('Extension') == 'model' for node in ET.fromstring(archive.read('[Content_Types].xml')))
        return ET.fromstring(archive.read(target))


def mesh(obj):
    vertices = np.array([[float(v.get(axis)) for axis in 'xyz'] for v in obj.findall('.//m:vertex', NS)])
    triangles = np.array([[int(t.get(f'v{i}')) for i in (1, 2, 3)] for t in obj.findall('.//m:triangle', NS)])
    return vertices, triangles


def assert_manifold(triangles):
    edges = Counter((a, b) for tri in triangles for a, b in zip(tri, np.roll(tri, -1)))
    assert all(n == edges[b, a] == 1 for (a, b), n in edges.items())


def assert_print_dimensions(model, report):
    assert not report["overlaps"] and not report["unchecked"]
    for obj, row in zip(model.findall("m:resources/m:object", NS), report["parts"], strict=True):
        assert not row["defects"]
        vertices, triangles = mesh(obj)
        assert_manifold(triangles)
        assert np.ptp(vertices, axis=0) == pytest.approx(row["dimensions"], abs=.05)


def test_3mf_keeps_parts_units_placement_colors_and_closed_meshes(tmp_path):
    path = tmp_path / 'model.3mf'
    box = BRepPrimAPI_MakeBox(40, 30, 10).Shape()
    void = BRepPrimAPI_MakeBox(gp_Pnt(2, 2, 2), 4, 4, 4).Shape()
    sphere = BRepPrimAPI_MakeSphere(gp_Pnt(50, 5, 5), 5).Shape()
    write(path, [SimpleNamespace(name='Корпус & крышка', color=(1., .5, 0.), shape=K.cut(box, void)),
                 SimpleNamespace(name='Сфера', color=(.1, .2, .3), shape=sphere)])
    root = contents(path)
    assert root.get('unit') == 'millimeter'
    first, second = root.findall('m:resources/m:object', NS)
    assert first.get('name') == 'Корпус & крышка'
    assert root.find('m:resources/m:basematerials/m:base', NS).get('displaycolor') == '#FF8000'
    assert [i.get('objectid') for i in root.findall('m:build/m:item', NS)] == [first.get('id'), second.get('id')]
    for obj, dims, volume in [(first, (40, 30, 10), 12000 - 64), (second, (10, 10, 10), 500 * math.pi / 3)]:
        assert obj.get('type') == 'model'
        verts, tris = mesh(obj)
        assert np.ptp(verts, axis=0) == pytest.approx(dims, abs=.05)
        assert_manifold(tris)
        a, b, c = (verts[tris[:, i]] for i in range(3))
        assert np.einsum('ij,ij->', a, np.cross(b, c))/6 == pytest.approx(volume, rel=.02)
    assert mesh(second)[0].min(axis=0) == pytest.approx((45, 0, 0), abs=.05)


def test_3mf_preserves_open_face_as_surface(tmp_path):
    path = tmp_path / 'surface.3mf'
    face = K.faces(BRepPrimAPI_MakeBox(2, 3, 5).Shape())[0]
    write(path, [SimpleNamespace(name='Surface', color=(0., 0., 0.), shape=face)])
    obj = contents(path).find('m:resources/m:object', NS)
    assert obj.get('type') == 'surface'
    assert len(mesh(obj)[1]) == 2
