# Deterministic brush deposition

Milestone 6 implements stamped brushes through the existing
`stroke-tools/render` public entry point. This is a deliberate package-surface
decision: stamped brushes remain a distinct tagged model, but they do not add a
new public package subpath.

## Numerical contracts

`StampedBrushModel` retains the normalized trajectory, coordinate-space ID,
source sample IDs, exact optional hardware pressure, optional derived speed,
resolved nib, material, and provenance. A missing pressure property remains
absent. The renderer uses a neutral scale of `1` when pressure is unavailable;
it does not store a fabricated pressure measurement.

`StampedBrushStrokeResult` contains explicit `BrushStamp` instances and a
`BrushCoverageGrid`. Each stamp records its center, arc length, source sample
IDs, rotation, resolved shape, color, opacity, deposition, blend mode, and any
available pressure or speed. Coverage samples stamp interiors at grid-cell
centers and stores both layer count and accumulated source-over alpha. The
pipeline combines per-stroke grids in recording order.

SVG, Canvas commands, and RGBA buffers are presentation adapters rather than
the numerical geometry contract. The SVG adapter preserves each vector ellipse
or polygon stamp. Raster output is only produced by the explicit RGBA coverage
adapter.

## Processor identities and defaults

| Stage | ID | Version | Material options and numerical defaults |
| --- | --- | --- | --- |
| normalization | `normalize.client-to-logical` | `0.1.0` | recorded affine transform or documented identity |
| velocity | `signals.velocity.backward-difference` | `0.1.0` | backward finite difference; tracked case smoothing window `1` |
| preset | `preset.highlighter.traditional` | `0.1.0` | yellow sRGB, width `28`, opacity `0.35`, ellipse aspect `0.35`, source-over |
| model | `model.stamped-brush` | `0.1.0` | default color `#182b4a`; deposition `1` |
| stamps | `render.stamps` | `0.1.0` | spacing `4`, arc-length basis, nib orientation, source-over, seed `1`, jitter `0`, dynamic influences `0`, reference speed `1000`, coverage cell size `2`, maximum `100000` stamps |
| coverage | `accumulate.coverage.source-over` | `0.1.0` | cell-center sampling and recording-order source-over accumulation |
| SVG | `adapter.svg.brush-stamps` | `0.1.0` | explicit dimensions and numeric precision |
| Canvas | `adapter.canvas.brush-stamps` | `0.1.0` | source-over commands with alpha including deposition |
| RGBA | `adapter.rgba.brush-coverage` | `0.1.0` | one output pixel per coverage cell |
| pipeline | `pipeline.stamped-brush` | `0.1.0` | case ID and all upstream source IDs |

The renderer may modulate spacing, cross-stroke spread, deposition, and size
from velocity or pressure through explicit scalar influence options. It may add
seeded position, rotation, or size jitter. The v0.1.0 pseudo-random algorithm is
part of `render.stamps`; a different algorithm requires a new renderer version.
Arc-length placement includes both trajectory endpoints. A zero-length
trajectory produces exactly one resolved nib-shaped stamp.

## Highlighter fixture and tolerances

`examples/cases/highlighter-coverage.case.json` is synthetic and uses two
yellow, 35%-opacity, ellipse-nib strokes. The tracked `2`-unit coverage grid is
`160 × 100`; its center has 10 stamp layers and alpha
`0.9865372566553711`, its maximum layer count is 11, and 1,586 cells are
covered. Numerical alpha comparisons use an absolute tolerance of `1e-12`.
The explicit RGBA adapter regression permits one 8-bit channel value of
tolerance and expects the center pixel to be `[255, 217, 0, 252]`.

The lab executes this case automatically and exposes rendered stamps, stamp
centers, coverage, raw and normalized samples, the sampled model, numerical
stamp instances, diagnostics, provenance, and final SVG. The embedded recording
continues to be exported canonically without derived artifacts being written
back into it.
