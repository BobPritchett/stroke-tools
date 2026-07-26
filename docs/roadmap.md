# Roadmap

The first deliverable is a thin end-to-end path through immutable and normalized
data, DBSC and profile rendering, numerical geometry, SVG adaptation, curated
fixtures, and minimal browser capture. Later milestones deepen each subsystem
without postponing integration until every advanced feature is complete. The
governing defaults are in
[Initial Implementation Decisions](implementation-decisions.md).

## Milestone 1: contracts and geometry foundation

- Implemented foundation: recording and lab-case TypeScript types, JSON Schemas,
  runtime and semantic validation, canonical serialization, migration hooks,
  automatic example discovery, and synthetic fixtures.
- Next: define editable stroke-model and rendered-geometry TypeScript types.
- Port DBSC geometry from JavaScript to DOM-free TypeScript, with new
  mathematical behavior as the default and an explicit legacy mode.
- Implement the baseline symmetric/asymmetric arc-length profile renderer.
- Add numerical-to-SVG adaptation and a minimal Pointer Events capture path.
- Import representative legacy examples as compatibility fixtures.
- Establish unit, property, numerical, and visual testing.

## Milestone 2: conventional profile strokes

- Define centerline segments and arc-length parameterization.
- Implement constant, knot-based, asymmetric, taper, and runtime profiles.
- Implement explicit caps, joins, adaptive sampling, and diagnostics.
- Add SVG and Canvas presentation adapters.

## Milestone 2a: brush deposition and translucent media

- Define deterministic brush stamps, spacing, orientation, and dynamic response.
- Represent material color, opacity, blend mode, and overlap accumulation.
- Implement a traditional highlighter preset with testable ink buildup and
  optional velocity-driven spread or deposition.
- Add numerical coverage fixtures and raster visual regression cases.

## Milestone 2b: XBSC geometry

- Define XBSC as its own tagged model without DBSC-specific assumptions.
- Implement published independent side radii, transitions, and cap functions.
- Add independent side colors and diffusion behavior only after the geometry
  stage has a reviewed contract and numerical fixtures.

## Milestone 3: high-fidelity browser input

- Capture dispatched, raw-update, and coalesced Pointer Events without duplication.
- Implement stable surface transforms and pointer-capture lifecycle handling.
- Add deterministic velocity and pressure-inference processors.
- Export validated recordings locally.

## Milestone 4: interactive lab

- Load local and curated fixtures.
- Compare processors and renderers side by side.
- Inspect sample timelines, pressure, velocity, disks, profiles, contours, and diagnostics.
- Run and review visual regressions and benchmarks.

## Milestone 5: public capture deployment

- Implement versioned tasks and participant consent.
- Deploy React and Worker API with D1, private R2, Turnstile, and anonymous sessions.
- Add participant self-service listing/deletion and administrator review/export.
- Promote reviewed recordings into separately licensed corpus releases.

## Milestone 6: reusable React UI

- Publish headless capture hooks.
- Add controlled and uncontrolled drawing/signature components.
- Support undo, redo, clear, stroke deletion, resize-safe coordinates, and exports.
- Add optional selection and control-point/profile editing.

Publication of the single `stroke-tools` package begins only after a meaningful minimum API, public API review, automated tests, tarball inspection, and provenance-enabled release automation are ready. The repository does not publish a placeholder merely to claim the unscoped name.
