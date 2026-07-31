import type { CaptureNib, JsonObject, Point, ProcessorProvenance } from "../../data/types.js";
import type { ResolvedPressureSource } from "../../input/types.js";
import type { CanvasAdapterResult, NumericalContourResult, SvgAdapterResult } from "../types.js";

export interface SampledCenterlinePoint {
  readonly sourceSampleId: string;
  readonly point: Point;
  readonly distance: number;
  /** Normalized centerline arc length in [0, 1]. */
  readonly u: number;
}

export interface SampledProfilePoint {
  readonly sourceSampleId: string;
  readonly u: number;
  /** Total cross-stroke diameter in logical units. */
  readonly width: number;
  readonly pressure: number;
  readonly pressureSource: ResolvedPressureSource;
}

export interface SampledCenterlineProfileModel {
  readonly kind: "centerline-profile";
  readonly id: string;
  readonly coordinateSpaceId: string;
  readonly centerline: readonly SampledCenterlinePoint[];
  readonly profile: readonly SampledProfilePoint[];
  readonly nib: CaptureNib;
  readonly provenance: ProcessorProvenance;
}

export interface SampleProfileOptions {
  readonly widthScale: number;
}

export interface BaselineProfileRendererOptions extends JsonObject {
  readonly cap: "round";
  readonly join: "round";
  readonly fillRule: "nonzero" | "evenodd";
  readonly tolerance: number;
  readonly roundSegments: number;
}

export interface SvgContourAdapterOptions extends JsonObject {
  readonly fill: string;
  readonly precision: number;
  readonly width: number;
  readonly height: number;
  readonly fillRule: "nonzero" | "evenodd";
}

export interface BaselineProfileStrokeResult {
  readonly model: SampledCenterlineProfileModel;
  readonly contours: NumericalContourResult;
  readonly svg: SvgAdapterResult;
  readonly canvas: CanvasAdapterResult;
}

export interface BaselineProfilePipelineResult {
  readonly kind: "baseline-profile-pipeline";
  readonly id: string;
  readonly normalized: import("../../input/types.js").NormalizedRecording;
  readonly pressure: import("../../input/types.js").ResolvedPressureResult;
  readonly strokes: readonly BaselineProfileStrokeResult[];
  readonly provenance: ProcessorProvenance;
}
