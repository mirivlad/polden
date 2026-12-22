"""Involute spur gears shared with the FreeShape example plugin."""
import math

from . import api as A, kernel as K


def gear_segments(module, teeth, pressure_angle=20.0, steps=10):
    """The outline of an involute spur gear, centred on (0, 0): segments for freeshape.api.outline — smooth
    involute flanks, and arcs (as smooth curves) across the tips and roots."""
    m, z = float(module), int(teeth)
    a = math.radians(pressure_angle)
    rp = m * z / 2                    # pitch radius
    rb = rp * math.cos(a)             # base circle: the involute starts here
    ra = rp + m                       # tip
    rf = rp - 1.25 * m                # root
    r0 = max(rb, rf)

    def inv(r):
        t = math.acos(min(1.0, rb / r))
        return math.tan(t) - t

    half = math.pi / (2 * z) + inv(rp)          # the tooth's half angle at radius r is half - inv(r)

    def psi(r):
        return half - inv(r)

    def xy(r, t):
        return (r * math.cos(t), r * math.sin(t))

    def arc(r, t0, t1, n=4):
        return [xy(r, t0 + (t1 - t0) * i / n) for i in range(n + 1)]

    radii = [r0 + (ra - r0) * (i / steps) ** 1.5 for i in range(steps + 1)]   # finer near the base
    segs = []
    for k in range(z):
        c = 2 * math.pi * k / z
        if rf < r0:
            segs.append([xy(rf, c - psi(r0)), xy(r0, c - psi(r0))])
        segs.append([xy(r, c - psi(r)) for r in radii])                 # rising flank
        segs.append(arc(ra, c - psi(ra), c + psi(ra)))                  # tip
        segs.append([xy(r, c + psi(r)) for r in reversed(radii)])       # falling flank
        if rf < r0:
            segs.append([xy(r0, c + psi(r0)), xy(rf, c + psi(r0))])
        segs.append(arc(rf, c + psi(r0), c + 2 * math.pi / z - psi(r0)))   # root, to the next tooth
    return segs



def spur_gear(plane, module, teeth, thickness, bore, pressure_angle):
    if not all(math.isfinite(value) for value in (module, teeth, thickness, bore, pressure_angle)):
        raise K.KernelError("Gear parameters must be finite")
    if module <= 0 or thickness <= 0:
        raise K.KernelError("The module and thickness must be more than 0")
    if teeth < 6 or teeth != int(teeth):
        raise K.KernelError("A gear needs at least 6 whole teeth")
    if not 0 < pressure_angle < 90:
        raise K.KernelError("The pressure angle must be between 0 and 90 degrees")
    if bore < 0 or bore >= module * (teeth - 2.5):
        raise K.KernelError("The bore must be non-negative and smaller than the gear's root diameter")
    outline = A.outline(gear_segments(module, teeth, pressure_angle), on=plane)
    shape = A.extrude(outline, thickness)
    if bore:
        shape = A.subtract(shape, A.extrude(A.circle(bore / 2, on=plane), thickness))
    if len(K.solids(shape)) != 1 or not K.is_valid(shape):
        raise K.KernelError("The gear parameters did not produce one valid solid")
    return shape
