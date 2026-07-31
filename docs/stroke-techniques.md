# Variable-Stroke Types and Techniques

## Purpose and status

This document surveys representations and rendering techniques relevant to
Stroke Tools, records the techniques the project intends to support, and
identifies experiments, exclusions, and accepted design policies. It is an
architecture guide, not a claim that every listed technique is implemented.

The starting reference was the shared Gemini conversation
[Variable Width SVG Path Strokes](https://gemini.google.com/share/b7c364ebf5ad),
published July 26, 2026. Its claims were treated as research leads rather than
requirements. Key claims below were checked against papers, official product
documentation, and project repositories. No copy of the shared conversation or
paper was added to this repository.

## A layered view of a stroke

Several techniques become confusing when the input, editable representation,
rendering algorithm, and final pixels are described as though they were the
same object. Stroke Tools keeps these layers separate:

1. **Captured evidence:** immutable pointer samples and their measured time,
   pressure, tilt, twist, and other available fields.
2. **Derived signals:** normalized coordinates, arc length, filtered velocity,
   inferred pressure, orientation, and other versioned processor outputs.
3. **Editable stroke model:** a renderer-independent trajectory plus a tagged,
   renderer-specific model where necessary.
4. **Tool and material:** nib geometry, response mappings, deposition, color,
   opacity, blend behavior, and optional texture.
5. **Numerical render result:** contours, meshes, stamps, paint operations, or
   coverage/accumulation data with diagnostics.
6. **Presentation:** SVG, Canvas, raster, WebGL, or another adapter.

This separation lets the same raw recording be fitted to a DBSC, an XBSC, a
traditional width profile, or a stamped brush without rewriting the source.

## Support matrix

| Technique | Output character | Strengths | Main tradeoffs | Stroke Tools position |
| --- | --- | --- | --- | --- |
| Centerline plus width profile | Vector outline or mesh | Familiar editing, reusable profiles, asymmetric sides, explicit joins and caps | Offset folds, cusps, and self-intersections require policy and cleanup | **Planned core** under `render/profile` |
| Perfect Freehand-style sampled outline | Polygon | Excellent interactive freehand baseline; pressure simulation, smoothing, and tapering | Sample-driven approximation; crossings may need flattening; not a DBSC | **Compatibility benchmark; adapter to evaluate** |
| Disk B-spline curve (DBSC) | Parametric region and boundary | Compact center-plus-radius controls, smooth local editing, fitting and animation potential | Circular cross-section and symmetric width; boundaries can still cusp or self-intersect | **Planned core** under `render/dbsc` |
| eXpressive B-spline curve (XBSC) | Asymmetric parametric region with color and cap data | Independent side radii, richer caps, compact controls, diffusion-color formulation | Young technique; solver and interoperability cost; published model is not a general arbitrary nib | **Planned in stages**: geometry, transitions, and caps before diffusion color |
| Oriented ellipse or asymmetric nib sweep | Envelope, sampled boundary, or mesh | Calligraphic angle, pressure scaling, tilt/twist response | General moving envelopes are difficult around singularities and topology changes | **Planned core**, beginning with an ellipse under `render/nib` |
| Fixed convex-pen sweep / Minkowski sum | Vector region | Precise fixed nib; clean typographic and calligraphic semantics | A true Minkowski sum assumes a fixed pen; variable scale or rotation becomes a general sweep | **Experimental**, with a fixed convex pen first |
| Discrete brush stamping | Stamp list, coverage, raster, or unioned vector region | Arbitrary nibs, pressure/tilt/twist response, textures, highlighters, natural media | Density, file size, aliasing, and union cost; vector and alpha semantics must remain explicit | **Planned core strategy** |
| Boolean union of vector stamps | Flattened vector region | Accurate topology for polygonal stamps at a chosen sampling tolerance | Potentially expensive; flattening loses per-stamp opacity and editability | **Planned finalization option**, not the live canonical model |
| Implicit field or SDF plus contouring | Coverage field and extracted contour | Robust union-like behavior for complex shapes and topology; useful on GPU | Grid or approximation tolerance affects detail; contour extraction loses an exact source envelope | **Experimental backend** |
| Textured skeletal ribbon | Mesh plus texture coordinates | Rich art brushes and reusable artwork along a path | Stretching, seams, corner distortion, and raster-resolution concerns | **Explore after geometric renderers** |
| General skeletal artwork deformation | Deformed vector or raster artwork | Can bend an arbitrary source picture and support shear, twist, and higher-order strokes | Much broader than variable-width outlining; requires anchoring and deformation semantics | **Deferred extension** |
| Physical bristle, paper, and fluid simulation | Usually raster or field state | Highest natural-media fidelity | Large state space, cost, nondeterminism risk, and scope far beyond the first library | **Deferred; preserve input needed by future work** |
| Convex hull of stamps | One convex polygon | Very simple | Destroys all stroke concavities and fills bends such as C and S shapes | **Rejected as a stroke outline algorithm** |
| Concave hull / alpha shape of stamp points | Approximate polygon | Can produce an organic outline quickly | Sensitive to sampling and an arbitrary tightness parameter; may change topology or jitter | **Research experiment only**, not a correctness path |

## Techniques in detail

### Centerline and arc-length width profiles

The conventional model keeps the centerline independent from a width function.
Stroke Tools uses normalized arc length rather than the native parameter of a
curve segment, so a profile remains stable when the centerline segmentation or
parameterization changes. Symmetric width, independent left/right widths,
tapers, and named or knot-based profiles fit naturally.

This representation is the strongest default for logos, annotation,
highlighting regions, reusable styles, sharp joins, and ordinary SVG-like
behavior. Its difficulty is not generating offset samples; it is defining what
happens at high curvature, zero tangents, cusps, folds, self-intersection, and
sharp corners. Join, cap, winding, clipping, and simplification policies must be
observable options with diagnostics.

The shared research uses “skeletal stroke” as a synonym for a pair of normal
offsets in several places. The original Hsu and Lee paper is broader: it maps an
arbitrary source picture into a path-relative coordinate system with anchoring,
width, shear, and twist. Stroke Tools therefore calls the simple geometry a
**centerline/profile** or **offset/rib** stroke and reserves **skeletal artwork
deformation** for the more general technique described in
[Drawing and Animation Using Skeletal Strokes](https://doi.org/10.1145/192161.192186).

### Perfect Freehand-style sampled polygons

[Perfect Freehand](https://github.com/steveruizok/perfect-freehand) converts
sampled points, optionally carrying pressure, into adjusted stroke points and
then polygon outline points. It supports simulated pressure from movement,
smoothing, streamlining, thinning, and start/end tapers. The project explicitly
leaves SVG or Canvas serialization to the caller and documents optional polygon
union to flatten self-crossings.

It is a useful behavioral and performance baseline for interactive freehand
drawing. It should not be described as an implementation or approximation of
DBSC without code or mathematical evidence: its public design is a sampled
outline algorithm, while DBSC is a B-spline over disk-valued controls. We should
evaluate a compatibility adapter or preset after our common sample and geometry
contracts exist, rather than make the package a foundational dependency now.

An SVG path can be converted to sampled points in a browser with path-length
APIs or outside the DOM with a helper such as
[svg-path-properties](https://github.com/rveciana/svg-path-properties), but that
sampling step is a derivation and must retain its tolerance and source path.

### Disk B-spline curves

A DBSC combines B-spline control centers and radii. The center and radius use a
B-spline basis, yielding an explicit skeleton and variable-radius region. This
is compact and attractive for fitting, local editing, deformation, animation,
and storage. The foundational behavior and de Boor-style evaluation are
described in
[Skeleton-Based Parametric 2-D Region Representation: Disk B-Spline Curves](https://doi.org/10.1109/MCG.2021.3069847).

DBSC is naturally symmetric around its skeleton and models a circular
cross-section. It does not directly supply a flat, rectangular, or rotating nib.
It also does not guarantee a simple boundary for arbitrary controls. Research on
[skinning artistic DBSC shapes](https://doi.org/10.1016/j.cag.2023.06.030)
explicitly detects and repairs cusps and self-intersections. The renderer must
therefore expose admissibility, cusp, and intersection diagnostics rather than
claiming that the rolling-disk interpretation automatically makes every edit
valid.

The predecessor
[dbsc-svg repository](https://github.com/BobPritchett/dbsc-svg) is our porting
source and fixture target. Its current API distinguishes analytical-envelope,
sampled disk-union, tangent-bridge, and G1 skinning methods. Stroke Tools must
characterize exact source versions and methods separately from its own
mathematical defaults rather than preserving an outdated umbrella description
or a single legacy toggle.

### eXpressive B-spline curves

XBSC means **eXpressive B-Spline Curve** in the project-relevant literature. The
2023 paper
[Modeling and Rendering with eXpressive B-Spline Curves](https://doi.org/10.24132/CSRN.3301.10)
generalizes DBSC with two independently controlled side radii, colors on the two
sides, a color-transition function, and explicit functions for both end caps.
The paper uses the boundaries as diffusion curves and demonstrates flat,
pointed, circular, and general cap shapes. It also explores area-preserving
squash-and-stretch deformation.

That is materially richer than DBSC and matches our need for asymmetric strokes,
color interpolation, and varied caps. It is not, by itself, the fully general
“multiple nib styles” abstraction we need. The published control data describes
two sides of a skeleton; it does not define an arbitrary nib shape undergoing
continuous scale and rotation. Stroke Tools should implement XBSC faithfully as
its own tagged model and use the separate nib/sweep and stamp models for
arbitrary tools.

Diffusion color is also distinct from captured palette color and from alpha
deposition. The former solves a color field inside an XBSC region; the latter
records what color a participant selected or how translucent ink accumulates.

### Fixed pens, oriented nibs, and general sweeps

A fixed pen swept along a path can be viewed as the Minkowski sum of the path
and the pen set. MetaPost supports circular, elliptical, square, and convex
polygonal pens, with transforms applied to construct the pen; see the
[MetaPost manual](https://tug.org/docs/metapost/mpman.pdf). This is a useful
precise model for a fixed convex nib.

Once nib scale, shape, or rotation varies along the path, the operation is a
general sweep rather than one static Minkowski sum. Circles are the DBSC-like
special case. An oriented ellipse is a practical next step because it represents
a broad or calligraphic pen while remaining smooth. Arbitrary convex and
non-convex nibs introduce harder envelope events when an edge or corner enters
or leaves the boundary.

Official Adobe documentation confirms that Illustrator offers separate brush
families and that calligraphic brush angle, roundness, or diameter can respond
to pressure, tilt, bearing, and rotation; it does not disclose the internal
geometry algorithm. See
[About brushes in Illustrator](https://helpx.adobe.com/illustrator/desktop/paint-and-fill/apply-and-edit-strokes/about-brushes.html)
and the documented
[calligraphic brush controls](https://helpx.adobe.com/pdf/cs6/illustrator_reference.pdf).
Similarly, Affinity documents pressure/velocity controllers and editable
profiles, but those observable features do not prove a particular internal
offset or sweep algorithm; see
[Affinity pressure sensitivity](https://affinity.help/designer2ipad/English.lproj/pages/CurvesShapes/pressure.html).

### Discrete stamping and paint deposition

A stamped brush places a nib impression at explicit positions along a trajectory.
Each stamp can have its own transform, opacity, color, and deposition amount.
This directly supports pressure-scaled and twist-rotated arbitrary nibs without
requiring an exact continuous envelope. Raster brush engines such as
[libmypaint](https://github.com/mypaint/libmypaint) demonstrate the breadth of
media that a dedicated brush engine can support, though Stroke Tools should keep
its first model much smaller and deterministic.

The canonical numeric result should preserve the stamp list or coverage data.
That is essential for a highlighter: translucent yellow stamps can accumulate
ink where they overlap, and velocity may drive spacing, spread, or deposition.
Flattening those stamps immediately into one opaque contour would erase the
phenomenon being modeled.

For vector export, a finalizer may union polygonal stamps. A robust clipping
engine such as [Clipper2](https://github.com/AngusJohnson/Clipper2) is a candidate
to benchmark, potentially through WASM, but dependency, numeric scale, winding,
and license implications require review. Live preview can retain stamps while a
worker produces a unioned final contour after input ends.

### Implicit fields and contour extraction

An implicit or signed-distance representation combines stamps or nib regions as
a scalar field and extracts an isocontour. It handles changing topology and
complex unions well and maps naturally to raster/GPU processing. It can also
provide the coverage field needed by translucent or spreading media.

The tradeoff is approximation: a finite grid, tile scheme, or analytic field
representation determines accuracy, and contour extraction introduces another
tolerance. Stroke Tools should treat the field and extracted contour as
separate derivations. This is promising for complex brushes and final vector
outlines, but it should not replace exact or adaptive geometry where those are
available.

### Diffusion color and textured ribbons

Diffusion curves assign colors on curve sides and solve or evaluate a smoothly
varying color field. They can create resolution-independent internal shading;
the XBSC paper uses this idea on stroke boundaries. A related GPU-oriented
reference is
[Diffusion Curve Textures for Resolution Independent Texture Mapping](https://www.microsoft.com/en-us/research/publication/diffusion-curve-textures-for-resolution-independent-texture-mapping/).

A textured ribbon instead maps source artwork or a raster texture through a
path-relative mesh. It is useful for art brushes, repeated decorations, and
paper-like textures, but it raises independent questions about stretch,
corners, seams, caps, and resolution. Both techniques belong after the first
geometric renderers because neither is required to validate capture, DBSC, or
profile contracts.

### Specialized curve families

Pythagorean-hodograph (PH) curves are worth a focused experiment because their
arc lengths are polynomial and their fixed-distance offsets admit rational
representations, as summarized in the literature on
[curves with rational offsets](https://doi.org/10.1016/j.cad.2015.07.006).
They may improve precise offset and machining-style geometry, but are not a
general replacement for a variable-width or variable-nib model. Euler spirals
and clothoids primarily control curvature progression; the shared research does
not establish that they solve variable-width offset or nib-sweep topology. Both
should remain specialized trajectory options rather than top-level stroke
types.

Interpolating between separately authored thin and bold outline masters is also
useful for font or shape morphing, but it requires compatible topology and point
correspondence. It is not a general stroke renderer and is outside the initial
scope.

## Common model requirements

The technique survey reinforces these requirements:

- Keep raw pressure, tilt, twist, velocity inputs, and derived mappings separate.
- Parameterize reusable profiles and brush placement by arc length, while
  retaining time for deposition and dynamics.
- Use tagged renderer-specific editable models rather than a single structure
  filled with optional fields.
- Give each renderer a capability description for supported nibs, dynamics,
  materials, caps, joins, topology policies, and output kinds.
- Treat preview and finalization as distinct, reproducible quality levels.
- Record sampling tolerances, seeds, solvers, processor versions, and numeric
  policies in derivation provenance.
- Preserve stamp, coverage, contour, and mesh outputs as distinct tagged results.
- Keep captured palette selection distinct from derived gradients, diffusion
  colors, and paint compositing.
- Report cusps, folds, self-intersections, disconnected regions, clipped miters,
  and approximation error through diagnostics.
- Allow adapters to choose SVG, Canvas, raster, or GPU output without putting DOM
  dependencies in the geometry modules.

## Accepted implementation order

1. Build shared numeric primitives, derivation provenance, diagnostics, and
   renderer capability contracts.
2. Port and characterize the predecessor DBSC implementation against fixtures,
   including known cusp and self-intersection cases.
3. Implement conventional symmetric and asymmetric arc-length width profiles
   with explicit joins, caps, and topology policy.
4. Add deterministic circular and elliptical nib sweeps with pressure and
   orientation mappings.
5. Add a stamp-list renderer and a highlighter material with explicit coverage
   accumulation; separate live preview from optional final union.
6. Specify XBSC directly from the papers, then implement its asymmetric radii,
   cap functions, and geometry before considering diffusion-color solving.
7. Evaluate vector union, implicit-field contouring, textured ribbons, and
   skeletal artwork deformation as independent extensions.

## Claims rejected or narrowed

- **“DBSC edits always produce valid geometry.”** Rejected. Published work
  documents DBSC cusps and self-intersections and proposes repair techniques.
- **“Perfect Freehand is a DBSC/envelope implementation.”** Unsupported. It is
  a sampled freehand-to-polygon algorithm and should be compared empirically.
- **“XBSC is the general arbitrary-nib solution.”** Narrowed. Published XBSC
  adds asymmetric side radii, colors, and cap functions; arbitrary moving nibs
  still need sweep or stamping models.
- **“Skeletal stroke simply means normal offsets.”** Narrowed. That is one
  centerline/profile construction, while the cited skeletal-stroke work covers
  deformation of arbitrary artwork through an anchored coordinate system.
- **“Illustrator or Affinity uses a particular internal algorithm because an
  artifact resembles it.”** Rejected as evidence. Official documentation
  establishes user-visible controls and brush families, not implementation.
- **“Convex hull finds the outer boundary of brush stamps.”** Rejected for
  general strokes because it fills legitimate concavities.
- **“Concave hull is a robust substitute for geometric union.”** Rejected as a
  correctness claim; it remains an aesthetic approximation experiment.
- **“Euler spirals make general variable offsets straightforward.”** Not
  established by the supplied research; defer pending a specific formulation.

## Resolved design questions

The initial design questions were resolved on July 26, 2026. The normative
answers are recorded in
[Initial Implementation Decisions](implementation-decisions.md). In summary:

- XBSC geometry, transitions, and caps precede diffusion color.
- Continuous nibs begin with circles, ellipses, and convex shapes; non-convex
  sweeps require a later specification, while output topology already supports
  multiple contours and holes.
- Each editable model retains its identity and conversions are derivations.
- Highlighters start with coverage-aware source-over compositing.
- Stamps use arc-length placement with optional signal-driven modulation.
- SVG keeps vector stamps when practical and has an explicit raster fallback.
- Preview, finalization, and export have distinct performance or tolerance
  targets.
- Optional isolated WebAssembly backends are permitted without making the base
  package depend on them.
- Mathematical DBSC behavior and named predecessor compatibility methods remain
  explicit; compatibility records the exact `dbsc-svg` source version and
  method rather than using a legacy-mode boolean.

## Additional possibilities to explore

- A two-stage renderer that emits fast stamps or coarse contours during capture
  and deterministically refines them after `pointerup`.
- A renderer capability-negotiation API so unsupported nib/material combinations
  fail clearly or select an explicitly requested approximation.
- Coverage tiles as a renderer-neutral bridge between raster highlighters, SDF
  contour extraction, and GPU adapters.
- Seeded stochastic brush texture with the seed stored in derivation provenance.
- PH-curve experiments for exact rational offsets and arc-length-sensitive
  tooling, without making PH curves a required input representation.
- Fit-quality metrics that compare DBSC, XBSC, profile, and stamped results
  against the same immutable recording and raster target.
