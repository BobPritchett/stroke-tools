# Segmented centerline and profile rendering

Milestone 3 extends the sampled baseline without changing its accepted API or
fixtures. The deeper DOM-free API remains under `stroke-tools/render/profile`.

## Public model

`createSegmentedProfileModel` creates a `segmented-centerline-profile` using a
start point and ordered line, quadratic Bézier, or cubic Bézier segments. A
closed path joins its final point to its start when the authored segments do not
already do so. The constructor copies serializable authoring data and records:

- processor ID `model.profile.segmented`;
- processor version `0.1.0`;
- coordinate-space ID;
- profile kind, total-diameter width semantics, and normalized-arc-length
  parameterization; and
- every supplied source ID.

Adaptive flattening produces monotonically increasing distances. Public `u` is
the accumulated centerline distance divided by total centerline length, not a
Bézier segment parameter. Each sample also retains its segment index and native
segment parameter.

## Profiles and attachments

The renderer implements these distinct profile forms:

- `constant`, whose `width` is total diameter;
- `knots`, whose symmetric widths interpolate linearly;
- `asymmetric-knots`, whose `leftExtent` and `rightExtent` interpolate
  independently from the centerline;
- `taper`, with linear or smoothstep easing between two total widths; and
- `runtime`, whose versioned in-memory evaluator receives normalized `u`,
  distance, total length, segment index, and segment parameter.

Every serializable knot stores canonical `u` and an attachment policy.
`normalized-arc-length` preserves its relative location. `absolute-distance`
recomputes `u` from its authored distance after edits.
`segment-relative` recomputes `u` from a segment index and native parameter.
Attachment values are resolved against the current centerline before profile
interpolation.

Runtime functions are intentionally not serializable. `bakeRuntimeProfile`
samples one to symmetric or asymmetric knots and records
`profile.runtime.bake-knots` version `0.1.0`, the runtime ID/version and
parameters, knot count, and source ID.

## Numerical renderer

`renderProfile` records `render.profile.segmented` version `0.1.0`. It returns
unresolved numerical outer contours and holes, evaluated profile samples, and
structured diagnostics. Its fully resolved defaults are:

| Option | Default | Meaning |
| --- | --- | --- |
| `cap` | `round` | `butt`, `round`, or `square` open-path cap |
| `join` | `round` | `bevel`, `round`, or `miter` offset join |
| `miterLimit` | `4` | maximum miter length divided by that side's extent |
| `fillRule` | `nonzero` | numerical/presentation fill rule |
| `tolerance` | `0.25` | absolute flatness tolerance in output logical units |
| `maxDepth` | `12` | maximum recursive subdivisions per curve interval |
| `maxSamples` | `4096` | deterministic complexity ceiling |
| `roundSegments` | `16` | samples per half-circle |
| `transform` | `null` | affine matrix `[a,b,c,d,e,f]` |
| `transformBehavior` | `scale-profile` | profile scaling policy |

Square caps extend by half of total width. For asymmetric round caps, the cap
circle has radius `(leftExtent + rightExtent) / 2` and its center shifts by
`(leftExtent - rightExtent) / 2` along the normal, so both side endpoints remain
exact. Closed paths return the larger offset loop as an outer contour and the
other as an oppositely wound hole.

The renderer reports cusp reversals, centerline and contour intersections,
clipped miters, degenerate trajectories, unmet flatness tolerance, and sample or
intersection complexity limits. It does not boolean-clean the geometry.

## Transform semantics

Transform behavior is explicit:

- `scale-profile` constructs the complete contour in authoring space and then
  applies the affine transform. Geometry, total widths, asymmetric extents, cap
  lengths, and join geometry therefore scale together. Non-uniform transforms
  can turn round cross-sections and caps into ellipses.
- `non-scaling-profile` transforms the centerline first and evaluates the same
  numerical widths and extents in output logical units. This is the numerical
  analogue of non-scaling stroke behavior; the SVG adapter still emits an
  ordinary filled outline and does not invent `vector-effect` semantics.

Normalized, absolute-distance, and segment-relative attachments are resolved in
authoring centerline space before either transform behavior. Their source
semantics therefore survive presentation transforms. The segmented profile
model has normal-relative extents rather than an oriented nib, so there is no
nib angle to transform. Width patterns and dashes are not part of this model;
their transform and restart behavior remains deferred rather than inferred.

Adaptive flatness is bounded in output space by dividing the source tolerance
by a conservative affine scale bound. The tests use `1e-9` for explicit
coordinates, compare curve sampling at tolerances `4` and `0.05`, and force an
unmet-tolerance diagnostic with tolerance `1e-6` and depth one.

## Presentation adapters

`adapter.svg.contours` version `0.1.0` remains the deterministic SVG adapter.
`adaptContoursToCanvas` adds DOM-free move, line, and close commands under
`adapter.canvas.contours` version `0.1.0`. Browser code consumes those commands;
the numerical contour contract contains no Canvas state or DOM objects.

The lab's automatic baseline pipeline now creates both adapters. The SVG and
Canvas tabs display the same pressure-derived numerical outline, while the
Rendered toggle and guide-opacity behavior remain presentation-only.
