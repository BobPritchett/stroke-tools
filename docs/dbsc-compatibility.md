# DBSC compatibility characterization

Stroke Tools ports the numerical behavior of
[`dbsc-svg`](https://github.com/BobPritchett/dbsc-svg) into a DOM-free TypeScript
renderer. Compatibility is named by exact source method and immutable source
revision; it is never selected through a `legacy` flag.

## Pinned sources and method IDs

| Stroke Tools method ID | Upstream source | Source method | Sampling behavior |
| --- | --- | --- | --- |
| `stroke-tools.dbsc.analytical-envelope.v1` | Stroke Tools `render.dbsc` 0.1.0 | mathematical analytical envelope | recursive error-bounded sampling |
| `dbsc-svg@v1.0.0.toSVGPath` | tag `v1.0.0`, commit `06b53f63e9372157577b3723f21f8932ca729de9` | `toSVGPath` | v1 adaptive curvature sampling and v1 endpoint derivatives |
| `dbsc-svg@c57368a.render.simple` | commit `c57368a98d430dfc2074959ee4f85bdea9715d1b` | `render({method: "simple"})` | HEAD curvature sampling and perpendicular normals |
| `dbsc-svg@c57368a.render.analytical` | commit `c57368a98d430dfc2074959ee4f85bdea9715d1b` | `render({method: "analytical"})` | HEAD curvature sampling and analytical envelope points |
| `dbsc-svg@c57368a.render.skinning` | commit `c57368a98d430dfc2074959ee4f85bdea9715d1b` | `render({method: "skinning"})` | dense admissible circles and external tangent lines |

The compatibility result records repository URL, source version, commit, and
source method in both `compatibility` and renderer provenance options. The
mathematical method has no predecessor compatibility record and is the default.

## Characterization fixture

The independently constructed fixture uses an open, degree-three disk
B-spline with control disks `(x, y, radius)`:

```text
(0, 0, 2), (30, 40, 5), (70, -20, 3), (100, 0, 8), (130, 30, 4)
```

Its open parameter domain is `[0, 2]`. Selected HEAD results, checked with an
absolute tolerance of `1e-12`, are:

| `u` | center | radius | center derivative | radius derivative |
| ---: | --- | ---: | --- | ---: |
| 0 | `(0, 0)` | 2 | `(90, 120)` | 9 |
| 0.25 | `(20.7421875, 18.28125)` | 3.58984375 | `(76.40625, 31.875)` | 4.078125 |
| 0.5 | `(38.4375, 18.75)` | 4.21875 | `(65.625, -22.5)` | 1.3125 |
| 1 | `(67.5, 0)` | 4.75 | `(52.5, -30)` | 2.25 |
| 2 | `(130, 30)` | 4 | `(90, 90)` | -12 |

At `u = 0`, the analytical envelope is
`left=(-1.669117403323876, 1.1018380524929068)` and
`right=(1.525117403323876, -1.293838052492907)`. With the source defaults, the
fixture produces 243 samples for HEAD simple and analytical methods and 125 for
HEAD skinning. The v1 fixture also verifies its normalized endpoint derivative
rule and its post-adaptive uniform normal parameterization.

The same disks in periodic mode have domain `[0, 5]`; the tests pin evaluations
at every integer parameter and verify that `u = 5` wraps exactly to `u = 0`.

## Numerical contract and deliberate adapter differences

The upstream API returns SVG path strings. Stroke Tools returns sampled disks,
unresolved numerical contours, holes, and structured diagnostics. Circular SVG
cap commands are represented as deterministic polygons using `capSegments`;
this is a presentation-neutral numerical representation, not byte-for-byte SVG
serialization. Compatibility method IDs preserve the corresponding source
evaluation, sampling, normal/envelope, admissibility, and tangent behavior.

The renderer does not silently repair cusps or intersections. It reports
parameter ranges and points while retaining the available numerical result.
The skinning compatibility method keeps the predecessor endpoint fallback when
all circles are inadmissible, but additionally emits
`solver.admissibility-failure`. Boolean cleanup remains a separate future
derivation.

## Processor contract and tolerances

`createDbscModel` records `model.dbsc.explicit` version `0.1.0`, degree, closed
state, mathematical-radius semantics, and source IDs. `renderDbsc` records
`render.dbsc` version `0.1.0`, the exact method ID, `tolerance`, `maxDepth`,
`baseSamples`, `maxSamples`, `capSegments`, `admissibilityMargin`, `fillRule`,
and source model ID.

The mathematical renderer defaults to a `0.25` logical-unit absolute adaptive
error tolerance, depth 12, at least 50 base samples, at most 4096 samples, 16
segments per half-cap, zero admissibility margin, and nonzero fill. Evaluation
fixtures use `1e-12`; intersection point fixtures use `1e-9`; adaptive tests
compare `2` and `0.02` logical-unit tolerances and require the fine result to
meet its requested tolerance without an approximation diagnostic.

The public DOM-free entry point is `stroke-tools/render/dbsc`. It exports the
model constructor, evaluator, renderer, contracts, processor constants, pinned
source identities, and exact method ID constants. It is the DBSC subpath
already reserved in the package architecture; no additional package subpath is
introduced.
