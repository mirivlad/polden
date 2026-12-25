> Исторический журнал FreeShape Web до выделения. Инструкции Polden находятся в [INSTALL.md](../../INSTALL.md).

# FreeShape Web — experimental serverless port

The browser loads Pyodide 0.29.5, NumPy, OCP.wasm 7.9.3.1 and the original
FreeShape Python source into a Web Worker. Three.js draws tessellated geometry.
nginx only serves files; no Python process, upload API or remote CAD computation
exists. Dependencies are vendored during image build.

## Deploy

For a local Git checkout on the `experiment/browser-wasm` branch, run from the repository root:

    ./update-web.sh

The script pulls from `origin` (fast-forward only), builds `freeshape-web:local`, replaces the local standalone container, checks `/healthz`, and prints the browser URL. It refuses to modify a Compose/Portainer-managed container and preserves the old container if the new one fails to start. Requires Bash, Git and access to a local Docker daemon. Defaults: `WEB_PORT=8086`, `WEB_CONTAINER=freeshape-web`, `WEB_IMAGE=freeshape-web:local`. Optionally set `WEB_URL` to print your reverse-proxy URL. Example: `WEB_PORT=8090 ./update-web.sh`. Existing local edits must be committed or stashed first.


Portainer Git Stack: use the root `compose.yaml` with reference `refs/tags/latest` (see [deploy/README.md](../../deploy/README.md) after release v0.8.2); the legacy `webcad/compose.yaml` stays available for older installations.
The container listens at 8080, mapped to host 8086. The GHCR package may need
public visibility or registry authentication. To build without GHCR:

    git clone --branch experiment/browser-wasm https://github.com/mirivlad/FreeShape.git
    cd FreeShape
    docker build -f deploy/Dockerfile -t freeshape-web:local .
    docker run --rm -p 8086:8080 freeshape-web:local

Open http://HOST:8086. Reverse proxy the same port using HTTPS for offline
service-worker caching. No uploads or persistent container volumes required.
For an offline reload, press Offline cache once while connected; cache may
be evicted by the browser. Use Save .fshape for durable user-owned files.

## FreeShape Web 0.2.0

The workbench adds a local 2D sketch editor (line, rectangle, circle, arc,
point and construction geometry), local characteristic-point/intersection
snapping, a native solver on each committed edit, dimensions and selected
constraints, edit existing sketches, feature rename/suppress/delete, document
undo/redo, planar face selection, extrusion/revolution and edge fillet/chamfer.
The 3D viewport renders on demand and has no camera inertia. Model edges are
batched per body. Middle/right drag pans; left drag orbits; click selects;
use Edges mode and Shift for multiple edge picks.

## Acceptance

Demo: 40 x 30 x 10 mm, volume 12000 mm³. Select Extrude and set depth to 20;
volume must become 24000 mm³. Download .fshape, reopen it, export STEP/STL.
CI uses a real Chromium browser and disables networking after offline caching.

## Current scope

FreeShape Web edits Part Studios and saves native .fshape documents.
The [desktop parity matrix](DESKTOP_PARITY.md) tracks the supported
tools, verified scenarios and remaining work across Part Studio, Assembly
and Drawing. Use Chromium for the browser scenarios covered by the smoke
suite. Firefox remains pending separate verification.

The browser transfers tessellated geometry from the worker to the scene.
Large models and patterns may reach browser memory limits. Keep native
files as the durable copy of your documents.

FreeShape copyright and GPL-3.0-or-later retained. Runtime dependencies
retain their own licenses; upstream sources: Pyodide, NumPy, OCP.wasm,
OpenCascade, Three.js. See their upstream projects and distributed notices.

## 0.3.0

Separate worker request correlation IDs from feature/point IDs. Added point selection and drag-on-release with native weighted solve, sketch undo/redo, editable numeric dimensions, constraint deletion, point coincidence/fix/point-on/midpoint/concentric and horizontal/vertical dimensions. Drag feedback is a local marker, not continuous constrained geometry preview. Tests exercise dimension edits and sketch history. Feature parity remains incomplete.

## 0.3.1 workbench

Desktop-style menu, original QPainter icons exported at Docker build time, separate modeling/sketch toolbars, tree and parts list, floating operation dialogs. No startup demo or architectural footer. Diagnostics are in Tools. Right drag rotates; middle drag pans; left click selects. Assembly and drawing editors are not implemented. The under-constrained rectangle smoke check uses solved dimensions rather than assuming the un-dimensioned height stays fixed.

## 0.3.2

Finishing a new empty sketch discards the draft without adding a feature or undo entry, matching desktop behavior. Existing sketches can still be saved after edits, including deletion of geometry. Python tracebacks are logged in the browser developer console; the workspace displays concise errors. Regression tests cover empty finish/cancel and cancel of an existing sketch.

## 0.3.3

Sketch length, X/Y and circular dimensions have viewport dimension lines and editable labels, with Escape to cancel. Solid creation uses the native preview API with debounced requests and stale-result rejection. Preview geometry is separate from committed bodies and does not create undo entries. The committed geometry is still rebuilt by the native feature operation. Angular annotations and custom placement of dimension lines are not included yet.

## 0.3.4

Fixed dimension labels remaining disabled after solving. Closed sketch areas are tessellated from native OpenCascade faces, shown in the sketch editor (toggle Show sketch regions) and in the 3D viewport for the active sketch. While creating an extrusion or revolution, click an area to select it; Shift-click toggles it. Checkboxes remain synchronized. Region IDs follow the native region list and persistent feature references still use native signatures. Tests exercise viewport selection and preview cancellation.

The centre rectangle tool matches the desktop construction: four constrained sides plus a construction diagonal with a midpoint constraint. The diagonal is excluded from solid profiles but remains available for snapping. Regression tests also cover multiple independent sketch regions and extrusion of only one selected region.


## 0.3.5

The sketch toolbar now includes native ellipses (centre, first axis endpoint,
second radius), inscribed and circumscribed regular polygons (3–64 sides),
and interpolating splines (open or closed, up to 128 points). Polygons use the
desktop sketch operations, equal-length constraints and construction circles,
including orientation snapping. Ellipses expose their second radius/diameter
and a construction axis for dimensioning. New tools support construction mode,
sketch history and native closed-region extrusion. Spline construction uses a
local control polyline until committed; the actual curve is generated by OCP.
Ellipse point-on snapping uses a sampled cursor candidate and the native solver;
ellipse intersections and spline point-on constraints are not implemented.
Ellipse arcs, trimming, offsets, mirror and sketch fillets remain future work.

Native regression: `python -m unittest -v webcad.test_sketch_tools`.
The Chromium smoke suite additionally exercises each new tool through clicks,
undo/redo, saving the native profile, and extrusion.


## 0.3.6

Sketch editing tools: trim a line between its neighbouring line/circle/arc
intersections, split a line or arc using the desktop kernel operation, and
extend a line or arc to the next curve. Tool hints, hover highlighting, cut
point/end markers, undo/redo and rollback on failure. Trim retains surviving
endpoints and horizontal/vertical constraints, and adds point-on constraints at
cuts; other constraints referring to the original trimmed entity are removed.
Trim of curves other than lines is not yet supported. Trim with no intersections
removes the entire line, like desktop FreeShape. Helper geometry cannot be edited
with these tools. Region selection now displays exact native face area;
the selective-extrusion test compares the result to the solved region area
rather than nominal click coordinates.


Compatibility correction: OCP 7.x collection names are supported alongside
OCP 8.x, so spline interpolation and control-point splines can use the native
kernel in either environment. Failed generation of sketch display geometry
now rolls back the edit before adding any undo entry.


## 0.3.7 — drawing interaction parity

Line tool chains shared endpoints until Escape, tool change or closure onto an
existing point. Optional drawing dimensions are offered for line length,
rectangle width/height, circle diameter, ellipse minor radius and regular
polygon diameter (across flats for circumscribed polygons). Confirm with
Enter; continuing to draw or Escape dismisses the offer without adding a
constraint. Each accepted dimension has its own undo step. Three-point arcs
now use desktop click order (start, end, point on arc), keep the third point
as native constrained geometry and show a true circular preview. Interpolating
splines close on the first point or finish on double-click/Enter, and the
debounced cursor preview uses the native OCP curve without editing history.
Advanced smart-inference (tangent, parallel, equal-circle and model-derived
references), expressions/variables, constraint and selection parity are separate
milestones; this release does not claim those capabilities.

## 0.3.8 — geometric constraint parity

Manual geometric constraints now accept desktop-style combinations: tangent
(line/circular curve or internal/external circular pairs), normal (including
ellipses), symmetry (points, lines, circular curves about a line), equal radii,
coincidence, concentricity, group fixation and horizontal/vertical replacement.
Point-on and arc midpoint remain supported. Select first with Shift, or choose
a constraint then pick objects. New original toolbar icons, selection hints,
constraint list glyphs and hover highlighting. Uses the native solver, preserves
undo/redo, rejects invalid picks and rolls back unsatisfiable new constraints.
Exact feasible point dragging uses a temporary constraint, with weighted
fallback for constrained targets. No temporary constraint is persisted.
Automatic inference and viewport dimension placement remain separate milestones.

## 0.3.9 — smart snapping

Hover over characteristic points to awaken up to eight alignment sources, or
over curves to awaken direction/equal-size references. Horizontal and vertical
guides can combine and intersect finite sketch/model edges. Virtual rectangle
centres and midpoint/intersection sources become real constrained sketch
geometry only on commit. Native solver applies inferred parallel,
perpendicular, equal length/radius and tangent constraints. Model edges are
cached from the state before the sketch, filtered to its plane; corners and
midpoints are fixed references, straight/circular edges are fixed construction
helpers reused within the sketch. Arbitrary model curves use a sampled fixed
point, matching the desktop fallback. Shift disables snapping temporarily;
the sketch panel also exposes snapping, characteristic points, guides and
relations switches. Model references are static projections as in desktop,
not associative external links. Automatic intersection with ellipses/splines
and live constrained dragging remain outside this milestone.

## 0.3.10 — sketch interaction parity

Window selection (left-to-right) encloses complete objects; crossing selection
(right-to-left) includes intersected curves, with Shift/Ctrl additive selection.
Dragging points, lines and other curves previews native solved geometry using a
single in-flight worker request; circles resize from the rim. The final drag
is one undo step. Dimension labels can be dragged to persisted sketch positions
or clicked to edit. Angle and point-to-line dimensions, an automatic dimension
tool (D), numeric expressions and named document variables are supported.
Create or edit a variable in the Tools menu before editing a sketch; expressions
such as #width + 5 mm remain native and re-evaluate on rebuild. Full desktop dimension interaction is not yet implemented.

## 0.3.10.1 — inline variables

All sketch dimension fields complete existing variables, including partial
tokens within expressions. Use arrows and Enter/Tab or click a suggestion.
Entering one unknown #name offers to create a length or angle variable with
the current dimension as the default value. Creation is staged in the sketch
transaction, available immediately to subsequent dimensions, and undoable
with the dimension. Cancel discards pending variables. Finishing the sketch
inserts native typed Measure Value features before it, as one document undo
step. Fixed variables remain editable in the existing variable menu.

## 0.3.11 — existing body feature dialogs

Extrude and revolve expose Solid, Surface and Thin, sketch regions across
multiple sketches, model faces, sketch curves and edges, merge scope and
separate bodies/colours. Extrude exposes blind/symmetric/through and up-to
ends, offsets, independent second end and draft. Revolve exposes world,
sketch-line and model-edge axes, full/one/two/symmetric and up-to ends.
Fillet supports variable radius; chamfer supports equal/two/angle, flip and
tangent propagation. Existing features can be reopened in their original
history context and edited atomically; cancel restores the final model.
All previews use the native kernel. Selection is available from the view
and enumerated reference lists; the lists also expose planes and vertices.

## 0.3.11.1 — body dialog interaction

Native automatic contact/scope and up-to direction inference; draggable
extrude and fillet arrows, click-to-flip revolve and up-to arrows; curve
preselection and connected chains; selection transfer between body modes;
unit-aware numeric expressions and inline typed variables; invalid reference
recovery and oversized-fillet diagnostics. Surface-only geometry contributes
zero to the solid volume metric. See PARITY_GATE.md for the acceptance gate;
publication alone does not close the milestone.

## 0.4.0 — sketch editing operations

Native corner fillet and equal-distance chamfer (including virtual sharp and
native constraints), signed chain/circle offset, two-centre straight slot,
mirror, linear and circular patterns, move/rotate and copy/rotate are now
available in the browser. The input card previews every edit against the
original sketch using the native solver; confirmation makes a single undoable
transaction. Existing expressions, document units and variable completion work
in numeric fields; fillet, chamfer and slot retain the native dimension
expression. Multi-value tools use a single anchored card with Enter to move
between fields, rather than separate desktop text popups. Esc cancels without
modifying geometry. Pattern requests have a bounded size (256 instances /
4096 selected-entity instances) to avoid exhausting the browser.

## 0.4.0-r1 — editing and reference fixes

An intermediate update on the 0.4.0 line. Extrude and Revolve keep the
native source region or face for each converted boundary edge. After
reopening a Surface or Thin feature, switch back to Solid to recover any
complete source profile. Click a selected edge in the viewport to remove
it. The editor highlights selected references and requires an explicit
replacement when any saved reference cannot be resolved.

Point drags preserve the offset between the point and the cursor. Auto
Dimension shows the native proposal before placement and rejects redundant
dimensions. Sketch dimensions, solid inputs and drag arrows use the
document unit. Change it using the units selector in the footer. The
native file still records geometry in millimetres. Sketch shortcuts expand
to the desktop constraint commands, with a physical-key fallback for
non-Latin layouts.

See [the parity matrix](DESKTOP_PARITY.md) for checked scenarios and
outstanding differences. The 0.4.1 sketch construction stage is pending.

## 0.4.0-r2 — model dimensions and curve trim

Auto Dimension can measure against a point or edge of the model in the
sketch plane. The preview leaves the sketch untouched. Placement adds the
dimension and its fixed reference in one undo step. The reference is static
geometry saved in the native sketch.

Trim on a circular, elliptical or spline curve removes the entire curve
as in FreeShape Desktop. Trim on a line removes the selected interval
between intersections and keeps the existing browser behavior for the
surviving endpoints and constraints.

The sketch viewport distinguishes constrained, free, construction and
conflicting geometry using native solver state. Spline and drag previews
discard outdated worker results and keep only the latest pending request.

## 0.4.0-r3 — picking overlapping faces

Hover highlights the face or sketch region under the cursor. With the
viewport focused, Tab and Shift+Tab cycle through overlapping model faces.
Click to select the highlighted face, including one behind a nearer face.
Opening a blend dialog no longer changes the global edge-selection mode.
Additional checks compare the native volume for end conditions and mirrored
second ends in extrusion and revolution.

## 0.4.0-r4 — hidden edges and multiple sketches

The viewport highlights eligible model edges. A face blocks a hidden edge
during ordinary picking. Tab and Shift+Tab can expose and select that edge.
The picker reuses screen-space edge coordinates while the camera is still.

Solid profiles can be picked across several visible sketches directly in the
viewport. The native operation retains each source sketch. A hidden sketch
can still be chosen explicitly from the profile dialog.

## 0.4.0-r5 — end targets

Up-to vertex selection highlights eligible model and sketch points, respects
occlusion and can cycle through overlapping targets with Tab. Clicking a
selected plane outline removes the plane target from the active end.

## 0.4.1-preview.1 — remaining sketch drawing commands

The drawing menu includes midpoint line, three-point rectangle, hexagon,
centre and tangent arcs, conic, control-point spline, elliptical arc and text.
CAD text uses bundled Liberation fonts and native OpenCascade contours. It
supports Cyrillic, styles, rotation, text expressions and editing. Unsupported
font families from older files use the local Liberation Sans fallback.
The preview includes functional checks and enters the practical Qt/Chromium audit.

## 0.4.1-preview.2 — first comparative desktop audit

The sketch viewport follows the desktop light palette and shows the scale,
size fields and constraint badges on the geometry. Polygon side count is
entered after choosing the size. Extrude waits for a profile when the user
opens it without a preselection. The previous preview remains available as
`wasm-0.4.1-preview.1`.

See the [paired audit](audit/README.md) for confirmed scenarios, screenshots
and open differences. The preview covers part of the desktop workflow.

## 0.4.1-preview.3 — navigation cube and camera

The navigation cube projects six faces, twelve edges and eight corners using
the current camera orientation. A click sets the corresponding view. In the
sketch editor it shows the plane orientation. Leaving the sketch preserves
the viewing direction, center and scale in the model viewport. Solid preview
and confirmation keep that view.

## 0.4.1-preview.4 — orthographic clipping

The viewport computes the camera depth range from model, sketch and preview
bounds. Switching views keeps the framing while clearing the near clipping
plane. The browser regression checks the front corner and through hole of
an extruded plate in isometric view.

## 0.4.1-preview.5 — sketch editing and feature history

Clicks toggle and accumulate sketch selections. Dragging a selected entity
preserves the selection. Numerical sketch operations open one inline field
at a time and retain live previews. Feature rows have context commands for
editing, renaming, suppression and deletion, with diagnostics on failed rows.
Revolve requests a sketch line, model edge or explicit world axis. Editing
an existing solid feature preserves the current camera.

The [paired audit](audit/README.md) records Qt and Chromium results for
manual dimensions, sketch editing, four angular Revolve modes and history.

## 0.4.1-preview.6 — sketch diagnostics and model workflows

The sketch viewport shows rejected dimension messages near the scale bar.
Conflicting manual constraints stay visible for diagnosis and removal.
Clicking a sketch row while a solid profile is being picked takes its regions.
The paired audit includes face-based sketches, a mounting plate with a hole
pattern, and a turned bushing with three chamfer settings.

## 0.4.1-preview.7 — compact feature dialogs

Extrude and Revolve expose body type and result as keyboard-accessible
button rows. The feature name is editable in the title. Empty face lists and
single-choice picking controls stay out of the way during profile selection.
New features use the native defaults, including a 25 mm Extrude depth.
The paired audit adds Revolve to a plane using a sketch axis and a mirrored
end, variable-radius Fillet, and replacement of a missing model edge.

## 0.4.1-preview.8 — sketch clicks and dimensions

A click on the next corner closes the current sketch-operation field and
acts on the next corner as soon as the worker returns the updated sketch.
A click selects a dimension label for Delete. A double-click edits it.

## 0.4.1-preview.9 — CAD text form and manual constraints

The CAD text dialog uses horizontal parameter rows and is centered on the
sketch viewport. The paired audit checks the layout and 13 manual sketch
constraints applied to preselected geometry, including point-on and normal.

## 0.4.1-preview.10 — sketch entry and feature selection

New sketches start with the line tool and construction mode off. Applying a
constraint keeps any geometry already selected when further picks are needed.
Selecting a solid feature in the tree highlights the faces it contributed to
the current model. The paired audit covers all three base planes, 28 constraint
sequences, and tapered and mirrored Extrude ends.

## 0.4.1-preview.11 — choose the sketch plane

Sketch waits for a plane or planar face when there is no valid preselection.
The three standard planes can be selected in the workbench or model tree.
Escape cancels the choice. When a plane is edge-on, it leaves the visible
model face available for picking.

## 0.4.1-preview.12 — operation picking

Solid dialogs start in their first geometry-picking mode. A selected merge
scope is highlighted only while its field is active. The paired audit covers
scoped Add, Remove and Intersect and Revolve about a model edge. Moving off a
standard plane clears its hover highlight during sketch plane selection.

## 0.4.1-preview.13 — desktop toolbar controls

The supported modeling and sketch commands follow the desktop icon order
and menu groups. Split buttons retain the last used tool. Dimension, sketch
finish, and starting Extrude or Revolve from the current sketch have toolbar
buttons. The paired audit compares the live buttons and menu entries in
order and opens both modeling commands with the profile already selected.

## 0.4.1-preview.14 — feature history rollback

Drag the history bar or use a feature's context menu to view an earlier
model state. The feature list shows which operations are past the bar.
Rollback is saved with the document and can be undone or redone.

## 0.4.1-preview.15 — feature selection and clipboard

Click feature rows to add or remove them, or Shift-click to select a range.
The viewport highlights their combined faces. Copy, paste and group deletion
use the same native feature IDs and transactions as the desktop application.
Pasted dependencies point to the corresponding copies.

## 0.4.1-preview.16 — fixed variables

The Variable toolbar button opens a compact editor with the four fixed
desktop types. Lengths and angles accept their own input unit. The CAD
worker displays the evaluated value and reports invalid expressions.
Double-click a variable to edit it and rebuild operations that use it.

## 0.4.1-preview.17 — navigation cube arrows

Four arrows turn the camera by 90° around the screen axes. The two curved
arrows rotate the screen by 90° around the current view direction. The paired
audit compares the camera direction and screen orientation for all six clicks.

## 0.4.1-preview.18 — feature history folders

The feature header uses the desktop New Folder icon. Group adjacent operations
and manage the folder from its context menu. The native document stores folder
membership and whether each folder is open. Filtering and rolling back between
members keep the relevant rows visible.

## 0.4.1-preview.19 — reorder feature history

Drag operation rows to insert them at a new position, including inside a folder
or across the rollback bar. The model rebuilds in that order. Undo restores the
order, folder membership and rollback position in one step.

## 0.4.1-preview.20 — select faces for fillets and chamfers

The same selection field accepts edges and faces. Clicking a face selects its
boundary edges, which can be removed individually or cleared together. The
dialog displays the selected edges and previews the result as the selection changes.

## 0.4.1-preview.21 — replace a lost end target

When replacing a single lost target in Extrude or Revolve, the dialog activates
the affected selection field. A viewport click picks the replacement there.
The paired audit covers Extrude up to a face with a 4 mm offset and undo/redo.

## 0.4.1-preview.22 — control-point spline completion

A new sketch starts with an open spline setting. The paired audit checks Enter,
clicking the first point to close the loop, and clicking the last point again to
finish an open spline. It compares the saved control-point coordinates.

## 0.4.1-preview.23 — modal sketch text editor

The sketch text editor keeps keyboard and pointer input inside its dialog until
it is confirmed or cancelled. Enter applies the values and Escape cancels.
Variable completion remains available inside the dialog. The paired audit
compares Cyrillic text, size, angle, bold and italic with Desktop.

## 0.4.1-preview.24 — orbit while editing a sketch

Drag with the right mouse button to orbit in an active sketch, or use the
navigation cube. The origin marker shows the projected world X, Y and Z axes.
Picks are projected onto the sketch plane. Press N to return
to the normal view. The paired audit compares camera orientation and the
coordinates of a point placed after an orbit gesture.

## 0.4.1-preview.25 — chamfer field order and mode comparison

The Chamfer dialog follows the desktop field order. The paired audit verifies
asymmetric chamfers with and without reversed sides and compares a single-edge
chamfer with and without tangent propagation on a rounded plate.

## 0.4.1-preview.26 — draw with a mouse drag

Drag to draw a line, circle, corner rectangle, or center rectangle. Releasing
the button completes the shape and offers the same dimensions as the click
workflow. The audit compares both the preview and the saved sketch.

## 0.4.1-preview.27 — model references for sketch dimensions

Choosing a model vertex or coplanar edge during dimensioning creates the fixed
construction reference. Reference selection, dimension placement and editing
its value can be undone separately, as in Desktop.

## 0.4.1-preview.28 — model viewport origin marker

The model viewport shows the same projected world axes at the origin as the
sketch editor. A view along an axis projects that axis to a point.

## 0.4.1-preview.29 — model context during sketch edits

The sketch overlay shows existing bodies underneath the grid. Editing an earlier
sketch displays the geometry at that point in the feature history. The model
and sketch follow the same pan and zoom during the edit.

## 0.4.1-preview.30 — select an edge on a blend preview

Fillet and Chamfer can pick a displayed preview edge directly. Its native
reference is saved with the operation and retained when the operation is edited.

## 0.4.1-preview.31 — text and offset comparison

The paired audit adds double-click text editing with undo/redo and checks
inward and outward offsets of a closed rectangle and an open two-edge chain.

## 0.4.1-preview.32 — sketch box selection modifiers

Window and crossing selection use the modifier keys held when the mouse button
is released. The paired audit covers keeping Shift pressed and releasing Shift
before completing the drag.

## 0.4.1-preview.33 — sketch dimensions and spline guides

Selected sketch dimensions use the Desktop accent color for the label and
its lines. Control-point splines show the dashed control polygon, including
while dragging a pole. The paired audit covers angle editing, spline dragging
with undo and redo, and clearing and reselecting a Revolve axis.

## 0.4.1-preview.34 — clear the selected Revolve axis

The axis picker has a clear button beside its label, matching Desktop.
It clears the geometric reference and returns focus to axis picking.

## 0.4.1-preview.35 — sketch arcs and radial dimensions

Clicking the start of a tangent arc again keeps that point selected. Radial
dimensions follow the label direction and show one arrow for a radius and
two for a diameter. The paired audit covers 90° and 270° center arcs, tangent
arcs started from lines and circular arcs, and placement and dragging of an
8 mm radius label on a rotated ellipse.

## 0.4.1-preview.36 — picking in a tilted sketch

Point and curve hit tolerances are measured in screen pixels. Hover and
selection agree on the closest projected curve. The paired audit selects and
deletes one of two close projected lines, then moves an endpoint of the
remaining line.

## 0.4.1-preview.37 — center arc on an existing point

The center-arc tool preserves the selected endpoint when its distance from
the center differs from the starting radius. The sketch solver establishes
the common radius and the browser preview draws the solved arc.

## 0.4.1-preview.38 — faster center arc preview

The preview calls the solver when the arc endpoints have different radii.
In Chromium, the median worker round trip for a point already on the
radius fell from 62.3 to 14.1 ms on a sketch with 150 horizontal segments.

## 0.4.1-preview.39 — readable dimension previews

Sketch dimension previews use dark text and a matching border. The paired
audit covers acute and obtuse angle labels and tangent arcs started at the
ends of an elliptical arc and both kinds of open splines.

## 0.4.1-preview.40 — model references in tilted sketches

The Dimension tool measures pointer distance in screen pixels when picking
model points and edges. The paired Qt and Chromium audit selects a corner
and an edge after tilting the sketch and verifies a 12 mm dimension and its
separate undo and redo steps.

## 0.4.1-preview.41 — 0° angular dimensions

Angular dimensions accept 0°. The paired Qt and Chromium audit edits angles
to 0° and 180°, then measures the saved lines to verify their directions.

## 0.4.1-preview.42 — sketch dimension hover

Hovering over a dimension label in Select highlights the label, arrows and
lines together. The paired Qt and Chromium audit edits the minor radius of
an elliptical arc to 10 mm and checks its saved label position after dragging.

## 0.4.1-preview.43 — model edge projections for sketch dimensions

Dimension highlights visible model edges and projects them into the sketch
as fixed construction geometry. The audit measures 12 mm to an edge 10 mm
above the sketch plane and 18 mm to the center of the upper rim of a cylinder.
It also verifies separate undo steps and native file data.

## 0.4.1-preview.44 — closest edge for sketch dimensions

Dimension chooses between visible model edges using their exact screen
distance. The paired audit covers a gap smaller than one pixel and an 8 mm
dimension to a cylinder rim projected as a line in the Front sketch plane.

## 0.4.1-preview.45 — snapping in tilted sketches

Drawing uses screen-pixel tolerances for snap targets and guides. The paired
audit creates a line from an existing sketch point, follows a vertical guide
and snaps new points to a model corner and edge after tilting the sketch.
It also checks which model edge is selected when two projections coincide
and the front part is hidden or visible.

## 0.4.1-preview.46 — sketch snap sensitivity

Smart snapping offers low, medium and high sensitivity and remembers the
settings after a page reload. The special-points setting controls targets such
as midpoints. Model corners remain available when that setting is off.

## 0.4.1-preview.47 — slot center alignment

The first slot center anchors the guide for the second. Snapping to a model
edge near that guide puts the second center at their intersection. The paired
audit checks the shared sketch point, width and model attachment through undo
and redo.

## 0.4.1-preview.48 — curve selection for split and extend

Split and Extend pick the nearest sketch curve before checking its type.
A click on a circle near a line reports that the operation does not support
the circle and leaves the sketch intact. Directly picking the line still
splits or extends it.

## 0.4.1-preview.49 — offset curve selection

Offset previews and selects the nearest curve when a standalone sketch point
is also under the pointer. The paired audit covers this selection and a
3 mm offset of a chain containing a line and an arc.

## 0.4.1-preview.50 — trim and inline rejection

The desktop and browser use the same trim operation. Surviving segments keep
shared outer endpoints and the constraints that still refer to existing
geometry. New cut endpoints remain free, as they do in the desktop editor.
Trim also picks CAD text under the pointer when a line is nearby.
Enter discards a rejected inline preview and closes the field, including when
the calculation is still pending.

## 0.4.1-preview.51 — remembered solid end targets

The solid dialog remembers the selected target for each end type while the
dialog is open. The first and second extrusion directions keep their own
targets when switching modes.

## 0.4.1-preview.52 — picking overlapping sketch text

A click inside a CAD text box uses the same two-pixel priority as Qt.
A closer line can therefore be selected and trimmed even when the pointer
is on a letter outline. The paired audit checks both sides of that priority.

## 0.4.1-preview.53 — sketch guides between clicks

A drawing click clears temporary hover guides after applying its own snap.
A tangent arc can follow an existing line to a nearby model edge without the
start point's old guide pulling it into a straight line. The paired audit also
checks the centre and main axis of an elliptical arc snapped to the model.

## 0.4.1-preview.54 — center arc preview radius

The center arc preview keeps the radius chosen by the first rim click, as in
Qt. Clicking a snapped end still joins the existing point and solves the arc.
The paired audit checks the displayed radius and the saved endpoint.

## 0.4.1-preview.55 — retrying sketch points

A three-point rectangle keeps its first corner if clicked twice and keeps
its first side after a zero-width click. An elliptical arc keeps its center
when that point is clicked again. The next valid click continues drawing.

## 0.4.1-preview.56 — remembered CAD text size

New text starts with the last accepted size in the active sketch, as in Qt.
Cancel keeps that size and a fresh sketch starts at 10 mm. The paired audit
checks the saved native geometry of a 2 mm engraving of Ф8.

## 0.4.1-preview.57 — text expression result

The CAD text dialog shows the resolved string before applying the edit.
Changing the expression clears the previous result. The paired engraving
audit checks recovery from an unknown variable and preserves both the
expression and its resolved Cyrillic text in the native file.

## 0.4.1-preview.58 — hexagon gestures and side orientation

The dedicated hexagon accepts either two clicks or one drag. A repeated
center click keeps the center active. Orientation constrains the same side
as Qt. The preview shows the outline, and the paired audit applies an
across-flats size of 24 mm through both construction gestures.

## 0.4.1-preview.59 — local CAD fonts

Use **Документ → Добавить шрифт…** to install a TrueType or OpenType face
before editing the sketch. The browser stores each imported face for this
site, rebuilds the open model and lists the family for new CAD text. Import
each required style separately. The document retains its native font name
and style. Opening it in a different browser profile requires the same fonts.

A notice lists missing families or styles when a model uses fallback
outlines. The file selector accepts individual `.ttf` and `.otf` files up
to 100 MiB. Imported fonts and the local font parser are available offline.

## 0.4.1-preview.60 — font collections

The local font importer accepts TrueType and OpenType collections
(`.ttc` and `.otc`). The browser keeps one copy of each file and uses the
matching face when rebuilding text. Collection imports add missing
styles and keep styles already installed. Faces imported in preview.59
remain available after the update.

## 0.4.1-preview.61 — Type 1 fonts and midpoint lines

The font importer also accepts Type 1 in `.pfb`, `.pfa` and `.t1` files.
New CAD text starts with Arial when that family has been imported, matching
the desktop default.

A second click on the chosen midpoint leaves it selected. The next click
can snap to a model edge, and the length remains editable.

## 0.4.1-preview.62 — CAD text input

Literal sketch text keeps its leading and trailing spaces. Expressions are
saved as entered. The text field accepts up to 32,767 characters, and the
expression result has a 256-character limit for contour generation.

## 0.4.1-preview.63 — system fonts in Chromium

Use **Документ → Системные шрифты…** to select an installed face in a
desktop Chromium browser. The browser asks for permission on HTTPS or
localhost. FreeShape stores the selected face in this browser profile and
uses its contours when rebuilding the model, including offline.

The file importer is available in Firefox and when access to the system
catalog is unavailable.

## 0.4.1-preview.64 — font selection while editing text

The CAD text dialog can add a font file during sketch editing. In desktop
Chromium it also opens the system font catalog. The selected face is applied
to the text fields, and the sketch and its undo history remain available.
The model is rebuilt with the added face after the sketch editor closes.

## 0.4.1-preview.65 — long sketch labels

CAD text accepts longer literal and evaluated labels. A 264-character label
was created, rotated, and reopened as native geometry. The kernel measures
each glyph's bounds once per rebuild, so long text opens faster.

## 0.4.1-preview.66 — long variable expressions

The variable editor accepts up to 32,767 characters. A CAD label can use a
long text variable and rebuild its outlines after that variable changes.

## 0.4.1-preview.67 — spline point placement

Both spline tools can reuse a sketch point in separate positions in the
point list. The open and closed construction gestures still apply. The
workbench keeps placing points until the user finishes the curve. A
130-point control spline was drawn and saved in Qt, Chromium, and Firefox.

## 0.4.1-preview.68 — spline completion in a tilted view

The spline tools measure the closing and finishing gestures in screen
pixels. Clicking near the first or last point works at a tilted angle. The
tool hint identifies Escape as a way to finish an open spline.

## 0.4.1-preview.69 — elliptical arc guide

The full ellipse previews the width as the cursor moves. After the width
is set, a dashed guide keeps that width while the arc's start is picked.

## 0.4.1-preview.70 — sketch guides and dimension placement

While placing the conic's control point, the preview shows a tangent
guide from each end to that point. The length and width offers for a
three-point rectangle sit outside the rectangle on either side of its
first edge. The saved dimensions keep their positions.

## 0.4.1-preview.71 — full-turn arcs and conic recovery

The center arc previews and saves a full turn when the end returns to
the start. Both ends can share an existing sketch point.

A conic with coincident ends clears the unfinished gesture before the
rho field opens, so the next click starts a new curve.

## 0.4.1-preview.72 — orientation constraints from guides

Midpoint lines and three-point rectangles add a horizontal or vertical
orientation constraint when the drawing guide is active. Selecting two
existing points leaves their orientation constraints as they were.

## 0.4.1-preview.73 — constrained rectangle drags

When a drag collapses a side with a perpendicular constraint, the browser
retries the move in smaller steps through the native solver. A successful
drag preserves the contour and records one undo entry. If the retry fails,
the sketch keeps its starting geometry.

## 0.4.1-preview.74 — longer constrained drags

A long drag can pass through a collapsed side in an intermediate solve.
The browser applies the drag when the final sketch satisfies its
constraints and keeps all sides that were valid before the move.

## 0.4.1-preview.75 — tangent arc recovery

Selecting a valid source endpoint clears the previous tangent arc warning.
The paired Qt and browser audit checks recovery after choosing a line interior
or a collinear endpoint, then compares the resulting arc.

## 0.4.1-preview.76 — conic parameter precision

The conic editor displays the stored rho at full precision. Values near zero
and one remain editable after confirming the field and reopening the document.

## 0.4.1-preview.77 — coincident directions in elliptical arcs

The elliptical arc checks where both endpoint picks project onto the ellipse.
Picks on the same ray from the center are rejected during preview and commit,
including picks that refer to different existing sketch points.

## 0.4.1-preview.78 — live sketch lengths

The midpoint line shows its full mirrored length, the three-point rectangle
shows its first side, and the hexagon shows its size across flats before the
click that applies the next point. The readouts follow snaps and document units.

## 0.4.1-preview.79 — hexagon preview and dimension placement

The six-sided outline updates directly as the pointer moves. The proposed
across-flats dimension is anchored outside the hexagon, as in the desktop
editor, and keeps that anchor when the value is applied.

## 0.4.1-preview.80 — live center arc

The center arc now follows the pointer immediately at the first radius. The
same projected path works when the sketch is viewed at an angle and for a
full turn.

## 0.4.1-preview.81 — closed profiles from full center arcs

The kernel receives a circle when a 360° sketch arc has coincident endpoints.
The file retains the editable arc and its endpoint references. The full arc
can bound a region for extrusion after the sketch is saved and reopened.

## 0.4.1-preview.82 — snaps on full center arcs

Point-on-curve and quadrant snaps follow the full sweep of a 360° arc.
A quadrant snap stores the point-on-arc constraint and the corresponding
horizontal or vertical constraint.

## 0.4.1-preview.83 — midpoint on a full center arc

A midpoint snap on a 360° arc places the point opposite the coincident
endpoints. When the ends have separate point references, the snap adds a
coincidence constraint to keep the profile closed. Changing the radius preserves
the midpoint and rebuilds an existing extrusion from the edited sketch.
