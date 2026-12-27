"""Independent small-signal calculation and native ngspice reference for amplifier.psim."""
import math
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

# Thevenin equivalent of the bias divider and the forward-active transistor.
vt = 8.617333262e-5 * 300.15
beta = 170
rb = 47000 * 10000 / 57000
vth = 12 * 10000 / 57000
lo, hi = 0, vth / 1000
for _ in range(60):
    ic = (lo + hi) / 2
    vbe = vt * math.log(ic / 1.8e-14)
    if vbe + ic * (1000 * (beta + 1) + rb) / beta < vth:
        lo = ic
    else:
        hi = ic
vc = 12 - ic * 3300
rin = beta * vt / ic + (beta + 1) * 1000
zin = 1 / (1 / rb + 1 / rin)


def gain(f):
    s = 2j * math.pi * f
    zc = 1 / (s * 1e-6)
    zl = 1 / (1 / 10000 + s * 2.2e-9)
    return abs(zin / (zin + zc) * beta / rin * 3300 * zl / (3300 + zc + zl))


def cutoff(low, high, rising):
    for _ in range(50):
        mid = (low * high) ** 0.5
        if (gain(mid) < gain(1000) / math.sqrt(2)) == rising:
            low = mid
        else:
            high = mid
    return mid


theory = [vc, gain(1000), cutoff(1, 1000, True), cutoff(1000, 1e6, False)]
print("Analytic Vc, gain, lower and upper Hz", theory)

# Independent, flat circuit with named nodes. No generated deck or application code.
circuit = """Common emitter with AC load
.options temp=27
Vcc supply 0 12
Vin input 0 DC 0 AC 1 SIN(0 0.1 1k)
Cin input base 1u
Rtop supply base 47k
Rbottom base 0 10k
Qamp collector base emitter small
.model small NPN(Is=1.8e-14 Bf=170)
Rc supply collector 3.3k
Re emitter 0 1k
Cout collector output 1u
Rl output 0 10k
Cl output 0 2.2n
.control
set wr_singlescale
set numdgt=12
op
wrdata op.dat v(collector)
ac dec 1000 1 1meg
wrdata ac.dat mag(v(output))
foreach amp 0.1 1.2 1.3 1.4 1.5 1.6 1.7 1.8 1.9 2
alter @vin[sin] = [ 0 $amp 1000 ]
tran 2u 120m 0 2u uic
wrdata tr$amp v(output)
end
quit
.endc
.end
"""


def read(name):
    for line in (root / name).read_text().splitlines():
        yield tuple(map(float, line.split()))


with TemporaryDirectory() as work:
    root = Path(work)
    (root / 'reference.cir').write_text(circuit)
    run = subprocess.run(['ngspice', '-b', 'reference.cir'], cwd=root, check=True,
                         capture_output=True, text=True)
    if 'Error' in run.stderr:
        raise RuntimeError(run.stderr)
    _, voltage = next(read('op.dat'))
    curve = list(read('ac.dat'))
    midband = min(curve, key=lambda pair: abs(pair[0] - 1000))[1]
    band = [f for f, v in curve if v >= midband / math.sqrt(2)]
    native = [voltage, midband, min(band), max(band)]
    print("Native Vc, gain, lower and upper Hz", native)
    assert abs(voltage - vc) < 0.02
    for a, b in zip(theory[1:], native[1:]):
        assert math.isclose(a, b, rel_tol=0.02)
    for path in sorted(root.glob('tr*')):
        amplitude = float(path.name[2:])
        values = [v for time, v in read(path.name) if time >= 0.115]
        span = max(values) - min(values)
        print("Input, span, ratio", amplitude, span, span / (2 * amplitude * midband))
