# ADR 0003: Return numeric geometry before SVG

- Status: Accepted provisionally
- Date: 2026-07-26

## Context

SVG path strings are convenient but obscure geometry, complicate numerical testing, and couple algorithms to one output format.

## Decision

Renderers return numerical render data appropriate to their strategy: contours,
optional meshes and centerlines, stamp instances, coverage or accumulation
data, and diagnostics. SVG, Canvas, raster compositing, and other targets are
adapters. The shared contract does not require a stamped or translucent medium
to collapse into a single outline before presentation.

## Consequences

The initial API has more explicit types, but algorithms remain reusable and testable across presentation technologies.
