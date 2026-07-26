# ADR 0003: Return numeric geometry before SVG

- Status: Accepted provisionally
- Date: 2026-07-26

## Context

SVG path strings are convenient but obscure geometry, complicate numerical testing, and couple algorithms to one output format.

## Decision

Renderers return numeric contours, optional meshes and centerlines, plus diagnostics. SVG, Canvas, and other targets are adapters.

## Consequences

The initial API has more explicit types, but algorithms remain reusable and testable across presentation technologies.
