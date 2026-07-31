# XBSC diffusion-color stage

- Status: Implemented
- Capability: `xbsc.diffusion-color.v1`
- Geometry dependency: `xbsc.geometry.v1`
- Reference: H. S. Seah et al., “Modeling and Rendering with eXpressive
  B-Spline Curves,” WSCG 2023, DOI `10.24132/CSRN.3301.10`

## Scope and model separation

The diffusion-color stage is a versioned derivation over an immutable XBSC
geometry model. It does not add optional color fields to the geometry-only
contract and does not overwrite captured palette color. Brush coverage and
alpha deposition remain separate numerical models.

`model.xbsc.diffusion-color` stores one `left` and one `right` normalized sRGB
color for every XBSC geometry control. Both fields use the geometry model's
clamped B-spline degree and basis, so color and radius controls have identical
longitudinal attachment without sharing values. Alpha is carried as a fourth
independently solved channel.

The color model requires exact one-for-one control alignment. It copies all
input colors and records the geometry model, authored color sources, color
space, interpolation policy, and transition function in provenance.

## Transition and boundary constraints

The geometry renderer exposes four ordered numerical boundary sections:
`left-side`, `end-cap`, `right-side`, and `start-cap`. Side sections receive the
corresponding evaluated B-spline color. Cap constraints transition between the
two endpoint side colors with one of two explicit functions:

```text
linear(t) = t
radial(t) = (1 - cos(pi * t)) / 2
```

Both operate on clamped `t` in `[0, 1]`. `radial` is the named smooth radial
transition used by this capability; the function is recorded rather than
treated as an ambient rendering choice.

## Numerical field and solver

`render.xbsc.diffusion-grid` rasterizes the unresolved outer contour by testing
logical cell centers. Cells within `boundaryBandCells * cellSize` of a colored
boundary segment become fixed Dirichlet constraints. Other interior cells are
initialized from the cross-stroke transition between the nearest sampled side
colors.

Each normalized sRGB and alpha channel then solves the zero-source Poisson case:

```text
Laplacian(channel) = 0
```

The deterministic implementation uses four-neighbor finite differences and
red-black successive over-relaxation in row-major order. It stops when the
maximum channel update is at or below `convergenceTolerance`, or returns the
field with `diffusion.iteration-limit`. Empty regions and inherited unresolved
geometry diagnostics are also structured results. No boolean cleanup or color
correction is silently introduced.

The numerical result retains the inside mask, boundary classification, floating
point RGBA field, iteration count, convergence state, maximum delta,
diagnostics, resolved options, processor identity, and sources.

## Processors, defaults, and adapters

| Stage | ID | Version |
| --- | --- | --- |
| side-color model | `model.xbsc.diffusion-color` | `0.1.0` |
| field renderer | `render.xbsc.diffusion-grid` | `0.1.0` |
| tracked-case pipeline | `pipeline.xbsc.diffusion-color` | `0.1.0` |
| SVG adapter | `adapter.svg.xbsc-diffusion-grid` | `0.1.0` |
| RGBA adapter | `adapter.rgba.xbsc-diffusion-grid` | `0.1.0` |

Renderer defaults are a 2-logical-unit cell, `0.75` boundary-band cells, 400
maximum iterations, `1e-4` convergence tolerance, and an SOR relaxation factor
of `1.6`. Dimensions are required from the logical surface. SVG quantizes to
RGBA8 and coalesces horizontally adjacent identical cells. The RGBA adapter
returns one pixel per numerical field cell. Both are deterministic presentation
outputs rather than the field contract.

The tracked `xbsc-diffusion.case.json` fixture uses a 320 by 200 logical surface
and a 2-unit cell, producing a 160 by 100 field. Its exact regression values are
2,758 interior cells, 248 fixed boundary cells, and convergence in 57 iterations
at `1e-4`. Small analytical fixtures compare floating-point channel values with
an absolute tolerance of `0.08`; identity, counts, options, and diagnostic codes
are exact.

## Public entry point and lab

All contracts and processors remain exported from `stroke-tools/render`. This
stage does not create a new package subpath.

The lab automatically runs both `xbsc-geometry` and `xbsc-diffusion` cases.
SVG uses the deterministic cell-run adapter; Canvas paints the same numerical
field. The Pipeline inspector exposes side-color controls, transition, field,
convergence, diagnostics, adapters, and provenance. **Boundary** shows fixed
Dirichlet cells, while **Normals** shows asymmetric side-radius spans. Visible
guides reduce artwork opacity to 25 percent.

## Deliberate exclusions

This stage does not implement external/background diffusion-curve colors,
general multi-curve Poisson scenes, area-preserving squash-and-stretch,
GPU acceleration, physical pigment mixing, or brush deposition. Those require
separate capabilities and fixtures.
