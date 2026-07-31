import type {
  JsonObject,
  Point,
  ProcessorProvenance,
  RawPointerPhase,
  RawPointerSource,
} from "../data/types.js";

export interface CoordinateSpaceIdentity {
  readonly id: string;
  readonly kind: "client" | "logical";
  readonly unit: "css-pixel" | "logical-unit";
  readonly width?: number;
  readonly height?: number;
}

export interface CoordinateTransformIdentity {
  readonly kind: "affine-2d";
  /** DOMMatrix-compatible [a, b, c, d, e, f]. */
  readonly matrix: readonly [number, number, number, number, number, number];
  readonly sourceCoordinateSpaceId: string;
  readonly targetCoordinateSpaceId: string;
}

export interface NormalizedSample {
  readonly sourceId: string;
  readonly sourceStrokeId: string;
  readonly sequence: number;
  readonly time: number;
  readonly phase: RawPointerPhase;
  readonly source: RawPointerSource;
  readonly point: Point;
  readonly coordinateSpaceId: string;
}

export interface NormalizedStroke {
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly samples: readonly NormalizedSample[];
}

export interface NormalizedRecording {
  readonly kind: "normalized-recording";
  readonly id: string;
  readonly coordinateSpace: CoordinateSpaceIdentity;
  readonly transform: CoordinateTransformIdentity;
  readonly strokes: readonly NormalizedStroke[];
  readonly provenance: ProcessorProvenance;
}

export type ResolvedPressureSource =
  | "hardware"
  | "normalized-derivation"
  | "browser-default"
  | "velocity-inferred"
  | "user-override"
  | "unknown";

export interface ResolvedPressureSample {
  readonly sourceSampleId: string;
  readonly sourceStrokeId: string;
  readonly sequence: number;
  readonly value: number;
  readonly source: ResolvedPressureSource;
  /** Present only when the raw sample actually contained pressure, including zero. */
  readonly rawPressure?: number;
  readonly sourceDerivationId?: string;
}

export interface ResolvedPressureStroke {
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly samples: readonly ResolvedPressureSample[];
}

export interface ResolvedPressureResult {
  readonly kind: "resolved-pressure";
  readonly id: string;
  readonly strokes: readonly ResolvedPressureStroke[];
  readonly provenance: ProcessorProvenance;
}

export interface NormalizeClientToLogicalOptions extends JsonObject {
  readonly missingTransform: "identity";
}

export interface ResolvePressureOptions extends JsonObject {
  readonly fallbackPressure: number;
  readonly normalizedProcessorId: string;
}

export interface VelocitySample {
  readonly sourceSampleId: string;
  readonly sourceStrokeId: string;
  readonly sequence: number;
  readonly time: number;
  /** Omitted when the timing contract does not permit a finite difference. */
  readonly velocity?: Point;
  readonly speed?: number;
  readonly acceleration?: number;
}

export interface VelocityStroke {
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly samples: readonly VelocitySample[];
}

export interface VelocityResult {
  readonly kind: "velocity-signal";
  readonly id: string;
  readonly coordinateSpaceId: string;
  readonly strokes: readonly VelocityStroke[];
  readonly provenance: ProcessorProvenance;
}

export interface VelocityOptions extends JsonObject {
  readonly method: "backward-finite-difference";
  readonly timeUnit: "milliseconds";
  readonly outputUnit: "logical-units-per-second";
  readonly smoothingWindow: number;
  readonly zeroElapsedTimePolicy: "omit";
}

export interface InferredPressureSample {
  readonly sourceSampleId: string;
  readonly sourceStrokeId: string;
  readonly sequence: number;
  readonly value: number;
  readonly source: "velocity-inferred";
  readonly speed?: number;
  readonly acceleration?: number;
  readonly phaseFactor: number;
}

export interface InferredPressureStroke {
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly samples: readonly InferredPressureSample[];
}

export interface InferredPressureResult {
  readonly kind: "inferred-pressure";
  readonly id: string;
  readonly strokes: readonly InferredPressureStroke[];
  readonly provenance: ProcessorProvenance;
}

export interface InferPressureOptions extends JsonObject {
  readonly minimumPressure: number;
  readonly maximumPressure: number;
  readonly missingVelocityPressure: number;
  readonly referenceSpeed: number;
  readonly speedExponent: number;
  readonly referenceAcceleration: number;
  readonly accelerationInfluence: number;
  readonly startTaperDuration: number;
  readonly endTaperDuration: number;
  readonly taperMinimum: number;
}
