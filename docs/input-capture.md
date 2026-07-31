# Browser Input Capture

## Event strategy

Use Pointer Events as the common browser API.

1. Start a stroke on `pointerdown` and call `setPointerCapture`.
2. Prefer `pointerrawupdate` when its behavior has been verified; otherwise collect `pointermove`.
3. Expand `getCoalescedEvents()` when available.
4. Use `getPredictedEvents()` only for temporary preview rendering.
5. Finish on `pointerup`, `pointercancel`, or lost pointer capture.
6. Ingest synchronously and render on `requestAnimationFrame`.

The collector must prevent duplicate samples when a browser emits overlapping raw, coalesced, and dispatched streams.
The preview may consume predicted events, but the recording stores the preview
algorithm or preset, version, effective parameters, and quality mode. Predicted
samples never enter the canonical raw stroke.

Event timestamps, coalesced ordering, equal-time samples, deduplication, and
elapsed-time processor behavior follow the [Capture Timing Contract](timing.md).
In particular, canonical samples use the event's own `timeStamp` normalized to
recording start; dispatch-time `performance.now()` is not substituted for it.

## Coordinates

Capture `clientX` and `clientY`, then apply an explicit inverse transform into a fixed logical task space. Store the surface rectangle, transform, viewport dimensions, device-pixel ratio, visual viewport scale, and orientation needed to reproduce the mapping.

Do not use `offsetX` and `offsetY` as the durable coordinate model because event targets and nested elements can change their meaning.

## Sensor fields

Capture supported pressure, tangential pressure, tilt, altitude, azimuth, twist, contact geometry, button state, pointer type, and primary-pointer state. Property presence alone does not establish that a hardware sensor is meaningful; observed behavior and optional self-reporting provide separate evidence.

The browser generally cannot identify an exact Apple Pencil, Surface Pen, or Wacom model. Hardware make/model and driver details are optional, self-reported metadata. Session-scoped device identifiers are not stored as durable identities.

## Mouse pressure

Velocity-inferred pressure is a derived signal. The initial model should consider filtered speed, acceleration, elapsed time, stroke phase, and configurable start/end tapering. It must be deterministic and versioned so fixtures can compare later algorithms.

The Capture application resolves mouse samples through the implemented velocity
and inferred-pressure processors. Non-mouse hardware pressure remains raw and
preferred when present; a missing measurement falls back to the derived signal.
See [Capture Rendering Controls](capture-rendering.md).

## Surface behavior

Use `touch-action: none` only on the active drawing surface. Prevent unwanted selection and scrolling without disabling normal navigation elsewhere. The UI must make cancel, undo, clear, and submission boundaries unambiguous.

Capture tool settings are snapshotted on `pointerdown` and remain fixed until
`pointerup`, `pointercancel`, or lost pointer capture. UI changes during that
interval affect the next stroke.

The standalone application is always ready in its local sandbox. A future task
collection shows its disclosure without requiring an acknowledgement control.
The first `pointerdown` establishes recording time zero; there is no separate
Start Capture action.

## Milestone 4 implementation

`stroke-tools/input` exports `PointerCaptureSession` and
`attachPointerCapture`. The collector identity is `capture.pointer-events`
version `0.1.0`. It ingests synchronously and leaves animation-frame scheduling
to the caller. Each stroke is buffered until termination, stably ordered by the
event's own timestamp and arrival order, and only then assigned strictly
increasing sequence numbers.

Measurement identity includes timestamp, client coordinates, pointer identity,
all captured sensor values, buttons, pointer type, and primary state. Phase is
retained so an otherwise identical down or terminal event is not confused with
raw/move overlap. Chronologically sorted coalesced events replace their summary
event. Exact overlap between raw-update, pointer-move, and coalesced streams is
removed with a `capture.duplicate-sample` diagnostic. Out-of-order delivery is
retained, stably sorted without changing timestamps, and reported as
`capture.out-of-order-sample`.

`createStableSurfaceSnapshot` computes the affine client-to-logical matrix from
one client rectangle and fixed logical dimensions. The stored evidence includes
the rectangle, viewport dimensions, device-pixel ratio, visual-viewport scale,
and screen orientation when available. `snapshotBrowserSurface` is the browser
adapter. A recording session never silently replaces this snapshot after
capture begins.

The package also exports these deterministic processors:

| Processor | Version | Resolved options |
| --- | --- | --- |
| `signals.velocity.backward-difference` | `0.1.0` | backward finite difference, milliseconds input, logical-units/second output, smoothing window 3, equal-time policy `omit` |
| `pressure.velocity-inferred` | `0.1.0` | pressure range, missing-velocity value, reference speed and acceleration, speed exponent, acceleration influence, start/end taper durations, taper minimum |
| `export.recording.canonical-json` | `0.1.0` | canonical key ordering and one trailing newline |

Velocity values are omitted when elapsed time is zero; timestamps are never
rewritten. Inferred pressure is a separate result sourced from the velocity
result. It considers filtered speed, acceleration, elapsed position within the
stroke, and explicit start/end tapering without modifying hardware pressure.
Local export validates the recording before producing canonical JSON.
