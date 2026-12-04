import type { CaptureColorSelection, Point, RawStroke, StrokeRecording } from "../data/types.js";
import {
  calculateVelocity,
  inferPressureFromVelocity,
  normalizeClientToLogical,
  type NormalizedStroke,
  type ResolvedPressureResult,
  type ResolvedPressureStroke,
} from "../input/index.js";
import { createDbscModel, renderDbsc, type DbscSample } from "../render/dbsc/index.js";
import {
  adaptContoursToSvg,
  createSegmentedProfileModel,
  renderProfile,
  type EvaluatedProfileSample,
  type SegmentedCenterline,
  type WidthProfile,
} from "../render/profile/index.js";
import { createXbscGeometryModel, renderXbscGeometry, type XbscGeometrySample } from "../render/xbsc/index.js";

export type CaptureRendererKind = "centerline-profile" | "dbsc" | "xbsc";
export type WidthPatternId =
  | "pressure"
  | "uniform"
  | "thin-thick-thin"
  | "double-swell"
  | "rounded-capsule"
  | "thick-thin"
  | "thin-thick"
  | "asymmetric-swell"
  | "asymmetric-wave"
  | "skewed-swell"
  | "hourglass"
  | "flat";
export type CaptureColorId = "default" | "black" | "red" | "blue" | "green" | "yellow" | "brown";

export interface CaptureControlOverride {
  readonly sourceSampleId: string;
  readonly center?: Point;
  readonly leftRadius?: number;
  readonly rightRadius?: number;
  /** Optional CSS hex color (e.g. "#b6462d") overriding this control point / disk. */
  readonly color?: string;
}

export interface CaptureStrokeOverride {
  /** Translation offset applied to the derived stroke geometry in logical pixels. */
  readonly offset?: Point;
  /** Derived CSS color override for the stroke without mutating the raw recording. */
  readonly color?: string;
  /** Derived thickness story override for Centerline-Profile strokes (symmetric or whole-stroke preset). */
  readonly widthPattern?: WidthPatternId;
  /** Independent left-side thickness profile override for Centerline-Profile strokes. */
  readonly leftWidthPattern?: WidthPatternId;
  /** Independent right-side thickness profile override for Centerline-Profile strokes. */
  readonly rightWidthPattern?: WidthPatternId;
  /** Derived base diameter override in logical pixels. */
  readonly nominalWidth?: number;
  /** Derived pressure variation override in [0, 1]. */
  readonly widthVariation?: number;
}

export type CaptureManualEdits = Readonly<Record<string, readonly CaptureControlOverride[]>>;
export type CaptureStrokeOverrides = Readonly<Record<string, CaptureStrokeOverride>>;

export function captureEditKey(sourceStrokeId: string, renderer: CaptureRendererKind): string {
  return `${sourceStrokeId}::${renderer}`;
}

export const CAPTURE_RENDERERS: readonly { readonly id: CaptureRendererKind; readonly label: string; readonly description: string }[] = [
  { id: "centerline-profile", label: "Centerline", description: "Editable spine + width profile" },
  { id: "dbsc", label: "DBSC", description: "Disk B-spline envelope" },
  { id: "xbsc", label: "XBSC", description: "Independent-side B-spline" },
];

export interface WidthPatternDescriptor {
  readonly id: WidthPatternId;
  readonly label: string;
  readonly shortLabel: string;
  /** Default [left, right] side patterns when selected as a whole-stroke preset. */
  readonly sides: readonly [WidthPatternId, WidthPatternId];
  /** Only shown in per-side (Left / Right) pickers, not as a whole-stroke preset (would produce zero width). */
  readonly sideOnly?: boolean;
  /** Sampled [0..1] top/left profile values for compact SVG silhouette icons. */
  readonly previewLeft: readonly number[];
  /** Sampled [0..1] bottom/right profile values for compact SVG silhouette icons. */
  readonly previewRight: readonly number[];
  /** Backward-compatible symmetric preview values. */
  readonly preview: readonly number[];
}

function smoothPiecewise(u: number, stops: readonly (readonly [number, number])[]): number {
  if (u <= stops[0]![0]) return stops[0]![1];
  const last = stops.at(-1)!;
  if (u >= last[0]) return last[1];
  for (let i = 1; i < stops.length; i += 1) {
    const [u0, v0] = stops[i - 1]!;
    const [u1, v1] = stops[i]!;
    if (u <= u1) {
      const t = u1 - u0 <= 1e-12 ? 0 : (u - u0) / (u1 - u0);
      const smooth = (1 - Math.cos(Math.PI * t)) / 2;
      return v0 + (v1 - v0) * smooth;
    }
  }
  return last[1];
}

const DOUBLE_SWELL_STOPS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0.24, 1],
  [0.5, 0.36],
  [0.76, 1],
  [1, 0],
];

const SKEWED_SWELL_PEAK = Math.pow(0.25, 0.55) * Math.pow(0.75, 1.65);

export function widthPatternFactor(pattern: WidthPatternId, u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  if (pattern === "flat") return 0;
  if (pattern === "uniform") return 0.5;
  if (pattern === "thin-thick") return clamped;
  if (pattern === "thick-thin") return 1 - clamped;
  if (pattern === "thin-thick-thin" || pattern === "asymmetric-swell") return Math.sin(Math.PI * clamped);
  if (pattern === "double-swell" || pattern === "asymmetric-wave") return smoothPiecewise(clamped, DOUBLE_SWELL_STOPS);
  if (pattern === "rounded-capsule") return Math.pow(Math.max(0, Math.sin(Math.PI * clamped)), 0.35);
  if (pattern === "skewed-swell") {
    if (clamped <= 0 || clamped >= 1) return 0;
    return Math.min(1, (Math.pow(clamped, 0.55) * Math.pow(1 - clamped, 1.65)) / SKEWED_SWELL_PEAK);
  }
  if (pattern === "hourglass") {
    const c = Math.cos(Math.PI * clamped);
    return 0.18 + 0.82 * c * c;
  }
  return 0.5;
}

export function sampleWidthPatternPreview(pattern: WidthPatternId, count = 17): readonly number[] {
  if (pattern === "pressure") {
    return [0.22, 0.44, 0.72, 0.9, 0.85, 0.72, 0.62, 0.64, 0.75, 0.88, 0.96, 0.9, 0.74, 0.56, 0.42, 0.3, 0.18];
  }
  if (pattern === "flat") return Array.from({ length: count }, () => 0);
  return Array.from({ length: count }, (_, idx) => {
    const u = idx / (count - 1);
    return pattern === "uniform" ? 0.65 : widthPatternFactor(pattern, u);
  });
}

function makePattern(
  id: WidthPatternId,
  label: string,
  shortLabel: string,
  sides: readonly [WidthPatternId, WidthPatternId] = [id, id],
  sideOnly = false,
): WidthPatternDescriptor {
  const previewLeft = sampleWidthPatternPreview(sides[0]);
  const previewRight = sampleWidthPatternPreview(sides[1]);
  const preview = previewLeft.map((v, i) => (v + (previewRight[i] ?? v)) / 2);
  return { id, label, shortLabel, sides, ...(sideOnly ? { sideOnly: true } : {}), previewLeft, previewRight, preview };
}

/** Expand a whole-stroke preset into its default [left, right] single-side patterns. */
export function resolveWidthPatternSides(
  pattern: WidthPatternId,
  leftOverride?: WidthPatternId,
  rightOverride?: WidthPatternId,
): readonly [WidthPatternId, WidthPatternId] {
  const baseSides: readonly [WidthPatternId, WidthPatternId] =
    pattern === "asymmetric-swell"
      ? ["thin-thick-thin", "flat"]
      : pattern === "asymmetric-wave"
        ? ["double-swell", "flat"]
        : [pattern, pattern];
  return [leftOverride ?? baseSides[0], rightOverride ?? baseSides[1]];
}

export const WIDTH_PATTERNS: readonly WidthPatternDescriptor[] = [
  makePattern("pressure", "Pressure", "Pressure"),
  makePattern("uniform", "Uniform", "Uniform"),
  makePattern("thin-thick-thin", "Profile 1 · Lens", "Lens"),
  makePattern("double-swell", "Profile 2 · Double swell", "Double swell"),
  makePattern("rounded-capsule", "Profile 3 · Capsule", "Capsule"),
  makePattern("thick-thin", "Profile 4 · Wedge", "Wedge"),
  makePattern("thin-thick", "Reverse wedge", "Rev. wedge"),
  makePattern("asymmetric-swell", "Profile 5 · Half lens", "Half lens", ["thin-thick-thin", "flat"]),
  makePattern("asymmetric-wave", "Profile 6 · Half wave", "Half wave", ["double-swell", "flat"]),
  makePattern("skewed-swell", "Teardrop", "Teardrop"),
  makePattern("hourglass", "Hourglass", "Hourglass"),
  makePattern("flat", "Flat (flush)", "Flat", ["flat", "flat"], true),
];

/** Whole-stroke presets shown in the linked "Both sides" list. */
export const WHOLE_WIDTH_PATTERNS: readonly WidthPatternDescriptor[] = WIDTH_PATTERNS.filter((p) => !p.sideOnly);

/** Single-side patterns available when assigning independent Left and Right profiles. */
export const SIDE_WIDTH_PATTERNS: readonly WidthPatternDescriptor[] = WIDTH_PATTERNS.filter(
  (p) => p.id !== "asymmetric-swell" && p.id !== "asymmetric-wave",
);

const color = (components: readonly [number, number, number]) => ({ colorSpace: "srgb" as const, components, alpha: 1 });

export const CAPTURE_COLORS: readonly { readonly id: CaptureColorId; readonly label: string; readonly css: string; readonly selection: CaptureColorSelection }[] = [
  { id: "default", label: "Default", css: "#26352f", selection: { kind: "default" } },
  { id: "black", label: "Black", css: "#161616", selection: { kind: "explicit", paletteId: "capture-basic:black", color: color([0.086, 0.086, 0.086]) } },
  { id: "red", label: "Red", css: "#b6462d", selection: { kind: "explicit", paletteId: "capture-basic:red", color: color([0.714, 0.275, 0.176]) } },
  { id: "blue", label: "Blue", css: "#315f9b", selection: { kind: "explicit", paletteId: "capture-basic:blue", color: color([0.192, 0.373, 0.608]) } },
  { id: "green", label: "Green", css: "#377655", selection: { kind: "explicit", paletteId: "capture-basic:green", color: color([0.216, 0.463, 0.333]) } },
  { id: "yellow", label: "Yellow", css: "#d6a936", selection: { kind: "explicit", paletteId: "capture-basic:yellow", color: color([0.839, 0.663, 0.212]) } },
  { id: "brown", label: "Brown", css: "#80543b", selection: { kind: "explicit", paletteId: "capture-basic:brown", color: color([0.502, 0.329, 0.231]) } },
];

export interface CaptureCurveOptions {
  /** Zero-phase symmetric path smoothing before simplification. Zero preserves exact captured positions. */
  readonly streamline: number;
  readonly reductionTolerance: number;
  /** Width error, in nominal-width units, considered by the spatial simplifier. */
  readonly pressureWeight: number;
  /** Minimum arc-length spacing between retained controls, in logical pixels (scales naturally with stroke length). */
  readonly minControlSpacing: number;
  /** High safety cap on reduced controls; path tolerance and minControlSpacing govern density. */
  readonly maximumControlPoints: number;
  readonly velocitySmoothingWindow: number;
  /** Recursive pressure rate, scaled by logical travel / nominal width. */
  readonly pressureResponse: number;
  readonly referenceSpeed: number;
  /** Zero uses line segments; one uses the full local cubic tangent. */
  readonly curveTension: number;
  readonly degree: 2 | 3 | 4;
  readonly renderTolerance: number;
  /** Target spacing in logical pixels between color gradient segments along multi-color strokes. */
  readonly gradientStep: number;
  readonly baseSamples: number;
  readonly maximumSamples: number;
}

export const DEFAULT_CAPTURE_CURVE_OPTIONS: CaptureCurveOptions = Object.freeze({
  streamline: 0.35,
  reductionTolerance: 2,
  pressureWeight: 1,
  minControlSpacing: 12,
  maximumControlPoints: 256,
  velocitySmoothingWindow: 3,
  pressureResponse: 0.275,
  referenceSpeed: 1600,
  curveTension: 0.7,
  degree: 3,
  renderTolerance: 0.45,
  gradientStep: 6,
  baseSamples: 20,
  maximumSamples: 2048,
});

export const DEFAULT_WIDTH_VARIATION = 0.75;

export interface CapturePreviewOptions {
  readonly renderer: CaptureRendererKind;
  readonly widthPattern: WidthPatternId;
  /** Optional independent left-side profile for Centerline-Profile strokes. */
  readonly leftWidthPattern?: WidthPatternId;
  /** Optional independent right-side profile for Centerline-Profile strokes. */
  readonly rightWidthPattern?: WidthPatternId;
  readonly nominalWidth: number;
  /** Symmetric variation around nominalWidth; 0.75 means 25% to 175%. */
  readonly widthVariation?: number;
  /** Optional Lab-style review override; captured per-stroke patterns remain the default. */
  readonly widthPatternOverride?: WidthPatternId;
  /** Optional Lab-style review override for the left side of Centerline-Profile strokes. */
  readonly leftWidthPatternOverride?: WidthPatternId;
  /** Optional Lab-style review override for the right side of Centerline-Profile strokes. */
  readonly rightWidthPatternOverride?: WidthPatternId;
  /** Optional Lab-style review override; captured per-stroke variation remains the default. */
  readonly widthVariationOverride?: number;
  /** Multiplier over each captured stroke's immutable base diameter. */
  readonly widthScale?: number;
  readonly color: CaptureColorId;
  readonly curve?: Partial<CaptureCurveOptions>;
  readonly manualEdits?: CaptureManualEdits;
  readonly strokeOverrides?: CaptureStrokeOverrides;
}

export interface CaptureEditableControl {
  readonly sourceSampleId: string;
  readonly center: Point;
  readonly normal: Point;
  readonly leftRadius: number;
  readonly rightRadius: number;
  readonly leftHandle: Point;
  readonly rightHandle: Point;
  readonly color?: string;
}

export interface CaptureColoredSpan {
  readonly d: string;
  /** Solid midpoint color fallback. */
  readonly fill: string;
  /** Gradient start color at (x1, y1). */
  readonly startColor: string;
  /** Gradient end color at (x2, y2). */
  readonly endColor: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface CapturePreviewStroke {
  readonly sourceStrokeId: string;
  readonly paths: readonly string[];
  /** Non-empty when per-control/per-disk colors are present; renders smooth color transitions along the stroke. */
  readonly colorSpans: readonly CaptureColoredSpan[];
  readonly fill: string;
  readonly effectivePattern: WidthPatternId;
  readonly effectiveLeftPattern: WidthPatternId;
  readonly effectiveRightPattern: WidthPatternId;
  readonly effectiveNominalWidth: number;
  readonly effectiveWidthVariation: number;
  readonly pressureSources: readonly string[];
  readonly diagnostics: readonly { readonly code: string; readonly severity: string; readonly message: string; readonly points: readonly Point[] }[];
  readonly rawPoints: readonly Point[];
  readonly reducedPoints: readonly Point[];
  readonly centerlinePath: string;
  /** Control polygon path connecting B-spline control points (DBSC/XBSC); empty for centerline-profile. */
  readonly controlPolygonPath: string;
  readonly widthProfile: readonly { readonly u: number; readonly pressure: number; readonly width: number }[];
  readonly normals: readonly { readonly start: Point; readonly end: Point }[];
  readonly controls: readonly CaptureEditableControl[];
}

export interface CapturePreviewResult {
  readonly kind: "capture-render-preview";
  readonly strokes: readonly CapturePreviewStroke[];
  readonly provenance: {
    readonly processorId: "preview.capture-variable-stroke";
    readonly processorVersion: "0.5.0";
    readonly options: CapturePreviewOptions & {
      readonly curve: CaptureCurveOptions;
      readonly mousePressure: "velocity-inferred-recursive";
      readonly widthMeaning: "total-diameter";
      readonly strokeStyle: "pointer-down-snapshot";
    };
    readonly sourceIds: readonly string[];
  };
}

export interface CaptureStrokeRenderCacheEntry {
  readonly rawStroke: RawStroke;
  readonly surfaceKey: string;
  readonly optionsKey: string;
  readonly edits: readonly CaptureControlOverride[] | undefined;
  readonly strokeOverride: CaptureStrokeOverride | undefined;
  readonly rendered: CapturePreviewStroke;
}

export type CaptureStrokeRenderCache = Map<string, CaptureStrokeRenderCacheEntry>;

export function createCaptureStrokeCache(): CaptureStrokeRenderCache {
  return new Map();
}

function sideHalfWidth(
  sidePattern: WidthPatternId,
  u: number,
  samplePressure: number,
  baseWidth: number,
  widthVariation: number,
): number {
  if (sidePattern === "flat") return 0;
  const factor = sidePattern === "pressure" ? samplePressure : widthPatternFactor(sidePattern, u);
  return widthFromPressure(baseWidth, widthVariation, factor) / 2;
}

/** Perfect-freehand-compatible base-diameter plus thinning/variation mapping. */
export function widthFromPressure(baseWidth: number, variation: number, pressure: number): number {
  if (!(baseWidth >= 0) || !Number.isFinite(baseWidth)) throw new RangeError("baseWidth must be finite and nonnegative");
  if (!(variation >= 0 && variation <= 1)) throw new RangeError("variation must be in [0, 1]");
  const value = Math.max(0, Math.min(1, pressure));
  return baseWidth * (1 - variation + 2 * variation * value);
}

function validateCurveOptions(options: CaptureCurveOptions): void {
  if (!(options.streamline >= 0 && options.streamline <= 1)) throw new RangeError("streamline must be in [0, 1]");
  if (!(options.reductionTolerance >= 0)) throw new RangeError("reductionTolerance must be nonnegative");
  if (!(options.pressureWeight >= 0)) throw new RangeError("pressureWeight must be nonnegative");
  if (!(options.minControlSpacing >= 0)) throw new RangeError("minControlSpacing must be nonnegative");
  if (!Number.isInteger(options.maximumControlPoints) || options.maximumControlPoints < 2) throw new RangeError("maximumControlPoints must be an integer of at least 2");
  if (!Number.isInteger(options.velocitySmoothingWindow) || options.velocitySmoothingWindow < 1) throw new RangeError("velocitySmoothingWindow must be a positive integer");
  if (!(options.pressureResponse > 0 && options.pressureResponse <= 1)) throw new RangeError("pressureResponse must be in (0, 1]");
  if (!(options.referenceSpeed > 0)) throw new RangeError("referenceSpeed must be positive");
  if (!(options.curveTension >= 0 && options.curveTension <= 1)) throw new RangeError("curveTension must be in [0, 1]");
  if (!(options.gradientStep > 0) || !Number.isFinite(options.gradientStep)) throw new RangeError("gradientStep must be positive and finite");
}

/**
 * Resolve captured pressure without changing the recording. Mouse samples use the
 * real timestamp velocity signal, then a travel-scaled recursive response based
 * on perfect-freehand's stable pressure evolution instead of frame-local jumps.
 */
export function resolveCapturePressure(
  recording: StrokeRecording,
  options: Pick<CaptureCurveOptions, "velocitySmoothingWindow" | "pressureResponse" | "referenceSpeed"> = DEFAULT_CAPTURE_CURVE_OPTIONS,
): ResolvedPressureResult {
  const normalized = normalizeClientToLogical(recording);
  const velocity = calculateVelocity(normalized, { smoothingWindow: options.velocitySmoothingWindow });
  const inferred = inferPressureFromVelocity(velocity, {
    minimumPressure: 0.14,
    maximumPressure: 0.95,
    missingVelocityPressure: 0.25,
    referenceSpeed: options.referenceSpeed,
    accelerationInfluence: 0.04,
    startTaperDuration: 0,
    endTaperDuration: 0,
  });
  const rawById = new Map(recording.strokes.map((stroke) => [stroke.id, stroke]));
  const inferredById = new Map(inferred.strokes.map((stroke) => [stroke.sourceStrokeId, stroke]));
  const strokes: ResolvedPressureStroke[] = normalized.strokes.map((stroke) => {
    const raw = rawById.get(stroke.sourceStrokeId)!;
    const inferredStroke = inferredById.get(stroke.sourceStrokeId)!;
    let previousInferred = 0.25;
    let previousPoint = stroke.samples[0]?.point;
    const responseDistance = Math.max(raw.captureToolState.nominalWidth, 1e-6);
    return {
      id: `${stroke.id}:capture-pressure:0.2.0`,
      sourceStrokeId: stroke.sourceStrokeId,
      samples: stroke.samples.map((sample, index) => {
        const rawSample = raw.samples[index]!;
        const inferredSample = inferredStroke.samples[index]!;
        const useHardware = rawSample.pointerType !== "mouse" && rawSample.pressure !== undefined;
        const travel = previousPoint === undefined ? 0 : Math.hypot(sample.point.x - previousPoint.x, sample.point.y - previousPoint.y);
        const response = Math.min(1, travel / responseDistance) * options.pressureResponse;
        const smoothedInferred = previousInferred + (inferredSample.value - previousInferred) * response;
        previousInferred = smoothedInferred;
        previousPoint = sample.point;
        return {
          sourceSampleId: sample.sourceId,
          sourceStrokeId: stroke.sourceStrokeId,
          sequence: sample.sequence,
          value: useHardware ? rawSample.pressure! : smoothedInferred,
          source: useHardware ? "hardware" as const : "velocity-inferred" as const,
          ...(rawSample.pressure === undefined ? {} : { rawPressure: rawSample.pressure }),
          ...(useHardware ? {} : { sourceDerivationId: inferred.id }),
        };
      }),
    };
  });
  return {
    kind: "resolved-pressure",
    id: `${recording.id}:capture-pressure:0.2.0`,
    strokes,
    provenance: {
      processorId: "pressure.hardware-or-velocity",
      processorVersion: "0.2.0",
      options: {
        mousePolicy: "always-infer",
        missingMeasurementPolicy: "infer",
        rawMeasurements: "preserved",
        velocitySmoothingWindow: options.velocitySmoothingWindow,
        referenceSpeed: options.referenceSpeed,
        recursivePressureResponse: options.pressureResponse,
        recursiveResponseBasis: "logical-travel/nominal-width",
        pressureRange: [0.14, 0.95],
        endpointTaper: "none",
      },
      sourceIds: [recording.id, normalized.id, velocity.id, inferred.id],
    },
  };
}

function arcDistances(stroke: NormalizedStroke): { readonly distances: number[]; readonly u: number[]; readonly total: number } {
  const distances = [0];
  for (let index = 1; index < stroke.samples.length; index += 1) {
    const previous = stroke.samples[index - 1]!.point;
    const point = stroke.samples[index]!.point;
    distances.push(distances[index - 1]! + Math.hypot(point.x - previous.x, point.y - previous.y));
  }
  const total = distances.at(-1) ?? 0;
  return { distances, u: distances.map((distance) => total === 0 ? 0 : distance / total), total };
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  if (denominator === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

/**
 * Zero-phase symmetric fairing (endpoints pinned) to suppress digitizer jitter
 * without the directional lag, loop shrinkage, or endpoint hook of causal EMA streamlining.
 */
function streamlineStroke(stroke: NormalizedStroke, amount: number): NormalizedStroke {
  const count = stroke.samples.length;
  if (count <= 2 || amount === 0) return stroke;
  let points = stroke.samples.map((sample) => sample.point);
  const totalPasses = amount * 6;
  const fullPasses = Math.floor(totalPasses);
  const fractional = totalPasses - fullPasses;

  const smoothPass = (input: readonly Point[], strength: number): Point[] => {
    const out: Point[] = new Array(input.length);
    out[0] = input[0]!;
    out[input.length - 1] = input[input.length - 1]!;
    for (let i = 1; i < input.length - 1; i += 1) {
      const prev = input[i - 1]!;
      const curr = input[i]!;
      const next = input[i + 1]!;
      const avgX = 0.25 * prev.x + 0.5 * curr.x + 0.25 * next.x;
      const avgY = 0.25 * prev.y + 0.5 * curr.y + 0.25 * next.y;
      out[i] = {
        x: curr.x + (avgX - curr.x) * strength,
        y: curr.y + (avgY - curr.y) * strength,
      };
    }
    return out;
  };

  for (let pass = 0; pass < fullPasses; pass += 1) {
    points = smoothPass(points, 1);
  }
  if (fractional > 1e-6) {
    points = smoothPass(points, fractional);
  }

  return {
    ...stroke,
    id: `${stroke.id}:smooth:${amount}`,
    samples: stroke.samples.map((sample, index) => ({ ...sample, point: points[index]! })),
  };
}

function rdpIndices(points: readonly Point[], values: readonly number[], u: readonly number[], tolerance: number, pressureScale: number): number[] {
  if (points.length <= 2 || tolerance <= 0) return points.map((_, index) => index);
  const retained = new Set([0, points.length - 1]);
  const visit = (start: number, end: number) => {
    let furthest = -1;
    let distance = tolerance;
    const denominator = (u[end] ?? 0) - (u[start] ?? 0);
    const startVal = values[start] ?? 0;
    const deltaVal = (values[end] ?? 0) - startVal;
    const startPt = points[start]!;
    const endPt = points[end]!;
    for (let index = start + 1; index < end; index += 1) {
      const t = denominator === 0 ? 0 : ((u[index] ?? 0) - (u[start] ?? 0)) / denominator;
      const interpolated = startVal + deltaVal * t;
      const spatialError = pointSegmentDistance(points[index]!, startPt, endPt);
      const widthError = Math.abs((values[index] ?? 0) - interpolated) * pressureScale;
      const candidate = Math.max(spatialError, widthError);
      if (candidate > distance) { distance = candidate; furthest = index; }
    }
    if (furthest >= 0) {
      retained.add(furthest);
      visit(start, furthest);
      visit(furthest, end);
    }
  };
  visit(0, points.length - 1);
  return [...retained].sort((left, right) => left - right);
}

function enforceMinSpacing(
  indices: readonly number[],
  points: readonly Point[],
  distances: readonly number[],
  minSpacing: number,
): number[] {
  if (minSpacing <= 0 || indices.length <= 2) return [...indices];
  const kept = [...indices];
  // Iteratively prune the least geometrically important point from the closest pair below minSpacing.
  // This avoids greedy left-to-right drift and preserves curve apexes/corners while removing micro-clusters.
  while (kept.length > 2) {
    let minGap = Infinity;
    let minPair = -1;
    for (let i = 0; i < kept.length - 1; i += 1) {
      const gap = (distances[kept[i + 1]!] ?? 0) - (distances[kept[i]!] ?? 0);
      if (gap < minGap) {
        minGap = gap;
        minPair = i;
      }
    }
    if (minGap >= minSpacing || minPair < 0) break;
    const leftPos = minPair;
    const rightPos = minPair + 1;
    if (leftPos === 0) {
      kept.splice(rightPos, 1);
    } else if (rightPos === kept.length - 1) {
      kept.splice(leftPos, 1);
    } else {
      const leftImportance = pointSegmentDistance(
        points[kept[leftPos]!]!,
        points[kept[leftPos - 1]!]!,
        points[kept[rightPos]!]!,
      );
      const rightImportance = pointSegmentDistance(
        points[kept[rightPos]!]!,
        points[kept[leftPos]!]!,
        points[kept[rightPos + 1]!]!,
      );
      kept.splice(leftImportance < rightImportance ? leftPos : rightPos, 1);
    }
  }
  return kept;
}

function limitIndices(indices: readonly number[], maximum: number, values: readonly number[]): number[] {
  if (indices.length <= maximum) return [...indices];
  const first = indices[0]!;
  const last = indices.at(-1)!;
  if (maximum === 2) return [first, last];
  const minimum = indices.reduce((best, index) => (values[index] ?? 0) < (values[best] ?? 0) ? index : best, first);
  const maximumValue = indices.reduce((best, index) => (values[index] ?? 0) > (values[best] ?? 0) ? index : best, first);
  const selected = new Set([first, last]);
  for (const critical of [maximumValue, minimum]) {
    if (selected.size < maximum) selected.add(critical);
  }
  for (let slot = 0; selected.size < maximum && slot < maximum * 2; slot += 1) {
    selected.add(indices[Math.round(slot / Math.max(1, maximum - 1) * (indices.length - 1))]!);
  }
  if (selected.size < maximum) {
    for (const index of indices) {
      selected.add(index);
      if (selected.size === maximum) break;
    }
  }
  return [...selected].sort((left, right) => left - right);
}

function ensureTwo<T>(values: readonly T[]): readonly [T, T, ...T[]] {
  if (values.length === 0) throw new Error("A captured stroke needs at least one sample.");
  return values.length === 1 ? [values[0]!, values[0]!] : values as [T, T, ...T[]];
}

function isWidthPatternId(value: unknown): value is WidthPatternId {
  return typeof value === "string" && WIDTH_PATTERNS.some(({ id }) => id === value);
}

function widthPatternFrom(raw: RawStroke, fallback: WidthPatternId): WidthPatternId {
  const value = raw.captureToolState.settings?.widthPattern;
  return isWidthPatternId(value) ? value : fallback;
}

function sidePatternsForStroke(
  raw: RawStroke,
  options: CapturePreviewOptions,
  strokeOverride: CaptureStrokeOverride | undefined,
): { readonly pattern: WidthPatternId; readonly left: WidthPatternId; readonly right: WidthPatternId } {
  if (options.renderer !== "centerline-profile") {
    return { pattern: "pressure", left: "pressure", right: "pressure" };
  }
  const pattern = options.widthPatternOverride ?? strokeOverride?.widthPattern ?? widthPatternFrom(raw, options.widthPattern);
  const rawLeft = raw.captureToolState.settings?.leftWidthPattern;
  const rawRight = raw.captureToolState.settings?.rightWidthPattern;
  const explicitLeft = options.leftWidthPatternOverride
    ?? strokeOverride?.leftWidthPattern
    ?? (options.widthPatternOverride !== undefined || strokeOverride?.widthPattern !== undefined
      ? undefined
      : isWidthPatternId(rawLeft) ? rawLeft : options.leftWidthPattern);
  const explicitRight = options.rightWidthPatternOverride
    ?? strokeOverride?.rightWidthPattern
    ?? (options.widthPatternOverride !== undefined || strokeOverride?.widthPattern !== undefined
      ? undefined
      : isWidthPatternId(rawRight) ? rawRight : options.rightWidthPattern);
  const [left, right] = resolveWidthPatternSides(pattern, explicitLeft, explicitRight);
  return { pattern, left, right };
}

function widthVariationFrom(raw: RawStroke, fallback: number): number {
  const value = raw.captureToolState.settings?.widthVariation;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function fillFrom(selection: CaptureColorSelection): string {
  if (selection.kind === "default") return CAPTURE_COLORS[0]!.css;
  const [red, green, blue] = selection.color.components;
  const channel = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0");
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

type ColorTriple = readonly [number, number, number];

function srgbToLinear(channel: number): number {
  const c = Math.max(0, Math.min(1, channel));
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(channel: number): number {
  const c = Math.max(0, Math.min(1, channel));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** Björn Ottosson's Oklab transform for perceptually smooth, mud-free gradients. */
function parseHexOklab(hex: string): ColorTriple {
  const clean = hex.trim();
  const match = /^#([0-9a-f]{6})$/iu.exec(clean);
  const r8 = match ? Number.parseInt(match[1]!.slice(0, 2), 16) : 38;
  const g8 = match ? Number.parseInt(match[1]!.slice(2, 4), 16) : 53;
  const b8 = match ? Number.parseInt(match[1]!.slice(4, 6), 16) : 47;
  const r = srgbToLinear(r8 / 255);
  const g = srgbToLinear(g8 / 255);
  const b = srgbToLinear(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function formatOklabHex(lab: ColorTriple): string {
  const [L, a, b] = lab;
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const r = linearToSrgb(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
  const c = (value: number) => Math.max(0, Math.min(255, Math.round(value * 255))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(bl)}`;
}

function oklabDistance(a: ColorTriple, b: ColorTriple): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function evaluateClampedSplineColor(controlLab: readonly ColorTriple[], degree: number, normalizedU: number): ColorTriple {
  const count = controlLab.length;
  if (count === 0) return parseHexOklab("#26352f");
  if (count === 1 || normalizedU <= 0) return controlLab[0]!;
  if (normalizedU >= 1) return controlLab[count - 1]!;
  const p = Math.min(degree, count - 1);
  const n = count - 1;
  const end = n - p + 1;
  const u = normalizedU * end;
  const knots = new Float64Array(n + p + 2);
  for (let i = 0; i <= n + p + 1; i += 1) {
    knots[i] = i < p + 1 ? 0 : i > n ? end : i - p;
  }
  let span = p;
  while (span < n && u >= knots[span + 1]!) span += 1;
  const values = new Float64Array(p + 1);
  const left = new Float64Array(p + 1);
  const right = new Float64Array(p + 1);
  values[0] = 1;
  for (let col = 1; col <= p; col += 1) {
    left[col] = u - knots[span + 1 - col]!;
    right[col] = knots[span + col]! - u;
    let saved = 0;
    for (let row = 0; row < col; row += 1) {
      const denom = right[row + 1]! + left[col - row]!;
      const temp = denom === 0 ? 0 : values[row]! / denom;
      values[row] = saved + right[row + 1]! * temp;
      saved = left[col - row]! * temp;
    }
    values[col] = saved;
  }
  let c0 = 0;
  let c1 = 0;
  let c2 = 0;
  for (let offset = 0; offset <= p; offset += 1) {
    const w = values[offset]!;
    const lab = controlLab[span - p + offset]!;
    c0 += lab[0] * w;
    c1 += lab[1] * w;
    c2 += lab[2] * w;
  }
  return [c0, c1, c2];
}

function interpolateKnotColor(controlU: readonly number[], controlLab: readonly ColorTriple[], u: number): ColorTriple {
  if (controlLab.length === 0) return parseHexOklab("#26352f");
  if (controlLab.length === 1 || u <= (controlU[0] ?? 0)) return controlLab[0]!;
  const last = controlLab.length - 1;
  if (u >= (controlU[last] ?? 1)) return controlLab[last]!;
  let right = 1;
  while (right < last && (controlU[right] ?? 1) < u) right += 1;
  const left = right - 1;
  const u0 = controlU[left] ?? 0;
  const u1 = controlU[right] ?? 1;
  const t = u1 - u0 <= 1e-12 ? 0 : (u - u0) / (u1 - u0);
  const a = controlLab[left]!;
  const b = controlLab[right]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function fmt(n: number): string {
  const value = Object.is(n, -0) ? 0 : n;
  return Number(value.toFixed(2)).toString();
}

function capExtensionQuad(l: Point, r: Point, outwardDir: Point, reach: number, colorHex: string): CaptureColoredSpan {
  const chordX = r.x - l.x;
  const chordY = r.y - l.y;
  const chordLen = Math.hypot(chordX, chordY);
  const padSide = Math.max(4, reach * 0.5);
  const sx = chordLen > 1e-6 ? (chordX / chordLen) * padSide : 0;
  const sy = chordLen > 1e-6 ? (chordY / chordLen) * padSide : 0;
  const pL = { x: l.x - sx, y: l.y - sy };
  const pR = { x: r.x + sx, y: r.y + sy };
  const eL = { x: pL.x + outwardDir.x * reach, y: pL.y + outwardDir.y * reach };
  const eR = { x: pR.x + outwardDir.x * reach, y: pR.y + outwardDir.y * reach };
  const midX = (l.x + r.x) / 2;
  const midY = (l.y + r.y) / 2;
  return {
    d: `M${fmt(pL.x)} ${fmt(pL.y)}L${fmt(eL.x)} ${fmt(eL.y)}L${fmt(eR.x)} ${fmt(eR.y)}L${fmt(pR.x)} ${fmt(pR.y)}Z`,
    fill: colorHex,
    startColor: colorHex,
    endColor: colorHex,
    x1: midX,
    y1: midY,
    x2: midX + outwardDir.x * reach,
    y2: midY + outwardDir.y * reach,
  };
}

function buildRibbonColorSpans(
  leftPoints: readonly Point[],
  rightPoints: readonly Point[],
  sampleU: readonly number[],
  colorAtU: (u: number) => ColorTriple,
  gradientStep: number,
  startReach: number,
  endReach: number,
): CaptureColoredSpan[] {
  const count = Math.min(leftPoints.length, rightPoints.length);
  if (count < 2) return [];
  const spans: CaptureColoredSpan[] = [];

  // Generous cap coverage quads that get clipped cleanly to the exact SVG contour via <clipPath>.
  const firstMid = { x: (leftPoints[0]!.x + rightPoints[0]!.x) / 2, y: (leftPoints[0]!.y + rightPoints[0]!.y) / 2 };
  const secondMid = { x: (leftPoints[1]!.x + rightPoints[1]!.x) / 2, y: (leftPoints[1]!.y + rightPoints[1]!.y) / 2 };
  const startDx = firstMid.x - secondMid.x;
  const startDy = firstMid.y - secondMid.y;
  const startLen = Math.hypot(startDx, startDy);
  if (startReach > 0.25 && startLen > 1e-6) {
    spans.push(capExtensionQuad(
      leftPoints[0]!,
      rightPoints[0]!,
      { x: startDx / startLen, y: startDy / startLen },
      startReach,
      formatOklabHex(colorAtU(0)),
    ));
  }

  for (let i = 0; i < count - 1; i += 1) {
    const l0 = leftPoints[i]!;
    const l1 = leftPoints[i + 1]!;
    const r0 = rightPoints[i]!;
    const r1 = rightPoints[i + 1]!;
    const u0 = sampleU[i] ?? 0;
    const u1 = sampleU[i + 1] ?? 1;

    const m0x = (l0.x + r0.x) / 2;
    const m0y = (l0.y + r0.y) / 2;
    const m1x = (l1.x + r1.x) / 2;
    const m1y = (l1.y + r1.y) / 2;
    const segLen = Math.hypot(m1x - m0x, m1y - m0y);

    const lab0 = colorAtU(u0);
    const lab1 = colorAtU(u1);
    const labMid = colorAtU((u0 + u1) / 2);
    const linearMid: ColorTriple = [(lab0[0] + lab1[0]) / 2, (lab0[1] + lab1[1]) / 2, (lab0[2] + lab1[2]) / 2];
    const colorChange = Math.max(oklabDistance(lab0, lab1), oklabDistance(labMid, linearMid) * 2);

    // Subdivide segments where color varies smoothly across a span longer than gradientStep.
    const subdivisions = colorChange > 0.004 && segLen > gradientStep
      ? Math.min(24, Math.max(1, Math.ceil(segLen / gradientStep)))
      : 1;

    for (let sub = 0; sub < subdivisions; sub += 1) {
      const t0 = sub / subdivisions;
      const t1 = (sub + 1) / subdivisions;
      const sl0 = { x: l0.x + (l1.x - l0.x) * t0, y: l0.y + (l1.y - l0.y) * t0 };
      const sl1 = { x: l0.x + (l1.x - l0.x) * t1, y: l0.y + (l1.y - l0.y) * t1 };
      const sr0 = { x: r0.x + (r1.x - r0.x) * t0, y: r0.y + (r1.y - r0.y) * t0 };
      const sr1 = { x: r0.x + (r1.x - r0.x) * t1, y: r0.y + (r1.y - r0.y) * t1 };
      const su0 = u0 + (u1 - u0) * t0;
      const su1 = u0 + (u1 - u0) * t1;
      const cStart = formatOklabHex(colorAtU(su0));
      const cMid = formatOklabHex(colorAtU((su0 + su1) / 2));
      const cEnd = formatOklabHex(colorAtU(su1));
      const x1 = (sl0.x + sr0.x) / 2;
      const y1 = (sl0.y + sr0.y) / 2;
      const x2 = (sl1.x + sr1.x) / 2;
      const y2 = (sl1.y + sr1.y) / 2;
      spans.push({
        d: `M${fmt(sl0.x)} ${fmt(sl0.y)}L${fmt(sl1.x)} ${fmt(sl1.y)}L${fmt(sr1.x)} ${fmt(sr1.y)}L${fmt(sr0.x)} ${fmt(sr0.y)}Z`,
        fill: cMid,
        startColor: cStart,
        endColor: cEnd,
        x1,
        y1,
        x2,
        y2,
      });
    }
  }

  const lastMid = { x: (leftPoints[count - 1]!.x + rightPoints[count - 1]!.x) / 2, y: (leftPoints[count - 1]!.y + rightPoints[count - 1]!.y) / 2 };
  const prevMid = { x: (leftPoints[count - 2]!.x + rightPoints[count - 2]!.x) / 2, y: (leftPoints[count - 2]!.y + rightPoints[count - 2]!.y) / 2 };
  const endDx = lastMid.x - prevMid.x;
  const endDy = lastMid.y - prevMid.y;
  const endLen = Math.hypot(endDx, endDy);
  if (endReach > 0.25 && endLen > 1e-6) {
    spans.push(capExtensionQuad(
      leftPoints[count - 1]!,
      rightPoints[count - 1]!,
      { x: endDx / endLen, y: endDy / endLen },
      endReach,
      formatOklabHex(colorAtU(1)),
    ));
  }

  return spans;
}

function editableControls(
  samples: readonly { readonly sourceId: string; readonly point: Point }[],
  leftRadii: readonly number[],
  rightRadii: readonly number[],
  colors: readonly (string | undefined)[],
): CaptureEditableControl[] {
  const points = samples.map(({ point }) => point);
  return samples.map((sample, index) => {
    const point = sample.point;
    const before = points[Math.max(0, index - 1)]!;
    const after = points[Math.min(points.length - 1, index + 1)]!;
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const length = Math.hypot(dx, dy);
    const normal = length > 1e-12 ? { x: -dy / length, y: dx / length } : { x: 0, y: 1 };
    const leftRadius = leftRadii[index] ?? 0;
    const rightRadius = rightRadii[index] ?? 0;
    const controlColor = colors[index];
    return {
      sourceSampleId: sample.sourceId,
      center: point,
      normal,
      leftRadius,
      rightRadius,
      leftHandle: { x: point.x + normal.x * leftRadius, y: point.y + normal.y * leftRadius },
      rightHandle: { x: point.x - normal.x * rightRadius, y: point.y - normal.y * rightRadius },
      ...(controlColor === undefined ? {} : { color: controlColor }),
    };
  });
}

function diagnosticMessage(code: string): string {
  const messages: Readonly<Record<string, string>> = {
    "geometry.cusp": "The centerline turns or tapers sharply enough to create an envelope cusp.",
    "geometry.self-intersection": "The stroke path crosses itself (normal for loops; filled cleanly with nonzero winding).",
    "geometry.degenerate-trajectory": "A zero-length trajectory was rendered as a nib-shaped mark.",
    "geometry.offset-fold": "An offset side folds over itself near a tight turn.",
    "geometry.invalid-radius": "A derived radius is invalid and needs different model inputs.",
    "approximation.tolerance-not-met": "Adaptive sampling hit its depth or sample budget before reaching target tolerance.",
    "runtime.complexity-limit": "Adaptive sampling reached the maximum sample budget.",
  };
  return messages[code] ?? code.replaceAll(/[._-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());
}

function tangentAt(points: readonly Point[], index: number, tension: number): Point {
  const point = points[index]!;
  const before = points[Math.max(0, index - 1)]!;
  const after = points[Math.min(points.length - 1, index + 1)]!;
  const direction = { x: after.x - before.x, y: after.y - before.y };
  const directionLength = Math.hypot(direction.x, direction.y);
  if (directionLength === 0) return { x: 0, y: 0 };
  const incoming = Math.hypot(point.x - before.x, point.y - before.y);
  const outgoing = Math.hypot(after.x - point.x, after.y - point.y);
  const localLength = index === 0 ? outgoing : index === points.length - 1 ? incoming : (2 * incoming * outgoing) / Math.max(incoming + outgoing, 1e-12);
  return { x: direction.x / directionLength * localLength * tension, y: direction.y / directionLength * localLength * tension };
}

function segmentedCenterline(points: readonly Point[], tension: number): SegmentedCenterline {
  const start = points[0];
  if (!start) throw new Error("A captured stroke needs at least one centerline point.");
  const tangents = points.map((_, index) => tangentAt(points, index, tension));
  return {
    start,
    closed: false,
    segments: points.slice(1).map((to, index) => {
      if (tension === 0) return { kind: "line" as const, to };
      const from = points[index]!;
      const startTangent = tangents[index]!;
      const endTangent = tangents[index + 1]!;
      return {
        kind: "cubic" as const,
        control1: { x: from.x + startTangent.x / 3, y: from.y + startTangent.y / 3 },
        control2: { x: to.x - endTangent.x / 3, y: to.y - endTangent.y / 3 },
        to,
      };
    }),
  };
}

function centerlinePath(centerline: SegmentedCenterline): string {
  const commands = [`M${centerline.start.x} ${centerline.start.y}`];
  for (const segment of centerline.segments) {
    if (segment.kind === "line") commands.push(`L${segment.to.x} ${segment.to.y}`);
    else if (segment.kind === "quadratic") commands.push(`Q${segment.control.x} ${segment.control.y} ${segment.to.x} ${segment.to.y}`);
    else commands.push(`C${segment.control1.x} ${segment.control1.y} ${segment.control2.x} ${segment.control2.y} ${segment.to.x} ${segment.to.y}`);
  }
  return commands.join(" ");
}

function polylinePath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  return points.map((point, index) => `${index === 0 ? "M" : "L"}${Number(point.x.toFixed(3))} ${Number(point.y.toFixed(3))}`).join(" ");
}

function translatePoint(point: Point, offset: Point | undefined): Point {
  if (!offset || (offset.x === 0 && offset.y === 0)) return point;
  return { x: point.x + offset.x, y: point.y + offset.y };
}

function renderStroke(
  recording: StrokeRecording,
  raw: RawStroke,
  normalized: NormalizedStroke,
  pressure: ResolvedPressureStroke,
  options: CapturePreviewOptions,
  curve: CaptureCurveOptions,
): CapturePreviewStroke {
  const strokeOverride = options.strokeOverrides?.[raw.id];
  const offset = strokeOverride?.offset;
  const { pattern, left: leftPattern, right: rightPattern } = sidePatternsForStroke(raw, options, strokeOverride);
  const streamlined = streamlineStroke(normalized, curve.streamline);
  const { distances, u } = arcDistances(streamlined);
  const sampleLeftFactors = pressure.samples.map((sample, index) =>
    leftPattern === "pressure" ? sample.value : widthPatternFactor(leftPattern, u[index] ?? 0),
  );
  const sampleRightFactors = pressure.samples.map((sample, index) =>
    rightPattern === "pressure" ? sample.value : widthPatternFactor(rightPattern, u[index] ?? 0),
  );
  const patternedPressure: ResolvedPressureStroke = {
    ...pressure,
    id: `${pressure.id}:pattern:${leftPattern}:${rightPattern}`,
    samples: pressure.samples.map((sample, index) => ({
      ...sample,
      value: (sampleLeftFactors[index]! + sampleRightFactors[index]!) / 2,
    })),
  };
  const rawPoints = normalized.samples.map(({ point }) => translatePoint(point, offset));
  const streamlinedPoints = streamlined.samples.map(({ point }) => point);
  const values = patternedPressure.samples.map(({ value }) => value);
  const nominal = strokeOverride?.nominalWidth ?? (raw.captureToolState.nominalWidth || options.nominalWidth);
  const baseWidth = nominal * (options.widthScale ?? 1);
  const widthVariation = options.widthVariationOverride ?? strokeOverride?.widthVariation ?? widthVariationFrom(raw, options.widthVariation ?? DEFAULT_WIDTH_VARIATION);
  const rdpCandidates = rdpIndices(streamlinedPoints, values, u, curve.reductionTolerance, baseWidth * 2 * widthVariation * curve.pressureWeight);
  const spacedCandidates = enforceMinSpacing(rdpCandidates, streamlinedPoints, distances, curve.minControlSpacing);
  const indices = limitIndices(spacedCandidates, curve.maximumControlPoints, values);
  const overrides = new Map((options.manualEdits?.[captureEditKey(raw.id, options.renderer)] ?? []).map((override) => [override.sourceSampleId, override]));

  const reduced: NormalizedStroke = {
    ...streamlined,
    id: `${streamlined.id}:reduced`,
    samples: indices.map((index) => {
      const sample = streamlined.samples[index]!;
      const centerOverride = overrides.get(sample.sourceId)?.center;
      const basePoint = centerOverride ?? sample.point;
      return { ...sample, point: translatePoint(basePoint, offset) };
    }),
  };

  const baseLeftRadii = indices.map((index) =>
    sideHalfWidth(leftPattern, u[index] ?? 0, pressure.samples[index]?.value ?? 0.5, baseWidth, widthVariation),
  );
  const baseRightRadii = indices.map((index) =>
    sideHalfWidth(rightPattern, u[index] ?? 0, pressure.samples[index]?.value ?? 0.5, baseWidth, widthVariation),
  );
  const leftRadii = reduced.samples.map((sample, index) => overrides.get(sample.sourceId)?.leftRadius ?? baseLeftRadii[index] ?? 0);
  const rightRadii = reduced.samples.map((sample, index) => overrides.get(sample.sourceId)?.rightRadius ?? baseRightRadii[index] ?? 0);
  const hasManualRadiusEdits = reduced.samples.some((sample) => {
    const ov = overrides.get(sample.sourceId);
    return ov?.leftRadius !== undefined || ov?.rightRadius !== undefined;
  });
  const fill = strokeOverride?.color ?? fillFrom(raw.captureToolState.colorSelection);
  const controlColorOverrides = reduced.samples.map((sample) => overrides.get(sample.sourceId)?.color);
  const hasPerControlColors = controlColorOverrides.some((c) => c !== undefined && c.toLowerCase() !== fill.toLowerCase());
  const controls = editableControls(reduced.samples, leftRadii, rightRadii, controlColorOverrides);
  const reducedPoints = reduced.samples.map(({ point }) => point);
  const centerline = segmentedCenterline(reducedPoints, curve.curveTension);

  const resolvedControlLab = controlColorOverrides.map((c) => parseHexOklab(c ?? fill));
  const controlU = indices.map((index) => u[index] ?? 0);

  let contours;
  let renderedCenterlinePath: string;
  let controlPolygonPath = "";
  let normals: { readonly start: Point; readonly end: Point }[];
  let colorSpans: CaptureColoredSpan[] = [];

  if (options.renderer === "centerline-profile") {
    const hasSegments = centerline.segments.length > 0;
    const usesAnalyticalPreset = (leftPattern !== "pressure" || rightPattern !== "pressure") && !hasManualRadiusEdits;
    const asymmetric = leftPattern !== rightPattern || leftRadii.some((left, idx) => Math.abs(left - (rightRadii[idx] ?? left)) > 1e-9);
    const attachmentFor = (controlIndex: number) => hasSegments
      ? controlIndex === 0
        ? { kind: "segment-relative" as const, segmentIndex: 0, t: 0 }
        : { kind: "segment-relative" as const, segmentIndex: controlIndex - 1, t: 1 }
      : { kind: "normalized-arc-length" as const };

    const samplePressureAtU = (param: number): number => {
      const lastIdx = u.length - 1;
      if (lastIdx <= 0 || param <= 0) return pressure.samples[0]?.value ?? 0.5;
      if (param >= 1) return pressure.samples[lastIdx]?.value ?? 0.5;
      let hi = 1;
      while (hi < lastIdx && (u[hi] ?? 1) < param) hi += 1;
      const lo = hi - 1;
      const u0 = u[lo] ?? 0;
      const u1 = u[hi] ?? 1;
      const t = u1 - u0 <= 1e-12 ? 0 : (param - u0) / (u1 - u0);
      const p0 = pressure.samples[lo]?.value ?? 0.5;
      const p1 = pressure.samples[hi]?.value ?? 0.5;
      return p0 + (p1 - p0) * t;
    };

    let profile: WidthProfile;
    if (usesAnalyticalPreset) {
      // Cosine-clustered (Chebyshev) + uniform knots pack extra resolution near u=0 and u=1
      // so steep rounded noses (Capsule, Teardrop) and swells render as silky-smooth curves.
      const chebyshevSteps = 48;
      const knotUs: number[] = [];
      for (let step = 0; step <= chebyshevSteps; step += 1) {
        knotUs.push((1 - Math.cos((Math.PI * step) / chebyshevSteps)) / 2);
      }
      for (const cu of controlU) knotUs.push(cu);
      knotUs.sort((a, b) => a - b);
      const uniqueUs: number[] = [];
      for (const val of knotUs) {
        if (uniqueUs.length === 0 || val - uniqueUs.at(-1)! > 1e-5) uniqueUs.push(val);
      }
      if (uniqueUs[0]! > 0) uniqueUs[0] = 0;
      if (uniqueUs.at(-1)! < 1) uniqueUs[uniqueUs.length - 1] = 1;

      profile = asymmetric
        ? {
            kind: "asymmetric-knots",
            interpolation: "smooth",
            knots: uniqueUs.map((param) => {
              const p = samplePressureAtU(param);
              return {
                u: param,
                leftExtent: sideHalfWidth(leftPattern, param, p, baseWidth, widthVariation),
                rightExtent: sideHalfWidth(rightPattern, param, p, baseWidth, widthVariation),
                attachment: { kind: "normalized-arc-length" as const },
              };
            }),
          }
        : {
            kind: "knots",
            interpolation: "smooth",
            knots: uniqueUs.map((param) => {
              const p = samplePressureAtU(param);
              return {
                u: param,
                width: sideHalfWidth(leftPattern, param, p, baseWidth, widthVariation)
                  + sideHalfWidth(rightPattern, param, p, baseWidth, widthVariation),
                attachment: { kind: "normalized-arc-length" as const },
              };
            }),
          };
    } else {
      profile = asymmetric
        ? {
            kind: "asymmetric-knots",
            interpolation: "smooth",
            knots: indices.map((index, controlIndex) => ({
              u: u[index] ?? 0,
              leftExtent: leftRadii[controlIndex]!,
              rightExtent: rightRadii[controlIndex]!,
              attachment: attachmentFor(controlIndex),
            })),
          }
        : {
            kind: "knots",
            interpolation: "smooth",
            knots: indices.map((index, controlIndex) => ({
              u: u[index] ?? 0,
              width: leftRadii[controlIndex]! + rightRadii[controlIndex]!,
              attachment: attachmentFor(controlIndex),
            })),
          };
    }
    const model = createSegmentedProfileModel(centerline, profile, {
      id: `${raw.id}:capture-centerline-profile`,
      coordinateSpaceId: reduced.samples[0]?.coordinateSpaceId ?? "logical:unknown",
      sourceIds: [normalized.id, patternedPressure.id],
    });
    const profileContours = renderProfile(model, { cap: "round", join: "round", tolerance: curve.renderTolerance, maxSamples: curve.maximumSamples });
    contours = profileContours;
    renderedCenterlinePath = centerlinePath(centerline);
    normals = controls.map(({ leftHandle, rightHandle }) => ({ start: rightHandle, end: leftHandle }));
    if (hasPerControlColors && profileContours.samples.length >= 2) {
      const s: readonly EvaluatedProfileSample[] = profileContours.samples;
      colorSpans = buildRibbonColorSpans(
        s.map((pt) => pt.left),
        s.map((pt) => pt.right),
        s.map((pt) => pt.u),
        (param) => interpolateKnotColor(controlU, resolvedControlLab, param),
        curve.gradientStep,
        Math.max(s[0]!.leftExtent, s[0]!.rightExtent) * 2.5,
        Math.max(s.at(-1)!.leftExtent, s.at(-1)!.rightExtent) * 2.5,
      );
    }
  } else if (options.renderer === "dbsc") {
    const disks = ensureTwo(reduced.samples.map((sample, index) => ({ center: sample.point, radius: (leftRadii[index]! + rightRadii[index]!) / 2 })));
    const degree = Math.min(curve.degree, disks.length - 1);
    const model = createDbscModel(disks, { id: `${raw.id}:capture-dbsc`, degree, sourceIds: [normalized.id, patternedPressure.id] });
    const dbscContours = renderDbsc(model, { tolerance: curve.renderTolerance, baseSamples: curve.baseSamples, maxSamples: curve.maximumSamples });
    contours = dbscContours;
    renderedCenterlinePath = polylinePath(dbscContours.samples.map(({ center }) => center));
    controlPolygonPath = polylinePath(reducedPoints);
    const stride = Math.max(1, Math.ceil(dbscContours.samples.length / 18));
    normals = dbscContours.samples.flatMap((sample, index) =>
      index % stride === 0 || index === dbscContours.samples.length - 1
        ? [{ start: sample.envelope.right, end: sample.envelope.left }]
        : [],
    );
    if (hasPerControlColors && dbscContours.samples.length >= 2) {
      const s: readonly DbscSample[] = dbscContours.samples;
      const uEnd = s.at(-1)!.u || 1;
      const diskColors = ensureTwo(resolvedControlLab);
      colorSpans = buildRibbonColorSpans(
        s.map((pt) => pt.envelope.left),
        s.map((pt) => pt.envelope.right),
        s.map((pt) => pt.u / uEnd),
        (param) => evaluateClampedSplineColor(diskColors, degree, param),
        curve.gradientStep,
        s[0]!.radius * 2.5,
        s.at(-1)!.radius * 2.5,
      );
    }
  } else {
    const xbscControls = ensureTwo(reduced.samples.map((sample, index) => ({
      position: sample.point,
      leftRadius: leftRadii[index]!,
      rightRadius: rightRadii[index]!,
    })));
    const degree = Math.min(curve.degree, xbscControls.length - 1);
    const model = createXbscGeometryModel(xbscControls, {
      id: `${raw.id}:capture-xbsc`,
      degree,
      startCap: { kind: "circular" },
      endCap: { kind: "circular" },
      sourceIds: [normalized.id, patternedPressure.id],
    });
    const xbscContours = renderXbscGeometry(model, { tolerance: curve.renderTolerance, baseSamples: curve.baseSamples, maxSamples: curve.maximumSamples });
    contours = xbscContours;
    renderedCenterlinePath = polylinePath(xbscContours.samples.map(({ center }) => center));
    controlPolygonPath = polylinePath(reducedPoints);
    const stride = Math.max(1, Math.ceil(xbscContours.samples.length / 18));
    normals = xbscContours.samples.flatMap((sample, index) =>
      index % stride === 0 || index === xbscContours.samples.length - 1
        ? [{ start: sample.envelope.right, end: sample.envelope.left }]
        : [],
    );
    if (hasPerControlColors && xbscContours.samples.length >= 2) {
      const s: readonly XbscGeometrySample[] = xbscContours.samples;
      const uEnd = s.at(-1)!.u || 1;
      const ptColors = ensureTwo(resolvedControlLab);
      colorSpans = buildRibbonColorSpans(
        s.map((pt) => pt.envelope.left),
        s.map((pt) => pt.envelope.right),
        s.map((pt) => pt.u / uEnd),
        (param) => evaluateClampedSplineColor(ptColors, degree, param),
        curve.gradientStep,
        Math.max(s[0]!.leftRadius, s[0]!.rightRadius) * 2.5,
        Math.max(s.at(-1)!.leftRadius, s.at(-1)!.rightRadius) * 2.5,
      );
    }
  }

  const svg = adaptContoursToSvg(contours, { width: recording.surface.logicalWidth, height: recording.surface.logicalHeight, fill, precision: 3 });
  return {
    sourceStrokeId: raw.id,
    paths: svg.paths.map(({ d }) => d),
    colorSpans,
    fill,
    effectivePattern: pattern,
    effectiveLeftPattern: leftPattern,
    effectiveRightPattern: rightPattern,
    effectiveNominalWidth: nominal,
    effectiveWidthVariation: widthVariation,
    pressureSources: patternedPressure.samples.map(({ source }) => source),
    diagnostics: contours.diagnostics.map(({ code, severity, points = [] }) => ({
      code,
      severity: code === "geometry.self-intersection" ? "info" : severity,
      message: diagnosticMessage(code),
      points,
    })),
    rawPoints,
    reducedPoints,
    centerlinePath: renderedCenterlinePath,
    controlPolygonPath,
    widthProfile: indices.map((index, controlIndex) => ({ u: u[index] ?? 0, pressure: values[index] ?? 0, width: leftRadii[controlIndex]! + rightRadii[controlIndex]! })),
    normals,
    controls,
  };
}

function strokeOptionsKey(raw: RawStroke, options: CapturePreviewOptions, curve: CaptureCurveOptions): string {
  const strokeOverride = options.strokeOverrides?.[raw.id];
  const { pattern: effectivePattern, left: effectiveLeft, right: effectiveRight } = sidePatternsForStroke(raw, options, strokeOverride);
  const effectiveBaseWidth = (strokeOverride?.nominalWidth ?? (raw.captureToolState.nominalWidth || options.nominalWidth)) * (options.widthScale ?? 1);
  const effectiveVariation = options.widthVariationOverride ?? strokeOverride?.widthVariation ?? widthVariationFrom(raw, options.widthVariation ?? DEFAULT_WIDTH_VARIATION);
  return JSON.stringify([
    options.renderer,
    effectivePattern,
    effectiveLeft,
    effectiveRight,
    effectiveBaseWidth,
    effectiveVariation,
    curve.streamline,
    curve.reductionTolerance,
    curve.pressureWeight,
    curve.minControlSpacing,
    curve.maximumControlPoints,
    curve.velocitySmoothingWindow,
    curve.pressureResponse,
    curve.referenceSpeed,
    options.renderer === "centerline-profile" ? curve.curveTension : curve.degree,
    curve.renderTolerance,
    curve.gradientStep,
    options.renderer === "centerline-profile" ? 0 : curve.baseSamples,
    curve.maximumSamples,
  ]);
}

function surfaceKeyFor(recording: StrokeRecording): string {
  const { logicalWidth, logicalHeight, clientToLogical } = recording.surface;
  return `${logicalWidth}x${logicalHeight}:${clientToLogical ? clientToLogical.join(",") : "id"}`;
}

export function renderCaptureRecording(
  recording: StrokeRecording,
  options: CapturePreviewOptions,
  cache?: CaptureStrokeRenderCache,
): CapturePreviewResult {
  const curve = { ...DEFAULT_CAPTURE_CURVE_OPTIONS, ...options.curve };
  validateCurveOptions(curve);
  const widthVariation = options.widthVariation ?? DEFAULT_WIDTH_VARIATION;
  if (!(widthVariation >= 0 && widthVariation <= 1)) throw new RangeError("widthVariation must be in [0, 1]");
  if (options.widthVariationOverride !== undefined && !(options.widthVariationOverride >= 0 && options.widthVariationOverride <= 1)) throw new RangeError("widthVariationOverride must be in [0, 1]");
  if (options.widthScale !== undefined && (!(options.widthScale > 0) || !Number.isFinite(options.widthScale))) throw new RangeError("widthScale must be positive and finite");

  const surfaceKey = surfaceKeyFor(recording);
  const strokesToCompute: RawStroke[] = [];
  const cachedByStrokeId = new Map<string, CapturePreviewStroke>();

  if (cache) {
    for (const raw of recording.strokes) {
      const editKey = captureEditKey(raw.id, options.renderer);
      const edits = options.manualEdits?.[editKey];
      const strokeOverride = options.strokeOverrides?.[raw.id];
      const optsKey = strokeOptionsKey(raw, options, curve);
      const entry = cache.get(raw.id);
      if (
        entry &&
        entry.rawStroke === raw &&
        entry.surfaceKey === surfaceKey &&
        entry.optionsKey === optsKey &&
        entry.edits === edits &&
        entry.strokeOverride === strokeOverride
      ) {
        cachedByStrokeId.set(raw.id, entry.rendered);
      } else {
        strokesToCompute.push(raw);
      }
    }
  } else {
    strokesToCompute.push(...recording.strokes);
  }

  let normalizedId = `${recording.id}:normalized:0.1.0`;
  let pressureId = `${recording.id}:capture-pressure:0.2.0`;
  const computedByStrokeId = new Map<string, CapturePreviewStroke>();

  if (strokesToCompute.length > 0) {
    const partialRecording: StrokeRecording = strokesToCompute.length === recording.strokes.length
      ? recording
      : { ...recording, strokes: strokesToCompute };
    const normalized = normalizeClientToLogical(partialRecording);
    const pressure = resolveCapturePressure(partialRecording, curve);
    normalizedId = normalized.id;
    pressureId = pressure.id;
    const rawById = new Map(strokesToCompute.map((stroke) => [stroke.id, stroke]));
    const pressureById = new Map(pressure.strokes.map((stroke) => [stroke.sourceStrokeId, stroke]));
    for (const normalizedStroke of normalized.strokes) {
      const raw = rawById.get(normalizedStroke.sourceStrokeId)!;
      const pressureStroke = pressureById.get(normalizedStroke.sourceStrokeId)!;
      const rendered = renderStroke(recording, raw, normalizedStroke, pressureStroke, options, curve);
      computedByStrokeId.set(raw.id, rendered);
      if (cache) {
        const editKey = captureEditKey(raw.id, options.renderer);
        cache.set(raw.id, {
          rawStroke: raw,
          surfaceKey,
          optionsKey: strokeOptionsKey(raw, options, curve),
          edits: options.manualEdits?.[editKey],
          strokeOverride: options.strokeOverrides?.[raw.id],
          rendered,
        });
      }
    }
  }

  if (cache) {
    const activeIds = new Set(recording.strokes.map(({ id }) => id));
    for (const key of cache.keys()) {
      if (!activeIds.has(key)) cache.delete(key);
    }
  }

  const strokes = recording.strokes.map((raw) => cachedByStrokeId.get(raw.id) ?? computedByStrokeId.get(raw.id)!);
  return {
    kind: "capture-render-preview",
    strokes,
    provenance: {
      processorId: "preview.capture-variable-stroke",
      processorVersion: "0.5.0",
      options: { ...options, widthVariation, curve, mousePressure: "velocity-inferred-recursive", widthMeaning: "total-diameter", strokeStyle: "pointer-down-snapshot" },
      sourceIds: [recording.id, normalizedId, pressureId, ...strokes.map(({ sourceStrokeId }) => sourceStrokeId)],
    },
  };
}
