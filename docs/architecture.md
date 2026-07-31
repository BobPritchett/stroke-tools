# Architecture

## Goals

Stroke Tools supports several independent concerns without binding them to one rendering algorithm:

- High-fidelity browser capture from pens, tablets, touch, and mouse.
- Preservation of raw recordings for future processing experiments.
- Hardware pressure and velocity-inferred pressure.
- Disk B-spline curves (DBSC).
- XBSC and other extensible variable-stroke models as their mathematical
  contracts are established from reference material.
- Centerline paths with traditional width profiles or runtime width functions.
- Circular, asymmetric, oriented, and custom nib models.
- Continuous swept envelopes and brushes stamped along a trajectory.
- Translucent media, overlap accumulation, and highlighter-style ink spread.
- SVG, Canvas, and mesh output.
- Optional editing and reusable React components.
- A public capture application and an interactive rendering lab.

The goals describe the intended system, not the first delivery boundary. The
initial consumer, completion criteria, and deferred work are defined in
[Initial Delivery Scope](scope.md).

## System flow

```text
Pointer Events
    -> immutable raw recording
    -> normalized samples
    -> versioned signal processing and curve fitting
    -> editable stroke model
    -> renderer
    -> numeric contours/mesh/stamps/coverage
    -> SVG, Canvas, or other presentation adapters
```

The raw recording and every derivation remain distinguishable. Rendering must not require a DOM unless a presentation adapter explicitly targets one.

## Package and module boundaries

The public code ships as one npm package, `stroke-tools`. Source modules and subpath exports preserve architectural boundaries without multiplying package versions.

### `stroke-tools/data`

Owns stable interchange types, JSON Schema, runtime validation, migrations, identifiers, and canonical serialization. It contains no browser capture and no renderer.

### `stroke-tools/input`

Turns browser Pointer Events into raw recordings and normalized samples. It owns coordinate transforms, event provenance, capability observation, velocity calculation, and inferred-pressure processors.

The implemented DOM-free baseline is `normalize.client-to-logical` version
`0.1.0` plus `pressure.hardware` version `0.1.0`. They record the exact affine
transform or explicit identity policy and resolve pressure without changing raw
samples.

Milestone 4 adds `capture.pointer-events` version `0.1.0`,
`signals.velocity.backward-difference` version `0.1.0`,
`pressure.velocity-inferred` version `0.1.0`, and
`export.recording.canonical-json` version `0.1.0` without creating another
public subpath. Event-shaped interfaces keep the collector core testable, while
the pointer-capture and browser-surface adapters are the only DOM-facing layer.

### `stroke-tools/render` and renderer subpaths

Own pure numerical geometry and paint-deposition descriptions. Renderer entry
points consume explicit models and return the numerical form appropriate to the
strategy: contours, meshes, stamp instances, coverage or accumulation data,
samples, and diagnostics. SVG strings, Canvas commands, and composited pixels
are adapter output rather than the internal representation. Renderer-specific
entry boundaries must prevent consumers from loading strategies they do not
use. XBSC and stamped brushes remain distinct tagged models even if their
eventual entry points are grouped beneath an existing renderer subpath. Adding
another public subpath requires a separate package-surface decision.

Milestone 6 deliberately exports stamped-brush contracts and processors from
the existing `stroke-tools/render` entry point. The internal `render/brush`
folder is an implementation boundary, not a public package subpath.

Milestone 7 follows the same package-surface policy for the internal
`render/xbsc` folder. The existing `stroke-tools/render` entry exports the
tagged `xbsc.geometry.v1` model, evaluator, renderer, and tracked-case pipeline;
no new public subpath is introduced. SVG and Canvas continue to adapt the
shared numerical contour contract.

`xbsc.diffusion-color.v1` is a separate derivation over that geometry. It owns
independent side-color B-splines, cap transition constraints, the numerical
color field, and its SVG/RGBA adapters. It does not mutate the geometry model,
captured palette metadata, or stamped-brush deposition state.

Milestone 1 uses the already planned `stroke-tools/render/profile` subpath.
`fit.sampled-profile` version `0.1.0` creates the sampled model,
`render.profile` version `0.1.0` returns unresolved numerical contours, and
`adapter.svg.contours` version `0.1.0` creates presentation output without
changing the numerical contract.

Milestone 2 activates the already planned `stroke-tools/render/dbsc` subpath;
it is not a newly invented package boundary. `model.dbsc.explicit` version
`0.1.0` constructs a tagged mathematical-radius model, and `render.dbsc`
version `0.1.0` returns sampled disks, unresolved outer contours and holes, and
structured diagnostics. Exact predecessor methods and source revisions are
recorded as compatibility metadata. See
[DBSC compatibility characterization](dbsc-compatibility.md).

Milestone 3 deepens the existing profile subpath rather than adding another
package boundary. The segmented model, adaptive renderer, SVG adapter, and
DOM-free Canvas command adapter remain independently staged contracts: a Canvas
consumer never changes or replaces numerical contour geometry. See
[Segmented centerline and profile rendering](profile-rendering.md).

### `stroke-tools/react`

Owns React hooks and components. React is an optional peer dependency. This entry point composes the other modules but does not reimplement capture or geometry, and it is never imported by the root entry point.

### Packaging rules

- Build every public subpath as an independent ESM entry point. ESM is
  canonical; add CommonJS only in response to demonstrated consumer demand.
- Mark the package `sideEffects: false` and keep modules free of import-time behavior.
- Do not create a root barrel that eagerly imports browser, React, or all rendering modules.
- Keep test fixtures, corpus data, development applications, and optional heavyweight assets outside the published tarball.
- Permit optional isolated WebAssembly engines behind the same typed,
  deterministic contracts as TypeScript implementations. Unrelated entry
  points must not load them, and the baseline package remains usable without
  WebAssembly.
- Split a module into another npm package only when it develops a genuinely independent release cadence, heavyweight dependency, incompatible runtime, or peer-dependency burden.

The initial runtime support target is Node.js 22 or newer and evergreen browsers
with Pointer Events.

### Applications

The capture app collects recordings through versioned tasks. The lab compares processors and renderers, inspects intermediate data, runs fixtures, and exports reproducible configurations.

Capture presentation can run the real Centerline + width profile, DBSC, or XBSC
numerical renderer over one immutable recording. Missing mouse pressure is a
velocity-derived signal, while capture color and a visual width-pattern envelope
remain explicit tool/model options. See
[Capture Rendering Controls](capture-rendering.md).

Milestone 8 separates disclosed known-task collection from the default
local-only drawing sandbox. Task definitions have immutable canonical SHA-256 identity;
recordings preserve exact task and disclosure versions plus explicit
training/testing data-use metadata. `gate.task-collection-readiness` validates
the task/disclosure policy, and `submission.task-training-testing` rejects every
non-task or playground recording. Participant state is page-memory-only: no
account, cookie, persistent browser state, or durable participant identifier.
These application contracts do not add a public `stroke-tools` package subpath.
See [Task Collection Boundary](public-capture-gate.md).

Milestone 5 keeps Pipeline A and Pipeline B as independent in-memory
configurations over one immutable case. Overlay and split presentation consume
the same numerical results as ordinary inspection. Raster-difference and
fixture-benchmark reports are lab processors rather than new renderer or public
package subpaths; their contracts are documented in
[Comparison-ready lab](lab-comparison.md).

The Milestone 6 highlighter path runs normalization and optional velocity into
the tagged stamped-brush model, explicit numerical stamp instances, and a
coverage grid. SVG, Canvas commands, and RGBA buffers adapt those numerical
artifacts for presentation. Processor identities, defaults, and tolerances are
documented in [Deterministic brush deposition](brush-deposition.md).

## Repository strategy

The package and deployable applications share this monorepo because schema and API changes must be coordinated. Curated fixture data uses a separate repository because its provenance, consent, license, review, and release cadence differ from code.

Existing `dbsc-svg` and `variable-width-strokes` repositories remain available during migration. Stable functionality will move into modules here; later releases can provide compatibility adapters and migration guidance.

## Terminology

- **Processor:** a deterministic transformation of source data or another
  derivation. It records its identity, version, options, sources, and result
  schema.
- **Fitter:** a processor that estimates an editable stroke model from samples
  or another model.
- **Renderer:** a numerical algorithm that consumes an explicit editable model
  and produces contours, meshes, stamps, coverage, or another tagged render
  result.
- **Adapter:** presentation-specific conversion of a numerical result to SVG,
  Canvas commands, pixels, or another external form.
- **Derivation:** the durable provenance envelope for a processor result. It is
  never a replacement for its immutable sources.
- **Input capability:** an observed browser or device API feature, such as
  coalesced Pointer Events.
- **Renderer capability:** an exact statement of the models, materials,
  topology policies, diagnostics, and output kinds a renderer supports.
- **Technique stage:** an explicitly partial implementation of a published
  technique, such as geometry-only XBSC. It is not an input or renderer
  capability.
