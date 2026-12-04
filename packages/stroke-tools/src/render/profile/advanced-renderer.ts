import type { Point } from "../../data/types.js";
import type { NumericalContour, RenderDiagnostic } from "../types.js";
import type {
  AffineTransform,
  ArcLengthSample,
  CenterlineSegment,
  EvaluatedProfileSample,
  ProfileContourResult,
  ProfileDiagnosticCode,
  ProfileKnotAttachment,
  ProfileRendererOptions,
  SegmentedProfileModel,
  WidthProfile,
} from "./advanced-types.js";

export const PROFILE_RENDERER_ID = "render.profile.segmented" as const;
export const PROFILE_RENDERER_VERSION = "0.1.0" as const;

const DEGENERATE_EXTENT_EPSILON = 1e-6;
/** Dimensionless dot-product reversal tolerance (~2.56 deg from an exact 180 deg reversal). */
const CUSP_REVERSAL_EPSILON = 1e-3;

const DEFAULT_OPTIONS: ProfileRendererOptions = {
  cap: "round",
  join: "round",
  miterLimit: 4,
  fillRule: "nonzero",
  tolerance: 0.25,
  maxDepth: 12,
  maxSamples: 4096,
  roundSegments: 16,
  transform: null,
  transformBehavior: "scale-profile",
};

interface FlatSample {
  readonly sourcePoint: Point;
  readonly segmentIndex: number;
  readonly segmentT: number;
}

interface Extents {
  readonly leftExtent: number;
  readonly rightExtent: number;
}

function resolveOptions(options: Partial<ProfileRendererOptions>): ProfileRendererOptions {
  const resolved: ProfileRendererOptions = {
    cap: options.cap ?? DEFAULT_OPTIONS.cap,
    join: options.join ?? DEFAULT_OPTIONS.join,
    miterLimit: options.miterLimit ?? DEFAULT_OPTIONS.miterLimit,
    fillRule: options.fillRule ?? DEFAULT_OPTIONS.fillRule,
    tolerance: options.tolerance ?? DEFAULT_OPTIONS.tolerance,
    maxDepth: options.maxDepth ?? DEFAULT_OPTIONS.maxDepth,
    maxSamples: options.maxSamples ?? DEFAULT_OPTIONS.maxSamples,
    roundSegments: options.roundSegments ?? DEFAULT_OPTIONS.roundSegments,
    transform: options.transform ?? DEFAULT_OPTIONS.transform,
    transformBehavior: options.transformBehavior ?? DEFAULT_OPTIONS.transformBehavior,
  };
  if (!(resolved.tolerance > 0) || !Number.isFinite(resolved.tolerance)) throw new RangeError("Profile tolerance must be positive and finite");
  if (!(resolved.miterLimit >= 1) || !Number.isFinite(resolved.miterLimit)) throw new RangeError("Profile miterLimit must be finite and at least 1");
  if (!Number.isInteger(resolved.maxDepth) || resolved.maxDepth < 1) throw new RangeError("Profile maxDepth must be a positive integer");
  if (!Number.isInteger(resolved.maxSamples) || resolved.maxSamples < 2) throw new RangeError("Profile maxSamples must be at least 2");
  if (!Number.isInteger(resolved.roundSegments) || resolved.roundSegments < 4) throw new RangeError("Profile roundSegments must be at least 4");
  if (resolved.transform && !resolved.transform.every(Number.isFinite)) throw new RangeError("Profile transform must contain finite values");
  return resolved;
}

function transformPoint(point: Point, matrix: AffineTransform | null): Point {
  if (!matrix) return { x: point.x, y: point.y };
  const [a, b, c, d, e, f] = matrix;
  return { x: a * point.x + c * point.y + e, y: b * point.x + d * point.y + f };
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function evaluateSegment(start: Point, segment: CenterlineSegment, t: number): Point {
  if (segment.kind === "line") return lerpPoint(start, segment.to, t);
  if (segment.kind === "quadratic") {
    const first = lerpPoint(start, segment.control, t);
    const second = lerpPoint(segment.control, segment.to, t);
    return lerpPoint(first, second, t);
  }
  const first = lerpPoint(start, segment.control1, t);
  const second = lerpPoint(segment.control1, segment.control2, t);
  const third = lerpPoint(segment.control2, segment.to, t);
  return lerpPoint(lerpPoint(first, second, t), lerpPoint(second, third, t), t);
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy);
}

function intervalFlatness(start: Point, segment: CenterlineSegment, from: number, to: number): number {
  if (segment.kind === "line") return 0;
  const chordStart = evaluateSegment(start, segment, from);
  const chordEnd = evaluateSegment(start, segment, to);
  return Math.max(
    pointSegmentDistance(evaluateSegment(start, segment, from + (to - from) * 0.25), chordStart, chordEnd),
    pointSegmentDistance(evaluateSegment(start, segment, from + (to - from) * 0.5), chordStart, chordEnd),
    pointSegmentDistance(evaluateSegment(start, segment, from + (to - from) * 0.75), chordStart, chordEnd),
  );
}

function flattenCenterline(
  model: SegmentedProfileModel,
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): FlatSample[] {
  const transformScale = options.transform
    ? Math.max(
        Math.hypot(options.transform[0], options.transform[1]),
        Math.hypot(options.transform[2], options.transform[3]),
      )
    : 1;
  const sourceTolerance = options.tolerance / Math.max(transformScale, 1e-12);
  const samples: FlatSample[] = [{ sourcePoint: model.centerline.start, segmentIndex: 0, segmentT: 0 }];
  let limitReported = false;
  let start = model.centerline.start;
  for (const [segmentIndex, segment] of model.centerline.segments.entries()) {
    const visit = (from: number, to: number, depth: number): void => {
      if (samples.length >= options.maxSamples) {
        if (!limitReported) {
          diagnostics.push({ code: "runtime.complexity-limit", severity: "error", details: { maxSamples: options.maxSamples } });
          limitReported = true;
        }
        if (to === 1) samples[samples.length - 1] = {
          sourcePoint: evaluateSegment(start, segment, 1),
          segmentIndex,
          segmentT: 1,
        };
        return;
      }
      const error = intervalFlatness(start, segment, from, to);
      if (error > sourceTolerance && depth < options.maxDepth) {
        const middle = (from + to) / 2;
        visit(from, middle, depth + 1);
        visit(middle, to, depth + 1);
        return;
      }
      if (error > sourceTolerance) diagnostics.push({
        code: "approximation.tolerance-not-met",
        severity: "warning",
        details: { segmentIndex, from, to, measuredError: error, tolerance: sourceTolerance },
      });
      samples.push({ sourcePoint: evaluateSegment(start, segment, to), segmentIndex, segmentT: to });
    };
    visit(0, 1, 0);
    start = segment.to;
  }
  if (model.centerline.closed && Math.hypot(start.x - model.centerline.start.x, start.y - model.centerline.start.y) > sourceTolerance) {
    samples.push({ sourcePoint: model.centerline.start, segmentIndex: model.centerline.segments.length, segmentT: 1 });
  }
  return samples;
}

function withArcLength(samples: readonly FlatSample[], matrix: AffineTransform | null): ArcLengthSample[] {
  let distance = 0;
  const distances = samples.map((sample, index) => {
    const previous = samples[index - 1];
    if (previous) distance += Math.hypot(sample.sourcePoint.x - previous.sourcePoint.x, sample.sourcePoint.y - previous.sourcePoint.y);
    return distance;
  });
  return samples.map((sample, index) => ({
    point: transformPoint(sample.sourcePoint, matrix),
    sourcePoint: sample.sourcePoint,
    distance: distances[index]!,
    u: distance === 0 ? 0 : distances[index]! / distance,
    segmentIndex: sample.segmentIndex,
    segmentT: sample.segmentT,
  }));
}

interface ResolvedKnot {
  readonly u: number;
  readonly leftExtent: number;
  readonly rightExtent: number;
}

function indexSamplesBySegment(samples: readonly ArcLengthSample[]): Map<number, ArcLengthSample[]> {
  const bySegment = new Map<number, ArcLengthSample[]>();
  for (const sample of samples) {
    let list = bySegment.get(sample.segmentIndex);
    if (!list) {
      list = [];
      bySegment.set(sample.segmentIndex, list);
    }
    list.push(sample);
  }
  return bySegment;
}

function distanceForAttachment(
  attachment: ProfileKnotAttachment,
  bySegment: ReadonlyMap<number, readonly ArcLengthSample[]>,
  totalLength: number,
): number | undefined {
  if (attachment.kind === "normalized-arc-length") return undefined;
  if (attachment.kind === "absolute-distance") return Math.min(totalLength, attachment.distance);
  const rawSegmentSamples = bySegment.get(attachment.segmentIndex) ?? [];
  const segmentSamples = [...rawSegmentSamples];
  if (attachment.segmentIndex > 0) {
    const prevSegment = bySegment.get(attachment.segmentIndex - 1);
    const prevEnd = prevSegment?.at(-1);
    if (prevEnd && prevEnd.segmentT === 1) {
      segmentSamples.unshift({ ...prevEnd, segmentIndex: attachment.segmentIndex, segmentT: 0 });
    }
  }
  if (segmentSamples.length === 0) return 0;
  const afterIndex = segmentSamples.findIndex(({ segmentT }) => segmentT >= attachment.t);
  if (afterIndex <= 0) return segmentSamples[0]!.distance;
  const after = segmentSamples[afterIndex]!;
  const before = segmentSamples[afterIndex - 1]!;
  const span = after.segmentT - before.segmentT;
  const ratio = span <= 1e-12 ? 0 : (attachment.t - before.segmentT) / span;
  return before.distance + (after.distance - before.distance) * ratio;
}

function resolveKnots(
  profile: Extract<WidthProfile, { kind: "knots" | "asymmetric-knots" }>,
  samples: readonly ArcLengthSample[],
  totalLength: number,
): ResolvedKnot[] {
  const bySegment = indexSamplesBySegment(samples);
  const resolveU = (knotU: number, attachment: ProfileKnotAttachment): number => {
    const attachedDistance = distanceForAttachment(attachment, bySegment, totalLength);
    return attachedDistance === undefined || totalLength === 0 ? knotU : attachedDistance / totalLength;
  };
  if (profile.kind === "knots") {
    return profile.knots
      .map((knot, index) => ({ u: resolveU(knot.u, knot.attachment), leftExtent: knot.width / 2, rightExtent: knot.width / 2, index }))
      .sort((a, b) => a.u - b.u || a.index - b.index);
  }
  return profile.knots
    .map((knot, index) => ({ u: resolveU(knot.u, knot.attachment), leftExtent: knot.leftExtent, rightExtent: knot.rightExtent, index }))
    .sort((a, b) => a.u - b.u || a.index - b.index);
}

/** Fritsch-Carlson monotone cubic Hermite tangents for C1 overshoot-free width interpolation. */
function monotoneTangents(uValues: readonly number[], yValues: readonly number[]): Float64Array {
  const n = uValues.length;
  const tangentsOut = new Float64Array(n);
  if (n < 2) return tangentsOut;
  const h = new Float64Array(n - 1);
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    const du = uValues[i + 1]! - uValues[i]!;
    h[i] = du;
    d[i] = du <= 1e-12 ? 0 : (yValues[i + 1]! - yValues[i]!) / du;
  }
  tangentsOut[0] = d[0]!;
  tangentsOut[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i += 1) {
    const d0 = d[i - 1]!;
    const d1 = d[i]!;
    if (d0 * d1 <= 0) {
      tangentsOut[i] = 0;
    } else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      tangentsOut[i] = (w1 + w2) / (w1 / d0 + w2 / d1);
    }
  }
  // Enforce monotonic endpoint tangents so tips never overshoot below zero or above peak.
  if (n > 2) {
    const d0 = d[0]!;
    const m0 = tangentsOut[0]!;
    if (d0 === 0) tangentsOut[0] = 0;
    else if (Math.abs(m0) > 3 * Math.abs(d0)) tangentsOut[0] = 3 * d0;
    const dn = d[n - 2]!;
    const mn = tangentsOut[n - 1]!;
    if (dn === 0) tangentsOut[n - 1] = 0;
    else if (Math.abs(mn) > 3 * Math.abs(dn)) tangentsOut[n - 1] = 3 * dn;
  }
  return tangentsOut;
}

function evalHermite(y0: number, y1: number, m0: number, m1: number, du: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return Math.max(0, h00 * y0 + h10 * du * m0 + h01 * y1 + h11 * du * m1);
}

interface ProfileEvaluatorBundle {
  readonly evaluate: (sample: ArcLengthSample) => Extents;
  readonly knotUs: readonly number[];
}

function createProfileEvaluator(
  profile: WidthProfile,
  samples: readonly ArcLengthSample[],
  totalLength: number,
): ProfileEvaluatorBundle {
  if (profile.kind === "constant") {
    const extent = profile.width / 2;
    return { evaluate: () => ({ leftExtent: extent, rightExtent: extent }), knotUs: [] };
  }
  if (profile.kind === "taper") {
    return {
      evaluate: (sample) => {
        const t = profile.easing === "smoothstep" ? sample.u * sample.u * (3 - 2 * sample.u) : sample.u;
        const width = profile.startWidth + (profile.endWidth - profile.startWidth) * t;
        return { leftExtent: width / 2, rightExtent: width / 2 };
      },
      knotUs: [],
    };
  }
  if (profile.kind === "knots" || profile.kind === "asymmetric-knots") {
    const resolved = resolveKnots(profile, samples, totalLength);
    const knotUs = resolved.map((k) => k.u);
    const smooth = profile.interpolation === "smooth" && resolved.length >= 2;
    const leftTangents = smooth
      ? monotoneTangents(knotUs, resolved.map((k) => k.leftExtent))
      : null;
    const rightTangents = smooth
      ? monotoneTangents(knotUs, resolved.map((k) => k.rightExtent))
      : null;
    let cursor = 0;
    return {
      knotUs,
      evaluate: (sample) => {
        const u = sample.u;
        if (u <= resolved[0]!.u) return { leftExtent: resolved[0]!.leftExtent, rightExtent: resolved[0]!.rightExtent };
        const last = resolved.at(-1)!;
        if (u >= last.u) return { leftExtent: last.leftExtent, rightExtent: last.rightExtent };
        if (cursor > 0 && resolved[cursor - 1]!.u > u) cursor = 0;
        while (cursor < resolved.length - 1 && resolved[cursor]!.u < u) cursor += 1;
        const rightIndex = Math.max(1, cursor);
        const leftIndex = rightIndex - 1;
        const left = resolved[leftIndex]!;
        const right = resolved[rightIndex]!;
        const span = right.u - left.u;
        const t = span <= 1e-12 ? 0 : (u - left.u) / span;
        if (smooth && leftTangents && rightTangents && span > 1e-12) {
          return {
            leftExtent: evalHermite(left.leftExtent, right.leftExtent, leftTangents[leftIndex]!, leftTangents[rightIndex]!, span, t),
            rightExtent: evalHermite(left.rightExtent, right.rightExtent, rightTangents[leftIndex]!, rightTangents[rightIndex]!, span, t),
          };
        }
        return {
          leftExtent: left.leftExtent + (right.leftExtent - left.leftExtent) * t,
          rightExtent: left.rightExtent + (right.rightExtent - left.rightExtent) * t,
        };
      },
    };
  }
  return {
    knotUs: [],
    evaluate: (sample) => {
      const value = profile.evaluate({
        u: sample.u,
        distance: sample.distance,
        totalLength,
        segmentIndex: sample.segmentIndex,
        segmentT: sample.segmentT,
      });
      const result = typeof value === "number" ? { leftExtent: value / 2, rightExtent: value / 2 } : value;
      if (![result.leftExtent, result.rightExtent].every((extent) => extent >= 0 && Number.isFinite(extent))) {
        throw new RangeError(`Profile returned invalid extents at u=${sample.u}`);
      }
      return result;
    },
  };
}

function refineSamplesForProfile(
  model: SegmentedProfileModel,
  baseSamples: readonly ArcLengthSample[],
  bundle: ProfileEvaluatorBundle,
  options: ProfileRendererOptions,
  offsetMatrix: AffineTransform | null,
): readonly ArcLengthSample[] {
  if (model.profile.kind === "constant" || baseSamples.length < 2) return baseSamples;
  const totalLength = baseSamples.at(-1)?.distance ?? 0;
  if (totalLength <= 1e-12) return baseSamples;

  const transformScale = options.transform
    ? Math.max(
        Math.hypot(options.transform[0], options.transform[1]),
        Math.hypot(options.transform[2], options.transform[3]),
      )
    : 1;
  const widthTolerance = options.tolerance / Math.max(transformScale, 1e-12);

  // Precompute each segment's start point so interpolated samples lie on the exact Bezier/line curve.
  const segmentStarts: Point[] = [];
  let cursorPt = model.centerline.start;
  for (const segment of model.centerline.segments) {
    segmentStarts.push(cursorPt);
    cursorPt = segment.to;
  }

  const sampleBetween = (a: ArcLengthSample, b: ArcLengthSample, ratio: number): ArcLengthSample => {
    const segIdx = b.segmentIndex;
    const tStart = a.segmentIndex === segIdx ? a.segmentT : 0;
    const tEnd = b.segmentT;
    const segT = tStart + (tEnd - tStart) * ratio;
    const seg = model.centerline.segments[segIdx];
    const sourcePoint = seg && segmentStarts[segIdx]
      ? evaluateSegment(segmentStarts[segIdx]!, seg, segT)
      : lerpPoint(a.sourcePoint, b.sourcePoint, ratio);
    const distance = a.distance + (b.distance - a.distance) * ratio;
    return {
      point: transformPoint(sourcePoint, offsetMatrix),
      sourcePoint,
      distance,
      u: distance / totalLength,
      segmentIndex: segIdx,
      segmentT: segT,
    };
  };

  // Phase 1: Ensure every interior profile knot u has a sample on the centerline.
  let current: ArcLengthSample[] = [baseSamples[0]!];
  const interiorKnots = bundle.knotUs.filter((ku) => ku > 1e-5 && ku < 1 - 1e-5);
  let knotCursor = 0;
  for (let i = 0; i < baseSamples.length - 1; i += 1) {
    const a = baseSamples[i]!;
    const b = baseSamples[i + 1]!;
    const spanU = b.u - a.u;
    while (knotCursor < interiorKnots.length && interiorKnots[knotCursor]! <= a.u + 1e-5) {
      knotCursor += 1;
    }
    while (
      knotCursor < interiorKnots.length
      && interiorKnots[knotCursor]! < b.u - 1e-5
      && current.length < options.maxSamples
    ) {
      const targetU = interiorKnots[knotCursor]!;
      knotCursor += 1;
      if (spanU > 1e-12) {
        const ratio = (targetU - a.u) / spanU;
        if (ratio > 1e-5 && ratio < 1 - 1e-5) {
          current.push(sampleBetween(a, b, ratio));
        }
      }
    }
    current.push(b);
  }

  // Phase 2: Adaptively subdivide intervals where width curves away from linear interpolation.
  const refined: ArcLengthSample[] = [current[0]!];
  let budget = Math.max(0, options.maxSamples - current.length);
  const visit = (a: ArcLengthSample, ea: Extents, b: ArcLengthSample, eb: Extents, depth: number): void => {
    if (budget <= 0 || depth >= options.maxDepth || b.u - a.u <= 1e-5) {
      refined.push(b);
      return;
    }
    const mid = sampleBetween(a, b, 0.5);
    const em = bundle.evaluate(mid);
    const q1 = sampleBetween(a, b, 0.25);
    const eq1 = bundle.evaluate(q1);
    const q3 = sampleBetween(a, b, 0.75);
    const eq3 = bundle.evaluate(q3);

    const err = Math.max(
      Math.abs(em.leftExtent - (ea.leftExtent + eb.leftExtent) * 0.5),
      Math.abs(em.rightExtent - (ea.rightExtent + eb.rightExtent) * 0.5),
      Math.abs(eq1.leftExtent - (ea.leftExtent * 0.75 + eb.leftExtent * 0.25)),
      Math.abs(eq1.rightExtent - (ea.rightExtent * 0.75 + eb.rightExtent * 0.25)),
      Math.abs(eq3.leftExtent - (ea.leftExtent * 0.25 + eb.leftExtent * 0.75)),
      Math.abs(eq3.rightExtent - (ea.rightExtent * 0.25 + eb.rightExtent * 0.75)),
    );
    if (err > widthTolerance) {
      budget -= 1;
      visit(a, ea, mid, em, depth + 1);
      visit(mid, em, b, eb, depth + 1);
      return;
    }
    refined.push(b);
  };

  let prev = current[0]!;
  let prevExtents = bundle.evaluate(prev);
  for (let i = 1; i < current.length; i += 1) {
    const next = current[i]!;
    const nextExtents = bundle.evaluate(next);
    visit(prev, prevExtents, next, nextExtents, 0);
    prev = next;
    prevExtents = nextExtents;
  }

  return refined.length === baseSamples.length ? baseSamples : withArcLength(refined, offsetMatrix);
}

function unit(from: Point, to: Point, fallback: Point = { x: 1, y: 0 }): Point {
  const x = to.x - from.x;
  const y = to.y - from.y;
  const length = Math.hypot(x, y);
  return length <= 1e-12 ? fallback : { x: x / length, y: y / length };
}

function tangents(points: readonly Point[], closed: boolean): Point[] {
  return points.map((point, index) => {
    if (closed && points.length > 2) {
      const uniqueLength = points.at(-1)!.x === points[0]!.x && points.at(-1)!.y === points[0]!.y ? points.length - 1 : points.length;
      const wrapped = index % uniqueLength;
      return unit(points[(wrapped - 1 + uniqueLength) % uniqueLength]!, points[(wrapped + 1) % uniqueLength]!);
    }
    if (index === 0) return unit(point, points[1] ?? point);
    if (index === points.length - 1) return unit(points[index - 1]!, point);
    return unit(points[index - 1]!, points[index + 1]!);
  });
}

function lineIntersection(pointA: Point, directionA: Point, pointB: Point, directionB: Point): Point | undefined {
  const denominator = directionA.x * directionB.y - directionA.y * directionB.x;
  if (Math.abs(denominator) <= 1e-12) return undefined;
  const delta = { x: pointB.x - pointA.x, y: pointB.y - pointA.y };
  const t = (delta.x * directionB.y - delta.y * directionB.x) / denominator;
  return { x: pointA.x + directionA.x * t, y: pointA.y + directionA.y * t };
}

function normalizedDelta(from: number, to: number, counterclockwise: boolean): number {
  const period = Math.PI * 2;
  let delta = ((to - from) % period + period) % period;
  if (!counterclockwise && delta > 0) delta -= period;
  return delta;
}

function roundJoin(center: Point, from: Point, to: Point, counterclockwise: boolean, segments: number): Point[] {
  const radius = Math.hypot(from.x - center.x, from.y - center.y);
  if (radius <= 1e-12) return [to];
  const start = Math.atan2(from.y - center.y, from.x - center.x);
  const end = Math.atan2(to.y - center.y, to.x - center.x);
  const delta = normalizedDelta(start, end, counterclockwise);
  const count = Math.max(1, Math.ceil((Math.abs(delta) / Math.PI) * segments));
  return Array.from({ length: count }, (_, index) => {
    const angle = start + delta * ((index + 1) / count);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function appendJoin(
  result: Point[],
  previousPoint: Point,
  current: EvaluatedProfileSample,
  nextPoint: Point,
  side: "left" | "right",
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): void {
  const incoming = unit(previousPoint, current.point);
  const outgoing = unit(current.point, nextPoint, incoming);
  const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
  const extent = side === "left" ? current.leftExtent : current.rightExtent;
  const multiplier = side === "left" ? 1 : -1;
  const previousOffset = {
    x: current.point.x - incoming.y * extent * multiplier,
    y: current.point.y + incoming.x * extent * multiplier,
  };
  const nextOffset = {
    x: current.point.x - outgoing.y * extent * multiplier,
    y: current.point.y + outgoing.x * extent * multiplier,
  };
  const intersection = lineIntersection(previousOffset, incoming, nextOffset, outgoing);
  // Left offset is along (-ty, tx). When cross > 0 the turn bends toward the left normal,
  // making "left" the inner side and "right" the outer side (and vice versa for cross < 0).
  const outer = side === "left" ? cross < -1e-12 : cross > 1e-12;
  if (!outer) {
    result.push(intersection ?? nextOffset);
  } else if (options.join === "bevel") {
    result.push(previousOffset, nextOffset);
  } else if (options.join === "round") {
    result.push(previousOffset, ...roundJoin(current.point, previousOffset, nextOffset, side === "right", options.roundSegments));
  } else if (intersection && Math.hypot(intersection.x - current.point.x, intersection.y - current.point.y) <= options.miterLimit * Math.max(extent, options.tolerance)) {
    result.push(intersection);
  } else {
    result.push(previousOffset, nextOffset);
    diagnostics.push({
      code: "geometry.clipped-miter",
      severity: "warning",
      points: [current.point],
      parameterRanges: [{ start: current.u, end: current.u }],
      details: { side, miterLimit: options.miterLimit },
    });
  }
}

function sideChain(
  samples: readonly EvaluatedProfileSample[],
  side: "left" | "right",
  closed: boolean,
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): Point[] {
  if (samples.length < 2) return [];
  if (closed) {
    const duplicateEnd = samples.length > 2 &&
      Math.hypot(samples.at(-1)!.point.x - samples[0]!.point.x, samples.at(-1)!.point.y - samples[0]!.point.y) <= 1e-12;
    const unique = duplicateEnd ? samples.slice(0, -1) : samples;
    if (unique.length < 2) return [];
    const result: Point[] = [];
    for (let index = 0; index < unique.length; index += 1) {
      const previous = unique[(index - 1 + unique.length) % unique.length]!;
      const current = unique[index]!;
      const next = unique[(index + 1) % unique.length]!;
      appendJoin(result, previous.point, current, next.point, side, options, diagnostics);
    }
    return result;
  }
  const result: Point[] = [samples[0]![side]];
  for (let index = 1; index < samples.length - 1; index += 1) {
    appendJoin(result, samples[index - 1]!.point, samples[index]!, samples[index + 1]!.point, side, options, diagnostics);
  }
  result.push(samples.at(-1)![side]);
  return result;
}

function arcThrough(
  center: Point,
  radius: number,
  from: Point,
  to: Point,
  through: Point,
  segments: number,
  includeEnd: boolean,
): Point[] {
  if (radius <= 1e-12) return includeEnd ? [to] : [];
  const start = Math.atan2(from.y - center.y, from.x - center.x);
  const end = Math.atan2(to.y - center.y, to.x - center.x);
  const middle = Math.atan2(through.y - center.y, through.x - center.x);
  const ccwTotal = normalizedDelta(start, end, true);
  const ccwMiddle = normalizedDelta(start, middle, true);
  const counterclockwise = ccwMiddle <= ccwTotal + 1e-12;
  const delta = normalizedDelta(start, end, counterclockwise);
  const count = includeEnd ? segments : segments - 1;
  return Array.from({ length: count }, (_, index) => {
    const angle = start + delta * ((index + 1) / segments);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function signedArea(points: readonly Point[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    area += current.x * next.y - next.x * current.y;
  }
  return area / 2;
}

function contour(id: string, points: readonly Point[]): NumericalContour {
  return { id, points, closed: true, winding: signedArea(points) < 0 ? "clockwise" : "counterclockwise" };
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y)
  ) {
    return undefined;
  }
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const denominator = abx * cdy - aby * cdx;
  const scale = Math.hypot(abx, aby) * Math.hypot(cdx, cdy);
  if (scale === 0 || Math.abs(denominator) <= scale * 1e-12) return undefined;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const t = (acx * cdy - acy * cdx) / denominator;
  const u = (acx * aby - acy * abx) / denominator;
  const eps = 1e-9;
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return undefined;
  return { x: a.x + t * abx, y: a.y + t * aby };
}

function findPolylineIntersections(
  points: readonly Point[],
  closed: boolean,
  maxReports: number,
  onHit: (first: number, second: number, point: Point) => void,
): boolean {
  const segmentCount = closed ? points.length : points.length - 1;
  if (segmentCount < 3) return false;
  const minX = new Float64Array(segmentCount);
  const maxX = new Float64Array(segmentCount);
  const minY = new Float64Array(segmentCount);
  const maxY = new Float64Array(segmentCount);
  for (let i = 0; i < segmentCount; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    minX[i] = a.x < b.x ? a.x : b.x;
    maxX[i] = a.x > b.x ? a.x : b.x;
    minY[i] = a.y < b.y ? a.y : b.y;
    maxY[i] = a.y > b.y ? a.y : b.y;
  }
  const order = Array.from({ length: segmentCount }, (_, i) => i).sort((a, b) => minX[a]! - minX[b]!);
  let reported = 0;
  for (let i = 0; i < segmentCount; i += 1) {
    const first = order[i]!;
    const fMaxX = maxX[first]!;
    const fMinY = minY[first]!;
    const fMaxY = maxY[first]!;
    for (let j = i + 1; j < segmentCount; j += 1) {
      const second = order[j]!;
      if (minX[second]! > fMaxX) break;
      if (maxY[second]! < fMinY || minY[second]! > fMaxY) continue;
      const low = first < second ? first : second;
      const high = first < second ? second : first;
      if (high - low < 2) continue;
      if (closed && low === 0 && high === segmentCount - 1) continue;
      const point = segmentIntersection(
        points[low]!,
        points[(low + 1) % points.length]!,
        points[high]!,
        points[(high + 1) % points.length]!,
      );
      if (!point) continue;
      onHit(low, high, point);
      reported += 1;
      if (reported >= maxReports) return true;
    }
  }
  return false;
}

function geometryDiagnostics(samples: readonly EvaluatedProfileSample[]): RenderDiagnostic<ProfileDiagnosticCode>[] {
  const diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[] = [];
  for (let index = 1; index < samples.length - 1; index += 1) {
    const incoming = unit(samples[index - 1]!.point, samples[index]!.point);
    const outgoing = unit(samples[index]!.point, samples[index + 1]!.point, incoming);
    if (incoming.x * outgoing.x + incoming.y * outgoing.y < -1 + CUSP_REVERSAL_EPSILON) {
      diagnostics.push({
        code: "geometry.cusp",
        severity: "warning",
        points: [samples[index]!.point],
        parameterRanges: [{ start: samples[index]!.u, end: samples[index]!.u }],
      });
    }
  }
  const points = samples.map(({ point }) => point);
  const closedEndpoints = points.length > 2 && points[0]!.x === points.at(-1)!.x && points[0]!.y === points.at(-1)!.y;
  findPolylineIntersections(points, false, Number.POSITIVE_INFINITY, (low, high, point) => {
    if (closedEndpoints && low === 0 && high === points.length - 2) return;
    diagnostics.push({
      code: "geometry.self-intersection",
      severity: "warning",
      points: [point],
      parameterRanges: [
        { start: samples[low]!.u, end: samples[low + 1]!.u },
        { start: samples[high]!.u, end: samples[high + 1]!.u },
      ],
    });
  });
  return diagnostics;
}

function circle(center: Point, radius: number, count: number): Point[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = index / count * Math.PI * 2;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function addContourDiagnostics(
  contours: readonly NumericalContour[],
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): void {
  let reported = 0;
  for (const currentContour of contours) {
    const capped = findPolylineIntersections(currentContour.points, true, 32 - reported, (_low, _high, point) => {
      diagnostics.push({
        code: "geometry.self-intersection",
        severity: "warning",
        points: [point],
        details: { target: "contour", contourId: currentContour.id },
      });
      reported += 1;
    });
    if (capped) {
      diagnostics.push({ code: "runtime.complexity-limit", severity: "warning", details: { target: "contour-intersections", reported } });
      return;
    }
  }
}

function roundCapPoints(
  from: Point,
  fromNeighbor: Point | undefined,
  to: Point,
  toNeighbor: Point | undefined,
  center: Point,
  radius: number,
  outward: Point,
  segments: number,
  includeEnd: boolean,
): Point[] {
  if (radius <= 1e-12) return includeEnd ? [to] : [];
  if (fromNeighbor && toNeighbor) {
    const t0 = unit(fromNeighbor, from, outward);
    const t3 = unit(toNeighbor, to, outward);
    const dot0 = t0.x * outward.x + t0.y * outward.y;
    const dot3 = t3.x * outward.x + t3.y * outward.y;
    const chordX = to.x - from.x;
    const chordY = to.y - from.y;
    const cross = t0.x * t3.y - t0.y * t3.x;
    if (dot0 > 1e-3 && dot3 > 1e-3 && Math.abs(cross) > 1e-4) {
      const s0 = (chordX * t3.y - chordY * t3.x) / cross;
      const s3 = (chordX * t0.y - chordY * t0.x) / cross;
      if (s0 > 0 && s3 > 0) {
        const defaultHandle = (4 / 3) * radius;
        const h0 = Math.min(defaultHandle, 0.78 * s0);
        const h3 = Math.min(defaultHandle, 0.78 * s3);
        const p1 = { x: from.x + t0.x * h0, y: from.y + t0.y * h0 };
        const p2 = { x: to.x + t3.x * h3, y: to.y + t3.y * h3 };
        const count = includeEnd ? segments : segments - 1;
        return Array.from({ length: count }, (_, index) => {
          const u = (index + 1) / segments;
          const omt = 1 - u;
          const omt2 = omt * omt;
          const u2 = u * u;
          const w0 = omt2 * omt;
          const w1 = 3 * omt2 * u;
          const w2 = 3 * omt * u2;
          const w3 = u2 * u;
          return {
            x: w0 * from.x + w1 * p1.x + w2 * p2.x + w3 * to.x,
            y: w0 * from.y + w1 * p1.y + w2 * p2.y + w3 * to.y,
          };
        });
      }
    }
  }
  const tip = { x: center.x + outward.x * radius, y: center.y + outward.y * radius };
  return arcThrough(center, radius, from, to, tip, segments, includeEnd);
}

export function renderProfile(
  model: SegmentedProfileModel,
  options: Partial<ProfileRendererOptions> = {},
): ProfileContourResult {
  const resolved = resolveOptions(options);
  const diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[] = [];
  const flattened = flattenCenterline(model, resolved, diagnostics);
  const offsetMatrix = resolved.transformBehavior === "non-scaling-profile" ? resolved.transform : null;
  const baseArcSamples = withArcLength(flattened, offsetMatrix);
  const baseTotalLength = baseArcSamples.at(-1)?.distance ?? 0;
  const profileBundle = createProfileEvaluator(model.profile, baseArcSamples, baseTotalLength);
  const arcSamples = refineSamplesForProfile(model, baseArcSamples, profileBundle, resolved, offsetMatrix);
  const totalLength = arcSamples.at(-1)?.distance ?? 0;
  const points = arcSamples.map(({ point }) => point);
  const sampleTangents = tangents(points, model.centerline.closed);
  const evaluateExtents = arcSamples === baseArcSamples
    ? profileBundle.evaluate
    : createProfileEvaluator(model.profile, arcSamples, totalLength).evaluate;
  let samples: EvaluatedProfileSample[] = arcSamples.map((sample, index) => {
    const extents = evaluateExtents(sample);
    const tangent = sampleTangents[index]!;
    return {
      ...sample,
      tangent,
      ...extents,
      left: { x: sample.point.x - tangent.y * extents.leftExtent, y: sample.point.y + tangent.x * extents.leftExtent },
      right: { x: sample.point.x + tangent.y * extents.rightExtent, y: sample.point.y - tangent.x * extents.rightExtent },
    };
  });
  diagnostics.push(...geometryDiagnostics(samples));

  const sourceExtent = flattened.reduce((bounds, sample) => ({
    minX: Math.min(bounds.minX, sample.sourcePoint.x), minY: Math.min(bounds.minY, sample.sourcePoint.y),
    maxX: Math.max(bounds.maxX, sample.sourcePoint.x), maxY: Math.max(bounds.maxY, sample.sourcePoint.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const degenerate = Math.hypot(sourceExtent.maxX - sourceExtent.minX, sourceExtent.maxY - sourceExtent.minY) <= DEGENERATE_EXTENT_EPSILON;
  let outerContours: NumericalContour[] = [];
  let holes: ProfileContourResult["holes"] = [];

  if (degenerate) {
    const first = samples[0]!;
    const maxRadius = samples.reduce((best, s) => Math.max(best, (s.leftExtent + s.rightExtent) / 2), (first.leftExtent + first.rightExtent) / 2);
    let mark = circle(first.point, maxRadius, resolved.roundSegments * 2);
    if (resolved.transformBehavior === "scale-profile") mark = mark.map((point) => transformPoint(point, resolved.transform));
    outerContours = [contour(`${model.id}:outer:0`, mark)];
    diagnostics.push({
      code: "geometry.degenerate-trajectory",
      severity: "info",
      points: [resolved.transformBehavior === "scale-profile" ? model.centerline.start : first.point],
      details: { resolution: "round-profile-mark" },
    });
  } else {
    const left = sideChain(samples, "left", model.centerline.closed, resolved, diagnostics);
    const right = sideChain(samples, "right", model.centerline.closed, resolved, diagnostics);
    if (model.centerline.closed) {
      const outerPoints = Math.abs(signedArea(left)) >= Math.abs(signedArea(right)) ? left : right;
      let holePoints = outerPoints === left ? right : left;
      if (Math.sign(signedArea(holePoints)) === Math.sign(signedArea(outerPoints))) holePoints = holePoints.slice().reverse();
      if (resolved.transformBehavior === "scale-profile") {
        outerContours = [contour(`${model.id}:outer:0`, outerPoints.map((point) => transformPoint(point, resolved.transform)))];
        holes = [{ ...contour(`${model.id}:hole:0`, holePoints.map((point) => transformPoint(point, resolved.transform))), outerContourId: `${model.id}:outer:0` }];
      } else {
        outerContours = [contour(`${model.id}:outer:0`, outerPoints)];
        holes = [{ ...contour(`${model.id}:hole:0`, holePoints), outerContourId: `${model.id}:outer:0` }];
      }
    } else {
      const first = samples[0]!;
      const last = samples.at(-1)!;
      if (resolved.cap === "square") {
        const startExtension = (first.leftExtent + first.rightExtent) / 2;
        const endExtension = (last.leftExtent + last.rightExtent) / 2;
        const extend = (point: Point, tangent: Point, amount: number): Point => ({ x: point.x + tangent.x * amount, y: point.y + tangent.y * amount });
        left[0] = extend(left[0]!, first.tangent, -startExtension);
        right[0] = extend(right[0]!, first.tangent, -startExtension);
        left[left.length - 1] = extend(left.at(-1)!, last.tangent, endExtension);
        right[right.length - 1] = extend(right.at(-1)!, last.tangent, endExtension);
      }
      const endCap = resolved.cap === "round"
        ? (() => {
            const radius = (last.leftExtent + last.rightExtent) / 2;
            const normal = { x: -last.tangent.y, y: last.tangent.x };
            const center = { x: last.point.x + normal.x * (last.leftExtent - last.rightExtent) / 2, y: last.point.y + normal.y * (last.leftExtent - last.rightExtent) / 2 };
            return roundCapPoints(
              left.at(-1)!,
              left.at(-2),
              right.at(-1)!,
              right.at(-2),
              center,
              radius,
              last.tangent,
              resolved.roundSegments,
              true,
            );
          })()
        : [right.at(-1)!];
      const startCap = resolved.cap === "round"
        ? (() => {
            const radius = (first.leftExtent + first.rightExtent) / 2;
            const normal = { x: -first.tangent.y, y: first.tangent.x };
            const center = { x: first.point.x + normal.x * (first.leftExtent - first.rightExtent) / 2, y: first.point.y + normal.y * (first.leftExtent - first.rightExtent) / 2 };
            return roundCapPoints(
              right[0]!,
              right[1],
              left[0]!,
              left[1],
              center,
              radius,
              { x: -first.tangent.x, y: -first.tangent.y },
              resolved.roundSegments,
              false,
            );
          })()
        : [];
      let contourPoints = [...left, ...endCap, ...right.slice(0, -1).reverse(), ...startCap];
      if (resolved.transformBehavior === "scale-profile") contourPoints = contourPoints.map((point) => transformPoint(point, resolved.transform));
      outerContours = [contour(`${model.id}:outer:0`, contourPoints)];
    }
  }

  if (resolved.transformBehavior === "scale-profile") {
    const transformedPoints = arcSamples.map((sample) => transformPoint(sample.sourcePoint, resolved.transform));
    const transformedTangents = tangents(transformedPoints, model.centerline.closed);
    samples = samples.map((sample, index) => ({
      ...sample,
      point: transformedPoints[index]!,
      tangent: transformedTangents[index]!,
      left: transformPoint(sample.left, resolved.transform),
      right: transformPoint(sample.right, resolved.transform),
    }));
    for (const diagnostic of diagnostics) {
      if (diagnostic.points) (diagnostic as { points: readonly Point[] }).points = diagnostic.points.map((point) => transformPoint(point, resolved.transform));
    }
  }
  addContourDiagnostics([...outerContours, ...holes], diagnostics);

  return {
    kind: "numerical-contours",
    id: `${model.id}:contours:${PROFILE_RENDERER_VERSION}`,
    topology: "unresolved",
    fillRule: resolved.fillRule,
    outerContours,
    holes,
    diagnostics,
    samples,
    provenance: {
      processorId: PROFILE_RENDERER_ID,
      processorVersion: PROFILE_RENDERER_VERSION,
      options: resolved,
      sourceIds: [model.id],
    },
  };
}
