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

## Coordinates

Capture `clientX` and `clientY`, then apply an explicit inverse transform into a fixed logical task space. Store the surface rectangle, transform, viewport dimensions, device-pixel ratio, visual viewport scale, and orientation needed to reproduce the mapping.

Do not use `offsetX` and `offsetY` as the durable coordinate model because event targets and nested elements can change their meaning.

## Sensor fields

Capture supported pressure, tangential pressure, tilt, altitude, azimuth, twist, contact geometry, button state, pointer type, and primary-pointer state. Property presence alone does not establish that a hardware sensor is meaningful; observed behavior and optional self-reporting provide separate evidence.

The browser generally cannot identify an exact Apple Pencil, Surface Pen, or Wacom model. Hardware make/model and driver details are optional, self-reported metadata. Session-scoped device identifiers are not stored as durable identities.

## Mouse pressure

Velocity-inferred pressure is a derived signal. The initial model should consider filtered speed, acceleration, elapsed time, stroke phase, and configurable start/end tapering. It must be deterministic and versioned so fixtures can compare later algorithms.

## Surface behavior

Use `touch-action: none` only on the active drawing surface. Prevent unwanted selection and scrolling without disabling normal navigation elsewhere. The UI must make cancel, undo, clear, and submission boundaries unambiguous.

Capture tool settings are snapshotted on `pointerdown` and remain fixed until
`pointerup`, `pointercancel`, or lost pointer capture. UI changes during that
interval affect the next stroke.
