"""Measure only content processes of the isolated Linux test browser."""
import select
import sys

import psutil

browser = psutil.Process(int(sys.argv[1]))
peak = 0
peak_total = 0
while True:
    current = 0
    total = 0
    try:
        children = browser.children(recursive=True)
    except psutil.NoSuchProcess:
        break
    for child in children:
        try:
            args = child.cmdline()
            if "--type=renderer" in args or "-contentproc" in args:
                pss = child.memory_full_info().pss
                current = max(current, pss)
                total += pss
        except psutil.NoSuchProcess:
            continue
    peak = max(peak, current)
    peak_total = max(peak_total, total)
    if select.select([sys.stdin], [], [], 0.1)[0]:
        batch = sys.stdin.readline().strip()
        if not batch:
            break
        print(batch, "cycles, largest content PSS MiB", round(current / 2**20, 1))
print("Sampled peak MiB", round(peak / 2**20, 1))
print("Sampled peak of all content processes MiB", round(peak_total / 2**20, 1))
if not peak:
    sys.exit("No samples")
