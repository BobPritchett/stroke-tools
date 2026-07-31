import type {
  CaptureApplication,
  CaptureToolState,
  ObservedEnvironment,
  PreviewProvenance,
  RawPointerPhase,
  RecordingConsent,
  RecordingDataUse,
  RecordingProvenance,
  RecordingSurface,
  RecordingTaskReference,
  StrokeRecording,
} from "../data/types.js";

export interface PointerEventMeasurement {
  readonly pointerId: number;
  readonly timeStamp: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly pressure?: number;
  readonly tangentialPressure?: number;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
  readonly twist?: number;
  readonly width?: number;
  readonly height?: number;
  readonly buttons: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
}

export interface DispatchedPointerEvent extends PointerEventMeasurement {
  readonly type: string;
  getCoalescedEvents?(): readonly PointerEventMeasurement[];
  getPredictedEvents?(): readonly PointerEventMeasurement[];
}

export interface PreviewPointerSample {
  readonly pointerId: number;
  readonly time: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly pressure?: number;
}

export type CaptureDiagnosticCode =
  | "capture.duplicate-sample"
  | "capture.out-of-order-sample"
  | "capture.negative-event-time"
  | "capture.pointer-already-active"
  | "capture.pointer-not-active"
  | "capture.pointer-capture-failed";

export interface CaptureDiagnostic {
  readonly code: CaptureDiagnosticCode;
  readonly severity: "info" | "warning" | "error";
  readonly pointerId?: number;
  readonly eventTime?: number;
  readonly message: string;
}

export interface BrowserCaptureSessionOptions {
  readonly recordingId: string;
  readonly recordingStartTime: number;
  readonly createdAt?: string;
  readonly application: CaptureApplication;
  readonly task?: RecordingTaskReference;
  /** Stable surface snapshot retained for the whole recording. */
  readonly surface: RecordingSurface;
  readonly environment: ObservedEnvironment;
  readonly preview: PreviewProvenance;
  readonly provenance: RecordingProvenance;
  readonly consent?: RecordingConsent;
  readonly dataUse?: RecordingDataUse;
  readonly timingResolution?: number;
  readonly captureToolState: () => CaptureToolState;
  readonly strokeId: (strokeIndex: number, pointerId: number) => string;
}

export interface CaptureSessionResult {
  readonly recording: StrokeRecording;
  readonly diagnostics: readonly CaptureDiagnostic[];
}

export interface SurfaceSnapshotMetrics {
  readonly clientRect: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly devicePixelRatio?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly visualViewportScale?: number;
  readonly orientationAngle?: number;
  readonly orientationType?: string;
}

export interface PointerCaptureTarget {
  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
  setPointerCapture(pointerId: number): void;
  releasePointerCapture(pointerId: number): void;
}

export interface PointerCaptureBinding {
  detach(): void;
}

export interface CaptureEventInput {
  readonly event: DispatchedPointerEvent;
  readonly phase: RawPointerPhase;
}
