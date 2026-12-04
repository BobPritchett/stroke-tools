import { assertStrokeRecording } from "../data/validation.js";
import {
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  type CaptureToolState,
  type JsonObject,
  type JsonValue,
  type RawPointerPhase,
  type RawPointerSample,
  type RawPointerSource,
  type RawStroke,
  type StrokeEndReason,
  type StrokeRecording,
} from "../data/types.js";
import type {
  BrowserCaptureSessionOptions,
  CaptureDiagnostic,
  CaptureSessionResult,
  DispatchedPointerEvent,
  PointerCaptureBinding,
  PointerCaptureTarget,
  PointerEventMeasurement,
  PreviewPointerSample,
} from "./capture-types.js";

interface CandidateSample {
  readonly arrival: number;
  readonly time: number;
  phase: RawPointerPhase;
  readonly source: RawPointerSource;
  readonly event: PointerEventMeasurement;
}

interface ActiveStroke {
  readonly id: string;
  readonly index: number;
  readonly pointerId: number;
  readonly captureToolState: CaptureToolState;
  readonly samples: CandidateSample[];
  readonly identities: Set<string>;
  maximumTime: number;
}

export const POINTER_CAPTURE_PROCESSOR_ID = "capture.pointer-events" as const;
export const POINTER_CAPTURE_PROCESSOR_VERSION = "0.1.0" as const;

function cloneJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(cloneJson);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, cloneJson(child)]));
  }
  return value;
}

function cloneToolState(tool: CaptureToolState): CaptureToolState {
  return cloneJson(tool as unknown as JsonObject) as unknown as CaptureToolState;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function optionalFinite(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite when present`);
  return value;
}

function measurementIdentity(event: PointerEventMeasurement, phase: RawPointerPhase): string {
  return JSON.stringify([
    phase,
    event.pointerId,
    event.timeStamp,
    event.clientX,
    event.clientY,
    event.pressure ?? null,
    event.tangentialPressure ?? null,
    event.tiltX ?? null,
    event.tiltY ?? null,
    event.altitudeAngle ?? null,
    event.azimuthAngle ?? null,
    event.twist ?? null,
    event.width ?? null,
    event.height ?? null,
    event.buttons,
    event.pointerType,
    event.isPrimary,
  ]);
}

function rawSample(candidate: CandidateSample, sequence: number): RawPointerSample {
  const event = candidate.event;
  return {
    sequence,
    time: candidate.time,
    phase: candidate.phase,
    source: candidate.source,
    clientX: event.clientX,
    clientY: event.clientY,
    ...(event.pressure === undefined ? {} : { pressure: event.pressure }),
    ...(event.tangentialPressure === undefined ? {} : { tangentialPressure: event.tangentialPressure }),
    ...(event.tiltX === undefined ? {} : { tiltX: event.tiltX }),
    ...(event.tiltY === undefined ? {} : { tiltY: event.tiltY }),
    ...(event.altitudeAngle === undefined ? {} : { altitudeAngle: event.altitudeAngle }),
    ...(event.azimuthAngle === undefined ? {} : { azimuthAngle: event.azimuthAngle }),
    ...(event.twist === undefined ? {} : { twist: event.twist }),
    ...(event.width === undefined ? {} : { contactWidth: event.width }),
    ...(event.height === undefined ? {} : { contactHeight: event.height }),
    buttons: event.buttons,
    pointerType: event.pointerType,
    isPrimary: event.isPrimary,
  };
}

function eventCandidates(
  event: DispatchedPointerEvent,
  phase: RawPointerPhase,
): readonly { event: PointerEventMeasurement; phase: RawPointerPhase; source: RawPointerSource }[] {
  const coalesced = event.getCoalescedEvents?.() ?? [];
  if (coalesced.length === 0) return [{ event, phase, source: "dispatched" }];
  const ordered = coalesced
    .map((candidate, index) => ({ candidate, index }))
    .sort((left, right) => left.candidate.timeStamp - right.candidate.timeStamp || left.index - right.index);
  return ordered.map(({ candidate }, index) => ({
    event: candidate,
    phase: phase === "down" && index === 0
      ? "down"
      : (phase === "up" || phase === "cancel") && index === ordered.length - 1
        ? phase
        : "move",
    source: "coalesced",
  }));
}

/** Synchronous Pointer Event collector. Rendering and preview scheduling remain caller concerns. */
export class PointerCaptureSession {
  readonly diagnostics: CaptureDiagnostic[] = [];
  private readonly active = new Map<number, ActiveStroke>();
  private readonly completed: { readonly index: number; readonly stroke: RawStroke }[] = [];
  private readonly pointerTypes = new Set<string>();
  private arrival = 0;
  private finished = false;

  constructor(private readonly options: BrowserCaptureSessionOptions) {
    if (!Number.isFinite(options.recordingStartTime)) throw new RangeError("recordingStartTime must be finite");
    if (options.timingResolution !== undefined && (!Number.isFinite(options.timingResolution) || options.timingResolution <= 0)) {
      throw new RangeError("timingResolution must be finite and positive when present");
    }
  }

  hasActivePointer(pointerId: number): boolean {
    return this.active.has(pointerId);
  }

  begin(event: DispatchedPointerEvent): void {
    this.ensureOpen();
    if (this.active.has(event.pointerId)) {
      this.report("capture.pointer-already-active", "warning", "pointerdown ignored because this pointer already has an active stroke", event);
      return;
    }
    const index = this.completed.length + this.active.size;
    const stroke: ActiveStroke = {
      id: this.options.strokeId(index, event.pointerId),
      index,
      pointerId: event.pointerId,
      captureToolState: cloneToolState(this.options.captureToolState()),
      samples: [],
      identities: new Set(),
      maximumTime: -Infinity,
    };
    this.active.set(event.pointerId, stroke);
    try {
      this.ingest(stroke, event, "down");
    } catch (error) {
      this.active.delete(event.pointerId);
      throw error;
    }
  }

  rawUpdate(event: DispatchedPointerEvent): void {
    this.move(event);
  }

  move(event: DispatchedPointerEvent): void {
    this.ensureOpen();
    const stroke = this.active.get(event.pointerId);
    if (!stroke) return;
    this.ingest(stroke, event, "move");
  }

  up(event: DispatchedPointerEvent): void {
    this.end(event, "up");
  }

  cancel(event: DispatchedPointerEvent): void {
    this.end(event, "cancel");
  }

  lostPointerCapture(pointerId: number): void {
    this.ensureOpen();
    const stroke = this.active.get(pointerId);
    if (!stroke) return;
    this.finalizeStroke(stroke, "lost-pointer-capture");
  }

  predicted(event: DispatchedPointerEvent): readonly PreviewPointerSample[] {
    return (event.getPredictedEvents?.() ?? []).map((sample) => ({
      pointerId: sample.pointerId,
      time: sample.timeStamp - this.options.recordingStartTime,
      clientX: sample.clientX,
      clientY: sample.clientY,
      ...(sample.pressure === undefined ? {} : { pressure: sample.pressure }),
    }));
  }

  pointerCaptureFailed(event: DispatchedPointerEvent, cause: unknown): void {
    const detail = cause instanceof Error ? cause.message : String(cause);
    this.report("capture.pointer-capture-failed", "warning", `setPointerCapture failed: ${detail}`, event);
  }

  finish(): CaptureSessionResult {
    this.ensureOpen();
    if (this.active.size > 0) throw new Error("Cannot finish a capture session while pointers are active");
    if (this.completed.length === 0) throw new Error("Cannot finish an empty capture session");
    this.finished = true;
    const pointerTypes = [...new Set([...(this.options.environment.pointerTypes ?? []), ...this.pointerTypes])].sort();
    const recording: StrokeRecording = {
      schema: RECORDING_SCHEMA_ID,
      schemaVersion: RECORDING_SCHEMA_VERSION,
      kind: "stroke-recording",
      id: this.options.recordingId,
      ...(this.options.createdAt === undefined ? {} : { createdAt: this.options.createdAt }),
      application: { ...this.options.application },
      timing: {
        clock: "event-time-stamp",
        unit: "milliseconds",
        origin: "recording-start",
        ...(this.options.timingResolution === undefined ? {} : { resolution: this.options.timingResolution }),
      },
      ...(this.options.task === undefined ? {} : { task: { ...this.options.task } }),
      surface: cloneJson(this.options.surface as unknown as JsonObject) as unknown as StrokeRecording["surface"],
      environment: {
        ...this.options.environment,
        ...(pointerTypes.length === 0 ? {} : { pointerTypes }),
      },
      preview: {
        ...this.options.preview,
        options: cloneJson(this.options.preview.options) as JsonObject,
      },
      provenance: cloneJson(this.options.provenance as unknown as JsonObject) as unknown as StrokeRecording["provenance"],
      ...(this.options.consent === undefined ? {} : { consent: { ...this.options.consent } }),
      ...(this.options.dataUse === undefined ? {} : { dataUse: { ...this.options.dataUse } }),
      strokes: [...this.completed].sort((left, right) => left.index - right.index).map(({ stroke }) => stroke),
    };
    assertStrokeRecording(recording);
    return deepFreeze({ recording, diagnostics: [...this.diagnostics] });
  }

  private ensureOpen(): void {
    if (this.finished) throw new Error("Capture session has already finished");
  }

  private end(event: DispatchedPointerEvent, phase: "up" | "cancel"): void {
    this.ensureOpen();
    const stroke = this.active.get(event.pointerId);
    if (!stroke) {
      this.report("capture.pointer-not-active", "info", `${phase} ignored because the pointer is not active`, event);
      return;
    }
    this.ingest(stroke, event, phase);
    this.finalizeStroke(stroke, phase);
  }

  private ingest(stroke: ActiveStroke, event: DispatchedPointerEvent, phase: RawPointerPhase): void {
    for (const candidate of eventCandidates(event, phase)) {
      const time = candidate.event.timeStamp - this.options.recordingStartTime;
      optionalFinite(time, "event time");
      if (time < 0) {
        this.report("capture.negative-event-time", "error", "event timestamp precedes the recording origin", event);
        throw new RangeError("Pointer Event timestamp precedes the recording origin");
      }
      const identity = measurementIdentity(candidate.event, candidate.phase);
      if (stroke.identities.has(identity)) {
        this.report("capture.duplicate-sample", "info", "overlapping Pointer Event measurement was deduplicated", event);
        continue;
      }
      if (time < stroke.maximumTime) {
        this.report("capture.out-of-order-sample", "warning", "out-of-order Pointer Event measurement will be stably ordered at stroke finalization", event);
      }
      stroke.maximumTime = Math.max(stroke.maximumTime, time);
      stroke.identities.add(identity);
      stroke.samples.push({
        arrival: this.arrival,
        time,
        phase: candidate.phase,
        source: candidate.source,
        event: candidate.event,
      });
      this.arrival += 1;
      this.pointerTypes.add(candidate.event.pointerType);
    }
  }

  private finalizeStroke(stroke: ActiveStroke, endReason: StrokeEndReason): void {
    const ordered = [...stroke.samples].sort((left, right) => left.time - right.time || left.arrival - right.arrival);
    if (endReason === "up" || endReason === "cancel") {
      for (const candidate of ordered) {
        if (candidate.phase === "up" || candidate.phase === "cancel") candidate.phase = "move";
      }
      const terminal = ordered.at(-1);
      if (terminal) terminal.phase = endReason;
    }
    const first = ordered[0];
    if (first) first.phase = "down";
    this.completed.push({
      index: stroke.index,
      stroke: {
        id: stroke.id,
        pointerId: stroke.pointerId,
        captureToolState: stroke.captureToolState,
        endReason,
        samples: ordered.map(rawSample),
      },
    });
    this.active.delete(stroke.pointerId);
  }

  private report(
    code: CaptureDiagnostic["code"],
    severity: CaptureDiagnostic["severity"],
    message: string,
    event?: PointerEventMeasurement,
  ): void {
    this.diagnostics.push({
      code,
      severity,
      ...(event === undefined ? {} : { pointerId: event.pointerId, eventTime: event.timeStamp }),
      message,
    });
  }
}

export function attachPointerCapture(
  target: PointerCaptureTarget,
  session: PointerCaptureSession,
): PointerCaptureBinding {
  const handlers = new Map<string, EventListener>();
  const register = (type: string, handler: (event: DispatchedPointerEvent) => void) => {
    const listener: EventListener = (event) => handler(event as unknown as DispatchedPointerEvent);
    handlers.set(type, listener);
    target.addEventListener(type, listener);
  };
  register("pointerdown", (event) => {
    session.begin(event);
    try {
      target.setPointerCapture(event.pointerId);
    } catch (cause) {
      session.pointerCaptureFailed(event, cause);
    }
  });
  register("pointerrawupdate", (event) => session.rawUpdate(event));
  register("pointermove", (event) => session.move(event));
  register("pointerup", (event) => {
    session.up(event);
    try { target.releasePointerCapture(event.pointerId); } catch { /* capture may already be released */ }
  });
  register("pointercancel", (event) => {
    session.cancel(event);
    try { target.releasePointerCapture(event.pointerId); } catch { /* capture may already be released */ }
  });
  register("lostpointercapture", (event) => session.lostPointerCapture(event.pointerId));
  return {
    detach() {
      for (const [type, listener] of handlers) target.removeEventListener(type, listener);
      handlers.clear();
    },
  };
}
