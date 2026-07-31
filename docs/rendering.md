# Rendering Architecture

See [Variable-Stroke Types and Techniques](stroke-techniques.md) for the
technique survey and [Initial Implementation Decisions](implementation-decisions.md)
for the accepted policies that govern these contracts.

## Common rendering contract

Renderers return numerical render data before presentation-specific output. An
outline renderer may return contours and a mesh, while a stamped brush may
return positioned nib instances or coverage data. A renderer is not required to
invent a contour when that would lose the behavior of its medium.

The common result is therefore a tagged union of output strategies with shared
diagnostics, rather than one structure in which every renderer must populate the
same fields. A contour-oriented member may resemble:

```ts
type CoreDiagnosticCode =
  | "geometry.cusp"
  | "geometry.self-intersection"
  | "geometry.fold"
  | "geometry.disconnected-region"
  | "geometry.degenerate-trajectory"
  | "geometry.clipped-miter"
  | "solver.admissibility-failure"
  | "approximation.tolerance-not-met"
  | "runtime.complexity-limit";

interface RenderDiagnostic<Code extends string = CoreDiagnosticCode> {
  code: Code;
  severity: "info" | "warning" | "error";
  message?: string;
  points?: Point[];
  parameterRanges?: Array<{ start: number; end: number }>;
  details?: JsonObject;
}

interface RenderedStroke {
  contours: Point[][];
  centerline?: Point[];
  mesh?: Triangle[];
  diagnostics: RenderDiagnostic[];
}
```

Every renderer publishes a closed diagnostic-code union containing the core
codes it can emit plus namespaced renderer-specific codes. Tests compare codes,
severity, and ordering exactly. Coordinates and parameter ranges use numerical
tolerances. `message` is optional explanatory text for people and is neither a
stable identifier nor canonical test output. Free-form warning strings are not
a substitute for codes.

Other members may carry stamp instances, coverage/accumulation fields, or
renderer-neutral paint operations. SVG path serialization, SVG elements,
Canvas commands, raster compositing, and WebGL buffers are adapters over these
results. Output contracts must state whether overlapping contributions preserve
their individual opacity, accumulate coverage, or have already been resolved.

Contour results support multiple outer contours and holes. They return the
unresolved geometry plus cusp and intersection diagnostics by default; boolean
cleanup is a separate derivation. SVG adapters use nonzero fill by default,
permit even-odd fill explicitly, and do not confuse either fill rule with a
geometrically resolved union.

## DBSC renderer

A DBSC model interpolates disk centers and radii together. The renderer should
expose evaluation, derivatives, admissibility, envelope points, adaptive
sampling, caps, closed curves, and diagnostic information. The TypeScript port
is characterized against exact `dbsc-svg` source versions and its named methods,
currently including perpendicular-normal, analytical-envelope, and dense
external-tangent skinning behavior. Stroke Tools gives those methods explicit
IDs and fixtures rather than collapsing them behind a `legacy` boolean. A
compatibility method never silently becomes the mathematical default.

The implemented DOM-free entry point is `stroke-tools/render/dbsc`.
`createDbscModel` uses mathematical radii and records `model.dbsc.explicit`
version `0.1.0`; `renderDbsc` records `render.dbsc` version `0.1.0` plus fully
resolved options and source IDs. The mathematical method recursively samples
center, radius, and both analytical envelope sides against one absolute logical
unit tolerance. Closed mathematical tubes return a distinct outer contour and
hole with opposing winding. Open curves receive deterministic polygonal round
caps. Inadmissibility, cusp ranges, centerline self-intersections, tangent
failures, degeneracy, and unmet tolerance are structured diagnostics; topology
remains explicitly unresolved.

The default tolerance is `0.25`, maximum subdivision depth is 12, maximum
sample count is 4096, and caps use 16 segments per half-circle. Compatibility
source revisions, exact method IDs, fixtures, and tighter test tolerances are
documented in [DBSC compatibility characterization](dbsc-compatibility.md).

## XBSC renderer

XBSC is a distinct tagged model, not a collection of optional DBSC fields and
not the arbitrary-nib abstraction. Its first stage implements the published
independent side radii, transitions, and cap functions. Independent side colors
and diffusion behavior form a separate derived stage. Capability metadata
identifies the active stage rather than treating geometry-only support as the
entire XBSC technique.

`stroke-tools/render` now exports the geometry-only capability
`xbsc.geometry.v1`. `model.xbsc.geometry` version `0.1.0` evaluates the
skeleton, `leftRadius`, and `rightRadius` with one clamped B-spline basis.
`render.xbsc.geometry` version `0.1.0` adaptively samples the independent
one-sided envelopes and explicit flat, pointed, circular, or general B-spline
cap functions. It returns unresolved contours and structured cusp,
admissibility, self-intersection, degeneracy, tolerance, and complexity
diagnostics. The numerical output uses the existing SVG and Canvas contour
adapters. Defaults, tolerances, and the deliberately deferred color stage are
specified in [XBSC geometry stage](xbsc-geometry.md).

The subsequent `xbsc.diffusion-color.v1` capability stores independently
evaluated side-color B-splines and applies explicit linear or radial cap
transitions. `render.xbsc.diffusion-grid` version `0.1.0` produces a DOM-free
finite-grid Dirichlet Laplace field with convergence diagnostics. Deterministic
SVG cell runs and RGBA pixels adapt that field for presentation. The precise
discretization, solver ordering, options, regression counts, and exclusions are
documented in [XBSC diffusion-color stage](xbsc-diffusion.md).

## Width-profile renderer

A traditional variable-width stroke combines an independent centerline with a width profile. Public `width` means total diameter. Asymmetric profiles name their centerline-relative `leftExtent` and `rightExtent` explicitly.

Profiles evaluate knots at normalized arc length `u` in `[0, 1]`, rather than a curve segment's native parameter. Each knot also has an editing attachment policy. Normalized arc length is the default; absolute-distance and segment-relative attachments retain their authoring semantics through edits.

Serializable profiles include constants, piecewise knots, asymmetric knots, tapers, and named presets with parameters. Runtime width functions are supported in memory and baked to knots when serialized.

Offset generation must define joins, caps, cusp behavior, self-intersection policy, flatness tolerance, and output winding. These are explicit renderer options rather than hidden heuristics.

### Implemented baseline

`stroke-tools/render/profile` exposes the Milestone 1 implementation.
`fit.sampled-profile` version `0.1.0` treats `widthScale` as total diameter and
uses normalized arc length. `render.profile` version `0.1.0` supports round caps
and joins, defaults to nonzero fill, uses a `1e-6` logical-unit tolerance and 16
segments per half-circle, preserves unresolved geometry, and emits structured
cusp, self-intersection, and degenerate-trajectory diagnostics. Zero-length
models produce round, elliptical, or convex captured-nib marks.

The DOM-free `adapter.svg.contours` version `0.1.0` defaults to six fractional
digits and nonzero fill and returns deterministic path data plus a standard SVG
string. It does not use proposal-specific variable-stroke syntax.

### Implemented segmented depth

Milestone 3 adds `model.profile.segmented` and `render.profile.segmented`, both
version `0.1.0`, within the same public subpath. Line, quadratic, and cubic
segments feed total arc-length parameterization. Constant, symmetric knot,
asymmetric knot, taper, and runtime profiles share explicit attachment,
cap/join, adaptive tolerance, transform, and topology policies. Runtime
profiles bake to serializable knots through `profile.runtime.bake-knots`
version `0.1.0`. Exact contracts and transform semantics are documented in
[Segmented centerline and profile rendering](profile-rendering.md).

`adapter.canvas.contours` version `0.1.0` provides deterministic DOM-free path
commands over the same numerical contours. It does not make Canvas commands
part of the renderer's geometry result.

Freehand presets default to round caps and joins; neutral SVG-like presets use butt caps and miter joins. Width-pattern repetition is separate from dashing and defaults to continuous evaluation along the undashed path, with per-dash restart available explicitly. Transform and `non-scaling-stroke` semantics must cover geometry, widths, side extents, nib orientation, knots, pattern spacing, and dashes.

## SVG variable-width compatibility

The core model implements the useful behaviors explored by the unfinished SVG
variable-width-stroke proposals without making their tentative property names
part of the main API. Proposal-specific syntax belongs in an optional adapter.

An editable SVG export contains an ordinary fallback outline. It may also carry
namespaced, versioned metadata for the centerline, width knots, attachment
policies, and other editable source data. Software that ignores this metadata
still displays the fallback artwork. Parsing and serialization must keep this
metadata distinct from the numerical render result.

## Nib renderer

Calligraphic rendering models an oriented nib shape and scale, not only independent left and right radii. Initial continuous support includes circles, ellipses, and convex nibs. Non-convex continuous sweeps are deferred. A zero-length trajectory produces a nib-shaped mark using its resolved size, pressure, orientation, and material.

## Stamped brushes and translucent media

A stamped-brush renderer places an explicit nib or brush impression repeatedly
along a stroke trajectory. Arc length is the default placement basis. Its model includes the brush shape, spacing rule,
orientation rule, scale, opacity or deposition per stamp, and any deterministic
response to pressure, velocity, tilt, or elapsed time. Randomized texture or
jitter requires a recorded seed and versioned algorithm so output can be
reproduced.

Highlighter rendering is a first-class use case rather than merely a
semi-transparent outline. The baseline preset uses coverage-aware source-over
compositing with translucent yellow or another selected color. Repeated stamps accumulate coverage where they
overlap. Velocity or another derived signal may control nib spacing, deposited
ink, opacity, or spread. The mapping is an explicit, versioned processor or
renderer option; raw velocity and pressure data remain unchanged.

The numerical result must retain enough information to test stamp placement,
coverage buildup, and compositing independently of Canvas or SVG behavior.
SVG export preserves vector stamps when practical and may use an explicit,
provenance-bearing raster fallback above a configurable complexity threshold.

### Implemented deterministic baseline

Milestone 6 implements this path through the existing `stroke-tools/render`
entry point. `model.stamped-brush` and `render.stamps` version `0.1.0` preserve
explicit trajectory and stamp data; `accumulate.coverage.source-over` version
`0.1.0` produces cell-center layer and alpha grids. Seeded jitter and optional
pressure/velocity response are resolved renderer options. The SVG adapter
preserves vector stamps, while Canvas-command and RGBA adapters remain explicit
presentation output. See [Deterministic brush deposition](brush-deposition.md)
for defaults, tolerances, and the tracked highlighter fixture.

## Experimental terminology

Names such as G2 continuity, expressive B-spline, and diffusion curve imply specific mathematical properties. Experimental processors may use these terms only after tests or references establish those properties; otherwise use descriptive names such as Laplacian smoothing or longitudinal linear gradient.

## Testing

Tests operate at several levels:

- Unit tests for vector, spline, profile, and envelope calculations.
- Property tests for finite output, winding, closure, and invariants.
- Numerical fixture comparisons with explicit tolerances.
- Stamp-placement and coverage-accumulation fixtures for brush and highlighter
  models.
- Raster visual regression that tolerates small antialiasing differences.
- Performance benchmarks for capture preview and final rendering.

Floating-point comparisons use documented absolute or relative tolerances;
serialized inputs, seeds, resolved discrete options, topology decisions, and
diagnostic codes remain exact. The planning objectives are under 8 ms of
incremental preview work and under 50 ms for ordinary finalization. They become
acceptance gates only when a checked-in benchmark manifest identifies fixtures,
hardware, runtime, refresh target, warm-up, percentile, and quality settings.
Reports show both renderer time and remaining frame budget. Publication export
is governed by accuracy tolerance rather than a frame budget.

Milestone 5 implements browser-local comparison review through
`lab.review.raster-difference` and `lab.review.fixture-benchmark`, both version
`0.1.0`. Raster review uses explicit per-channel and changed-pixel tolerances;
fixture benchmarks retain their manifest and remain non-gating. See
[Comparison-ready lab](lab-comparison.md).

Stable tests should not depend only on exact SVG path strings, since harmless formatting or sampling changes can alter those strings.
