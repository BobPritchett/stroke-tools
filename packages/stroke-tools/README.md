# `stroke-tools`

Planned unscoped npm package for capturing, processing, editing, and rendering variable-width strokes.

## Implemented entry points

- `stroke-tools`: the current environment-neutral data API.
- `stroke-tools/data`: recording and lab-case types, schemas, validation,
  canonical serialization, and migration hooks.
- `stroke-tools/input`: Pointer Events capture, stable browser-surface
  snapshots, client-to-logical normalization, deterministic velocity and
  pressure processors, and validated local export.
- `stroke-tools/render`: shared numerical contour and structured diagnostic
  contracts plus deterministic stamped-brush models, stamps, coverage, and
  SVG, Canvas-command, and RGBA adapters, and the geometry-only XBSC capability.
- `stroke-tools/render/profile`: sampled centerline/profile modeling, the
  baseline numerical renderer, deterministic SVG adaptation, and the tracked
  lab-case pipeline runner.
- `stroke-tools/render/dbsc`: explicit disk B-spline models, evaluation,
  derivatives, envelopes, admissibility, mathematical rendering, and pinned
  predecessor-compatibility methods.
- `stroke-tools/schemas/recording.schema.json`: generated recording JSON Schema.
- `stroke-tools/schemas/lab-case.schema.json`: generated lab-case JSON Schema.
- `stroke-tools/schemas/derivation-source-channel-table.schema.json`: generated
  schema for imported numeric source-channel tables.
- `stroke-tools/schemas/derivation-scalar-series-by-stroke.schema.json`:
  generated schema for per-sample scalar derivations such as pressure or source
  timestamps.

## Baseline profile processor contracts

| Stage | ID | Version | Resolved options |
| --- | --- | --- | --- |
| normalization | `normalize.client-to-logical` | `0.1.0` | identity policy, affine matrix, transform source |
| pressure | `pressure.hardware` | `0.1.0` | fallback pressure, normalized-pressure processor ID |
| model | `fit.sampled-profile` | `0.1.0` | total-diameter width scale, normalized-arc-length attachment |
| renderer | `render.profile` | `0.1.0` | round cap/join, fill rule, tolerance, round segment count |
| SVG adapter | `adapter.svg.contours` | `0.1.0` | fill, precision, view-box dimensions, fill rule |
| Canvas adapter | `adapter.canvas.contours` | `0.1.0` | fill rule |

The geometry tolerance defaults to `1e-6` logical units, round caps and marks
use 16 segments per half-circle, SVG numbers use at most 6 fractional digits,
and presentation defaults to nonzero fill. The straight-ramp numerical test uses
an absolute tolerance of `1e-9`.

Every result retains processor ID, version, fully resolved options, and source
IDs. A resolved pressure sample has `rawPressure` only when the measurement
existed, so raw zero remains distinct from missing pressure.

## DBSC processor contracts

| Stage | ID | Version | Resolved options |
| --- | --- | --- | --- |
| explicit model | `model.dbsc.explicit` | `0.1.0` | degree, closed state, mathematical-radius semantics |
| renderer | `render.dbsc` | `0.1.0` | exact method ID, tolerance, depth/sample limits, cap segments, admissibility margin, fill rule, pinned compatibility identity when applicable |

The mathematical default is `stroke-tools.dbsc.analytical-envelope.v1`, with a
`0.25` logical-unit absolute tolerance, depth 12, 50 base samples, 4096 maximum
samples, 16 segments per half-cap, and nonzero fill. Exact predecessor method
IDs are exported for `dbsc-svg` v1.0.0 `toSVGPath` and commit `c57368a` HEAD
`render.simple`, `render.analytical`, and `render.skinning`. See
[DBSC compatibility characterization](../../docs/dbsc-compatibility.md) for
source commits, numerical fixtures, and deliberate SVG-adapter differences.

## Segmented profile processor contracts

| Stage | ID | Version | Resolved options |
| --- | --- | --- | --- |
| model | `model.profile.segmented` | `0.1.0` | profile kind, total-diameter widths, normalized arc length |
| runtime bake | `profile.runtime.bake-knots` | `0.1.0` | runtime identity/parameters and knot count |
| renderer | `render.profile.segmented` | `0.1.0` | cap, join, miter limit, fill rule, tolerance, recursion/sample limits, round segments, affine transform and profile-scaling behavior |

The same `stroke-tools/render/profile` entry point now exports line, quadratic,
and cubic centerlines; constant, knot, asymmetric, taper, and runtime profiles;
adaptive rendering; and SVG and Canvas presentation adapters. Defaults and
transform behavior are documented in
[Segmented profile rendering](../../docs/profile-rendering.md).

## Stamped-brush processor contracts

Stamped brushes are exported from the existing `stroke-tools/render` entry
point; Milestone 6 deliberately adds no package subpath. `model.stamped-brush`
and `render.stamps` version `0.1.0` produce explicit arc-length stamp instances
and numerical source-over coverage. Presentation adapters are
`adapter.svg.brush-stamps`, `adapter.canvas.brush-stamps`, and
`adapter.rgba.brush-coverage`, all version `0.1.0`. The combined pipeline is
`pipeline.stamped-brush` version `0.1.0`.

Defaults, dynamic response options, seeded randomness, numerical tolerances,
and the highlighter regression fixture are documented in
[Deterministic brush deposition](../../docs/brush-deposition.md).

## XBSC geometry processor contracts

XBSC geometry is exported from the existing `stroke-tools/render` entry point;
no new public package subpath is introduced. The capability tag is
`xbsc.geometry.v1`.

| Stage | ID | Version | Resolved behavior |
| --- | --- | --- | --- |
| model | `model.xbsc.geometry` | `0.1.0` | degree, shared clamped B-spline radius transition, independent start/end caps |
| renderer | `render.xbsc.geometry` | `0.1.0` | independent one-sided envelopes, adaptive tolerance, diagnostics, nonzero fill |
| pipeline | `pipeline.xbsc.geometry` | `0.1.0` | authored case model through numerical contours and existing SVG/Canvas adapters |

The model supports flat, pointed, circular, and general B-spline cap functions.
Independent side colors and Poisson diffusion are explicitly not part of this
capability. They are provided by the separate capability below. See
[XBSC geometry stage](../../docs/xbsc-geometry.md).

## XBSC diffusion-color processor contracts

| Stage | ID | Version | Resolved behavior |
| --- | --- | --- | --- |
| color model | `model.xbsc.diffusion-color` | `0.1.0` | independent left/right sRGB B-splines and linear/radial cap transition |
| renderer | `render.xbsc.diffusion-grid` | `0.1.0` | finite-grid Dirichlet Laplace solve with deterministic red-black SOR |
| pipeline | `pipeline.xbsc.diffusion-color` | `0.1.0` | geometry, color model, field, SVG runs, and RGBA pixels |
| SVG adapter | `adapter.svg.xbsc-diffusion-grid` | `0.1.0` | RGBA8 horizontal cell runs |
| RGBA adapter | `adapter.rgba.xbsc-diffusion-grid` | `0.1.0` | one pixel per field cell |

Defaults are a 2-unit cell, 0.75-cell boundary band, 400 iterations, `1e-4`
convergence tolerance, and relaxation factor 1.6. This capability is exported
from `stroke-tools/render` without a new public subpath. See
[XBSC diffusion-color stage](../../docs/xbsc-diffusion.md).

## Browser input processor contracts

| Stage | ID | Version | Resolved behavior or options |
| --- | --- | --- | --- |
| collector | `capture.pointer-events` | `0.1.0` | event timestamps, stable coalesced ordering, complete-measurement deduplication, pointer-capture lifecycle |
| velocity | `signals.velocity.backward-difference` | `0.1.0` | millisecond input, logical-units/second output, smoothing window 3, equal-time omission |
| inferred pressure | `pressure.velocity-inferred` | `0.1.0` | speed/acceleration response and explicit start/end taper parameters |
| local export | `export.recording.canonical-json` | `0.1.0` | validated canonical JSON with trailing newline |

`PointerCaptureSession` is the event collector core. `attachPointerCapture` and
`snapshotBrowserSurface` are its browser adapters; `createStableSurfaceSnapshot`
is pure and deterministic. Predicted samples are returned only as ephemeral
preview values and cannot enter `RawPointerSample`. See
[Browser Input Capture](../../docs/input-capture.md).

## Remaining planned entry points

- `stroke-tools/render/nib`: oriented and asymmetric nib rendering.
- `stroke-tools/react`: optional React hooks and components.

The package remains private and unpublished until it has a meaningful, tested minimum API. The name is selected but cannot be reserved in npm without publication.

From the repository root, run `pnpm check`, `pnpm test`, and
`pnpm examples:validate`. The build emits ESM and standalone JSON Schemas to
`dist/`; CommonJS is intentionally not emitted during the initial phase.
