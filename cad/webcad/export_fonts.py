"""Vendor the four styles of the browser's local CAD font families."""
import json
import pathlib
import shutil
import subprocess


def export_fonts(output):
    files = subprocess.check_output(["dpkg-query", "-L", "fonts-liberation"], text=True).splitlines()
    sources = {pathlib.Path(path).name: pathlib.Path(path) for path in files if path.endswith(".ttf")}
    output.mkdir(parents=True, exist_ok=True)
    families = {}
    for family in ("Liberation Sans", "Liberation Serif", "Liberation Mono"):
        styles = [family.replace(" ", "") + "-" + style + ".ttf"
                  for style in ("Regular", "Bold", "Italic", "BoldItalic")]
        for name in styles:
            shutil.copyfile(sources[name], output / name)
        families[family] = styles
    licence = next(pathlib.Path(path) for path in files if path.endswith("/copyright"))
    shutil.copyfile(licence, output / "LICENSE-Liberation.txt")
    (output / "index.json").write_text(json.dumps(families), encoding="utf-8")


if __name__ == "__main__":
    export_fonts(pathlib.Path("fonts"))
