# Stroke Tools Lab

Interactive test harness for importing recordings, applying versioned processors, comparing renderers and parameters, inspecting intermediate geometry, and reviewing visual regressions.

The compact React/Vite shell discovers the validated examples under
`../../examples` at build time. It includes fixture filtering, schema-validated
JSON import, canonical export, SVG and Canvas previews, raw and normalized
sample overlays, document metrics, and pipeline/data inspection.

Raw capture inspection includes a scrub-and-play sample timeline, one event lane
per stroke, phase and coalescing markers, selectable viewport samples, and exact
pointer measurements in the data inspector.

The Signals inspector provides sample-selectable pressure and velocity charts on
the capture-time axis. It keeps raw Pointer Events pressure, versioned normalized
pressure, and exact imported source pressure separate; the selected series shows
its processor identity, version, options, and sources. Logical segment velocity
and imported velocity-vector magnitude are read-only lab preview derivations and
are never written into the loaded recording implicitly.

Every validated recording can be reviewed through **Centerline**, **DBSC**, or
**XBSC**, independently of the pipeline declared by a tracked case. Switching
the model re-runs the shared Capture processors over the immutable recording;
width pattern, width scale, pressure variation, streamlining, reduction,
velocity response, spline, and render-tolerance controls affect only derived
review geometry. Compatible cases also expose **Pipeline** to inspect their
declared profile, brush, or diffusion path.

The collapsible **Diagnostics** panel controls rendered fill, raw and logical
samples, model-specific reduced controls, centerline, normals/radii, and
diagnostic markers. It lists renderer diagnostic messages rather than showing
only marker counts. Visible guides reduce fill opacity to 25%, and fill is
presented as the final layer so the relationship between guides and artwork is
consistent with Capture. The Pipeline inspector continues to display
normalized samples, resolved pressure, model data, unresolved numerical
geometry, diagnostics, and adapters. Canonical export remains the exact loaded
document.

SVG and Canvas consume separate deterministic presentation adapters over the
same numerical contour result. Switching presentation tabs does not rerun or
alter the model or geometry.

The **Capture** action mounts the exact standalone Capture panel rather than a
second Lab-specific collector. Draw and Edit, live rendering, Centerline/DBSC/
XBSC switching, width patterns, color and total-width choices, curve controls,
model-specific handles, overlays, and diagnostic text therefore behave the
same in both applications. Drawing the first stroke starts the recording clock;
there is no Start or Finish action. The modal wrapper only adds validated local
download and **Use in lab**. Mouse input and missing pressure measurements use
the shared versioned velocity-inferred pressure processor, while raw samples
remain unchanged.

For compatible profile cases, **Compare** activates independent Pipeline A and
Pipeline B state. Overlay mode uses contrasting outlines in one viewport; split
mode shows two SVG or Canvas panes. The Pipeline inspector selects which state
to edit and exposes processor enablement, fallback pressure, total width scale,
tolerance, cap sampling, and fill rule. A processor error remains isolated to
that state.

The Review inspector rasterizes both contour presentations with an explicit
antialiasing tolerance and reports changed pixels for human review. It also runs
a fixture-sized warm-up and 30-sample timing report with a complete local
manifest. Benchmarks show median, p95, maximum, and remaining 8 ms frame budget,
but remain non-gating. Editable models, contours, diagnostics, SVG, and Canvas
commands are inspectable; mesh inspection explicitly reports unavailable until
a renderer publishes a numerical mesh contract. See
[Comparison-ready lab](../../docs/lab-comparison.md).

Stamped-brush cases also run automatically. The tracked highlighter fixture is
rendered from explicit arc-length stamp instances in both the SVG and Canvas
views. **Stamps** and **Coverage** independently toggle stamp centers and the
numerical coverage grid; enabling these guides reduces artwork opacity to 25%.
The Pipeline inspector exposes normalized samples, derived velocity, sampled
brush models, numerical stamps, combined source-over coverage, diagnostics,
resolved provenance, and final SVG. These artifacts stay derived in memory and
do not alter canonical export.

Geometry-only XBSC cases run automatically as capability `xbsc.geometry.v1`.
The tracked asymmetric fixture shows independently varying side radii with
different start/end caps through the same numerical contour in SVG and Canvas.
The **Normals** guide displays sampled side-radius spans, and the Pipeline
inspector exposes the tagged model, B-spline samples, unresolved contour,
structured diagnostics, adapters, and complete provenance.

The tracked XBSC diffusion case adds independent side-color B-splines, a named
radial cap transition, and a deterministic numerical Laplace field. SVG and
Canvas display the same field; **Boundary** reveals fixed Dirichlet cells. The
inspector reports convergence, numerical RGBA, structured diagnostics, adapter
output, and processor provenance without conflating diffusion with capture
color or translucent brush deposition.

Git-ignored recordings under `../../examples/local` are discovered alongside
the synthetic corpus, allowing private third-party data to be inspected without
publishing it.

Run `pnpm --filter @stroke-tools/lab dev` from the repository root to open the
lab locally.
