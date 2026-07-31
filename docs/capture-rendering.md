# Capture Rendering Controls

## Terminology

The spine-and-width model is labeled **Centerline + width profile**. This is the
editable model closest to Illustrator width profiles and the useful behavior of
SVG variable-width-stroke proposals, without adopting proposal-specific SVG
syntax. DBSC and XBSC remain separate mathematical models.

## Capture choices

The Capture application and the Lab's Milestone 4 Capture dialog offer three
renderer choices:

| UI label | Model/renderer |
| --- | --- |
| Centerline + width profile | `fit.sampled-profile` / `render.profile` |
| DBSC | `model.dbsc.explicit` / `render.dbsc` |
| XBSC | `model.xbsc.geometry` / `render.xbsc.geometry` |

All choices consume normalized logical coordinates and a resolved pressure
signal, then return numerical contours before SVG presentation. The selected
renderer, width pattern, base total diameter, pressure variation, and capture color are stored in
the pointer-down tool-state snapshot. Raw measurements are never overwritten.

## Live drawing and automatic timing

There is no Start Capture button. The first `pointerdown` creates the recording
session and uses that event's own `timeStamp` as recording time zero. Later
samples retain their event timestamps relative to that first stroke. In the
standalone Capture application, every incoming pointer movement rebuilds the
preview numerical contour and `pointerup` validates and commits that stroke
automatically. There is no Finish action. Clear discards the in-memory drawing.

Color, base width, width variation, and Centerline width pattern are snapshotted per stroke.
Changing the global renderer or curve controls re-runs every existing stroke
from the immutable captured points. Curve controls expose recursive input
streamlining, pressure-aware path reduction, maximum control count, velocity
smoothing and pressure response, centerline curve tension, spline degree,
rendering tolerance, base samples, and maximum samples. Diagnostic controls
independently toggle fill, raw points, reduced controls, centerline, normals,
and structured diagnostic points and list each diagnostic code, count, and
message. Every curve control has an inline explanation and Reset restores the
documented defaults. Any visible guide dims the rendered fill to 25% opacity.
Guides are presented before the fill layer: raw samples are hollow blue 2-unit
circles with a 0.5-unit outline at 25% opacity, the centerline is a solid blue
1-unit path at 50% opacity, and reduced centers are 5-unit circles with a
1-unit outline.

The Draw/Edit toolbar switch is an interaction switch, not a capture workflow.
Draw remains always ready. Edit exposes derived controls over the same immutable
captured samples: Centerline drags reduced spine points, DBSC drags disk centers
and radii, and XBSC drags centers and independent left/right radius handles.
Manual overrides are application-only, renderer-specific derived options. A
curve-conversion change discards those overrides and refits from source data.

## Pressure resolution

The preview pressure processor is `pressure.hardware-or-velocity` version
`0.2.0`:

- mouse input always uses `signals.velocity.backward-difference` version
  `0.1.0` followed by `pressure.velocity-inferred` version `0.1.0` and a
  travel-scaled recursive response;
- non-mouse samples use hardware pressure when it is present, including exact
  zero;
- any missing non-mouse measurement uses the velocity-derived value; and
- raw pressure remains unchanged and separately observable.

The Capture application, the Lab Capture dialog, and the Lab's independent
recording-review modes all use `preview.capture-variable-stroke` version
`0.5.0`; there is no parallel Lab renderer implementation. Its exact options
include renderer ID, width-pattern ID, base width and its meaning
`total-diameter`, width variation, capture color ID, manual renderer-specific
overrides, and mouse-pressure policy
`velocity-inferred-recursive`. Capture defaults are a three-sample velocity
window, 1600 logical units per second reference speed, pressure range
`[0.14, 0.95]`, recursive response `0.275` scaled by logical travel divided by
nominal width, and no implicit endpoint taper.

The capture preview streamlines only derived logical points. It uses
`t = 0.15 + (1 - streamline) * 0.85`, with default `streamline = 0.55`, and
preserves the current endpoint. Reduction compares both perpendicular XY error
and width-interpolation error. Its defaults are tolerance `1.5`, width-detail
weight `1`, and at most 40 controls; endpoint and width extrema are
retained when the maximum-control limit is applied. Centerline rendering uses
`model.profile.segmented` / `render.profile.segmented` with local cubic
conversion at tension `0.7`; tension zero emits exact line segments. DBSC and
XBSC continue to consume their renderer-specific B-spline models.

When the Lab reviews an existing recording, `widthScale`,
`widthVariationOverride`, and (for Centerline) `widthPatternOverride` are
explicit derived options. They do not replace the captured per-stroke tool
state or any raw measurement. The Lab Capture dialog mounts the standalone
Capture panel itself; its wrapper only downloads or transfers the validated
recording into the Lab.

## Width patterns

The toolbar follows the base-stroke-weight plus profile/variation model used by
common vector drawing tools. `Width` is base total diameter `B` at neutral
pressure. `Variation` is a symmetric amount `v` in `[0, 1]`. The public total
diameter for normalized pressure/profile value `p` is:

`W(p) = B(1 - v + 2vp)`

The default `v = 0.75` maps `p = 0..1` to `25%..175%` of Width, with `p = 0.5`
remaining exactly Width. This separates artistic width range from `Width
detail`, which only weights width error during simplification.

The `pressure` choice uses resolved pressure. An explicit Illustrator-like
pattern supplies `p` along normalized arc length `u`;
it does not multiply a hidden pressure signal and does not alter the resolved
pressure result:

| ID | Factor |
| --- | --- |
| `pressure` | resolved pressure |
| `thin-thick` | `u` |
| `thin-thick-thin` | `sin(πu)` |
| `thick-thin` | `1 - u` |

The visual picker previews each envelope. Width-aware reduction retains pattern
extrema even when the centerline is geometrically straight. DBSC and XBSC use
the pressure choice and convert total width to mathematical radius by dividing
by two.

## Color

The palette provides Default, Black, Red, Blue, Green, Yellow, and Brown.
Default records `{ kind: "default" }`; every named color records an explicit
stable palette ID and normalized sRGB value. Explicit Black therefore remains
distinguishable from Default even when they look similar.

This is an application feature and adds no public package subpath.
