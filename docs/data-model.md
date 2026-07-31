# Stroke Data Model

## Design rules

- Raw measurements are immutable.
- Missing and unsupported measurements remain distinguishable from numeric zero.
- Browser-supplied pressure and resolved drawing pressure are separate fields.
- Coordinates identify their coordinate space and transformation.
- Predicted samples never become canonical recorded input.
- Derived artifacts record processor identity, version, options, and source.
- Serialized functions are represented by named presets or sampled knots, never JavaScript source.
- Capture appearance, stroke geometry, tool shape, deposition behavior, and
  presentation output remain distinct concerns.

## Recording hierarchy

```text
Recording
  environment
  timing
  task
  dataUse
  surface
  strokes[]
    captureToolState
    rawSamples[]
  derivations[]
```

`captureToolState` is a snapshot taken at pointer down and frozen until the
stroke ends. It identifies the tool and preset; default or explicit color
selection; stable palette ID and concrete color when explicit; nominal size;
opacity; nib; blend mode; and every other setting that can affect the visible
mark. Changes made in the UI during an active stroke apply to the next stroke.

The recording also identifies the preview renderer or preset, its version,
effective parameters, and quality mode. This is provenance for the feedback the
participant saw, not a replacement for immutable Pointer Events input.

## Per-stroke capture color

A capture task may offer a small drawing palette so a participant can attach
meaningful color to individual strokes. Color selection is recording metadata,
not a Pointer Events sensor measurement, and belongs to the stroke rather than
to each raw sample.

The data model distinguishes the UI's ordinary drawing default from an explicit
color choice. A stroke made without choosing a color is recorded as having no
explicit color, even if the capture UI renders that stroke in a default such as
black. Explicitly choosing black is therefore different from leaving the stroke
uncolored. When a participant selects a palette color, store both its stable
palette identifier and its concrete color value (using a defined color space,
initially sRGB) so the choice remains interpretable if the UI theme or palette
changes later.

Color is selected at stroke start and remains fixed for that stroke. A drawing
may consequently contain strokes with different colors, such as a black house,
green ground, a yellow sun, and brown and green parts of a tree. Later editing,
recoloring, or renderer styling is a derivation and must not overwrite the
captured selection.

The captured choice is also distinct from a renderer's material model. A
renderer may interpret color together with opacity, blend mode, deposition, and
coverage, but those derived or configured values do not change what the
participant selected during capture.

## Raw sample sketch

```ts
interface RawPointerSample {
  sequence: number;
  time: number;
  phase: "down" | "move" | "up" | "cancel";
  source: "dispatched" | "coalesced";
  clientX: number;
  clientY: number;
  pressure?: number;
  tangentialPressure?: number;
  tiltX?: number;
  tiltY?: number;
  altitudeAngle?: number;
  azimuthAngle?: number;
  twist?: number;
  contactWidth?: number;
  contactHeight?: number;
  buttons: number;
  pointerType: string;
  isPrimary: boolean;
}
```

Public known-task recordings require both an exact `task` reference and
`dataUse` metadata naming the disclosure version and permitting training and
testing. They also record that personal information is prohibited and
playground data is excluded. Local playground recordings use the distinct
`local-playground` origin and omit both fields, preventing them from satisfying
the task-submission contract.

The recording-level `timing` object identifies whether sample times come from
the browser event clock, an imported source clock, or a synthetic generator. It
also fixes the unit and origin and may state a known clock resolution. See the
[Capture Timing Contract](timing.md).

Predicted events may populate an ephemeral preview-sample type, but they never
appear in `RawPointerSample` or the durable recording.

The implemented schema records event API support, pointer capture termination,
viewport information, device-pixel ratio, visual-viewport scale, screen
orientation, and task-space transforms. Operational validation limits remain an
untrusted-boundary responsibility before public deployment.

## Pressure model

Raw browser pressure is preserved exactly. A processor creates resolved pressure with provenance:

```ts
type PressureSource =
  | "hardware"
  | "browser-default"
  | "velocity-inferred"
  | "user-override"
  | "unknown";
```

Mouse input commonly reports a constant active pressure rather than a sensor measurement. Detection heuristics may classify that value but must never rewrite the raw field.

The baseline resolver is `pressure.hardware` version `0.1.0`. Its resolved
options contain `fallbackPressure` (default `0.5`) and
`normalizedProcessorId` (default `signals.pressure.normalize-mobisig`). Raw zero
is returned with `source: "hardware"` and `rawPressure: 0`; a missing raw
measurement has no `rawPressure` property and may use a normalized derivation or
explicit fallback. Exact MOBISIG source pressure remains unchanged and
separately inspectable.

Client-to-logical results use `normalize.client-to-logical` version `0.1.0`.
Every sample retains its source identity and logical coordinate-space ID, while
result provenance records the exact affine matrix and transform source.

## Derivations

```ts
interface Derivation<Result extends JsonValue = JsonValue> {
  id: string;
  sourceIds: string[];
  processorId: string;
  processorVersion: string;
  options: JsonObject;
  createdAt?: string;
  resultSchema: string;
  result: Result;
}
```

Examples include coordinate normalization, filtering, velocity calculation, pressure inference, RDP simplification, spline fitting, width-profile fitting, and outline generation.

The in-memory Milestone 4 velocity and inferred-pressure contracts use the same
`ProcessorProvenance` envelope as geometry. Optional velocity, speed, and
acceleration fields represent an unavailable calculation; they are never
serialized as invented zeroes. Materializing either signal into a recording is
a future explicit derivation workflow rather than an implicit capture side
effect.

`resultSchema` is the stable JSON Schema ID for the processor result. Document
validation checks known result schemas independently of the generic derivation
envelope. Callers may register processor-owned schemas. Strict workflows reject
unknown result schemas; archival workflows may explicitly preserve an unknown
result as opaque JSON without claiming to understand or validate it. A
processor ID and version therefore identify behavior, while `resultSchema`
identifies the shape of its durable output.

## Variable-stroke model dimensions

The common data contracts must support several independent dimensions without
assuming that every renderer produces a single filled outline:

- trajectory and parameterization, including time and arc length;
- sampled or fitted dynamics such as pressure, velocity, tilt, orientation, and
  other versioned signals;
- tool or nib shape, including disks, oriented ellipses, asymmetric shapes, and
  extensible custom nib descriptions;
- size, orientation, and other response mappings driven by the dynamic signals;
- deposition strategy, including continuous swept envelopes and discrete brush
  stamps with explicit spacing;
- material and compositing properties such as color, opacity, blend mode,
  coverage buildup, and ink-spread parameters; and
- renderer-specific model data for DBSC, XBSC, width profiles, or future
  techniques.

These dimensions may be combined where a renderer supports them, but the shared
schema must not claim that all combinations are meaningful. Unsupported
combinations should be rejected or reported through explicit capabilities and
diagnostics rather than silently approximated.

## Editable model identity and dimensions

DBSC, XBSC, centerline/profile, nib-sweep, and stamped-brush models are distinct
tagged types. Converting among them creates a versioned derivation and retains
the source model. Renderer-specific fields do not accumulate in one universal
object.

Public fields named `width` represent total diameter. Disk models name radius as
`radius`; asymmetric models use `leftExtent` and `rightExtent` measured from the
centerline. Serializable profile knots evaluate at normalized arc length `u` in
`[0, 1]` and carry an explicit editing attachment policy. Normalized arc length
is the default, with absolute-distance and segment-relative attachment available
when authored explicitly.

## Versioning

The serialized root has a schema identifier and semantic schema version. Readers
validate before use and migrate old documents through explicit, tested
transformations. Current-version readers reject unknown fields and all newer
schema versions. They do not round-trip future fields they cannot understand.

A migration from a known older version may explicitly retain an older field,
including by moving it into a schema-identified provenance result. That is
deliberate preservation of understood legacy data, not generic acceptance of
unknown fields. The implemented prerelease recording and lab-case format is
`0.2.0`; see [Recording and Lab-Case File Formats](file-formats.md).
