# Architecture

## Goals

Stroke Tools supports several independent concerns without binding them to one rendering algorithm:

- High-fidelity browser capture from pens, tablets, touch, and mouse.
- Preservation of raw recordings for future processing experiments.
- Hardware pressure and velocity-inferred pressure.
- Disk B-spline curves (DBSC).
- Centerline paths with traditional width profiles or runtime width functions.
- Asymmetric and oriented nib models.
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
    -> numeric contours/mesh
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

Own pure numerical geometry. Renderer entry points consume explicit models and return contours, meshes, samples, and diagnostics. SVG strings are adapter output rather than the internal representation. Individual DBSC, profile, and nib entry points prevent consumers from loading renderers they do not use.

### `stroke-tools/react`

Owns React hooks and components. React is an optional peer dependency. This entry point composes the other modules but does not reimplement capture or geometry, and it is never imported by the root entry point.

### Packaging rules

- Build every public subpath as an independent ESM entry point, with CommonJS compatibility while it remains useful.
- Mark the package `sideEffects: false` and keep modules free of import-time behavior.
- Do not create a root barrel that eagerly imports browser, React, or all rendering modules.
- Keep test fixtures, corpus data, development applications, and optional heavyweight assets outside the published tarball.
- Split a module into another npm package only when it develops a genuinely independent release cadence, heavyweight dependency, incompatible runtime, or peer-dependency burden.

### Applications

The capture app collects recordings through versioned tasks. The lab compares processors and renderers, inspects intermediate data, runs fixtures, and exports reproducible configurations.

## Repository strategy

The package and deployable applications share this monorepo because schema and API changes must be coordinated. Curated fixture data uses a separate repository because its provenance, consent, license, review, and release cadence differ from code.

Existing `dbsc-svg` and `variable-width-strokes` repositories remain available during migration. Stable functionality will move into modules here; later releases can provide compatibility adapters and migration guidance.
