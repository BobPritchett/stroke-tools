# ADR 0002: Preserve immutable raw recordings

- Status: Accepted provisionally
- Date: 2026-07-26

## Context

Pressure mapping, smoothing, simplification, fitting, and rendering algorithms will evolve. Saving only fitted disks or SVG outlines prevents later algorithms from being evaluated on the same human input.

## Decision

Preserve validated raw browser measurements as immutable source records. Store normalized samples and render models as versioned derivations that name their processor, version, and options.

## Consequences

Recordings are larger and schemas must distinguish raw and derived fields. In return, processing is reproducible, algorithms can be compared fairly, and old recordings remain useful.
