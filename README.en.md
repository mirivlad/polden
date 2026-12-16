# Polden

**Everyone has the right to create.**

[Русский](README.md) · [Installation](INSTALL.md#installation) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Polden is free browser-based parametric CAD for makers. Draw sketches with dimensions, constraints and snapping, edit parameters in the feature history, save native `.fshape` files, import STEP, STL, DXF and SVG, and export to STEP, STL and 3MF. Your browser performs all geometry calculations. A local Docker container serves the app.

```sh
docker run --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.8.0
```

Open <http://localhost:8086>. The Document menu (Документ) opens a demo part with a volume of 12,000 mm³. Changing the extrusion depth from 10 to 20 mm increases its volume to 24,000 mm³. Save your models to files. On localhost or HTTPS, cache the app with «Сохранить для офлайн-работы» while online to reopen it offline. The v0.8.0 workbench is in Russian.

Use «Документ → Чертёж видимых деталей…» to add views and dimensions to an A4 sheet and export PDF or DXF. Close the sheet and save the model as `.fshape` to keep the drawing with it.

To try a revolute joint, open the [part model](examples/hinge_parts.fshape), then open the [hinge assembly](examples/hinge.fasm) in the Assembly tab (Сборка). Select Шарнир and press +. Save the part model and assembly separately.

The [v0.8.0 release](https://github.com/mirivlad/polden/releases/tag/v0.8.0) includes a downloadable Docker image archive. See the [roadmap](ROADMAP.md) for the release's scope and limitations.

[Architecture and provenance](docs/POLDEN_ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.txt)

Polden continues the browser branch of [FreeShape](https://github.com/richiewillmott/FreeShape). Copyright © 2026 Richard Willmott and contributors listed in the Git history. GPL-3.0-or-later.
