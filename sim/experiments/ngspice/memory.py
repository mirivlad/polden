"""Sample aggregate Linux PSS of browser children in the isolated Playwright run."""
from pathlib import Path
import subprocess
import sys
import time

import psutil

with subprocess.Popen(["node", str(Path(__file__).with_name("check.cjs"))]) as process:
    parent = psutil.Process(process.pid)
    peaks = {}
    renderer_peaks = {}
    while process.poll() is None:
        try:
            children = parent.children(recursive=True)
        except psutil.NoSuchProcess:
            break
        total = 0
        browser = None
        renderer = 0
        for child in children:
            try:
                if "firefox" in child.name():
                    browser = "firefox"
                if "chrome" in child.name():
                    browser = "chromium"
                pss = child.memory_full_info().pss
                total += pss
                args = child.cmdline()
                if "--type=renderer" in args or "-contentproc" in args:
                    renderer = max(renderer, pss)
            except psutil.NoSuchProcess:
                pass
        if browser:
            renderer_peaks[browser] = max(renderer_peaks.get(browser, 0), renderer)
            peaks[browser] = max(peaks.get(browser, 0), total)
        time.sleep(0.05)
    if process.wait():
        sys.exit(process.returncode)
    if set(peaks) != {"chromium", "firefox"}:
        sys.exit("Incomplete browser sampling")
    print("Peak sampled browser tree PSS, MiB", {k: round(v / 2**20, 1) for k, v in peaks.items()})
    print("Largest sampled content process PSS, MiB", {k: round(v / 2**20, 1) for k, v in renderer_peaks.items()})
