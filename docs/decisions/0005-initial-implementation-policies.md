# ADR 0005: Adopt initial implementation policies

- Status: Accepted
- Date: 2026-07-26

## Context

The initial architecture and technique research left several choices open about
compatibility, editable models, geometry topology, brush deposition, SVG
behavior, capture provenance, runtime support, and numerical validation. Those
choices affect serialized fixtures and public APIs, so allowing implementations
to choose them implicitly would create accidental compatibility commitments.

## Decision

Adopt the thirty policies in
[Initial Implementation Decisions](../implementation-decisions.md) as the
defaults for the first implementation phases. Public contracts and fixtures
must make deviations explicit rather than silently selecting different
semantics.

## Consequences

Implementation can proceed against concrete defaults while advanced techniques
remain staged. Some APIs require more explicit types and provenance than a
minimal outline renderer would need. Legacy DBSC behavior, geometry cleanup,
raster fallback, compatibility syntax, and WebAssembly backends become named
options or derivations instead of hidden behavior.
