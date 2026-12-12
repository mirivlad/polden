"""Spur gear: an involute gear from its module and number of teeth, as a parametric feature."""
from freeshape.gears import gear_segments, spur_gear


def register(api):
    api.info(name="Spur gear", version="1.1",
             description="Involute spur gears from the module and the number of teeth")
    def build(ctx):
        return spur_gear(ctx.plane("plane"), ctx["module"], ctx["teeth"], ctx["thickness"],
                         ctx["bore"], ctx["pressure_angle"])

    api.add_feature("spur_gear", "Spur gear", build, fields=[
        api.select("plane", "Plane (Top if none)", kinds="plane", multi=False),
        api.number("module", "Module", 2.0, minimum=0.1),
        api.integer("teeth", "Teeth", 20, minimum=6),
        api.number("thickness", "Thickness", 8.0, minimum=0.01),
        api.number("bore", "Bore (0 for none)", 8.0, minimum=0),
        api.angle("pressure_angle", "Pressure angle", 20.0),
        api.note("Module = pitch diameter ÷ teeth. Two gears mesh when they have the same module; put their "
                 "centres (teeth₁ + teeth₂) × module ÷ 2 apart."),
    ])
