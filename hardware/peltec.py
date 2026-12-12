"""Generate and fit-check the OpenBoiler PelTec enclosure in millimetres.

Python 3.11, manifold3d 4.0, numpy 2.1 and trimesh 5.2. Run from anywhere.
Origin is the lower left of the tray body. The tongue projects toward -Y.
"""
from pathlib import Path
import zipfile

from manifold3d import CrossSection, Manifold as M, Mesh, OpType
import numpy as np
import trimesh

DEST = Path(__file__).resolve().parents[1] / 'server/public/hardware'
W, H, R = 81, 55.5, 2
FLOOR, RIM, TOP = 1.0, 6.4, 29.2
WALL = 2
DIVIDERS = (26, 53)
DIVIDER_TOP = 28.0  # 27 mm above the floor, two 0.20 mm print layers below the lid
SX, SY = 40.5, 45.5
ENTRY, TIES = 25, (-25, -11)
# Board centre X, start Y, width and length
BOARDS = [(14.5, 8.5, 15.22, 42.8), (40.5, 3, 18, 33), (66, 9, 18, 27)]


def box(x, y, z, width, length, height):
    return M.cube((width, length, height)).translate((x, y, z))


def shell(inset, z0, z1):
    r = R - inset
    rect = CrossSection.square((W - 2*R, H - 2*R))
    return rect.offset(r, quality=48).extrude(z1-z0).translate((R, R, z0))


def post(radius, z0, z1, upper=-1):
    return M.cylinder(z1-z0, radius, upper, 64).translate((SX, SY, z0))


def tongue():
    # DEFRO-style 30 mm projection, with the two straps 14 mm apart.
    outline = CrossSection([[(ENTRY-9,-30), (ENTRY+9,-30), (ENTRY+13.8,0),
                             (ENTRY+13.8,2), (ENTRY-13.8,2), (ENTRY-13.8,0)]])
    tab = outline.offset(-1.6, quality=48).offset(1.6, quality=48).extrude(RIM)
    for y in TIES:
        # Keep the underside flush against the mounting surface.
        tab -= box(ENTRY-6, y-2, -1, 12, 4, 2.2)
        for x in (ENTRY-6, ENTRY+6):
            tab -= box(x-1, y-2, -1, 2, 4, RIM+2)
    return tab


def tray():
    base = shell(0, 0, RIM) - shell(WALL, FLOOR, RIM+1)
    # The uninterrupted front rim and overlapping hood enclose USB-C.
    base += tongue()
    base += post(7, .8, 6.6)
    base -= post(1.5, -1, RIM+1)
    for x in DIVIDERS:
        base += box(x, 12, .8, 1.4, 28, DIVIDER_TOP-.8)
    for x, y, w, length in BOARDS:
        # Keep the solder pads at both ends clear of the tape bed.
        base += box(x-4.5, y+5, .8, 9, length-10, 2.8)
    return base


def engraving():
    # Straight strokes keep recessed lettering legible on a 0.4 mm nozzle.
    segments = dict(a=(0,8,6,1.2), b=(0,4,1.2,5.2), c=(4.8,4,1.2,5.2),
                    d=(0,4,6,1.2), e=(0,0,1.2,5), f=(0,0,6,1.2),
                    g=(2.4,0,1.2,9))
    marks = []
    for i, strokes in enumerate(['abcde','abdef','bef','ag','abdef','abef']):
        for stroke in strokes:
            x,y,w,h = segments[stroke]
            marks.append(box(17.5+8*i+x, 21+y, TOP-.4, w, h, 1))
    return M.batch_boolean(marks, OpType.Add)


def defro_hood():
    # Keep the original Fusion hood, including its entry lip, countersink,
    # full-depth skirt, gussets and feet. Restore the assembly coordinates.
    ref = trimesh.load(DEST / 'defro-lid.stl')
    hood = M(Mesh(vert_properties=np.array(ref.vertices, dtype='f'),
                  tri_verts=np.array(ref.faces, dtype='I')))
    return hood.rotate((0,180,0)).translate((82.5, -2.5, TOP))


def lid():
    # Fill just the 0.4 mm inscription, leaving the 0.8 mm face intact.
    face = box(3, 23, TOP-.55, 75.5, 9.5, .55)
    return (defro_hood() + face) - engraving()


def clear(a, b):
    assert (a ^ b).volume() < 1e-5, 'Interference in assembly'


def check(base, cover):
    clear(base, cover)
    # Check the whole divider footprint with a half-millimetre lateral margin.
    for x in DIVIDERS:
        ceiling = (box(x-.5, 11.5, 0, 2.4, 29, TOP+1) ^ cover).bounding_box()[2]
        assert abs(ceiling - DIVIDER_TOP - .4) < .001
        wall = box(x, 12, FLOOR, 1.4, 28, DIVIDER_TOP-FLOOR)
        assert (wall - base).volume() < 1e-5
        for y in [4, 41]:
            clear(base, box(x, y, RIM+1, 1.4, 7, DIVIDER_TOP-RIM-1))
    # All changes to the DEFRO lid must stay within the inscription panel.
    ref = defro_hood()
    panel = box(2, 20, TOP-.6, 77, 13, 1)
    assert ((ref - cover) - panel).volume() < 1e-5
    assert ((cover - ref) - panel).volume() < 1e-5
    assert abs(cover.bounding_box()[2] + 5) < .001
    # DEFRO has a 5 mm nominal throat. A 4.8 mm gauge leaves print clearance.
    cable = M.cylinder(43, 2.4, quality=64).rotate((-90,0,0)).translate((ENTRY,-40,RIM+2.4))
    clear(cable, base)
    for dx in [-.25, .25]:
        for dy in [-.25, .25]:
            clear(base, cover.translate((dx, dy, 0)))
    for lift in [0, .2, 2, 6, 12, 18]:
        raised = cover.translate((0, 0, lift))
        clear(base, raised)
        clear(cable, raised)
    for x, y, w, length in BOARDS:
        envelope = box(x-w/2-.65, y-.65, 3.61, w+1.3, length+1.3, 17.6)
        clear(envelope, base)
        clear(envelope, cover)
        clear(envelope, cable)
        clear(box(x-w/2-.65, y-.65, 3.61, w+1.3, length+1.3, DIVIDER_TOP), base)
    for y in TIES:
        clear(base, box(ENTRY-6, y-1.25, .15, 12, 2.5, .8))
        for side in (-1, 1):
            leg = box(ENTRY+side*6-.4, y-1.25, .15, .8, 2.5, 15)
            clear(base, leg)
            clear(cover, leg)
        clear(cover, box(ENTRY+3, y-2.5, RIM, 5, 5, 7))
    # USB-C faces the same 2 mm rim as the rest of the front edge.
    rim = box(56, 0, 0, 20, WALL, RIM)
    assert (rim - base).volume() < 1e-5
    clear(base, box(56, 0, RIM, 20, 4, TOP-RIM))
    clear(base, box(56, WALL, FLOOR, 20, 4-WALL, RIM-FLOOR))
    receptacle = box(60.5, 5, 5, 11, 6, 5)
    clear(base, receptacle)
    clear(cover, receptacle)
    # The seated hood has no USB opening across the port footprint.
    shield = box(60.5, -1.5, 5, 11, 1, 5)
    assert (shield - cover).volume() < 1e-5
    for x in [0, W]:
        for y in [4, 27.75, 51.5]:
            assert (cover ^ box(x-2,y-1,-5,4,2,4.9)).volume() > 8


def mesh(solid):
    assert len(solid.decompose()) == 1
    m = solid.to_mesh()
    result = trimesh.Trimesh(m.vert_properties[:,:3], m.tri_verts, process=False)
    assert result.is_volume and result.is_watertight
    assert np.min(result.area_faces) > 1e-7
    return result


def plate(parts):
    # Keep plate geometry private-data free, with the two parts separated.
    xml = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>']
    for i, (name, part) in enumerate(parts.items(), 1):
        part.export(DEST / ('peltec-'+name+'.stl'))
        xml.append(f'<object id="{i}" type="model" name="PelTec {name}"><mesh><vertices>')
        xml.extend(f'<vertex x="{x:.7g}" y="{y:.7g}" z="{z:.7g}"/>' for x,y,z in part.vertices)
        xml.append('</vertices><triangles>')
        xml.extend(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a,b,c in part.faces)
        xml.append('</triangles></mesh></object>')
    xml.append('</resources><build><item objectid="1"/><item objectid="2"/></build></model>')
    with zipfile.ZipFile(DEST/'peltec.3mf','w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('3D/3dmodel.model', '\n'.join(xml))
        z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')


if __name__ == '__main__':
    base, cover = tray(), lid()
    check(base, cover)
    plate({'tray':mesh(base.translate((38,93,0))),
           'lid':mesh(cover.rotate((0,180,0)).translate((211,78,TOP)))})
