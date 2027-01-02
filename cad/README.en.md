# Полдень-САПР (Polden CAD)

**Everyone has the right to create.**

[Русский](README.md) · [Installation](../INSTALL.md#installation) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

Полдень-САПР is the browser-based parametric CAD tool of Полдень, a free engineering platform. Draw sketches with dimensions, constraints and snapping, edit parameters in the feature history, save native `.fshape` files, import STEP, STL, DXF and SVG, and export to STEP, STL and 3MF. Your browser performs all geometry calculations. A local Docker container serves the app.

Open a `.fshape` from [PCB](../pcb/README.md) to check outlines, mounts and connector envelopes. The current branch also supports linked device revisions. For standalone use, choose a published tag as in this example.

```sh
docker run --rm -p 127.0.0.1:8086:8080 ghcr.io/mirivlad/polden:v0.9.0
```

Open <http://localhost:8086> and choose «Полдень-САПР». The editor opens directly with this configuration. On servers with accounts, sign in, register if allowed or choose «Работать без входа» to continue locally. Use «Документ → Сохранить…» and «Документ → Открыть…» for local files. Signing in does not upload a guest model.

The Document menu (Документ) opens a demo part with a volume of 12,000 mm³. Changing the extrusion depth from 10 to 20 mm increases its volume to 24,000 mm³. Save your models to files. On localhost or HTTPS, cache the app with «Сохранить для офлайн-работы» while online to reopen it offline. The v0.13.0 workbench is in Russian.

Use «Документ → Чертёж видимых деталей…» to add views and dimensions to an A4 sheet and export PDF or DXF. Close the sheet and save the model as `.fshape` to keep the drawing with it.

To try a revolute joint, open the [part model](examples/hinge_parts.fshape), then open the [hinge assembly](examples/hinge.fasm) in the Assembly tab (Сборка). Select Шарнир and press +. Save the part model and assembly separately.

The [published bundle](https://github.com/mirivlad/polden/releases/latest) includes a downloadable Docker image archive. See the [roadmap](ROADMAP.md) for the release's scope and limitations.

[Architecture and provenance](docs/POLDEN_ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.txt)

Полдень-САПР continues the browser branch of [FreeShape](https://github.com/richiewillmott/FreeShape). Copyright © 2026 Richard Willmott and contributors listed in the Git history. GPL-3.0-or-later.
