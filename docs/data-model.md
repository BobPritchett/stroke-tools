# Stroke Data Model

## Design rules

- Raw measurements are immutable.
- Missing and unsupported measurements remain distinguishable from numeric zero.
- Browser-supplied pressure and resolved drawing pressure are separate fields.
- Coordinates identify their coordinate space and transformation.
- Predicted samples never become canonical recorded input.
- Derived artifacts record processor identity, version, options, and source.
- Serialized functions are represented by named presets or sampled knots, never JavaScript source.

## Recording hierarchy

```text
Recording
  environment
  task
  surface
  strokes[]
    rawSamples[]
  derivations[]
```

## Raw sample sketch

```ts
interface RawPointerSample {
  sequence: number;
  time: number;
  phase: "down" | "move" | "up" | "cancel";
  source: "dispatched" | "coalesced" | "predicted";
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

The implemented schema will also record event API support, pointer capture termination, viewport information, device-pixel ratio, task-space transforms, and validation limits.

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

## Derivations

```ts
interface Derivation {
  id: string;
  sourceId: string;
  processor: string;
  processorVersion: string;
  options: unknown;
  createdAt: string;
  result: unknown;
}
```

Examples include coordinate normalization, filtering, velocity calculation, pressure inference, RDP simplification, spline fitting, width-profile fitting, and outline generation.

## Versioning

The serialized root has a schema identifier and semantic schema version. Readers validate before use and migrate old documents through explicit, tested transformations. Unknown fields are retained when practical so a round trip does not silently discard future data.
