# Roadmap

Milestones are acceptance boundaries, not a prohibition on exploratory work
landing out of order. The first consumer and exact completion criteria for the
integrated profile path are defined in [Initial Delivery Scope](scope.md). The
governing defaults are in
[Initial Implementation Decisions](implementation-decisions.md).

Roadmap items use task-list status consistently: `[x]` means the stated item is
implemented and verified, while `[ ]` means work remains. An item stays
unchecked when only exploratory or partial support has landed.

## Milestone 0: data and inspection foundation

- [x] Implement recording and lab-case TypeScript types, JSON Schemas, runtime
  and semantic validation, canonical serialization, and migration hooks.
- [x] Implement automatic example discovery, synthetic fixtures, and local
  third-party conversion workflows.
- [x] Implement the local lab shell with validated import, canonical export, SVG
  and Canvas recording previews, overlays, document and pipeline inspection,
  timeline playback, sample selection, and pressure and velocity plots.

## Milestone 1: baseline profile vertical slice

- [x] Define normalized-sample, centerline/profile, numerical contour, and
  structured diagnostic contracts.
- [x] Run the tracked profile pressure-ramp case through client-to-logical
  normalization, pressure resolution, profile modeling, numerical rendering,
  and SVG adaptation.
- [x] Display intermediate and final results in the lab without mutating the
  embedded recording.
- [x] Meet the numerical, edge-case, integration, and package acceptance criteria
  in the initial delivery scope.

## Milestone 2: DBSC characterization and port

- [x] Characterize supported `dbsc-svg` source versions and named methods against
  compatibility fixtures.
- [x] Port DOM-free DBSC evaluation, derivatives, envelopes, admissibility,
  adaptive sampling, caps, closed curves, and structured diagnostics.
- [x] Expose mathematical and predecessor-compatibility methods by exact method ID;
  do not use one ambiguous legacy-mode boolean.
- [x] Add cusp, self-intersection, convergence, and tolerance fixtures.

## Milestone 3: conventional profile depth

- [x] Define centerline segments and arc-length parameterization.
- [x] Implement constant, knot-based, asymmetric, taper, and runtime profiles.
- [x] Implement explicit caps, joins, transforms, adaptive sampling, and topology
  diagnostics.
- [x] Add Canvas presentation after the numerical and SVG contracts are stable.

## Milestone 4: high-fidelity browser input

- [x] Capture dispatched, raw-update, and coalesced Pointer Events without
  duplication under the capture timing contract.
- [x] Implement stable surface transforms and pointer-capture lifecycle handling.
- [x] Add deterministic velocity and pressure-inference processors.
- [x] Export validated recordings locally.

## Milestone 5: comparison-ready lab

- [x] Add processor controls and side-by-side pipeline state.
- [x] Inspect editable models, contours, meshes, and renderer diagnostics as their
  numerical contracts become available.
- [x] Run and review visual regressions and fixture-sized benchmarks.

## Milestone 6: brush deposition and translucent media

- [x] Define deterministic brush stamps, spacing, orientation, and dynamic response.
- [x] Represent material color, opacity, blend mode, and overlap accumulation.
- [x] Implement a traditional highlighter preset with testable ink buildup and
  optional velocity-driven spread or deposition.
- [x] Add numerical coverage fixtures and raster visual regression cases.

## Milestone 7: XBSC geometry

- [x] Define XBSC as its own tagged model without DBSC-specific assumptions.
- [x] Implement published independent side radii, transitions, and cap functions.
- [x] Add independent side colors and diffusion behavior only after the geometry
  stage has a reviewed contract and numerical fixtures.

## Milestone 8: public capture deployment

The accepted collection boundary uses no account, cookie, persistent browser
state, personal information, or durable participant identity. Only disclosed
known-task input is eligible for training/testing collection; sandbox input
is memory-only and technically excluded from submission.

- [x] Adopt and enforce the no-cookie, no-identity task-collection boundary and
  local-only playground policy.
- [x] Implement versioned tasks, disclosure presentation, exact recording
  data-use metadata, and the interactive participant capture flow.
- [ ] Deploy React and Worker API with D1, private R2, Turnstile, and ephemeral
  page-memory sessions.
- [ ] Add in-session listing/deletion and administrator review/export.
- [ ] Promote reviewed recordings into separately licensed corpus releases.

## Milestone 9: reusable React UI

- [ ] Publish headless capture hooks.
- [ ] Add controlled and uncontrolled drawing/signature components.
- [ ] Support undo, redo, clear, stroke deletion, resize-safe coordinates, and exports.
- [ ] Add optional selection and control-point/profile editing. The standalone
  Capture sandbox now has initial renderer-specific derived control dragging;
  reusable selection and component APIs remain intentionally incomplete.

Publication of the single `stroke-tools` package begins only after a meaningful
minimum API, public API review, automated tests, tarball inspection, and
provenance-enabled release automation are ready. The repository does not publish
a placeholder merely to claim the unscoped name.
