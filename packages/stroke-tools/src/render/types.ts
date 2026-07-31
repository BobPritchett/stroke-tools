import type { JsonObject, Point, ProcessorProvenance } from "../data/types.js";

export type CoreDiagnosticCode =
  | "geometry.cusp"
  | "geometry.self-intersection"
  | "geometry.fold"
  | "geometry.disconnected-region"
  | "geometry.degenerate-trajectory"
  | "geometry.clipped-miter"
  | "solver.admissibility-failure"
  | "approximation.tolerance-not-met"
  | "runtime.complexity-limit";

export interface ParameterRange {
  readonly start: number;
  readonly end: number;
}

export interface RenderDiagnostic<Code extends string = CoreDiagnosticCode> {
  readonly code: Code;
  readonly severity: "info" | "warning" | "error";
  readonly message?: string;
  readonly points?: readonly Point[];
  readonly parameterRanges?: readonly ParameterRange[];
  readonly details?: JsonObject;
}

export interface NumericalContour {
  readonly id: string;
  readonly points: readonly Point[];
  readonly closed: true;
  readonly winding: "clockwise" | "counterclockwise";
}

export interface NumericalHole extends NumericalContour {
  readonly outerContourId: string;
}

export interface NumericalContourResult<Code extends string = CoreDiagnosticCode> {
  readonly kind: "numerical-contours";
  readonly id: string;
  /** Geometry is intentionally not boolean-cleaned. */
  readonly topology: "unresolved";
  readonly fillRule: "nonzero" | "evenodd";
  readonly outerContours: readonly NumericalContour[];
  readonly holes: readonly NumericalHole[];
  readonly diagnostics: readonly RenderDiagnostic<Code>[];
  readonly provenance: ProcessorProvenance;
}

export interface SvgContourPath {
  readonly d: string;
  readonly fillRule: "nonzero" | "evenodd";
}

export interface SvgAdapterResult {
  readonly kind: "svg-presentation";
  readonly id: string;
  readonly paths: readonly SvgContourPath[];
  readonly svg: string;
  readonly provenance: ProcessorProvenance;
}

export type CanvasPathCommand =
  | { readonly kind: "move-to"; readonly point: Point }
  | { readonly kind: "line-to"; readonly point: Point }
  | { readonly kind: "close-path" };

export interface CanvasContourPath {
  readonly commands: readonly CanvasPathCommand[];
  readonly fillRule: "nonzero" | "evenodd";
}

/** DOM-free commands consumed by a Canvas presentation layer. */
export interface CanvasAdapterResult {
  readonly kind: "canvas-presentation";
  readonly id: string;
  readonly paths: readonly CanvasContourPath[];
  readonly provenance: ProcessorProvenance;
}
