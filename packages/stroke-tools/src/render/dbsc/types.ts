import type { JsonObject, Point, ProcessorProvenance } from "../../data/types.js";
import type { NumericalContourResult } from "../types.js";

export const DBSC_SVG_REPOSITORY = "https://github.com/BobPritchett/dbsc-svg" as const;
export const DBSC_SVG_HEAD_COMMIT = "c57368a98d430dfc2074959ee4f85bdea9715d1b" as const;
export const DBSC_SVG_V1_TAG = "v1.0.0" as const;
export const DBSC_SVG_V1_COMMIT = "06b53f63e9372157577b3723f21f8932ca729de9" as const;

export const DBSC_METHOD_STROKE_TOOLS_ANALYTICAL =
  "stroke-tools.dbsc.analytical-envelope.v1" as const;
export const DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH =
  "dbsc-svg@v1.0.0.toSVGPath" as const;
export const DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE =
  "dbsc-svg@c57368a.render.simple" as const;
export const DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL =
  "dbsc-svg@c57368a.render.analytical" as const;
export const DBSC_METHOD_DBSC_SVG_HEAD_SKINNING =
  "dbsc-svg@c57368a.render.skinning" as const;

export type DbscMethodId =
  | typeof DBSC_METHOD_STROKE_TOOLS_ANALYTICAL
  | typeof DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH
  | typeof DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE
  | typeof DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL
  | typeof DBSC_METHOD_DBSC_SVG_HEAD_SKINNING;

export interface DbscControlDisk {
  readonly center: Point;
  /** Mathematical radius in logical units. */
  readonly radius: number;
}

export interface DbscModel {
  readonly kind: "dbsc";
  readonly id: string;
  readonly degree: number;
  readonly closed: boolean;
  readonly controlDisks: readonly DbscControlDisk[];
  readonly provenance: ProcessorProvenance;
}

export interface DbscEvaluation extends DbscControlDisk {
  readonly u: number;
}

export interface DbscDerivative {
  readonly x: number;
  readonly y: number;
  readonly radiusRate: number;
}

export interface DbscEnvelopePointPair {
  readonly left: Point;
  readonly right: Point;
  readonly admissible: boolean;
}

export interface DbscSample extends DbscEvaluation {
  readonly derivative: DbscDerivative;
  readonly envelope: DbscEnvelopePointPair;
}

export interface DbscCompatibilityIdentity extends JsonObject {
  readonly repository: typeof DBSC_SVG_REPOSITORY;
  readonly sourceVersion: typeof DBSC_SVG_V1_TAG | typeof DBSC_SVG_HEAD_COMMIT;
  readonly sourceCommit: typeof DBSC_SVG_V1_COMMIT | typeof DBSC_SVG_HEAD_COMMIT;
  readonly sourceMethod: "toSVGPath" | "render.simple" | "render.analytical" | "render.skinning";
}

export interface DbscRenderOptions extends JsonObject {
  readonly methodId: DbscMethodId;
  readonly tolerance: number;
  readonly maxDepth: number;
  readonly baseSamples: number;
  readonly maxSamples: number;
  readonly capSegments: number;
  readonly admissibilityMargin: number;
  readonly fillRule: "nonzero" | "evenodd";
}

export type DbscDiagnosticCode =
  | "geometry.cusp"
  | "geometry.self-intersection"
  | "geometry.degenerate-trajectory"
  | "approximation.tolerance-not-met"
  | "solver.admissibility-failure"
  | "dbsc.insufficient-control-disks"
  | "dbsc.compatibility-tangent-failure";

export interface DbscContourResult extends NumericalContourResult<DbscDiagnosticCode> {
  readonly methodId: DbscMethodId;
  readonly samples: readonly DbscSample[];
  readonly compatibility?: DbscCompatibilityIdentity;
}

export interface CreateDbscModelOptions {
  readonly id: string;
  readonly degree?: number;
  readonly closed?: boolean;
  readonly sourceIds?: readonly string[];
}
