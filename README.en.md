# Polden — a free and open engineering platform

**Everyone has the right to create.** [Русский](README.md)

Polden brings independent, self-hosted browser tools together on one start page. You can work without a cloud account or AI. We favour open formats, documented interfaces and reproducible engineering results.

The [home page](platform/README.md) and each editor have separate builds and images. [CAD](cad/README.en.md) models parts and enclosures. [SIM](sim/README.md) runs electronic circuits. [PCB](pcb/README.md) lets you start with an empty board or a circuit, place parts, edit nets and route two copper layers. See the [PCB guide](pcb/USAGE.md) and [acceptance report](pcb/ACCEPTANCE.md).

Use a [published bundle](https://github.com/mirivlad/polden/releases/latest) for installation. Once the four-service bundle is published, run `docker compose up -d --wait` on `platform-stable` and open <http://localhost:18743/> or launch PCB directly at <http://localhost:18745/>. See [installation and updates](INSTALL.md#installation) for local builds, Arcane and Portainer. Export drafts and personal libraries before changing origins.

The [platform roadmap](ROADMAP.md) covers electronics, PCB design, manufacturing, robotics and engineering analysis. [License](LICENSE) · [CAD notices](cad/THIRD-PARTY-NOTICES.txt)
