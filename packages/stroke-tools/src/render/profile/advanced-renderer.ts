import type { Point } from "../../data/types.js";
import type { NumericalContour, RenderDiagnostic } from "../types.js";
import type {
  AffineTransform,
  ArcLengthSample,
  AsymmetricProfileKnot,
  CenterlineSegment,
  EvaluatedProfileSample,
  ProfileContourResult,
  ProfileDiagnosticCode,
  ProfileKnotAttachment,
  ProfileRendererOptions,
  SegmentedProfileModel,
  SymmetricProfileKnot,
  WidthProfile,
} from "./advanced-types.js";

export const PROFILE_RENDERER_ID = "render.profile.segmented" as const;
export const PROFILE_RENDERER_VERSION = "0.1.0" as const;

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
  return Math.max(...[0.25, 0.5, 0.75].map((fraction) =>
    pointSegmentDistance(evaluateSegment(start, segment, from + (to - from) * fraction), chordStart, chordEnd),
  ));
}

function flattenCenterline(
  model: SegmentedProfileModel,
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): FlatSample[] {
  const transformScale = options.transform
    ? Math.hypot(options.transform[0], options.transform[1], options.transform[2], options.transform[3])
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

function distanceForAttachment(attachment: ProfileKnotAttachment, samples: readonly ArcLengthSample[], totalLength: number): number | undefined {
  if (attachment.kind === "normalized-arc-length") return undefined;
  if (attachment.kind === "absolute-distance") return Math.min(totalLength, attachment.distance);
  const segmentSamples = samples.filter(({ segmentIndex }) => segmentIndex === attachment.segmentIndex);
  if (attachment.segmentIndex > 0) {
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      const candidate = samples[index]!;
      if (candidate.segmentIndex === attachment.segmentIndex - 1 && candidate.segmentT === 1) {
        segmentSamples.unshift({ ...candidate, segmentIndex: attachment.segmentIndex, segmentT: 0 });
        break;
      }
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

function resolvedU(knot: { readonly u: number; readonly attachment: ProfileKnotAttachment }, samples: readonly ArcLengthSample[], totalLength: number): number {
  const attachedDistance = distanceForAttachment(knot.attachment, samples, totalLength);
  return attachedDistance === undefined || totalLength === 0 ? knot.u : attachedDistance / totalLength;
}

function interpolateKnots<T>(
  knots: readonly T[],
  uFor: (knot: T) => number,
  valueFor: (knot: T) => Extents,
  u: number,
): Extents {
  const resolved = knots.map((knot, index) => ({ knot, u: uFor(knot), index })).sort((a, b) => a.u - b.u || a.index - b.index);
  if (u <= resolved[0]!.u) return valueFor(resolved[0]!.knot);
  if (u >= resolved.at(-1)!.u) return valueFor(resolved.at(-1)!.knot);
  const rightIndex = resolved.findIndex((candidate) => candidate.u >= u);
  const left = resolved[rightIndex - 1]!;
  const right = resolved[rightIndex]!;
  const span = right.u - left.u;
  const t = span <= 1e-12 ? 0 : (u - left.u) / span;
  const a = valueFor(left.knot);
  const b = valueFor(right.knot);
  return {
    leftExtent: a.leftExtent + (b.leftExtent - a.leftExtent) * t,
    rightExtent: a.rightExtent + (b.rightExtent - a.rightExtent) * t,
  };
}

function evaluateProfile(profile: WidthProfile, sample: ArcLengthSample, samples: readonly ArcLengthSample[], totalLength: number): Extents {
  let result: Extents;
  if (profile.kind === "constant") {
    result = { leftExtent: profile.width / 2, rightExtent: profile.width / 2 };
  } else if (profile.kind === "knots") {
    result = interpolateKnots<SymmetricProfileKnot>(
      profile.knots,
      (knot) => resolvedU(knot, samples, totalLength),
      (knot) => ({ leftExtent: knot.width / 2, rightExtent: knot.width / 2 }),
      sample.u,
    );
  } else if (profile.kind === "asymmetric-knots") {
    result = interpolateKnots<AsymmetricProfileKnot>(
      profile.knots,
      (knot) => resolvedU(knot, samples, totalLength),
      (knot) => ({ leftExtent: knot.leftExtent, rightExtent: knot.rightExtent }),
      sample.u,
    );
  } else if (profile.kind === "taper") {
    const t = profile.easing === "smoothstep" ? sample.u * sample.u * (3 - 2 * sample.u) : sample.u;
    const width = profile.startWidth + (profile.endWidth - profile.startWidth) * t;
    result = { leftExtent: width / 2, rightExtent: width / 2 };
  } else {
    const value = profile.evaluate({
      u: sample.u,
      distance: sample.distance,
      totalLength,
      segmentIndex: sample.segmentIndex,
      segmentT: sample.segmentT,
    });
    result = typeof value === "number" ? { leftExtent: value / 2, rightExtent: value / 2 } : value;
  }
  if (![result.leftExtent, result.rightExtent].every((extent) => extent >= 0 && Number.isFinite(extent))) {
    throw new RangeError(`Profile returned invalid extents at u=${sample.u}`);
  }
  return result;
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
  const count = Math.max(1, Math.ceil(Math.abs(delta) / Math.PI * segments));
  return Array.from({ length: count }, (_, index) => {
    const angle = start + delta * ((index + 1) / count);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function sideChain(
  samples: readonly EvaluatedProfileSample[],
  side: "left" | "right",
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): Point[] {
  if (samples.length < 2) return [];
  const result: Point[] = [samples[0]![side]];
  for (let index = 1; index < samples.length - 1; index += 1) {
    const previous = samples[index - 1]!;
    const current = samples[index]!;
    const next = samples[index + 1]!;
    const incoming = unit(previous.point, current.point);
    const outgoing = unit(current.point, next.point, incoming);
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
    const outer = side === "left" ? cross > 1e-12 : cross < -1e-12;
    if (!outer) {
      result.push(intersection ?? nextOffset);
    } else if (options.join === "bevel") {
      result.push(previousOffset, nextOffset);
    } else if (options.join === "round") {
      result.push(previousOffset, ...roundJoin(current.point, previousOffset, nextOffset, side === "left", options.roundSegments));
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
  result.push(samples.at(-1)![side]);
  return result;
}

function arcThrough(center: Point, radius: number, from: Point, to: Point, through: Point, segments: number): Point[] {
  if (radius <= 1e-12) return [to];
  const start = Math.atan2(from.y - center.y, from.x - center.x);
  const end = Math.atan2(to.y - center.y, to.x - center.x);
  const middle = Math.atan2(through.y - center.y, through.x - center.x);
  const ccwTotal = normalizedDelta(start, end, true);
  const ccwMiddle = normalizedDelta(start, middle, true);
  const counterclockwise = ccwMiddle <= ccwTotal + 1e-12;
  const delta = normalizedDelta(start, end, counterclockwise);
  return Array.from({ length: segments }, (_, index) => {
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

function segmentIntersection(a: Point, b: Point, c: Point, d: Point, tolerance: number): Point | undefined {
  const first = { x: b.x - a.x, y: b.y - a.y };
  const second = { x: d.x - c.x, y: d.y - c.y };
  const denominator = first.x * second.y - first.y * second.x;
  if (Math.abs(denominator) <= tolerance) return undefined;
  const delta = { x: c.x - a.x, y: c.y - a.y };
  const t = (delta.x * second.y - delta.y * second.x) / denominator;
  const u = (delta.x * first.y - delta.y * first.x) / denominator;
  if (t <= tolerance || t >= 1 - tolerance || u <= tolerance || u >= 1 - tolerance) return undefined;
  return { x: a.x + t * first.x, y: a.y + t * first.y };
}

function geometryDiagnostics(samples: readonly EvaluatedProfileSample[], options: ProfileRendererOptions): RenderDiagnostic<ProfileDiagnosticCode>[] {
  const diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[] = [];
  for (let index = 1; index < samples.length - 1; index += 1) {
    const incoming = unit(samples[index - 1]!.point, samples[index]!.point);
    const outgoing = unit(samples[index]!.point, samples[index + 1]!.point, incoming);
    if (incoming.x * outgoing.x + incoming.y * outgoing.y < -1 + options.tolerance) diagnostics.push({
      code: "geometry.cusp",
      severity: "warning",
      points: [samples[index]!.point],
      parameterRanges: [{ start: samples[index]!.u, end: samples[index]!.u }],
    });
  }
  for (let first = 0; first < samples.length - 1; first += 1) {
    for (let second = first + 2; second < samples.length - 1; second += 1) {
      if (first === 0 && second === samples.length - 2 && samples[0]!.point.x === samples.at(-1)!.point.x && samples[0]!.point.y === samples.at(-1)!.point.y) continue;
      const point = segmentIntersection(samples[first]!.point, samples[first + 1]!.point, samples[second]!.point, samples[second + 1]!.point, options.tolerance * 1e-3);
      if (point) diagnostics.push({
        code: "geometry.self-intersection",
        severity: "warning",
        points: [point],
        parameterRanges: [
          { start: samples[first]!.u, end: samples[first + 1]!.u },
          { start: samples[second]!.u, end: samples[second + 1]!.u },
        ],
      });
    }
  }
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
  options: ProfileRendererOptions,
  diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[],
): void {
  let reported = 0;
  for (const currentContour of contours) {
    const points = currentContour.points;
    for (let first = 0; first < points.length; first += 1) {
      for (let second = first + 2; second < points.length; second += 1) {
        if (first === 0 && second === points.length - 1) continue;
        const point = segmentIntersection(
          points[first]!, points[(first + 1) % points.length]!,
          points[second]!, points[(second + 1) % points.length]!,
          options.tolerance * 1e-3,
        );
        if (!point) continue;
        diagnostics.push({
          code: "geometry.self-intersection",
          severity: "warning",
          points: [point],
          details: { target: "contour", contourId: currentContour.id },
        });
        reported += 1;
        if (reported >= 32) {
          diagnostics.push({ code: "runtime.complexity-limit", severity: "warning", details: { target: "contour-intersections", reported } });
          return;
        }
      }
    }
  }
}

export function renderProfile(
  model: SegmentedProfileModel,
  options: Partial<ProfileRendererOptions> = {},
): ProfileContourResult {
  const resolved = resolveOptions(options);
  const diagnostics: RenderDiagnostic<ProfileDiagnosticCode>[] = [];
  const flattened = flattenCenterline(model, resolved, diagnostics);
  const offsetMatrix = resolved.transformBehavior === "non-scaling-profile" ? resolved.transform : null;
  const arcSamples = withArcLength(flattened, offsetMatrix);
  const totalLength = arcSamples.at(-1)?.distance ?? 0;
  const points = arcSamples.map(({ point }) => point);
  const sampleTangents = tangents(points, model.centerline.closed);
  let samples: EvaluatedProfileSample[] = arcSamples.map((sample, index) => {
    const extents = evaluateProfile(model.profile, sample, arcSamples, totalLength);
    const tangent = sampleTangents[index]!;
    return {
      ...sample,
      tangent,
      ...extents,
      left: { x: sample.point.x - tangent.y * extents.leftExtent, y: sample.point.y + tangent.x * extents.leftExtent },
      right: { x: sample.point.x + tangent.y * extents.rightExtent, y: sample.point.y - tangent.x * extents.rightExtent },
    };
  });
  diagnostics.push(...geometryDiagnostics(samples, resolved));

  const sourceExtent = flattened.reduce((bounds, sample) => ({
    minX: Math.min(bounds.minX, sample.sourcePoint.x), minY: Math.min(bounds.minY, sample.sourcePoint.y),
    maxX: Math.max(bounds.maxX, sample.sourcePoint.x), maxY: Math.max(bounds.maxY, sample.sourcePoint.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const degenerate = Math.hypot(sourceExtent.maxX - sourceExtent.minX, sourceExtent.maxY - sourceExtent.minY) <= resolved.tolerance;
  let outerContours: NumericalContour[] = [];
  let holes: ProfileContourResult["holes"] = [];

  if (degenerate) {
    const first = samples[0]!;
    let mark = circle(first.point, (first.leftExtent + first.rightExtent) / 2, resolved.roundSegments * 2);
    if (resolved.transformBehavior === "scale-profile") mark = mark.map((point) => transformPoint(point, resolved.transform));
    outerContours = [contour(`${model.id}:outer:0`, mark)];
    diagnostics.push({
      code: "geometry.degenerate-trajectory",
      severity: "info",
      points: [resolved.transformBehavior === "scale-profile" ? model.centerline.start : first.point],
      details: { resolution: "round-profile-mark" },
    });
  } else {
    let left = sideChain(samples, "left", resolved, diagnostics);
    let right = sideChain(samples, "right", resolved, diagnostics);
    if (model.centerline.closed) {
      if (left.length > 1 && left[0]!.x === left.at(-1)!.x && left[0]!.y === left.at(-1)!.y) left = left.slice(0, -1);
      if (right.length > 1 && right[0]!.x === right.at(-1)!.x && right[0]!.y === right.at(-1)!.y) right = right.slice(0, -1);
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
            const tip = { x: center.x + last.tangent.x * radius, y: center.y + last.tangent.y * radius };
            return arcThrough(center, radius, left.at(-1)!, right.at(-1)!, tip, resolved.roundSegments);
          })()
        : [right.at(-1)!];
      const startCap = resolved.cap === "round"
        ? (() => {
            const radius = (first.leftExtent + first.rightExtent) / 2;
            const normal = { x: -first.tangent.y, y: first.tangent.x };
            const center = { x: first.point.x + normal.x * (first.leftExtent - first.rightExtent) / 2, y: first.point.y + normal.y * (first.leftExtent - first.rightExtent) / 2 };
            const tip = { x: center.x - first.tangent.x * radius, y: center.y - first.tangent.y * radius };
            return arcThrough(center, radius, right[0]!, left[0]!, tip, resolved.roundSegments);
          })()
        : [left[0]!];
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
  addContourDiagnostics([...outerContours, ...holes], resolved, diagnostics);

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
