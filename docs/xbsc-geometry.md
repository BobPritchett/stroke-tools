# XBSC geometry stage

- Status: Implemented geometry capability
- Capability: `xbsc.geometry.v1`
- Reference: H. S. Seah et al., “Modeling and Rendering with eXpressive
  B-Spline Curves,” WSCG 2023, DOI `10.24132/CSRN.3301.10`

## Scope

This stage implements the published geometric portion of eXpressive B-Spline
Curves (XBSC). It is deliberately named `xbsc.geometry.v1`: it does not claim
the paper's independent side-color fields, color-transition function, Poisson
diffusion, or area-preserving deformation.

XBSC remains its own tagged editable model. It is not DBSC with optional fields
and is not the general nib-sweep abstraction. The model stores a planar
skeleton control position and two non-negative scalar radii at every control
point:

```text
P_i = <position_i, leftRadius_i, rightRadius_i>
```

The clamped B-spline basis of the configured degree evaluates the position and
both radii independently. The model provenance calls this transition policy
`shared-clamped-b-spline-basis`. Public fields are named `leftRadius` and
`rightRadius` because they are mathematical one-sided radii, not total widths.

For each sampled parameter, the renderer evaluates the skeleton derivative and
the derivative of each radius field. Each side is placed on its corresponding
analytical one-sided envelope. A radius rate whose magnitude reaches the
skeleton speed, after the configured admissibility margin, emits
`geometry.cusp` and `solver.admissibility-failure`. Geometry remains unresolved;
the renderer does not silently clip or union it. Sampled centerline
self-intersections similarly emit `geometry.self-intersection`.

## Cap functions

The start and end cap functions are independent. The implemented cap families
match the paper's named geometry:

- `flat` connects the two envelope endpoints directly;
- `pointed` connects them through an outward apex at an explicit logical-unit
  length;
- `circular` samples a deterministic half-cap while transitioning between the
  two endpoint radii; and
- `general` evaluates a clamped B-spline cap from explicit endpoint-local
  controls. Each control records logical-unit `outward` distance and a
  normalized cross-stroke `side` coordinate in `[-1, 1]`.

General caps always include the two computed envelope endpoints. Their authored
controls therefore remain attached to the end frame instead of becoming
unrelated world-space geometry.

## Processors and defaults

| Stage | ID | Version |
| --- | --- | --- |
| explicit geometry model | `model.xbsc.geometry` | `0.1.0` |
| numerical renderer | `render.xbsc.geometry` | `0.1.0` |
| tracked-case pipeline | `pipeline.xbsc.geometry` | `0.1.0` |
| SVG presentation | `adapter.svg.contours` | `0.1.0` |
| Canvas commands | `adapter.canvas.contours` | `0.1.0` |

The model defaults to degree 3 and circular start/end caps. The renderer
defaults to an absolute tolerance of `0.25` logical units, maximum subdivision
depth 12, 16 base samples, 4096 maximum samples, 16 cap segments, zero
admissibility margin, unresolved topology, and nonzero fill. SVG uses the
existing deterministic contour adapter with six fractional digits in the lab.

Floating-point geometry is compared with explicit absolute tolerances. The
linear independent-radius evaluation fixture uses `1e-12`; the tracked curved
case requests `0.15` logical-unit adaptive tolerance. Source identities,
processor IDs and versions, resolved options, capability tags, topology, and
diagnostic codes are exact.

## Entry point and lab

The geometry API is exported from the existing `stroke-tools/render` entry
point. Milestone 7 does not add `stroke-tools/render/xbsc`; adding a public
subpath still requires a deliberate package-surface decision.

The tracked `xbsc-asymmetric-caps.case.json` case runs automatically in the lab.
SVG and Canvas display the same numerical contour. The Pipeline inspector shows
the tagged model, independent-radius samples, unresolved contours, diagnostics,
presentation adapters, and provenance. The **Normals** guide displays sampled
right-to-left radius spans; like the other guides it reduces artwork opacity to
25 percent. Canonical export remains the unchanged validated case.

## Subsequent capability

Independent internal side colors, named cap transitions, and deterministic
interior diffusion are implemented as the separate
`xbsc.diffusion-color.v1` derivation described in
[XBSC diffusion-color stage](xbsc-diffusion.md). External/background diffusion
colors, general multi-curve scenes, and area-preserving deformation remain out
of scope.
