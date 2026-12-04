import type { JsonObject, Point, ProcessorProvenance } from "../../data/types.js";
import type { NumericalContourResult } from "../types.js";

export type AffineTransform = readonly [number, number, number, number, number, number];

export interface LineCenterlineSegment {
  readonly kind: "line";
  readonly to: Point;
}

export interface QuadraticCenterlineSegment {
  readonly kind: "quadratic";
  readonly control: Point;
  readonly to: Point;
}

export interface CubicCenterlineSegment {
  readonly kind: "cubic";
  readonly control1: Point;
  readonly control2: Point;
  readonly to: Point;
}

export type CenterlineSegment =
  | LineCenterlineSegment
  | QuadraticCenterlineSegment
  | CubicCenterlineSegment;

export interface SegmentedCenterline {
  readonly start: Point;
  readonly segments: readonly CenterlineSegment[];
  readonly closed: boolean;
}

export type ProfileKnotAttachment =
  | { readonly kind: "normalized-arc-length" }
  | { readonly kind: "absolute-distance"; readonly distance: number }
  | { readonly kind: "segment-relative"; readonly segmentIndex: number; readonly t: number };

export interface SymmetricProfileKnot {
  /** Canonical evaluated position. Attachment may update it after path edits. */
  readonly u: number;
  /** Total cross-stroke diameter. */
  readonly width: number;
  readonly attachment: ProfileKnotAttachment;
}

export interface AsymmetricProfileKnot {
  /** Canonical evaluated position. Attachment may update it after path edits. */
  readonly u: number;
  readonly leftExtent: number;
  readonly rightExtent: number;
  readonly attachment: ProfileKnotAttachment;
}

export interface ConstantWidthProfile {
  readonly kind: "constant";
  /** Total cross-stroke diameter. */
  readonly width: number;
}

export interface KnotWidthProfile {
  readonly kind: "knots";
  readonly interpolation: "linear" | "smooth";
  readonly knots: readonly SymmetricProfileKnot[];
}

export interface AsymmetricKnotProfile {
  readonly kind: "asymmetric-knots";
  readonly interpolation: "linear" | "smooth";
  readonly knots: readonly AsymmetricProfileKnot[];
}

export interface TaperWidthProfile {
  readonly kind: "taper";
  readonly startWidth: number;
  readonly endWidth: number;
  readonly easing: "linear" | "smoothstep";
}

export interface RuntimeProfileContext {
  readonly u: number;
  readonly distance: number;
  readonly totalLength: number;
  readonly segmentIndex: number;
  readonly segmentT: number;
}

export interface RuntimeProfileValue {
  readonly leftExtent: number;
  readonly rightExtent: number;
}

export interface RuntimeWidthProfile {
  readonly kind: "runtime";
  readonly id: string;
  readonly version: string;
  readonly parameters: JsonObject;
  readonly evaluate: (context: RuntimeProfileContext) => number | RuntimeProfileValue;
}

export type SerializableWidthProfile =
  | ConstantWidthProfile
  | KnotWidthProfile
  | AsymmetricKnotProfile
  | TaperWidthProfile;

export type WidthProfile = SerializableWidthProfile | RuntimeWidthProfile;

export interface SegmentedProfileModel {
  readonly kind: "segmented-centerline-profile";
  readonly id: string;
  readonly coordinateSpaceId: string;
  readonly centerline: SegmentedCenterline;
  readonly profile: WidthProfile;
  readonly provenance: ProcessorProvenance;
}

export interface CreateSegmentedProfileModelOptions {
  readonly id: string;
  readonly coordinateSpaceId: string;
  readonly sourceIds?: readonly string[];
}

export interface ArcLengthSample {
  readonly point: Point;
  readonly sourcePoint: Point;
  readonly distance: number;
  readonly u: number;
  readonly segmentIndex: number;
  readonly segmentT: number;
}

export interface EvaluatedProfileSample extends ArcLengthSample {
  readonly tangent: Point;
  readonly leftExtent: number;
  readonly rightExtent: number;
  readonly left: Point;
  readonly right: Point;
}

export interface ProfileRendererOptions extends JsonObject {
  readonly cap: "butt" | "round" | "square";
  readonly join: "bevel" | "round" | "miter";
  readonly miterLimit: number;
  readonly fillRule: "nonzero" | "evenodd";
  readonly tolerance: number;
  readonly maxDepth: number;
  readonly maxSamples: number;
  readonly roundSegments: number;
  readonly transform: AffineTransform | null;
  readonly transformBehavior: "scale-profile" | "non-scaling-profile";
}

export type ProfileDiagnosticCode =
  | "geometry.cusp"
  | "geometry.self-intersection"
  | "geometry.degenerate-trajectory"
  | "geometry.clipped-miter"
  | "approximation.tolerance-not-met"
  | "runtime.complexity-limit";

export interface ProfileContourResult extends NumericalContourResult<ProfileDiagnosticCode> {
  readonly samples: readonly EvaluatedProfileSample[];
}

export interface BakeRuntimeProfileOptions {
  readonly knotCount: number;
}
