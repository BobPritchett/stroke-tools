# Rendering Architecture

## Common output

Renderers return numerical geometry before presentation-specific output:

```ts
interface RenderedStroke {
  contours: Point[][];
  centerline?: Point[];
  mesh?: Triangle[];
  diagnostics: {
    cusps: Point[];
    selfIntersections: Point[];
    warnings: string[];
  };
}
```

SVG path serialization, SVG elements, Canvas commands, and WebGL buffers are adapters over this result.

## DBSC renderer

A DBSC model interpolates disk centers and radii together. The renderer should expose evaluation, derivatives, admissibility, envelope points, adaptive sampling, caps, closed curves, and diagnostic information. The initial TypeScript port will be based on the existing `dbsc-svg` implementation and protected by compatibility fixtures.

## Width-profile renderer

A traditional variable-width stroke combines an independent centerline with a width profile. Profiles use normalized arc length `u` in `[0, 1]`, rather than a curve segment's native parameter.

Serializable profiles include constants, piecewise knots, asymmetric knots, tapers, and named presets with parameters. Runtime width functions are supported in memory and baked to knots when serialized.

Offset generation must define joins, caps, cusp behavior, self-intersection policy, flatness tolerance, and output winding. These are explicit renderer options rather than hidden heuristics.

## Nib renderer

Calligraphic rendering should model an oriented nib shape and scale, not only independent left and right radii. The first model can use an ellipse with major radius, minor radius, orientation, and pressure-dependent scale. Later models may accept arbitrary convex nibs.

## Experimental terminology

Names such as G2 continuity, expressive B-spline, and diffusion curve imply specific mathematical properties. Experimental processors may use these terms only after tests or references establish those properties; otherwise use descriptive names such as Laplacian smoothing or longitudinal linear gradient.

## Testing

Tests operate at several levels:

- Unit tests for vector, spline, profile, and envelope calculations.
- Property tests for finite output, winding, closure, and invariants.
- Numerical fixture comparisons with explicit tolerances.
- Raster visual regression that tolerates small antialiasing differences.
- Performance benchmarks for capture preview and final rendering.

Stable tests should not depend only on exact SVG path strings, since harmless formatting or sampling changes can alter those strings.
