"""Write 3MF Core packages from native OpenCascade bodies and surfaces."""
from __future__ import annotations

import io
import math
from xml.sax.saxutils import quoteattr
from zipfile import ZIP_DEFLATED, ZipFile

import numpy as np

from . import kernel as K


_CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
_MODEL = "3D/3dmodel.model"
_CONTENT_TYPES = '''<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>'''
_RELATIONSHIPS = f'''<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/{_MODEL}" Id="model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>'''


def _name(value):
    # Model names may come from imported documents. Keep only XML 1.0 characters.
    return quoteattr(''.join(c for c in value if c in '\t\r\n' or 32 <= ord(c) <= 0xD7FF
                             or 0xE000 <= ord(c) <= 0xFFFD or 0x10000 <= ord(c) <= 0x10FFFF))


def defective_edges(triangles):
    """Edges without exactly two oppositely oriented incident triangles."""
    directed = np.concatenate((triangles[:, [0, 1]], triangles[:, [1, 2]], triangles[:, [2, 0]]))
    edges, pairs, counts = np.unique(np.sort(directed, axis=1), axis=0, return_inverse=True, return_counts=True)
    balance = np.bincount(pairs, weights=np.where(directed[:, 0] < directed[:, 1], 1, -1))
    return edges[(counts != 2) | (balance != 0)]


def mesh_for_3mf(shape, is_solid, label):
    deflection, degrees = K.STL_RESOLUTIONS["medium"]
    mesh = K.tessellate(shape, deflection, math.radians(degrees))
    if not np.isfinite(mesh.verts).all():
        raise K.KernelError(f"Некорректные координаты 3MF в детали {label}")
    # OpenCascade supplies separate vertices per face. 3MF shares seam indices.
    vertices, remap = np.unique(np.round(mesh.verts.astype(np.float64), 6), axis=0, return_inverse=True)
    triangles = remap[mesh.tris]
    a, b, c = (vertices[triangles[:, i]] for i in range(3))
    valid = np.any(np.cross(b - a, c - a), axis=1)
    triangles = triangles[valid]
    if not len(triangles):
        raise K.KernelError(f"Нет треугольников для 3MF в детали {label}")
    if is_solid:
        if len(defective_edges(triangles)):
            raise K.KernelError(f"Не удалось получить замкнутую сетку 3MF для детали {label}")
        origin = vertices[0]
        a, b, c = (vertices[triangles[:, i]] - origin for i in range(3))
        if np.einsum('ij,ij->', a, np.cross(b, c)) < 0:
            triangles = triangles[:, [0, 2, 1]]
    return vertices, triangles


def write(path, parts):
    objects = []
    for part in parts:
        solids = K.solids(part.shape)
        if solids:
            for i, shape in enumerate(solids, 1):
                label = part.name if len(solids) == 1 else f"{part.name} ({i})"
                objects.append((label, part.color, shape, True))
        elif K.faces(part.shape):
            objects.append((part.name, part.color, part.shape, False))
    if not objects:
        raise K.KernelError("Для экспорта 3MF нужно тело или поверхность")

    with ZipFile(path, 'w', compression=ZIP_DEFLATED) as archive:
        archive.writestr('[Content_Types].xml', _CONTENT_TYPES)
        archive.writestr('_rels/.rels', _RELATIONSHIPS)
        with io.BufferedWriter(archive.open(_MODEL, 'w')) as stream:
            def emit(line):
                stream.write(line.encode('utf-8'))

            emit(f'<?xml version="1.0" encoding="UTF-8"?>\n<model xmlns="{_CORE}" unit="millimeter" xml:lang="en-US">\n')
            emit('<resources><basematerials id="1">\n')
            for label, color, _, _ in objects:
                rgb = ''.join(f'{round(255 * min(1., max(0., channel))):02X}' for channel in color[:3])
                emit(f'<base name={_name(label)} displaycolor="#{rgb}"/>\n')
            emit('</basematerials>\n')
            for index, (label, _, shape, is_solid) in enumerate(objects, 2):
                vertices, triangles = mesh_for_3mf(shape, is_solid, label)
                kind = 'model' if is_solid else 'surface'
                emit(f'<object id="{index}" type="{kind}" name={_name(label)} pid="1" pindex="{index - 2}">\n')
                emit('<mesh><vertices>\n')
                for x, y, z in vertices:
                    emit(f'<vertex x="{x:.6f}" y="{y:.6f}" z="{z:.6f}"/>\n')
                emit('</vertices><triangles>\n')
                for a, b, c in triangles:
                    emit(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>\n')
                emit('</triangles></mesh></object>\n')
            emit('</resources><build>\n')
            for index in range(2, len(objects) + 2):
                emit(f'<item objectid="{index}"/>\n')
            emit('</build></model>\n')
