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
interface RenderedStroke {
  contours: Point[][];
  centerline?: Point[];
  mesh?: Triangle[];
  diagnostics: {
    cusps: Point[];
    selfIntersections: Point[];
    warnings: string[];
  };
}
```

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

A DBSC model interpolates disk centers and radii together. The renderer should expose evaluation, derivatives, admissibility, envelope points, adaptive sampling, caps, closed curves, and diagnostic information. The initial TypeScript port will be characterized against `dbsc-svg`, but documented mathematical behavior is the default. Relevant predecessor behavior is available only through an explicit legacy mode and compatibility fixtures.

## XBSC renderer

XBSC is a distinct tagged model, not a collection of optional DBSC fields and
not the arbitrary-nib abstraction. Its first stage implements the published
independent side radii, transitions, and cap functions. Independent side colors
and diffusion behavior form a later stage. Capability metadata must identify
which stage is implemented rather than treating geometry-only support as the
entire XBSC technique.

## Width-profile renderer

A traditional variable-width stroke combines an independent centerline with a width profile. Public `width` means total diameter. Asymmetric profiles name their centerline-relative `leftExtent` and `rightExtent` explicitly.

Profiles evaluate knots at normalized arc length `u` in `[0, 1]`, rather than a curve segment's native parameter. Each knot also has an editing attachment policy. Normalized arc length is the default; absolute-distance and segment-relative attachments retain their authoring semantics through edits.

Serializable profiles include constants, piecewise knots, asymmetric knots, tapers, and named presets with parameters. Runtime width functions are supported in memory and baked to knots when serialized.

Offset generation must define joins, caps, cusp behavior, self-intersection policy, flatness tolerance, and output winding. These are explicit renderer options rather than hidden heuristics.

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
diagnostic categories remain exact. Initial targets are under 8 ms of
incremental preview work and under 50 ms for ordinary finalization on documented
reference hardware. Publication export is governed by accuracy tolerance rather
than a frame budget.

Stable tests should not depend only on exact SVG path strings, since harmless formatting or sampling changes can alter those strings.
