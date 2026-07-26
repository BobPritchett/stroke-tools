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

## Repository strategy

The package and deployable applications share this monorepo because schema and API changes must be coordinated. Curated fixture data uses a separate repository because its provenance, consent, license, review, and release cadence differ from code.

Existing `dbsc-svg` and `variable-width-strokes` repositories remain available during migration. Stable functionality will move into modules here; later releases can provide compatibility adapters and migration guidance.
