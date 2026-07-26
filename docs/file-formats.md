# Recording and Lab-Case File Formats

## Status

The initial prerelease format version is `0.1.0`. It is implemented by
`stroke-tools/data`, but it is not yet a stable public compatibility promise.
Changes before the first package release may replace this version; once files
are shared outside the repository, changes require explicit migrations.

Two self-identifying JSON document types are supported:

| Suffix | `kind` | Purpose |
| --- | --- | --- |
| `.stroke.json` | `stroke-recording` | Immutable captured input and its provenance |
| `.case.json` | `stroke-lab-case` | A self-contained recording plus reproducible processing, rendering, view, and expectation settings |

The current schema identifiers are:

- `https://stroke.tools/schemas/recording/0.1.0`
- `https://stroke.tools/schemas/lab-case/0.1.0`

Source schema objects live in `packages/stroke-tools/src/data/schemas.ts`. The
package build emits standalone JSON Schemas at the exported paths
`stroke-tools/schemas/recording.schema.json` and
`stroke-tools/schemas/lab-case.schema.json`.

## Recording document

A recording contains these top-level fields:

| Field | Meaning |
| --- | --- |
| `schema`, `schemaVersion`, `kind` | Exact document identity and version |
| `id` | Stable non-identifying recording identifier |
| `application` | Capture application ID and version |
| `task` | Optional exact task ID, revision, and content hash |
| `surface` | Logical dimensions and optional client-to-logical transform evidence |
| `environment` | Observed Pointer Events capabilities and coarse environment classes |
| `preview` | Renderer or preset, version, quality, and options visible during capture |
| `provenance` | Synthetic, maintainer, public-capture, legacy, or converted origin |
| `consent` | Optional versioned redistribution permission for human input |
| `strokes` | One or more immutable raw strokes |
| `derivations` | Optional versioned products that never replace raw input |

Every raw stroke has one `captureToolState`, an end reason, and an ordered list
of raw samples. The tool state is the pointer-down snapshot and therefore cannot
change within the stroke. It includes the tool and preset, nominal total width,
opacity, blend mode, nib, color selection, and optional tool-specific JSON
settings.

Color uses a tagged choice. `{ "kind": "default" }` records that the participant
did not explicitly choose a color. An explicit choice includes a stable palette
ID and normalized sRGB components. Explicit black remains distinct from the UI
default even when both look black.

Raw samples contain client coordinates and monotonic time relative to the
recording. Their sequence numbers must strictly increase within a stroke and
their times must not decrease. The first sample is `down`; an `up` or `cancel`
sample is terminal. Dispatched and coalesced samples are canonical, while
predicted samples are never accepted into the recording.

The initial nib vocabulary includes round, parameterized ellipse, convex
polygon, and named preset capture shapes. Convex polygon vertices are
semantically checked for distinct points, nonzero area, and consistent convex
winding. A later renderer specification may add curved convex-contour segments
without changing the immutable raw pointer model.

## Lab-case document

A lab case embeds a complete recording so clipboard and downloaded files do not
depend on a second file. It adds:

- an ordered, versioned processor configuration;
- a tagged editable-model and fitter configuration;
- renderer identity, version, and options;
- optional enabled visualization overlays and quality mode; and
- optional numerical, topology, or diagnostic expectations with tolerances.

The recording remains the source of truth. Loading a case applies its pipeline
without writing results back into the embedded raw strokes.

## Validation and serialization

`stroke-tools/data` exports schemas, TypeScript types, validators, assertion
helpers, parsers, canonical serialization, and migration hooks. Validation has
two layers:

1. Draft 2020-12 JSON Schema validates structure, ranges, discriminators, and
   unknown fields.
2. Semantic validation checks ordered samples, terminal phases, unique object
   IDs, and convex-polygon nib geometry.

Canonical serialization recursively sorts object keys, normalizes negative
zero, rejects non-finite numbers, sparse arrays, cycles, and non-JSON objects,
and ends text files with a newline. This is deterministic input for checksums;
floating-point renderer output still uses the tolerances defined by its test.

Migration is explicit. A migration declares one `fromVersion`, one `toVersion`,
and a pure conversion function. The migration runner clones JSON input, rejects
missing links, ambiguous branches, cycles, and incorrect output versions, then
validates the final current document.

## Built-in examples and discovery

Small synthetic examples live under `examples/`. File suffixes are the index:
the validator recursively discovers `*.stroke.json` and `*.case.json`, so there
is no maintained manifest. The future Vite lab will use `import.meta.glob` for
the same build-time discovery behavior.

Use:

```sh
pnpm examples:validate
```

Real consented recordings remain in `stroke-fixtures`. External conversion
scripts will write validated documents into a review staging area while
recording source description, checksum, license, converter version, options,
and warnings. Third-party source data is not committed merely because a
converter can read it.
