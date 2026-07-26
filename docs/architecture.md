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

## Workspace boundaries

### `stroke-data`

Owns stable interchange types, JSON Schema, runtime validation, migrations, identifiers, and canonical serialization. It contains no browser capture and no renderer.

### `stroke-input`

Turns browser Pointer Events into raw recordings and normalized samples. It owns coordinate transforms, event provenance, capability observation, velocity calculation, and inferred-pressure processors.

### `stroke-render`

Owns pure numerical geometry. Renderer entry points consume explicit models and return contours, meshes, samples, and diagnostics. SVG strings are an adapter output rather than the internal representation.

### `react-stroke`

Owns React hooks and components. It composes the other packages but does not reimplement capture or geometry.

### Applications

The capture app collects recordings through versioned tasks. The lab compares processors and renderers, inspects intermediate data, runs fixtures, and exports reproducible configurations.

## Repository strategy

Code and deployable applications share this monorepo because schema and API changes must be coordinated. Curated fixture data uses a separate repository because its provenance, consent, license, review, and release cadence differ from code.

Existing `dbsc-svg` and `variable-width-strokes` repositories remain available during migration. Stable functionality will move into packages here; later releases can provide compatibility adapters and migration guidance.
