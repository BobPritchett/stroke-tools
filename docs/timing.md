# Capture Timing Contract

## Stored clock

Browser capture stores `RawPointerSample.time` in milliseconds relative to the
start of the recording. The capture session records a `RecordingTiming` object
whose clock is `event-time-stamp`, unit is `milliseconds`, and origin is
`recording-start`.

At recording start, the collector snapshots `performance.now()` as its origin.
For every canonical Pointer Event sample it stores
`event.timeStamp - recordingOrigin`. `Event.timeStamp` and `performance.now()`
share the global object's monotonic high-resolution time origin. The collector
must not substitute dispatch-time `performance.now()` for the event's own
timestamp.

Browser timestamp resolution may be coarsened or jittered. Record a positive
`resolution` only when the clock quantum is known from the capture environment;
otherwise omit it. Do not infer false precision from decimal digits.

## Coalesced and dispatched ordering

For a dispatched event with a non-empty `getCoalescedEvents()` result, ingest
the chronologically ordered coalesced list and do not also ingest the summary
event as another measurement. When no coalesced list is available, ingest the
dispatched event. The collector deduplicates overlap between `pointerrawupdate`
and `pointermove` streams before assigning sequence numbers.

`sequence` records canonical ingestion order and strictly increases within a
stroke. `time` must not decrease, but equal timestamps are valid because clock
coarsening can place distinct samples in the same time bucket. Stream switching
or browser behavior that would make time decrease is reported and resolved by
deduplication or stable timestamp ordering; raw timestamps are never adjusted
with invented epsilon values.

## Velocity and elapsed-time processors

A velocity processor must state its coordinate space, finite-difference or
filter method, time unit, smoothing window, and zero-elapsed-time policy.
Processors may group equal-time samples or omit the affected velocity value.
They must not divide by zero, replace a zero delta with an arbitrary minimum, or
rewrite the recorded timestamp. Acceleration and pressure inference inherit and
record the same timing assumptions.

The implemented `signals.velocity.backward-difference` `0.1.0` processor uses
the `omit` policy. Its first sample and any sample whose backward elapsed time
is zero have no velocity value. A configurable sample-count window averages
available finite-difference vectors; acceleration is a backward difference of
successive available filtered speeds. Output uses logical units per second even
though stored input time remains milliseconds.

## Imported and synthetic recordings

Importers normalize source timestamps to recording-relative milliseconds and
set the clock to `source-relative`. Exact source timestamps and their unit stay
in a schema-identified derivation when they are retained. Synthetic fixtures
use the `synthetic` clock. An importer or generator documents any rounding,
resampling, or inferred event ordering in its processor options.
