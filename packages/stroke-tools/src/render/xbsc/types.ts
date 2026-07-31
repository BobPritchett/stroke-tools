import type { JsonObject, Point, ProcessorProvenance, SrgbaColor } from "../../data/types.js";
import type { CanvasAdapterResult, NumericalContourResult, RenderDiagnostic, SvgAdapterResult } from "../types.js";

export type XbscGeometryCapability = "xbsc.geometry.v1";

export interface XbscControlPoint {
  readonly position: Point;
  /** Extent on the positive-normal side, in logical units. */
  readonly leftRadius: number;
  /** Extent on the negative-normal side, in logical units. */
  readonly rightRadius: number;
}

export interface XbscGeneralCapControl {
  /** Distance along the outward endpoint tangent, in logical units. */
  readonly outward: number;
  /** Cross-stroke coordinate in [-1, 1]; positive values use the left radius. */
  readonly side: number;
}

export type XbscCapFunction =
  | { readonly kind: "flat" }
  | { readonly kind: "pointed"; readonly length: number }
  | { readonly kind: "circular" }
  | {
      readonly kind: "general";
      readonly degree: number;
      readonly controls: readonly XbscGeneralCapControl[];
    };

export interface XbscGeometryModel {
  readonly kind: "xbsc-geometry";
  readonly capability: XbscGeometryCapability;
  readonly id: string;
  readonly degree: number;
  readonly controlPoints: readonly XbscControlPoint[];
  readonly startCap: XbscCapFunction;
  readonly endCap: XbscCapFunction;
  readonly provenance: ProcessorProvenance;
}

export interface CreateXbscGeometryModelOptions {
  readonly id: string;
  readonly degree?: number;
  readonly startCap?: XbscCapFunction;
  readonly endCap?: XbscCapFunction;
  readonly sourceIds?: readonly string[];
}

export interface XbscEvaluation {
  readonly u: number;
  readonly center: Point;
  readonly leftRadius: number;
  readonly rightRadius: number;
}

export interface XbscDerivative {
  readonly x: number;
  readonly y: number;
  readonly leftRadiusRate: number;
  readonly rightRadiusRate: number;
}

export interface XbscEnvelopePair {
  readonly left: Point;
  readonly right: Point;
  readonly leftAdmissible: boolean;
  readonly rightAdmissible: boolean;
}

export interface XbscGeometrySample extends XbscEvaluation {
  readonly derivative: XbscDerivative;
  readonly envelope: XbscEnvelopePair;
}

export interface XbscGeometryRenderOptions extends JsonObject {
  readonly tolerance: number;
  readonly maxDepth: number;
  readonly baseSamples: number;
  readonly maxSamples: number;
  readonly capSegments: number;
  readonly admissibilityMargin: number;
  readonly fillRule: "nonzero" | "evenodd";
}

export type XbscGeometryDiagnosticCode =
  | "geometry.cusp"
  | "geometry.self-intersection"
  | "geometry.degenerate-trajectory"
  | "solver.admissibility-failure"
  | "approximation.tolerance-not-met"
  | "runtime.complexity-limit"
  | "xbsc.insufficient-control-points";

export interface XbscGeometryContourResult
  extends NumericalContourResult<XbscGeometryDiagnosticCode> {
  readonly capability: XbscGeometryCapability;
  readonly samples: readonly XbscGeometrySample[];
  readonly boundarySections: readonly XbscBoundarySection[];
}

export interface XbscBoundarySection {
  readonly kind: "left-side" | "end-cap" | "right-side" | "start-cap";
  readonly points: readonly Point[];
}

export interface XbscGeometryPipelineResult {
  readonly kind: "xbsc-geometry-pipeline";
  readonly capability: XbscGeometryCapability;
  readonly id: string;
  readonly model: XbscGeometryModel;
  readonly contours: XbscGeometryContourResult;
  readonly svg: SvgAdapterResult;
  readonly canvas: CanvasAdapterResult;
  readonly provenance: ProcessorProvenance;
}

export type XbscDiffusionCapability = "xbsc.diffusion-color.v1";
export type XbscColorTransition = "linear" | "radial";

export interface XbscSideColorControl {
  readonly left: SrgbaColor;
  readonly right: SrgbaColor;
}

export interface XbscDiffusionColorModel {
  readonly kind: "xbsc-diffusion-color";
  readonly capability: XbscDiffusionCapability;
  readonly id: string;
  readonly geometryModelId: string;
  readonly controls: readonly XbscSideColorControl[];
  readonly transition: XbscColorTransition;
  readonly provenance: ProcessorProvenance;
}

export interface XbscDiffusionFieldOptions extends JsonObject {
  readonly width: number;
  readonly height: number;
  readonly cellSize: number;
  readonly boundaryBandCells: number;
  readonly maxIterations: number;
  readonly convergenceTolerance: number;
  /** Red-black successive over-relaxation factor in (0, 2). */
  readonly relaxation: number;
}

export type XbscDiffusionDiagnosticCode =
  | "diffusion.empty-region"
  | "diffusion.iteration-limit"
  | "diffusion.geometry-diagnostic";

export type XbscBoundaryKind = "none" | XbscBoundarySection["kind"];

export interface XbscDiffusionFieldResult {
  readonly kind: "xbsc-diffusion-field";
  readonly capability: XbscDiffusionCapability;
  readonly id: string;
  readonly origin: Point;
  readonly cellSize: number;
  readonly width: number;
  readonly height: number;
  /** Row-major mask of cell centers inside the unresolved contour. */
  readonly inside: readonly boolean[];
  /** Row-major fixed boundary classification. */
  readonly boundary: readonly XbscBoundaryKind[];
  /** Row-major normalized sRGB and alpha tuples. */
  readonly rgba: readonly number[];
  readonly iterations: number;
  readonly converged: boolean;
  readonly maximumDelta: number;
  readonly diagnostics: readonly RenderDiagnostic<XbscDiffusionDiagnosticCode>[];
  readonly provenance: ProcessorProvenance;
}

export interface XbscDiffusionSvgRun {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill: string;
  readonly opacity: number;
}

export interface XbscDiffusionSvgAdapterResult {
  readonly kind: "svg-xbsc-diffusion-presentation";
  readonly id: string;
  readonly runs: readonly XbscDiffusionSvgRun[];
  readonly svg: string;
  readonly provenance: ProcessorProvenance;
}

export interface XbscDiffusionRgbaAdapterResult {
  readonly kind: "rgba-xbsc-diffusion-presentation";
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly provenance: ProcessorProvenance;
}

export interface XbscDiffusionPipelineResult {
  readonly kind: "xbsc-diffusion-pipeline";
  readonly capability: XbscDiffusionCapability;
  readonly id: string;
  readonly model: XbscGeometryModel;
  readonly contours: XbscGeometryContourResult;
  /** Standard solid fallback geometry presentation. */
  readonly svg: SvgAdapterResult;
  readonly canvas: CanvasAdapterResult;
  readonly colorModel: XbscDiffusionColorModel;
  readonly diffusion: XbscDiffusionFieldResult;
  readonly diffusionSvg: XbscDiffusionSvgAdapterResult;
  readonly rgba: XbscDiffusionRgbaAdapterResult;
  readonly provenance: ProcessorProvenance;
}

export type XbscPipelineResult = XbscGeometryPipelineResult | XbscDiffusionPipelineResult;
