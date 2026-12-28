"""Read the two data tables of a user-supplied V3 archive. Never run the HTML."""
import csv
import io
import json
import sys
import zipfile


def read(archive, prefix, encoding):
    entry, = [e for e in archive.infolist() if e.filename.startswith(prefix)]
    if entry.file_size > 16 * 1024 * 1024:
        raise ValueError('Table exceeds 16 MiB')
    return archive.read(entry).decode(encoding)


def ordered_pads(footprint):
    """This exporter has no pad numbers. Only infer them on verified, horizontal DIPs."""
    pads = footprint['pads']
    if not footprint['ref'].startswith('DD'):
        return pads
    rows = sorted(set(round(p['pos'][1], 1) for p in pads))
    if len(rows) != 2 or footprint['bbox']['angle'] != 0:
        raise ValueError(footprint['ref'])
    top, bottom = [sorted((p for p in pads if round(p['pos'][1], 1) == y),
                          key=lambda p: p['pos'][0]) for y in rows]
    if len(top) != len(bottom) or not bottom[0].get('pin1'):
        raise ValueError(footprint['ref'])
    for row in (top, bottom):
        for a, b in zip(row, row[1:]):
            if abs(b['pos'][0] - a['pos'][0] - 10) > .05:
                raise ValueError(footprint['ref'])
    return bottom + top[::-1]


def board(path):
    with zipfile.ZipFile(path) as archive:
        table = read(archive, 'BOM_Pentagon1024zp_CE_v3.0.csv', 'utf-16')
        html = read(archive, 'iBOM_Pentagon1024zp_CE_v3.0.html', 'utf-8')
    data, _ = json.JSONDecoder().raw_decode(html.split('var pcbdata = ', 1)[1])
    rows = {}
    for row in csv.DictReader(io.StringIO(table), delimiter='\t'):
        refs = row['Designator'].split(',')
        if len(refs) != int(row['Quantity']):
            raise ValueError(row['Designator'])
        for ref in refs:
            if ref in rows:
                raise ValueError(ref)
            rows[ref] = row
    footprints = data['footprints']
    result = {}
    for count, value, package, refs, *_ in data['bom']['both']:
        if len(refs) != count:
            raise ValueError(value)
        for ref, index in refs:
            f = footprints[index]
            if ref in result or ref != f['ref'] or rows[ref]['Name'] != value:
                raise ValueError(ref)
            pins = [p['net'] for p in ordered_pads(f)]
            result[ref] = dict(value=value, package=rows[ref]['Footprint'], group=package, pins=pins)
    if set(rows) != set(result) or len(result) != len(footprints):
        raise ValueError('Different component lists')
    # Independent anchors from Sheet_2. Detect reversed numbering or other revisions.
    for ref, pins in {
        'DD13': {6: 'F3.5', 11: 'VCC', 19: 'MREQ/', 29: 'GND', 30: 'A0'},
        'DD25': {1: 'S512', 12: 'R0', 22: 'RCS0', 24: 'GND', 29: 'C16'},
        'DD28': {1: 'S512', 12: 'R0', 22: 'RCS1', 24: 'GND', 29: 'C16'},
        'DD36': {1: 'A18', 22: 'GND', 24: 'ROM_CE/', 29: 'ROM2'},
        'DD21': {1: 'C16', 2: 'D0', 18: 'Q0', 19: 'C16'},
    }.items():
        for number, net in pins.items():
            if result[ref]['pins'][number - 1] != net:
                raise ValueError((ref, number, net))
    return result


if __name__ == '__main__':
    json.dump(board(sys.argv[1]), sys.stdout, ensure_ascii=False, indent=2)
