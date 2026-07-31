import type {
  CaptureNib,
  JsonObject,
  Point,
  ProcessorProvenance,
  SrgbaColor,
} from "../../data/types.js";
import type { ResolvedPressureSource } from "../../input/types.js";
import type { RenderDiagnostic } from "../types.js";

export type BrushDiagnosticCode =
  | "brush.unsupported-nib-preset"
  | "brush.stamp-limit"
  | "brush.empty-trajectory";

export interface StampedTrajectoryPoint {
  readonly sourceSampleId: string;
  readonly sequence: number;
  readonly time: number;
  readonly point: Point;
  readonly distance: number;
  readonly u: number;
  /** Omitted when the source sample did not contain pressure. */
  readonly pressure?: number;
  readonly pressureSource?: ResolvedPressureSource;
  /** Omitted when velocity could not be derived from valid timing. */
  readonly speed?: number;
}

export interface BrushMaterial {
  readonly color: SrgbaColor;
  readonly opacity: number;
  readonly blendMode: "source-over";
  readonly deposition: number;
}

export interface StampedBrushModel {
  readonly kind: "stamped-brush-model";
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly coordinateSpaceId: string;
  readonly trajectory: readonly StampedTrajectoryPoint[];
  readonly nominalWidth: number;
  readonly nib: CaptureNib;
  readonly material: BrushMaterial;
  readonly provenance: ProcessorProvenance;
}

export interface StampedBrushModelOptions extends JsonObject {
  readonly defaultColor: string;
  readonly defaultDeposition: number;
}

export interface StampedBrushRendererOptions extends JsonObject {
  /** Center-to-center distance in logical units. */
  readonly spacing: number;
  readonly spacingBasis: "arc-length";
  readonly orientation: "nib" | "trajectory";
  readonly composite: "source-over";
  readonly seed: number;
  readonly positionJitter: number;
  readonly rotationJitter: number;
  readonly sizeJitter: number;
  readonly pressureSizeInfluence: number;
  readonly velocitySpacingInfluence: number;
  readonly velocitySpreadInfluence: number;
  readonly velocityDepositionInfluence: number;
  readonly referenceSpeed: number;
  readonly coverageCellSize: number;
  readonly maxStamps: number;
}

export type BrushStampShape =
  | {
      readonly kind: "ellipse";
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly kind: "convex-polygon";
      /** Points centered around the resolved stamp origin, before scale and rotation. */
      readonly points: readonly Point[];
      readonly scale: number;
    };

export interface BrushStamp {
  readonly id: string;
  readonly sourceStrokeId: string;
  readonly sourceSampleIds: readonly string[];
  readonly index: number;
  readonly arcLength: number;
  readonly u: number;
  readonly center: Point;
  readonly rotation: number;
  readonly shape: BrushStampShape;
  readonly color: SrgbaColor;
  readonly opacity: number;
  readonly deposition: number;
  readonly blendMode: "source-over";
  readonly pressure?: number;
  readonly speed?: number;
}

export interface BrushCoverageGrid {
  readonly kind: "brush-coverage-grid";
  readonly id: string;
  readonly origin: Point;
  readonly cellSize: number;
  readonly width: number;
  readonly height: number;
  /** Row-major number of stamp interiors covering each cell center. */
  readonly layers: readonly number[];
  /** Row-major accumulated source-over alpha in [0, 1]. */
  readonly alpha: readonly number[];
  readonly maximumLayers: number;
  readonly provenance: ProcessorProvenance;
}

export interface StampedBrushStrokeResult {
  readonly kind: "numerical-brush-stamps";
  readonly id: string;
  readonly model: StampedBrushModel;
  readonly stamps: readonly BrushStamp[];
  readonly coverage: BrushCoverageGrid;
  readonly diagnostics: readonly RenderDiagnostic<BrushDiagnosticCode>[];
  readonly provenance: ProcessorProvenance;
}

export interface SvgBrushAdapterOptions extends JsonObject {
  readonly width: number;
  readonly height: number;
  readonly precision: number;
}

export interface SvgBrushAdapterResult {
  readonly kind: "svg-brush-presentation";
  readonly id: string;
  readonly svg: string;
  readonly elements: readonly string[];
  readonly provenance: ProcessorProvenance;
}

export type CanvasBrushCommand =
  | { readonly kind: "save" }
  | { readonly kind: "restore" }
  | { readonly kind: "translate"; readonly x: number; readonly y: number }
  | { readonly kind: "rotate"; readonly radians: number }
  | { readonly kind: "set-source-over"; readonly color: string; readonly alpha: number }
  | { readonly kind: "fill-ellipse"; readonly radiusX: number; readonly radiusY: number }
  | { readonly kind: "fill-polygon"; readonly points: readonly Point[]; readonly scale: number };

export interface CanvasBrushAdapterResult {
  readonly kind: "canvas-brush-presentation";
  readonly id: string;
  readonly commands: readonly CanvasBrushCommand[];
  readonly provenance: ProcessorProvenance;
}

export interface RgbaBrushAdapterResult {
  readonly kind: "rgba-brush-presentation";
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly provenance: ProcessorProvenance;
}

export interface StampedBrushPipelineResult {
  readonly kind: "stamped-brush-pipeline";
  readonly id: string;
  readonly normalized: import("../../input/types.js").NormalizedRecording;
  readonly velocity?: import("../../input/types.js").VelocityResult;
  readonly strokes: readonly StampedBrushStrokeResult[];
  /** Coverage accumulated across strokes in recording order. */
  readonly coverage: BrushCoverageGrid;
  readonly svg: SvgBrushAdapterResult;
  readonly provenance: ProcessorProvenance;
}
