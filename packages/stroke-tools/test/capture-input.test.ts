import assert from "node:assert/strict";
import test from "node:test";

import { parseStrokeDocumentJson, serializeCanonicalJson, type CaptureToolState } from "../src/data/index.js";
import {
  PointerCaptureSession,
  attachPointerCapture,
  calculateVelocity,
  createStableSurfaceSnapshot,
  exportRecordingLocally,
  inferPressureFromVelocity,
  normalizeClientToLogical,
  type BrowserCaptureSessionOptions,
  type DispatchedPointerEvent,
  type PointerEventMeasurement,
} from "../src/input/index.js";

function measurement(
  timeStamp: number,
  clientX: number,
  clientY: number,
  overrides: Partial<PointerEventMeasurement> = {},
): PointerEventMeasurement {
  return {
    pointerId: 7,
    timeStamp,
    clientX,
    clientY,
    buttons: 1,
    pointerType: "pen",
    isPrimary: true,
    ...overrides,
  };
}

function dispatched(
  type: string,
  sample: PointerEventMeasurement,
  coalesced: readonly PointerEventMeasurement[] = [],
  predicted: readonly PointerEventMeasurement[] = [],
): DispatchedPointerEvent {
  return {
    ...sample,
    type,
    getCoalescedEvents: () => coalesced,
    getPredictedEvents: () => predicted,
  };
}

const initialTool: CaptureToolState = {
  toolId: "capture-pen",
  colorSelection: { kind: "default" },
  nominalWidth: 8,
  opacity: 1,
  blendMode: "source-over",
  nib: { kind: "round" },
};

function sessionOptions(toolState: () => CaptureToolState = () => initialTool): BrowserCaptureSessionOptions {
  return {
    recordingId: "capture-session-test",
    recordingStartTime: 1000,
    createdAt: "2026-07-26T12:00:00.000Z",
    application: { id: "stroke-tools-lab", version: "0.1.0" },
    surface: createStableSurfaceSnapshot({
      clientRect: { x: 10, y: 20, width: 200, height: 100 },
      logicalWidth: 400,
      logicalHeight: 400,
      devicePixelRatio: 2,
      viewportWidth: 1280,
      viewportHeight: 720,
      visualViewportScale: 1.25,
      orientationAngle: 90,
      orientationType: "landscape-primary",
    }),
    environment: {
      pointerEvents: true,
      coalescedEvents: true,
      predictedEvents: true,
      pointerRawUpdate: true,
    },
    preview: {
      rendererId: "lab.capture-preview",
      rendererVersion: "0.1.0",
      quality: "interactive",
      options: { nominalWidth: 8 },
    },
    provenance: { origin: "maintainer-created" },
    captureToolState: toolState,
    strokeId: (index) => `capture-stroke-${index}`,
  };
}

test("stable surface snapshots preserve the complete client-to-logical evidence", () => {
  const surface = sessionOptions().surface;
  assert.deepEqual(surface.clientToLogical, [2, 0, 0, 4, -20, -80]);
  assert.equal(surface.visualViewportScale, 1.25);
  assert.deepEqual(surface.orientation, { angle: 90, type: "landscape-primary" });
});

test("capture deduplicates overlapping streams, orders coalesced events, and retains raw zero", () => {
  let tool = initialTool;
  const session = new PointerCaptureSession(sessionOptions(() => tool));
  session.begin(dispatched("pointerdown", measurement(1010, 20, 30, { pressure: 0 })));
  tool = { ...tool, nominalWidth: 99 };
  const raw = measurement(1020, 25, 32, { pressure: 0.25 });
  session.rawUpdate(dispatched("pointerrawupdate", raw));
  session.move(dispatched("pointermove", measurement(1026, 31, 34), [
    measurement(1025, 30, 34),
    raw,
  ]));
  const predicted = measurement(1040, 50, 50, { pressure: 0.8 });
  assert.equal(session.predicted(dispatched("pointermove", raw, [], [predicted])).length, 1);
  session.up(dispatched("pointerup", measurement(1030, 35, 36, { buttons: 0 })));
  const result = session.finish();
  const stroke = result.recording.strokes[0]!;

  assert.deepEqual(stroke.samples.map(({ time }) => time), [10, 20, 25, 30]);
  assert.deepEqual(stroke.samples.map(({ sequence }) => sequence), [0, 1, 2, 3]);
  assert.deepEqual(stroke.samples.map(({ source }) => source), ["dispatched", "dispatched", "coalesced", "dispatched"]);
  assert.equal(stroke.samples[0]!.pressure, 0);
  assert.equal("pressure" in stroke.samples[2]!, false);
  assert.equal(stroke.captureToolState.nominalWidth, 8);
  assert.ok(result.diagnostics.some(({ code }) => code === "capture.duplicate-sample"));
  assert.equal(stroke.samples.some(({ clientX }) => clientX === 50), false, "predicted events must not enter raw strokes");
  assert.equal(Object.isFrozen(result.recording), true);
  assert.equal(Object.isFrozen(stroke.samples), true);
});

test("capture reports and stably resolves out-of-order event delivery", () => {
  const session = new PointerCaptureSession(sessionOptions());
  session.begin(dispatched("pointerdown", measurement(1010, 20, 20)));
  session.rawUpdate(dispatched("pointerrawupdate", measurement(1030, 40, 20)));
  session.move(dispatched("pointermove", measurement(1020, 30, 20)));
  session.up(dispatched("pointerup", measurement(1040, 50, 20, { buttons: 0 })));
  const result = session.finish();
  assert.deepEqual(result.recording.strokes[0]!.samples.map(({ time }) => time), [10, 20, 30, 40]);
  assert.ok(result.diagnostics.some(({ code }) => code === "capture.out-of-order-sample"));
});

test("lost pointer capture terminates without inventing a terminal measurement", () => {
  const session = new PointerCaptureSession(sessionOptions());
  session.begin(dispatched("pointerdown", measurement(1010, 20, 20)));
  session.move(dispatched("pointermove", measurement(1020, 30, 20)));
  session.lostPointerCapture(7);
  const stroke = session.finish().recording.strokes[0]!;
  assert.equal(stroke.endReason, "lost-pointer-capture");
  assert.equal(stroke.samples.at(-1)!.phase, "move");
});

test("the browser binding owns pointer-capture acquisition, release, and detachment", () => {
  const listeners = new Map<string, EventListener>();
  const captured: number[] = [];
  const released: number[] = [];
  const target = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      listeners.set(type, listener as EventListener);
    },
    removeEventListener(type: string) { listeners.delete(type); },
    setPointerCapture(pointerId: number) { captured.push(pointerId); },
    releasePointerCapture(pointerId: number) { released.push(pointerId); },
  };
  const session = new PointerCaptureSession(sessionOptions());
  const binding = attachPointerCapture(target, session);
  const emit = (type: string, event: DispatchedPointerEvent) => listeners.get(type)!({ ...event } as unknown as Event);
  emit("pointerdown", dispatched("pointerdown", measurement(1010, 20, 20)));
  emit("pointerup", dispatched("pointerup", measurement(1020, 25, 20, { buttons: 0 })));
  assert.deepEqual(captured, [7]);
  assert.deepEqual(released, [7]);
  assert.equal(session.finish().recording.strokes[0]!.endReason, "up");
  binding.detach();
  assert.equal(listeners.size, 0);
});

test("velocity obeys equal-time omission and pressure inference is deterministic and provenance-bearing", () => {
  const session = new PointerCaptureSession(sessionOptions());
  session.begin(dispatched("pointerdown", measurement(1010, 20, 20)));
  session.move(dispatched("pointermove", measurement(1010, 30, 20)));
  session.move(dispatched("pointermove", measurement(1020, 50, 20)));
  session.up(dispatched("pointerup", measurement(1040, 70, 20, { buttons: 0 })));
  const recording = session.finish().recording;
  const sourceBefore = serializeCanonicalJson(recording);
  const normalized = normalizeClientToLogical(recording);
  const velocity = calculateVelocity(normalized, { smoothingWindow: 1 });
  const samples = velocity.strokes[0]!.samples;
  assert.equal(samples[0]!.speed, undefined);
  assert.equal(samples[1]!.speed, undefined);
  assert.equal(samples[2]!.speed, 4000);
  assert.equal(velocity.provenance.processorId, "signals.velocity.backward-difference");
  assert.equal(velocity.provenance.options.zeroElapsedTimePolicy, "omit");

  const first = inferPressureFromVelocity(velocity);
  const second = inferPressureFromVelocity(velocity);
  assert.deepEqual(first, second);
  assert.equal(first.provenance.processorId, "pressure.velocity-inferred");
  assert.equal(first.strokes[0]!.samples[0]!.source, "velocity-inferred");
  assert.equal(serializeCanonicalJson(recording), sourceBefore);
});

test("local export validates and emits reproducible canonical recording JSON", () => {
  const session = new PointerCaptureSession(sessionOptions());
  session.begin(dispatched("pointerdown", measurement(1010, 20, 20)));
  session.up(dispatched("pointerup", measurement(1020, 20, 20, { buttons: 0 })));
  const recording = session.finish().recording;
  const exported = exportRecordingLocally(recording);
  assert.equal(exported.filename, "capture-session-test.stroke.json");
  assert.equal(exported.text, serializeCanonicalJson(recording));
  assert.equal(parseStrokeDocumentJson(exported.text).id, recording.id);
  assert.equal(exported.processorId, "export.recording.canonical-json");
});

test("begin cleans up active pointer state when the initial event timestamp precedes recording origin", () => {
  const session = new PointerCaptureSession(sessionOptions());
  assert.throws(() => session.begin(dispatched("pointerdown", measurement(900, 10, 10))), RangeError);
  assert.equal(session.hasActivePointer(7), false);
  session.begin(dispatched("pointerdown", measurement(1010, 20, 20)));
  session.up(dispatched("pointerup", measurement(1020, 25, 20, { buttons: 0 })));
  assert.equal(session.finish().recording.strokes.length, 1);
});
