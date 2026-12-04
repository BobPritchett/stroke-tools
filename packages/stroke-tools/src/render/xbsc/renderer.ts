import type { Point } from "../../data/types.js";
import type { NumericalContour, RenderDiagnostic } from "../types.js";
import { XbscEvaluator, xbscEnvelopeFrom } from "./evaluator.js";
import type {
  XbscCapFunction,
  XbscGeometryContourResult,
  XbscGeometryDiagnosticCode,
  XbscGeometryModel,
  XbscGeometryRenderOptions,
  XbscGeometrySample,
} from "./types.js";

export const XBSC_GEOMETRY_RENDERER_ID = "render.xbsc.geometry" as const;
export const XBSC_GEOMETRY_RENDERER_VERSION = "0.1.0" as const;

const DEGENERATE_LENGTH_EPSILON = 1e-6;

const DEFAULT_OPTIONS: XbscGeometryRenderOptions = {
  tolerance: 0.25,
  maxDepth: 12,
  baseSamples: 16,
  maxSamples: 4096,
  capSegments: 16,
  admissibilityMargin: 0,
  fillRule: "nonzero",
};

function resolveOptions(options: Partial<XbscGeometryRenderOptions>): XbscGeometryRenderOptions {
  const resolved: XbscGeometryRenderOptions = {
    tolerance: options.tolerance ?? DEFAULT_OPTIONS.tolerance,
    maxDepth: options.maxDepth ?? DEFAULT_OPTIONS.maxDepth,
    baseSamples: options.baseSamples ?? DEFAULT_OPTIONS.baseSamples,
    maxSamples: options.maxSamples ?? DEFAULT_OPTIONS.maxSamples,
    capSegments: options.capSegments ?? DEFAULT_OPTIONS.capSegments,
    admissibilityMargin: options.admissibilityMargin ?? DEFAULT_OPTIONS.admissibilityMargin,
    fillRule: options.fillRule ?? DEFAULT_OPTIONS.fillRule,
  };
  if (!(resolved.tolerance > 0) || !Number.isFinite(resolved.tolerance)) throw new RangeError("XBSC tolerance must be positive and finite");
  if (!Number.isInteger(resolved.maxDepth) || resolved.maxDepth < 1) throw new RangeError("XBSC maxDepth must be a positive integer");
  if (!Number.isInteger(resolved.baseSamples) || resolved.baseSamples < 2) throw new RangeError("XBSC baseSamples must be at least 2");
  if (!Number.isInteger(resolved.maxSamples) || resolved.maxSamples < resolved.baseSamples) throw new RangeError("XBSC maxSamples must be at least baseSamples");
  if (!Number.isInteger(resolved.capSegments) || resolved.capSegments < 2) throw new RangeError("XBSC capSegments must be at least 2");
  if (!(resolved.admissibilityMargin >= 0 && resolved.admissibilityMargin < 1)) throw new RangeError("XBSC admissibilityMargin must be in [0, 1)");
  return resolved;
}

function sampleAt(evaluator: XbscEvaluator, u: number): XbscGeometrySample {
  const { evaluation, derivative } = evaluator.evaluateWithDerivative(u);
  return { ...evaluation, derivative, envelope: xbscEnvelopeFrom(evaluation, derivative) };
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const denominator = dx * dx + dy * dy;
  if (denominator === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / denominator));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function adaptiveSamples(
  evaluator: XbscEvaluator,
  options: XbscGeometryRenderOptions,
  diagnostics: RenderDiagnostic<XbscGeometryDiagnosticCode>[],
): XbscGeometrySample[] {
  const [start, end] = evaluator.domain;
  const spanCount = Math.max(1, Math.round(end - start));
  const initialCount = Math.min(options.maxSamples, Math.max(options.baseSamples, spanCount + 1));
  const initialSegments = Math.max(1, initialCount - 1);

  interface Segment {
    readonly left: XbscGeometrySample;
    readonly right: XbscGeometrySample;
    readonly middle: XbscGeometrySample;
    readonly error: number;
    readonly depth: number;
  }

  const measureSegment = (left: XbscGeometrySample, right: XbscGeometrySample, depth: number): Segment => {
    const middle = sampleAt(evaluator, (left.u + right.u) / 2);
    const error = Math.max(
      pointSegmentDistance(middle.center, left.center, right.center),
      pointSegmentDistance(middle.envelope.left, left.envelope.left, right.envelope.left),
      pointSegmentDistance(middle.envelope.right, left.envelope.right, right.envelope.right),
      Math.abs(middle.leftRadius - (left.leftRadius + right.leftRadius) / 2),
      Math.abs(middle.rightRadius - (left.rightRadius + right.rightRadius) / 2),
    );
    return { left, right, middle, error, depth };
  };

  let segments: Segment[] = [];
  let previous = sampleAt(evaluator, start);
  for (let index = 0; index < initialSegments; index += 1) {
    const next = sampleAt(evaluator, start + ((index + 1) / initialSegments) * (end - start));
    segments.push(measureSegment(previous, next, 0));
    previous = next;
  }

  let sampleCount = initialCount;
  let toleranceFailure = false;
  let complexityFailure = false;

  for (let level = 0; level < options.maxDepth && sampleCount < options.maxSamples; level += 1) {
    const toRefine: number[] = [];
    for (let i = 0; i < segments.length; i += 1) {
      if (segments[i]!.error > options.tolerance && segments[i]!.depth < options.maxDepth) {
        toRefine.push(i);
      }
    }
    if (toRefine.length === 0) break;
    const budget = options.maxSamples - sampleCount;
    let refineSet: Set<number> | null = null;
    if (toRefine.length > budget) {
      toRefine.sort((a, b) => segments[b]!.error - segments[a]!.error);
      refineSet = new Set(toRefine.slice(0, budget));
      complexityFailure = true;
    }
    const nextSegments: Segment[] = [];
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const shouldSplit = seg.error > options.tolerance
        && seg.depth < options.maxDepth
        && (refineSet === null || refineSet.has(i));
      if (shouldSplit) {
        sampleCount += 1;
        nextSegments.push(measureSegment(seg.left, seg.middle, seg.depth + 1));
        nextSegments.push(measureSegment(seg.middle, seg.right, seg.depth + 1));
      } else {
        nextSegments.push(seg);
      }
    }
    segments = nextSegments;
  }

  const samples: XbscGeometrySample[] = [];
  for (const seg of segments) {
    if (seg.error > options.tolerance) {
      if (sampleCount >= options.maxSamples) complexityFailure = true;
      else toleranceFailure = true;
    }
    samples.push(seg.left);
  }
  if (segments.length > 0) samples.push(segments.at(-1)!.right);
  if (toleranceFailure) diagnostics.push({ code: "approximation.tolerance-not-met", severity: "warning", details: { tolerance: options.tolerance, maxDepth: options.maxDepth } });
  if (complexityFailure) diagnostics.push({ code: "runtime.complexity-limit", severity: "warning", details: { maxSamples: options.maxSamples } });
  return samples;
}

function tangentFor(sample: XbscGeometrySample, fallback: Point): Point {
  const length = Math.hypot(sample.derivative.x, sample.derivative.y);
  return length < 1e-12 ? fallback : { x: sample.derivative.x / length, y: sample.derivative.y / length };
}

function clampedBasisPoint(controls: readonly Point[], degree: number, u: number): Point {
  const n = controls.length - 1;
  const knots = Array.from({ length: n + degree + 2 }, (_, index) =>
    index < degree + 1 ? 0 : index > n ? n - degree + 1 : index - degree,
  );
  const end = n - degree + 1;
  if (u >= 1) return controls[n]!;
  const parameter = u * end;
  let span = degree;
  while (span < n && parameter >= knots[span + 1]!) span += 1;
  const values = new Array<number>(degree + 1).fill(0);
  const left = new Array<number>(degree + 1).fill(0);
  const right = new Array<number>(degree + 1).fill(0);
  values[0] = 1;
  for (let column = 1; column <= degree; column += 1) {
    left[column] = parameter - knots[span + 1 - column]!;
    right[column] = knots[span + column]! - parameter;
    let saved = 0;
    for (let row = 0; row < column; row += 1) {
      const denominator = right[row + 1]! + left[column - row]!;
      const temporary = denominator === 0 ? 0 : values[row]! / denominator;
      values[row] = saved + right[row + 1]! * temporary;
      saved = left[column - row]! * temporary;
    }
    values[column] = saved;
  }
  return values.reduce((point, weight, offset) => {
    const control = controls[span - degree + offset]!;
    return { x: point.x + control.x * weight, y: point.y + control.y * weight };
  }, { x: 0, y: 0 });
}

function normalizedPositive(angle: number): number {
  const period = Math.PI * 2;
  return ((angle % period) + period) % period;
}

function asymmetricG1CapPoints(
  sample: XbscGeometrySample,
  tangent: Point,
  outward: Point,
  from: Point,
  to: Point,
  start: boolean,
  segments: number,
): Point[] {
  const chordX = to.x - from.x;
  const chordY = to.y - from.y;
  const chordLength = Math.hypot(chordX, chordY);
  if (chordLength <= 1e-12) return [];

  // Chord unit normal pointing in the outward hemisphere.
  let chordNormalX = -chordY / chordLength;
  let chordNormalY = chordX / chordLength;
  if (chordNormalX * outward.x + chordNormalY * outward.y < 0) {
    chordNormalX = -chordNormalX;
    chordNormalY = -chordNormalY;
  }

  const speed = Math.hypot(sample.derivative.x, sample.derivative.y);
  const normalX = -tangent.y;
  const normalY = tangent.x;

  // Analytical unit outward tangents of the left and right disk envelopes at this endpoint.
  // For E_L = C + r_L*(sinL*t + cosL*n), forward tangent is (cosL*t - sinL*n).
  // For E_R = C + r_R*(sinR*t - cosR*n), forward tangent is (cosR*t + sinR*n).
  const sideOutwardTangent = (side: "left" | "right", radius: number): Point => {
    if (radius <= 1e-12 || speed <= 1e-12) return outward;
    const rate = side === "left" ? sample.derivative.leftRadiusRate : sample.derivative.rightRadiusRate;
    const sin = Math.max(-0.98, Math.min(0.98, -rate / speed));
    const cos = Math.sqrt(Math.max(0, 1 - sin * sin));
    const sign = start ? -1 : 1;
    const tx = sign * (cos * tangent.x + (side === "left" ? -sin : sin) * normalX);
    const ty = sign * (cos * tangent.y + (side === "left" ? -sin : sin) * normalY);
    const len = Math.hypot(tx, ty);
    if (len <= 1e-12) return outward;
    let ux = tx / len;
    let uy = ty / len;
    // Guard against extreme cusp inversions pointing backward across the chord.
    const align = ux * chordNormalX + uy * chordNormalY;
    if (align < 0.1) {
      const mix = 0.5;
      const bx = ux * (1 - mix) + chordNormalX * mix;
      const by = uy * (1 - mix) + chordNormalY * mix;
      const blen = Math.hypot(bx, by);
      if (blen > 1e-12) {
        ux = bx / blen;
        uy = by / blen;
      } else {
        ux = chordNormalX;
        uy = chordNormalY;
      }
    }
    return { x: ux, y: uy };
  };

  // Start cap goes right -> left; end cap goes left -> right.
  const t0 = start
    ? sideOutwardTangent("right", sample.rightRadius)
    : sideOutwardTangent("left", sample.leftRadius);
  const t3 = start
    ? sideOutwardTangent("left", sample.leftRadius)
    : sideOutwardTangent("right", sample.rightRadius);

  const halfChord = chordLength / 2;
  // Optimal cubic Bezier handle length for a semicircular dome of radius R is (4/3)*R.
  const defaultHandle = (4 / 3) * halfChord;
  let h0 = defaultHandle;
  let h3 = defaultHandle;

  // If the two outward boundary tangents converge in front of the cap (tapering toward the tip),
  // clamp handle lengths inside the convex tangent triangle so the cap never self-intersects.
  const cross = t0.x * t3.y - t0.y * t3.x;
  if (Math.abs(cross) > 1e-6) {
    const s0 = (chordX * t3.y - chordY * t3.x) / cross;
    const s3 = (chordX * t0.y - chordY * t0.x) / cross;
    if (s0 > 0 && s3 > 0) {
      h0 = Math.min(defaultHandle, 0.78 * s0);
      h3 = Math.min(defaultHandle, 0.78 * s3);
    }
  }

  const p1 = { x: from.x + t0.x * h0, y: from.y + t0.y * h0 };
  const p2 = { x: to.x + t3.x * h3, y: to.y + t3.y * h3 };

  return Array.from({ length: segments - 1 }, (_, index) => {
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

function capPoints(
  sample: XbscGeometrySample,
  tangent: Point,
  cap: XbscCapFunction,
  start: boolean,
  segments: number,
  fromOverride?: Point,
  toOverride?: Point,
): Point[] {
  const outward = start ? { x: -tangent.x, y: -tangent.y } : tangent;
  const normal = { x: -tangent.y, y: tangent.x };
  const from = fromOverride ?? (start ? sample.envelope.right : sample.envelope.left);
  const to = toOverride ?? (start ? sample.envelope.left : sample.envelope.right);
  if (cap.kind === "flat") return [];
  if (cap.kind === "pointed") return [{ x: sample.center.x + outward.x * cap.length, y: sample.center.y + outward.y * cap.length }];
  if (cap.kind === "general") {
    const worldControls = [
      from,
      ...cap.controls.map((control) => {
        const sideRadius = control.side >= 0 ? sample.leftRadius : sample.rightRadius;
        return {
          x: sample.center.x + outward.x * control.outward + normal.x * control.side * sideRadius,
          y: sample.center.y + outward.y * control.outward + normal.y * control.side * sideRadius,
        };
      }),
      to,
    ];
    return Array.from({ length: segments - 1 }, (_, index) => clampedBasisPoint(worldControls, cap.degree, (index + 1) / segments));
  }
  const fromRadius = start ? sample.rightRadius : sample.leftRadius;
  const toRadius = start ? sample.leftRadius : sample.rightRadius;
  if (fromRadius <= 1e-12 && toRadius <= 1e-12) return [];
  // When left and right radii differ (asymmetric XBSC), a single circle centered at sample.center
  // cannot meet both envelope edges smoothly; use a G1 tangent-matched cubic Bezier dome instead.
  if (Math.abs(fromRadius - toRadius) > 1e-6) {
    return asymmetricG1CapPoints(sample, tangent, outward, from, to, start, segments);
  }
  const outwardAngle = Math.atan2(outward.y, outward.x);
  const fromAngle = Math.atan2(from.y - sample.center.y, from.x - sample.center.x);
  const toAngle = Math.atan2(to.y - sample.center.y, to.x - sample.center.x);
  const ccwTotal = normalizedPositive(toAngle - fromAngle);
  const ccwThrough = normalizedPositive(outwardAngle - fromAngle);
  let delta: number;
  if (ccwTotal <= 1e-12) {
    if (Math.abs(ccwThrough) <= 1e-9 || Math.abs(ccwThrough - Math.PI * 2) <= 1e-9) return [];
    delta = -Math.PI * 2;
  } else {
    delta = ccwThrough <= ccwTotal + 1e-12 ? ccwTotal : ccwTotal - Math.PI * 2;
  }
  return Array.from({ length: segments - 1 }, (_, index) => {
    const s = (index + 1) / segments;
    const angle = fromAngle + delta * s;
    return {
      x: sample.center.x + Math.cos(angle) * fromRadius,
      y: sample.center.y + Math.sin(angle) * fromRadius,
    };
  });
}

function signedArea(points: readonly Point[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const next = points[(index + 1) % points.length]!;
    area += point.x * next.y - next.x * point.y;
  }
  return area / 2;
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
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return undefined;
  return { x: a.x + t * abx, y: a.y + t * aby };
}

function addCenterlineIntersections(
  samples: readonly XbscGeometrySample[],
  diagnostics: RenderDiagnostic<XbscGeometryDiagnosticCode>[],
): void {
  const segmentCount = samples.length - 1;
  if (segmentCount < 3) return;
  const minX = new Float64Array(segmentCount);
  const maxX = new Float64Array(segmentCount);
  const minY = new Float64Array(segmentCount);
  const maxY = new Float64Array(segmentCount);
  for (let i = 0; i < segmentCount; i += 1) {
    const a = samples[i]!.center;
    const b = samples[i + 1]!.center;
    minX[i] = a.x < b.x ? a.x : b.x;
    maxX[i] = a.x > b.x ? a.x : b.x;
    minY[i] = a.y < b.y ? a.y : b.y;
    maxY[i] = a.y > b.y ? a.y : b.y;
  }
  const order = Array.from({ length: segmentCount }, (_, i) => i).sort((a, b) => minX[a]! - minX[b]!);
  const reportedPoints: Point[] = [];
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
      const point = segmentIntersection(
        samples[low]!.center,
        samples[low + 1]!.center,
        samples[high]!.center,
        samples[high + 1]!.center,
      );
      if (point && !reportedPoints.some((existing) => Math.hypot(existing.x - point.x, existing.y - point.y) <= 1e-7)) {
        reportedPoints.push(point);
        diagnostics.push({
          code: "geometry.self-intersection",
          severity: "warning",
          points: [point],
          parameterRanges: [
            { start: samples[low]!.u, end: samples[low + 1]!.u },
            { start: samples[high]!.u, end: samples[high + 1]!.u },
          ],
        });
      }
    }
  }
}

export function renderXbscGeometry(
  model: XbscGeometryModel,
  options: Partial<XbscGeometryRenderOptions> = {},
): XbscGeometryContourResult {
  const resolved = resolveOptions(options);
  const evaluator = new XbscEvaluator(model);
  const diagnostics: RenderDiagnostic<XbscGeometryDiagnosticCode>[] = [];
  if (!evaluator.valid) {
    diagnostics.push({ code: "xbsc.insufficient-control-points", severity: "error", details: { degree: model.degree, controlPointCount: model.controlPoints.length } });
    return {
      kind: "numerical-contours", capability: "xbsc.geometry.v1", id: `${model.id}:contours:${XBSC_GEOMETRY_RENDERER_VERSION}`,
      topology: "unresolved", fillRule: resolved.fillRule, outerContours: [], holes: [], samples: [], boundarySections: [], diagnostics,
      provenance: { processorId: XBSC_GEOMETRY_RENDERER_ID, processorVersion: XBSC_GEOMETRY_RENDERER_VERSION, options: resolved, sourceIds: [model.id] },
    };
  }
  const samples = adaptiveSamples(evaluator, resolved, diagnostics);
  const centerLength = samples.slice(1).reduce((length, sample, index) => length + Math.hypot(sample.center.x - samples[index]!.center.x, sample.center.y - samples[index]!.center.y), 0);
  const degenerate = centerLength <= DEGENERATE_LENGTH_EPSILON;
  if (degenerate) {
    diagnostics.push({ code: "geometry.degenerate-trajectory", severity: "warning", points: [samples[0]!.center], details: { resolution: "asymmetric-cap-mark" } });
  } else {
    const inadmissible = samples.filter(({ derivative }) => {
      const speed = Math.hypot(derivative.x, derivative.y);
      const limit = speed * (1 - resolved.admissibilityMargin);
      return speed < 1e-12 || Math.abs(derivative.leftRadiusRate) >= limit || Math.abs(derivative.rightRadiusRate) >= limit;
    });
    if (inadmissible.length > 0) {
      diagnostics.push({ code: "geometry.cusp", severity: "warning", points: inadmissible.map(({ center }) => center), parameterRanges: inadmissible.map(({ u }) => ({ start: u, end: u })) });
      diagnostics.push({ code: "solver.admissibility-failure", severity: "warning", details: { sampleCount: inadmissible.length, margin: resolved.admissibilityMargin } });
    }
    addCenterlineIntersections(samples, diagnostics);
  }

  const startSample = samples[0]!;
  const endSample = samples.at(-1)!;
  let leftPoints: Point[];
  let rightPoints: Point[];
  let endCapPoints: Point[];
  let startCapPoints: Point[];

  if (degenerate) {
    const center = startSample.center;
    const maxLeft = samples.reduce((best, s) => Math.max(best, s.leftRadius), startSample.leftRadius);
    const maxRight = samples.reduce((best, s) => Math.max(best, s.rightRadius), startSample.rightRadius);
    const leftAnchor = { x: center.x, y: center.y + maxLeft };
    const rightAnchor = { x: center.x, y: center.y - maxRight };
    const markSample: XbscGeometrySample = {
      ...startSample,
      leftRadius: maxLeft,
      rightRadius: maxRight,
      envelope: { left: leftAnchor, right: rightAnchor, leftAdmissible: true, rightAdmissible: true },
    };
    const tangent = { x: 1, y: 0 };
    const capKind: XbscCapFunction = model.endCap.kind === "flat" && model.startCap.kind === "flat"
      ? { kind: "circular" }
      : model.endCap;
    const startCapKind: XbscCapFunction = model.endCap.kind === "flat" && model.startCap.kind === "flat"
      ? { kind: "circular" }
      : model.startCap;
    leftPoints = [leftAnchor];
    rightPoints = [rightAnchor];
    endCapPoints = [leftAnchor, ...capPoints(markSample, tangent, capKind, false, resolved.capSegments, leftAnchor, rightAnchor), rightAnchor];
    startCapPoints = [rightAnchor, ...capPoints(markSample, tangent, startCapKind, true, resolved.capSegments, rightAnchor, leftAnchor), leftAnchor];
  } else {
    const fallback = samples.length > 1
      ? { x: endSample.center.x - startSample.center.x, y: endSample.center.y - startSample.center.y }
      : { x: 1, y: 0 };
    const fallbackLength = Math.hypot(fallback.x, fallback.y) || 1;
    const unitFallback = { x: fallback.x / fallbackLength, y: fallback.y / fallbackLength };
    leftPoints = samples.map(({ envelope }) => envelope.left);
    rightPoints = [...samples].reverse().map(({ envelope }) => envelope.right);
    endCapPoints = [
      leftPoints.at(-1)!,
      ...capPoints(endSample, tangentFor(endSample, unitFallback), model.endCap, false, resolved.capSegments),
      rightPoints[0]!,
    ];
    startCapPoints = [
      rightPoints.at(-1)!,
      ...capPoints(startSample, tangentFor(startSample, unitFallback), model.startCap, true, resolved.capSegments),
      leftPoints[0]!,
    ];
  }

  const boundarySections = [
    { kind: "left-side" as const, points: leftPoints },
    { kind: "end-cap" as const, points: endCapPoints },
    { kind: "right-side" as const, points: rightPoints },
    { kind: "start-cap" as const, points: startCapPoints },
  ];
  const points = [
    ...leftPoints,
    ...endCapPoints.slice(1, -1),
    ...rightPoints,
    ...startCapPoints.slice(1, -1),
  ];
  const contour: NumericalContour = {
    id: `${model.id}:outer:0`, points, closed: true,
    winding: signedArea(points) >= 0 ? "counterclockwise" : "clockwise",
  };
  return {
    kind: "numerical-contours", capability: "xbsc.geometry.v1", id: `${model.id}:contours:${XBSC_GEOMETRY_RENDERER_VERSION}`,
    topology: "unresolved", fillRule: resolved.fillRule, outerContours: [contour], holes: [], samples, boundarySections, diagnostics,
    provenance: { processorId: XBSC_GEOMETRY_RENDERER_ID, processorVersion: XBSC_GEOMETRY_RENDERER_VERSION, options: resolved, sourceIds: [model.id] },
  };
}
