export const RECORDING_SCHEMA_VERSION = "0.2.0" as const;
export const RECORDING_SCHEMA_ID =
  `https://stroke.tools/schemas/recording/${RECORDING_SCHEMA_VERSION}` as const;

export const LAB_CASE_SCHEMA_VERSION = "0.2.0" as const;
export const LAB_CASE_SCHEMA_ID =
  `https://stroke.tools/schemas/lab-case/${LAB_CASE_SCHEMA_VERSION}` as const;

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonPrimitive | JsonObject | readonly JsonValue[];

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

/** Identity carried by every in-memory or durable derived artifact. */
export interface ProcessorProvenance {
  readonly processorId: string;
  readonly processorVersion: string;
  /** Fully resolved options, including defaults that affect the result. */
  readonly options: JsonObject;
  readonly sourceIds: readonly string[];
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface SrgbaColor {
  readonly colorSpace: "srgb";
  /** Red, green, and blue components in the inclusive range [0, 1]. */
  readonly components: readonly [number, number, number];
  readonly alpha: number;
}

export type CaptureColorSelection =
  | { readonly kind: "default" }
  | {
      readonly kind: "explicit";
      readonly paletteId: string;
      readonly color: SrgbaColor;
    };

export type CaptureNib =
  | { readonly kind: "round" }
  | {
      readonly kind: "ellipse";
      /** Minor-axis length divided by major-axis length, in (0, 1]. */
      readonly aspectRatio: number;
      /** Clockwise angle in radians in task space. */
      readonly angle: number;
    }
  | {
      readonly kind: "convex-polygon";
      readonly points: readonly Point[];
      readonly origin: Point;
    }
  | { readonly kind: "preset"; readonly id: string };

export interface CaptureToolState {
  readonly toolId: string;
  readonly presetId?: string;
  readonly colorSelection: CaptureColorSelection;
  /** Total nominal stroke diameter in logical task units. */
  readonly nominalWidth: number;
  readonly opacity: number;
  readonly blendMode: string;
  readonly nib: CaptureNib;
  readonly settings?: JsonObject;
}

export type RawPointerPhase = "down" | "move" | "up" | "cancel";
export type RawPointerSource = "dispatched" | "coalesced";

export interface RawPointerSample {
  readonly sequence: number;
  /** Monotonic milliseconds relative to the start of the recording. */
  readonly time: number;
  readonly phase: RawPointerPhase;
  readonly source: RawPointerSource;
  readonly clientX: number;
  readonly clientY: number;
  readonly pressure?: number;
  readonly tangentialPressure?: number;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
  readonly twist?: number;
  readonly contactWidth?: number;
  readonly contactHeight?: number;
  readonly buttons: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
}

export type StrokeEndReason = "up" | "cancel" | "lost-pointer-capture";

export interface RawStroke {
  readonly id: string;
  readonly pointerId?: number;
  readonly captureToolState: CaptureToolState;
  readonly endReason: StrokeEndReason;
  readonly samples: readonly RawPointerSample[];
}

export interface CaptureApplication {
  readonly id: string;
  readonly version: string;
}

export interface RecordingTiming {
  readonly clock: "event-time-stamp" | "source-relative" | "synthetic";
  readonly unit: "milliseconds";
  readonly origin: "recording-start";
  /** Known clock quantum in milliseconds. Omitted when the source cannot report it. */
  readonly resolution?: number;
}

export interface RecordingTaskReference {
  readonly id: string;
  readonly revision: number;
  readonly contentHash?: string;
}

export interface RecordingSurface {
  readonly logicalWidth: number;
  readonly logicalHeight: number;
  readonly clientRect?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  /** DOMMatrix-style [a, b, c, d, e, f] mapping client to logical space. */
  readonly clientToLogical?: readonly [number, number, number, number, number, number];
  readonly devicePixelRatio?: number;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
  readonly visualViewportScale?: number;
  readonly orientation?: {
    /** Screen orientation angle in clockwise degrees when exposed by the browser. */
    readonly angle: number;
    readonly type?: string;
  };
}

export interface ObservedEnvironment {
  readonly pointerEvents: boolean;
  readonly coalescedEvents: boolean;
  readonly predictedEvents: boolean;
  readonly pointerRawUpdate: boolean;
  readonly pointerTypes?: readonly string[];
  readonly platformClass?: string;
  readonly browserClass?: string;
}

export interface PreviewProvenance {
  readonly rendererId: string;
  readonly rendererVersion: string;
  readonly presetId?: string;
  readonly quality: string;
  readonly options: JsonObject;
}

export type RecordingOrigin =
  | "public-capture"
  | "local-playground"
  | "maintainer-created"
  | "imported-legacy"
  | "synthetic"
  | "converted-third-party";

export interface RecordingProvenance {
  readonly origin: RecordingOrigin;
  readonly generator?: {
    readonly id: string;
    readonly version: string;
  };
  readonly source?: {
    readonly description: string;
    readonly checksum?: string;
    readonly license?: string;
  };
}

export interface RecordingConsent {
  readonly consentVersion: string;
  readonly redistributionAllowed: boolean;
}

/** Exact disclosure and permitted uses for task-based public capture. */
export interface RecordingDataUse {
  readonly collectionMode: "task";
  readonly disclosureVersion: string;
  readonly trainingAllowed: boolean;
  readonly testingAllowed: boolean;
  readonly personalInformation: "prohibited";
  readonly playgroundExcluded: true;
}

export interface Derivation<TResult extends JsonValue = JsonValue> {
  readonly id: string;
  readonly sourceIds: readonly string[];
  readonly processorId: string;
  readonly processorVersion: string;
  readonly options: JsonObject;
  readonly createdAt?: string;
  /** JSON Schema ID used to validate result independently of the processor envelope. */
  readonly resultSchema: string;
  readonly result: TResult;
}

export interface StrokeRecording {
  readonly schema: typeof RECORDING_SCHEMA_ID;
  readonly schemaVersion: typeof RECORDING_SCHEMA_VERSION;
  readonly kind: "stroke-recording";
  readonly id: string;
  readonly createdAt?: string;
  readonly application: CaptureApplication;
  readonly timing: RecordingTiming;
  readonly task?: RecordingTaskReference;
  readonly surface: RecordingSurface;
  readonly environment: ObservedEnvironment;
  readonly preview: PreviewProvenance;
  readonly provenance: RecordingProvenance;
  readonly consent?: RecordingConsent;
  readonly dataUse?: RecordingDataUse;
  readonly strokes: readonly RawStroke[];
  readonly derivations?: readonly Derivation[];
}

export interface ProcessorConfiguration {
  readonly id: string;
  readonly version: string;
  readonly enabled: boolean;
  readonly options: JsonObject;
}

export interface ModelConfiguration {
  readonly kind: string;
  readonly fitterId?: string;
  readonly fitterVersion?: string;
  readonly options: JsonObject;
}

export interface RendererConfiguration {
  readonly id: string;
  readonly version: string;
  readonly options: JsonObject;
}

export interface LabViewConfiguration {
  readonly overlays: readonly string[];
  readonly quality: string;
  readonly compareWith?: {
    readonly pipeline: "a" | "b";
    readonly mode: "overlay" | "split";
  };
}

export interface LabExpectation {
  readonly id: string;
  readonly kind: "diagnostic" | "numeric" | "topology";
  readonly value: JsonValue;
  readonly absoluteTolerance?: number;
  readonly relativeTolerance?: number;
}

export interface LabCase {
  readonly schema: typeof LAB_CASE_SCHEMA_ID;
  readonly schemaVersion: typeof LAB_CASE_SCHEMA_VERSION;
  readonly kind: "stroke-lab-case";
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly tags: readonly string[];
  /** Lab case files are self-contained so clipboard and download round trips work. */
  readonly recording: StrokeRecording;
  readonly pipeline: {
    readonly processors: readonly ProcessorConfiguration[];
    readonly model: ModelConfiguration;
    readonly renderer: RendererConfiguration;
  };
  readonly view?: LabViewConfiguration;
  readonly expectations?: readonly LabExpectation[];
}

export type StrokeDocument = StrokeRecording | LabCase;
