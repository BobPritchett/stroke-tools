# Initial Implementation Decisions

- Status: Accepted
- Date: 2026-07-26

This document records the initial implementation policies accepted after the
variable-stroke technique review. It turns the technique survey into defaults
that schemas, APIs, fixtures, and tests can rely on. A later change to one of
these policies must be deliberate, documented, and accompanied by any required
schema migration or compatibility note.

The words **must**, **should**, and **may** describe required behavior,
recommended behavior, and permitted behavior respectively.

## Delivery and compatibility

1. The first end-to-end slice must cover immutable and normalized data,
   DBSC and centerline/profile numerical rendering, SVG adaptation, curated
   fixtures, and a minimal capture path. Advanced media build on that working
   vertical path.
2. The DBSC renderer uses the documented mathematical behavior by default. An
   explicit legacy mode preserves relevant `dbsc-svg` behavior for migration
   and comparison; legacy approximations do not silently become the new
   mathematical contract.
3. XBSC ships in stages. The first stage implements the published independent
   side geometry, transitions, and cap functions. A later stage adds its
   independent side-color and diffusion behavior. Partial support must be named
   by capability rather than presented as complete XBSC support.

## Canonical models and units

4. DBSC, XBSC, centerline/profile, nib sweep, and stamped-brush objects remain
   distinct tagged editable models. A conversion creates a versioned derivation
   and does not overwrite the source model. There is no universal object made
   from renderer-specific optional fields.
5. Public `width` values mean total cross-stroke diameter. Asymmetric models use
   explicit `leftExtent` and `rightExtent` values measured from the centerline.
   Radius is named `radius` wherever that is the mathematical quantity.
6. Serializable profile knots use normalized centerline arc length `u` in
   `[0, 1]` as their canonical evaluated position. A knot may retain an explicit
   authoring attachment such as absolute distance or segment-relative position.
7. Every editable knot has an explicit attachment policy. Normalized arc length
   is the default, so ordinary centerline edits preserve the knot's relative
   position. Absolute-distance and segment-attached policies are supported when
   an author requests those editing semantics.
8. Captured tool selection is fixed for one raw stroke. A derived or authored
   material may vary color, opacity, deposition, or other properties along the
   stroke without changing the recorded capture selection.

## Geometry and topology

9. A renderer encountering cusps or self-intersections returns its original
   numerical result plus structured diagnostics. Cleanup, clipping, or boolean
   resolution is a separate optional derivation with its own provenance.
10. SVG-compatible contour output defaults to nonzero fill. Even-odd fill is an
    explicit presentation option. Both remain distinct from a geometrically
    resolved union result.
11. Freehand presets default to round caps and joins. Neutral SVG-like profile
    presets default to butt caps and miter joins. The resolved values are always
    observable renderer options rather than ambient global state.
12. A zero-length stroke or tap renders as a nib-shaped mark using the resolved
    size, pressure, orientation, and material. It is not discarded merely for
    lacking centerline length.
13. Initial continuous nib support covers circles, ellipses, and convex nibs.
    Non-convex nib sweeps are deferred until their envelope and topology
    behavior is separately specified.
14. Numerical geometry supports multiple outer contours and holes. APIs must not
    assume that every stroke is one simple polygon.

## Stamps and translucent media

15. The baseline highlighter is a coverage-aware source-over material preset.
    Its numerical output preserves stamp instances, coverage, or both so ink
    buildup can be tested before presentation compositing.
16. Stamp placement is based on arc length by default. Pressure, velocity, tilt,
    time, and other versioned signals may modulate spacing, size, orientation,
    opacity, spread, or deposition without changing raw samples.
17. SVG export preserves individual vector stamps when practical. An adapter may
    use an explicit raster fallback when a configurable complexity threshold is
    exceeded; the fallback and its rasterization settings become export
    provenance.
18. Stochastic texture, jitter, scatter, or rotation uses a recorded seed and a
    versioned deterministic algorithm. Unseeded randomness is not valid for a
    reproducible render derivation.

## Variable-width SVG behavior

19. Stroke Tools implements the useful behavior of the unfinished SVG
    variable-width-stroke proposals without adopting their tentative syntax as
    the core API. Proposal-specific parsing or serialization belongs in an
    optional compatibility adapter.
20. Editable SVG export contains a standard fallback outline and may include
    namespaced, versioned metadata for the centerline, width knots, attachment
    policies, and other editable source data. Consumers that ignore the metadata
    still see the fallback artwork.
21. Width-pattern repetition and SVG dashing are independent. Both continuous
    profile evaluation along the undashed path and per-dash restart are
    supported explicitly; continuous evaluation is the default.
22. Transform behavior is part of the first profile specification. It must state
    how geometry, widths, side extents, nib orientation, knots, pattern spacing,
    dashes, and SVG `non-scaling-stroke` behavior respond to transforms before
    fixtures make those semantics durable.

## Capture and fixture provenance

23. Each raw stroke records its initial capture tool state: tool and preset
    identifiers, whether color was default or explicit, palette identifier and
    concrete color when explicit, nominal size, opacity, nib, blend mode, and
    every setting that can affect the participant's visible mark.
24. Capture tool settings are frozen from pointer down through stroke
    termination. UI changes apply to the next stroke rather than becoming
    unmarked mid-stroke mutations.
25. A recording identifies the visible preview algorithm or preset, version,
    effective parameters, and relevant quality mode. This enables research to
    account for the feedback participants saw while drawing.

## Runtime, performance, and validation

26. Optional isolated WebAssembly backends are allowed behind the same typed,
    deterministic contracts as TypeScript implementations. The baseline package
    remains usable without WebAssembly, and heavyweight engines must not be
    loaded by unrelated entry points.
27. Initial performance targets are less than 8 ms of incremental renderer work
    per preview frame and less than 50 ms for ordinary post-stroke finalization
    on representative fixtures and documented reference hardware. Publication
    export is tolerance-driven rather than frame-budget-driven. Benchmarks must
    report fixture size, environment, warm-up, and quality settings.
28. The initial supported environments are Node.js 22 or newer and evergreen
    browsers with Pointer Events. ESM is canonical. CommonJS output is added only
    when demonstrated consumer demand justifies its maintenance and test cost.
29. Cross-engine determinism is tolerance-bounded for floating-point geometry.
    Serialized source data, seeds, option resolution, topology decisions, and
    discrete diagnostics must be exact; coordinates and derived measurements
    must fall within documented absolute or relative tolerances.
30. Tests derived from research use independently constructed numerical cases
    and consented, redistributable fixtures. They record provenance, algorithm
    version, options, and tolerances without copying copyrighted source material
    or relying solely on opaque output snapshots.

## Implementation consequence

The first implementation phase can now define types and tests against these
policies without reopening them as incidental code-review questions. Topics
that remain exploratory, such as non-convex nib envelopes, diffusion solving,
implicit fields, textured ribbons, and physical-media simulation, require their
own scoped specifications before becoming public compatibility commitments.
