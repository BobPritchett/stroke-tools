import type { CaptureColorSelection, Point, RawStroke, StrokeRecording } from "stroke-tools/data";
import {
  calculateVelocity,
  inferPressureFromVelocity,
  normalizeClientToLogical,
  type NormalizedStroke,
  type ResolvedPressureResult,
  type ResolvedPressureStroke,
} from "stroke-tools/input";
import { createXbscGeometryModel, renderXbscGeometry } from "stroke-tools/render";
import { createDbscModel, renderDbsc } from "stroke-tools/render/dbsc";
import { adaptContoursToSvg, createSegmentedProfileModel, renderProfile, type SegmentedCenterline } from "stroke-tools/render/profile";

export type CaptureRendererKind = "centerline-profile" | "dbsc" | "xbsc";
export type WidthPatternId = "pressure" | "thin-thick" | "thin-thick-thin" | "thick-thin";
export type CaptureColorId = "default" | "black" | "red" | "blue" | "green" | "yellow" | "brown";

export interface CaptureControlOverride {
  readonly sourceSampleId: string;
  readonly center?: Point;
  readonly leftRadius?: number;
  readonly rightRadius?: number;
}

export type CaptureManualEdits = Readonly<Record<string, readonly CaptureControlOverride[]>>;

export function captureEditKey(sourceStrokeId: string, renderer: CaptureRendererKind): string {
  return `${sourceStrokeId}::${renderer}`;
}

export const CAPTURE_RENDERERS: readonly { readonly id: CaptureRendererKind; readonly label: string; readonly description: string }[] = [
  { id: "centerline-profile", label: "Centerline", description: "Editable spine + width profile" },
  { id: "dbsc", label: "DBSC", description: "Disk B-spline envelope" },
  { id: "xbsc", label: "XBSC", description: "Independent-side B-spline" },
];

export const WIDTH_PATTERNS: readonly { readonly id: WidthPatternId; readonly label: string; readonly preview: readonly number[] }[] = [
  { id: "pressure", label: "Pressure", preview: [0.5, 0.5, 0.5, 0.5, 0.5] },
  { id: "thin-thick", label: "Thin → thick", preview: [0, 0.25, 0.5, 0.75, 1] },
  { id: "thin-thick-thin", label: "Thin → thick → thin", preview: [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0] },
  { id: "thick-thin", label: "Thick → thin", preview: [1, 0.75, 0.5, 0.25, 0] },
];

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
  /** Perfect-freehand-style recursive input streamlining. Zero preserves every point. */
  readonly streamline: number;
  readonly reductionTolerance: number;
  /** Width error, in nominal-width units, considered by the spatial simplifier. */
  readonly pressureWeight: number;
  readonly maximumControlPoints: number;
  readonly velocitySmoothingWindow: number;
  /** Recursive pressure rate, scaled by logical travel / nominal width. */
  readonly pressureResponse: number;
  readonly referenceSpeed: number;
  /** Zero uses line segments; one uses the full local cubic tangent. */
  readonly curveTension: number;
  readonly degree: 2 | 3 | 4;
  readonly renderTolerance: number;
  readonly baseSamples: number;
  readonly maximumSamples: number;
}

export const DEFAULT_CAPTURE_CURVE_OPTIONS: CaptureCurveOptions = Object.freeze({
  streamline: 0.55,
  reductionTolerance: 1.5,
  pressureWeight: 1,
  maximumControlPoints: 40,
  velocitySmoothingWindow: 3,
  pressureResponse: 0.275,
  referenceSpeed: 1600,
  curveTension: 0.7,
  degree: 3,
  renderTolerance: 0.45,
  baseSamples: 20,
  maximumSamples: 1024,
});

export const DEFAULT_WIDTH_VARIATION = 0.75;

export interface CapturePreviewOptions {
  readonly renderer: CaptureRendererKind;
  readonly widthPattern: WidthPatternId;
  readonly nominalWidth: number;
  /** Symmetric variation around nominalWidth; 0.75 means 25% to 175%. */
  readonly widthVariation?: number;
  /** Optional Lab-style review override; captured per-stroke patterns remain the default. */
  readonly widthPatternOverride?: WidthPatternId;
  /** Optional Lab-style review override; captured per-stroke variation remains the default. */
  readonly widthVariationOverride?: number;
  /** Multiplier over each captured stroke's immutable base diameter. */
  readonly widthScale?: number;
  readonly color: CaptureColorId;
  readonly curve?: Partial<CaptureCurveOptions>;
  readonly manualEdits?: CaptureManualEdits;
}

export interface CaptureEditableControl {
  readonly sourceSampleId: string;
  readonly center: Point;
  readonly leftRadius: number;
  readonly rightRadius: number;
  readonly leftHandle: Point;
  readonly rightHandle: Point;
}

export interface CapturePreviewStroke {
  readonly sourceStrokeId: string;
  readonly paths: readonly string[];
  readonly fill: string;
  readonly pressureSources: readonly string[];
  readonly diagnostics: readonly { readonly code: string; readonly severity: string; readonly message: string; readonly points: readonly Point[] }[];
  readonly rawPoints: readonly Point[];
  readonly reducedPoints: readonly Point[];
  readonly centerlinePath: string;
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
    readonly options: CapturePreviewOptions & { readonly curve: CaptureCurveOptions; readonly mousePressure: "velocity-inferred-recursive"; readonly widthMeaning: "total-diameter"; readonly strokeStyle: "pointer-down-snapshot" };
    readonly sourceIds: readonly string[];
  };
}

export function widthPatternFactor(pattern: WidthPatternId, u: number): number {
  const clamped = Math.max(0, Math.min(1, u));
  if (pattern === "thin-thick") return clamped;
  if (pattern === "thick-thin") return 1 - clamped;
  if (pattern === "thin-thick-thin") return Math.sin(Math.PI * clamped);
  return 0.5;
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
  if (!Number.isInteger(options.maximumControlPoints) || options.maximumControlPoints < 2) throw new RangeError("maximumControlPoints must be an integer of at least 2");
  if (!Number.isInteger(options.velocitySmoothingWindow) || options.velocitySmoothingWindow < 1) throw new RangeError("velocitySmoothingWindow must be a positive integer");
  if (!(options.pressureResponse > 0 && options.pressureResponse <= 1)) throw new RangeError("pressureResponse must be in (0, 1]");
  if (!(options.referenceSpeed > 0)) throw new RangeError("referenceSpeed must be positive");
  if (!(options.curveTension >= 0 && options.curveTension <= 1)) throw new RangeError("curveTension must be in [0, 1]");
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
  const strokes: ResolvedPressureStroke[] = normalized.strokes.map((stroke) => {
    const raw = recording.strokes.find(({ id }) => id === stroke.sourceStrokeId)!;
    const inferredStroke = inferred.strokes.find(({ sourceStrokeId }) => sourceStrokeId === stroke.sourceStrokeId)!;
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

function arcParameters(stroke: NormalizedStroke): number[] {
  const distances = [0];
  for (let index = 1; index < stroke.samples.length; index += 1) {
    const previous = stroke.samples[index - 1]!.point;
    const point = stroke.samples[index]!.point;
    distances.push(distances[index - 1]! + Math.hypot(point.x - previous.x, point.y - previous.y));
  }
  const total = distances.at(-1) ?? 0;
  return distances.map((distance) => total === 0 ? 0 : distance / total);
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  if (denominator === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function streamlineStroke(stroke: NormalizedStroke, amount: number): NormalizedStroke {
  if (stroke.samples.length <= 2 || amount === 0) return stroke;
  const interpolation = 0.15 + (1 - amount) * 0.85;
  let previous = stroke.samples[0]!.point;
  return {
    ...stroke,
    id: `${stroke.id}:streamline:${amount}`,
    samples: stroke.samples.map((sample, index) => {
      if (index === 0 || index === stroke.samples.length - 1) {
        previous = sample.point;
        return sample;
      }
      previous = {
        x: previous.x + (sample.point.x - previous.x) * interpolation,
        y: previous.y + (sample.point.y - previous.y) * interpolation,
      };
      return { ...sample, point: previous };
    }),
  };
}

function rdpIndices(points: readonly Point[], values: readonly number[], u: readonly number[], tolerance: number, pressureScale: number): number[] {
  if (points.length <= 2 || tolerance <= 0) return points.map((_, index) => index);
  const retained = new Set([0, points.length - 1]);
  const visit = (start: number, end: number) => {
    let furthest = -1;
    let distance = tolerance;
    for (let index = start + 1; index < end; index += 1) {
      const denominator = (u[end] ?? 0) - (u[start] ?? 0);
      const t = denominator === 0 ? 0 : ((u[index] ?? 0) - (u[start] ?? 0)) / denominator;
      const interpolated = (values[start] ?? 0) + ((values[end] ?? 0) - (values[start] ?? 0)) * t;
      const spatialError = pointSegmentDistance(points[index]!, points[start]!, points[end]!);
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

function widthPatternFrom(raw: RawStroke, fallback: WidthPatternId): WidthPatternId {
  const value = raw.captureToolState.settings?.widthPattern;
  return WIDTH_PATTERNS.some(({ id }) => id === value) ? value as WidthPatternId : fallback;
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

function editableControls(
  samples: readonly { readonly sourceId: string; readonly point: Point }[],
  leftRadii: readonly number[],
  rightRadii: readonly number[],
): CaptureEditableControl[] {
  const points = samples.map(({ point }) => point);
  return samples.map((sample, index) => {
    const point = sample.point;
    const before = points[Math.max(0, index - 1)]!;
    const after = points[Math.min(points.length - 1, index + 1)]!;
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const length = Math.hypot(dx, dy) || 1;
    const normal = { x: -dy / length, y: dx / length };
    const leftRadius = leftRadii[index] ?? 0;
    const rightRadius = rightRadii[index] ?? 0;
    return {
      sourceSampleId: sample.sourceId,
      center: point,
      leftRadius,
      rightRadius,
      leftHandle: { x: point.x + normal.x * leftRadius, y: point.y + normal.y * leftRadius },
      rightHandle: { x: point.x - normal.x * rightRadius, y: point.y - normal.y * rightRadius },
    };
  });
}

function diagnosticMessage(code: string): string {
  const messages: Readonly<Record<string, string>> = {
    "geometry.cusp": "The centerline reverses sharply enough to create a cusp.",
    "geometry.self-intersection": "The unresolved numerical outline crosses itself.",
    "geometry.degenerate-trajectory": "A zero-length trajectory was rendered as a nib-shaped mark.",
    "geometry.offset-fold": "An offset side folds over itself near a tight turn.",
    "geometry.invalid-radius": "A derived radius is invalid and needs different model inputs.",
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

function renderStroke(
  recording: StrokeRecording,
  raw: RawStroke,
  normalized: NormalizedStroke,
  pressure: ResolvedPressureStroke,
  options: CapturePreviewOptions,
  curve: CaptureCurveOptions,
): CapturePreviewStroke {
  const pattern = options.renderer === "centerline-profile" ? options.widthPatternOverride ?? widthPatternFrom(raw, options.widthPattern) : "pressure";
  const streamlined = streamlineStroke(normalized, curve.streamline);
  const u = arcParameters(streamlined);
  const patternedPressure: ResolvedPressureStroke = {
    ...pressure,
    id: `${pressure.id}:pattern:${pattern}`,
    samples: pressure.samples.map((sample, index) => ({
      ...sample,
      // An explicit Illustrator-like width profile is the envelope. It must not
      // be crushed by a second, hidden pressure multiplier.
      value: pattern === "pressure" ? sample.value : widthPatternFactor(pattern, u[index] ?? 0),
    })),
  };
  const rawPoints = normalized.samples.map(({ point }) => point);
  const streamlinedPoints = streamlined.samples.map(({ point }) => point);
  const values = patternedPressure.samples.map(({ value }) => value);
  const baseWidth = (raw.captureToolState.nominalWidth || options.nominalWidth) * (options.widthScale ?? 1);
  const widthVariation = options.widthVariationOverride ?? widthVariationFrom(raw, options.widthVariation ?? DEFAULT_WIDTH_VARIATION);
  const candidates = rdpIndices(streamlinedPoints, values, u, curve.reductionTolerance, baseWidth * 2 * widthVariation * curve.pressureWeight);
  const indices = limitIndices(candidates, curve.maximumControlPoints, values);
  const overrides = new Map((options.manualEdits?.[captureEditKey(raw.id, options.renderer)] ?? []).map((override) => [override.sourceSampleId, override]));
  const reduced: NormalizedStroke = {
    ...streamlined,
    id: `${streamlined.id}:reduced`,
    samples: indices.map((index) => {
      const sample = streamlined.samples[index]!;
      const center = overrides.get(sample.sourceId)?.center;
      return center === undefined ? sample : { ...sample, point: center };
    }),
  };
  const baseRadii = indices.map((index) => widthFromPressure(baseWidth, widthVariation, values[index] ?? 0.5) / 2);
  const leftRadii = reduced.samples.map((sample, index) => overrides.get(sample.sourceId)?.leftRadius ?? baseRadii[index] ?? 0);
  const rightRadii = reduced.samples.map((sample, index) => overrides.get(sample.sourceId)?.rightRadius ?? baseRadii[index] ?? 0);
  const controls = editableControls(reduced.samples, leftRadii, rightRadii);
  const fill = fillFrom(raw.captureToolState.colorSelection);
  const centerline = segmentedCenterline(reduced.samples.map(({ point }) => point), curve.curveTension);
  let contours;
  if (options.renderer === "centerline-profile") {
    const model = createSegmentedProfileModel(centerline, {
      kind: "knots",
      interpolation: "linear",
      knots: indices.map((index, controlIndex) => ({
        u: u[index] ?? 0,
        width: leftRadii[controlIndex]! + rightRadii[controlIndex]!,
        attachment: { kind: "normalized-arc-length" as const },
      })),
    }, {
      id: `${raw.id}:capture-centerline-profile`,
      coordinateSpaceId: reduced.samples[0]?.coordinateSpaceId ?? "logical:unknown",
      sourceIds: [normalized.id, patternedPressure.id],
    });
    contours = renderProfile(model, { cap: "round", join: "round", tolerance: curve.renderTolerance, maxSamples: curve.maximumSamples });
  } else if (options.renderer === "dbsc") {
    const disks = ensureTwo(reduced.samples.map((sample, index) => ({ center: sample.point, radius: (leftRadii[index]! + rightRadii[index]!) / 2 })));
    const model = createDbscModel(disks, { id: `${raw.id}:capture-dbsc`, degree: Math.min(curve.degree, disks.length - 1), sourceIds: [normalized.id, patternedPressure.id] });
    contours = renderDbsc(model, { tolerance: curve.renderTolerance, baseSamples: curve.baseSamples, maxSamples: curve.maximumSamples });
  } else {
    const xbscControls = ensureTwo(reduced.samples.map((sample, index) => {
      return { position: sample.point, leftRadius: leftRadii[index]!, rightRadius: rightRadii[index]! };
    }));
    const model = createXbscGeometryModel(xbscControls, { id: `${raw.id}:capture-xbsc`, degree: Math.min(curve.degree, xbscControls.length - 1), startCap: { kind: "circular" }, endCap: { kind: "circular" }, sourceIds: [normalized.id, patternedPressure.id] });
    contours = renderXbscGeometry(model, { tolerance: curve.renderTolerance, baseSamples: curve.baseSamples, maxSamples: curve.maximumSamples });
  }
  const svg = adaptContoursToSvg(contours, { width: recording.surface.logicalWidth, height: recording.surface.logicalHeight, fill, precision: 3 });
  return {
    sourceStrokeId: raw.id,
    paths: svg.paths.map(({ d }) => d),
    fill,
    pressureSources: patternedPressure.samples.map(({ source }) => source),
    diagnostics: contours.diagnostics.map(({ code, severity, points = [] }) => ({ code, severity, message: diagnosticMessage(code), points })),
    rawPoints,
    reducedPoints: reduced.samples.map(({ point }) => point),
    centerlinePath: centerlinePath(centerline),
    widthProfile: indices.map((index, controlIndex) => ({ u: u[index] ?? 0, pressure: values[index] ?? 0, width: leftRadii[controlIndex]! + rightRadii[controlIndex]! })),
    normals: controls.map(({ leftHandle, rightHandle }) => ({ start: rightHandle, end: leftHandle })),
    controls,
  };
}

export function renderCaptureRecording(recording: StrokeRecording, options: CapturePreviewOptions): CapturePreviewResult {
  const curve = { ...DEFAULT_CAPTURE_CURVE_OPTIONS, ...options.curve };
  validateCurveOptions(curve);
  const widthVariation = options.widthVariation ?? DEFAULT_WIDTH_VARIATION;
  if (!(widthVariation >= 0 && widthVariation <= 1)) throw new RangeError("widthVariation must be in [0, 1]");
  if (options.widthVariationOverride !== undefined && !(options.widthVariationOverride >= 0 && options.widthVariationOverride <= 1)) throw new RangeError("widthVariationOverride must be in [0, 1]");
  if (options.widthScale !== undefined && (!(options.widthScale > 0) || !Number.isFinite(options.widthScale))) throw new RangeError("widthScale must be positive and finite");
  const normalized = normalizeClientToLogical(recording);
  const pressure = resolveCapturePressure(recording, curve);
  const strokes = normalized.strokes.map((normalizedStroke) => renderStroke(
    recording,
    recording.strokes.find(({ id }) => id === normalizedStroke.sourceStrokeId)!,
    normalizedStroke,
    pressure.strokes.find(({ sourceStrokeId }) => sourceStrokeId === normalizedStroke.sourceStrokeId)!,
    options,
    curve,
  ));
  return {
    kind: "capture-render-preview",
    strokes,
    provenance: {
      processorId: "preview.capture-variable-stroke",
      processorVersion: "0.5.0",
      options: { ...options, widthVariation, curve, mousePressure: "velocity-inferred-recursive", widthMeaning: "total-diameter", strokeStyle: "pointer-down-snapshot" },
      sourceIds: [recording.id, normalized.id, pressure.id, ...strokes.map(({ sourceStrokeId }) => sourceStrokeId)],
    },
  };
}
