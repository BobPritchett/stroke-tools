# Recording and Lab-Case File Formats

## Status

The current prerelease format version is `0.2.0`. It is implemented by
`stroke-tools/data`, but it is not yet a stable public compatibility promise.
Changes before the first package release may replace this version; once files
are shared outside the repository, changes require explicit migrations.

Version `0.2.0` adds required recording timing provenance and required
schema identity for derivation results. A `0.1.0` migration must obtain those
values from capture/import context or a recognized processor; a generic
migration must reject a document when it cannot infer them safely.

Two self-identifying JSON document types are supported:

| Suffix | `kind` | Purpose |
| --- | --- | --- |
| `.stroke.json` | `stroke-recording` | Immutable captured input and its provenance |
| `.case.json` | `stroke-lab-case` | A self-contained recording plus reproducible processing, rendering, view, and expectation settings |

The current schema identifiers are:

- `https://stroke.tools/schemas/recording/0.2.0`
- `https://stroke.tools/schemas/lab-case/0.2.0`

Source document schemas live in `packages/stroke-tools/src/data/schemas.ts`, and
built-in derivation result schemas live in `derivation-schemas.ts`. The package
build emits standalone JSON Schemas at the exported paths
`stroke-tools/schemas/recording.schema.json` and
`stroke-tools/schemas/lab-case.schema.json`, plus the documented derivation
schema paths.

## Recording document

A recording contains these top-level fields:

| Field | Meaning |
| --- | --- |
| `schema`, `schemaVersion`, `kind` | Exact document identity and version |
| `id` | Stable non-identifying recording identifier |
| `application` | Capture application ID and version |
| `timing` | Sample clock, milliseconds unit, recording-relative origin, and optional known resolution |
| `task` | Optional exact task ID, revision, and content hash |
| `surface` | Logical dimensions and optional client-to-logical transform, viewport, pixel-ratio, visual-viewport-scale, and orientation evidence |
| `environment` | Observed Pointer Events capabilities and coarse environment classes |
| `preview` | Renderer or preset, version, quality, and options visible during capture |
| `provenance` | Synthetic, maintainer, public-capture, local-playground, legacy, or converted origin |
| `consent` | Optional versioned redistribution permission for human input |
| `dataUse` | Exact task disclosure version and training/testing permissions; required for public task capture |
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

Equal sample times are valid. Browser capture, imported clocks, coalesced-event
ordering, and zero-elapsed-time processing follow the
[Capture Timing Contract](timing.md).

Every derivation declares `resultSchema`. The package includes schemas for a
numeric source-channel table and a scalar series keyed by stroke ID. Recognized
results are validated for structure and relevant sample alignment. Callers can
register processor-owned result schemas; accepting an unknown result as opaque
JSON requires an explicit validation option.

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
three layers:

1. Draft 2020-12 JSON Schema validates structure, ranges, discriminators, and
   unknown fields.
2. Registered result schemas validate derivation payloads independently of the
   derivation envelope.
3. Semantic validation checks ordered samples, terminal phases, unique and
   referenced object IDs, result/sample alignment, and convex-polygon nib
   geometry.

Canonical serialization recursively sorts object keys, normalizes negative
zero, rejects non-finite numbers, sparse arrays, cycles, and non-JSON objects,
and ends text files with a newline. This is deterministic input for checksums;
floating-point renderer output still uses the tolerances defined by its test.

Migration is explicit. A migration declares one `fromVersion`, one `toVersion`,
and a pure conversion function. The migration runner clones JSON input, rejects
missing links, ambiguous branches, cycles, and incorrect output versions, then
validates the final current document.

## Compatibility policy

Schema versions use SemVer to communicate change scope, not as an automatic
reader acceptance range. Before `1.0.0`, a minor version may be breaking. After
`1.0.0`, major versions change compatibility, minor versions add compatible
capabilities, and patch versions correct the schema without changing document
meaning. Readers still accept only versions they explicitly implement.

| Document presented to a current reader | Required behavior |
| --- | --- |
| Current exact version | Validate and accept, or reject with validation issues |
| Known older version with one migration path | Migrate a clone, then validate the current result |
| Older version without a complete path | Reject without modifying the source |
| Any newer patch, minor, or major version | Reject as unsupported; do not partially parse or round-trip |

Current schemas reject unknown fields. A migration may preserve a known legacy
field explicitly, but an old reader never claims to preserve arbitrary future
data.

## Resource limits, numeric precision, and compression

The interchange format does not impose one universal maximum recording length;
offline research and public intake have different needs. Every untrusted-input
boundary must set and test operational limits for bytes, strokes, samples per
stroke, total samples, duration, string lengths, nesting, and derivation result
size before public deployment. Exceeding an operational limit rejects the input
without changing the format's semantic validity for a higher-limit reader.

Raw finite numbers are serialized without coordinate rounding so captured
evidence is not rewritten. Derived formats and renderers define tolerances and
optional quantization in their own provenance. Canonical bytes are the
uncompressed UTF-8 JSON produced by canonical serialization; checksums use those
bytes. Gzip or another storage encoding is transport metadata, not a second
canonical document form.

## Built-in examples and discovery

Small synthetic examples live under `examples/`. File suffixes are the index:
the validator recursively discovers `*.stroke.json` and `*.case.json`, so there
is no maintained manifest. The Vite lab uses `import.meta.glob` for the same
build-time discovery behavior.

Use:

```sh
pnpm examples:validate
```

Real consented recordings remain in `stroke-fixtures`. External conversion
scripts will write validated documents into a review staging area while
recording source description, checksum, license, converter version, options,
and warnings. Third-party source data is not committed merely because a
converter can read it.

## Lab signal inspection

The lab treats signal inspection as a read-only view of a recording. Raw pointer
pressure, normalized pressure derivations, and exact imported source pressure
remain separate selectable series. For MOBISIG, normalized pressure is the
default plotted series when raw Pointer Events pressure is absent; the exact
source pressure remains available through the import derivation and is never
replaced.

Velocity that is calculated only for inspection is represented in memory with a
processor ID, version, options, and source IDs. The current lab preview
processors are `lab.signals.segment-velocity` version `0.1.0` (backward finite
difference in logical coordinates) and `lab.signals.vector-magnitude` version
`0.1.0` (magnitude of preserved source velocity components). These previews do
not mutate the loaded document or appear in canonical export unless a future
explicit materialization workflow is defined.

## Baseline profile case execution

The tracked `case-profile-pressure-ramp` runs in memory through the public
`stroke-tools/input` and `stroke-tools/render/profile` entry points. Its stages
are `normalize.client-to-logical` `0.1.0`, `pressure.hardware` `0.1.0`,
`fit.sampled-profile` `0.1.0`, `render.profile` `0.1.0`, and
`adapter.svg.contours` `0.1.0`. The outputs are inspectable but are not written
into the embedded recording or canonical export.
