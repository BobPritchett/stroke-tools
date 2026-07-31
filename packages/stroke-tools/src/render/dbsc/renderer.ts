import type { Point } from "../../data/types.js";
import type { NumericalContour, RenderDiagnostic } from "../types.js";
import { DbscEvaluator } from "./evaluator.js";
import {
  DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL,
  DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE,
  DBSC_METHOD_DBSC_SVG_HEAD_SKINNING,
  DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH,
  DBSC_METHOD_STROKE_TOOLS_ANALYTICAL,
  DBSC_SVG_HEAD_COMMIT,
  DBSC_SVG_REPOSITORY,
  DBSC_SVG_V1_COMMIT,
  DBSC_SVG_V1_TAG,
  type DbscCompatibilityIdentity,
  type DbscContourResult,
  type DbscDerivative,
  type DbscDiagnosticCode,
  type DbscEnvelopePointPair,
  type DbscEvaluation,
  type DbscMethodId,
  type DbscModel,
  type DbscRenderOptions,
  type DbscSample,
} from "./types.js";

export const DBSC_RENDERER_ID = "render.dbsc" as const;
export const DBSC_RENDERER_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: DbscRenderOptions = {
  methodId: DBSC_METHOD_STROKE_TOOLS_ANALYTICAL,
  tolerance: 0.25,
  maxDepth: 12,
  baseSamples: 50,
  maxSamples: 4096,
  capSegments: 16,
  admissibilityMargin: 0,
  fillRule: "nonzero",
};

function resolveOptions(options: Partial<DbscRenderOptions>): DbscRenderOptions {
  const resolved: DbscRenderOptions = {
    methodId: options.methodId ?? DEFAULT_OPTIONS.methodId,
    tolerance: options.tolerance ?? DEFAULT_OPTIONS.tolerance,
    maxDepth: options.maxDepth ?? DEFAULT_OPTIONS.maxDepth,
    baseSamples: options.baseSamples ?? DEFAULT_OPTIONS.baseSamples,
    maxSamples: options.maxSamples ?? DEFAULT_OPTIONS.maxSamples,
    capSegments: options.capSegments ?? DEFAULT_OPTIONS.capSegments,
    admissibilityMargin: options.admissibilityMargin ?? DEFAULT_OPTIONS.admissibilityMargin,
    fillRule: options.fillRule ?? DEFAULT_OPTIONS.fillRule,
  };
  if (!(resolved.tolerance > 0) || !Number.isFinite(resolved.tolerance)) throw new RangeError("DBSC tolerance must be positive and finite");
  if (!Number.isInteger(resolved.maxDepth) || resolved.maxDepth < 1) throw new RangeError("DBSC maxDepth must be a positive integer");
  if (!Number.isInteger(resolved.baseSamples) || resolved.baseSamples < 2) throw new RangeError("DBSC baseSamples must be at least 2");
  if (!Number.isInteger(resolved.maxSamples) || resolved.maxSamples < resolved.baseSamples) throw new RangeError("DBSC maxSamples must be at least baseSamples");
  if (!Number.isInteger(resolved.capSegments) || resolved.capSegments < 4) throw new RangeError("DBSC capSegments must be at least 4");
  if (!(resolved.admissibilityMargin >= 0 && resolved.admissibilityMargin < 1)) throw new RangeError("DBSC admissibilityMargin must be in [0, 1)");
  return resolved;
}

function compatibilityFor(methodId: DbscMethodId): DbscCompatibilityIdentity | undefined {
  switch (methodId) {
    case DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH:
      return {
        repository: DBSC_SVG_REPOSITORY,
        sourceVersion: DBSC_SVG_V1_TAG,
        sourceCommit: DBSC_SVG_V1_COMMIT,
        sourceMethod: "toSVGPath",
      };
    case DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE:
      return {
        repository: DBSC_SVG_REPOSITORY,
        sourceVersion: DBSC_SVG_HEAD_COMMIT,
        sourceCommit: DBSC_SVG_HEAD_COMMIT,
        sourceMethod: "render.simple",
      };
    case DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL:
      return {
        repository: DBSC_SVG_REPOSITORY,
        sourceVersion: DBSC_SVG_HEAD_COMMIT,
        sourceCommit: DBSC_SVG_HEAD_COMMIT,
        sourceMethod: "render.analytical",
      };
    case DBSC_METHOD_DBSC_SVG_HEAD_SKINNING:
      return {
        repository: DBSC_SVG_REPOSITORY,
        sourceVersion: DBSC_SVG_HEAD_COMMIT,
        sourceCommit: DBSC_SVG_HEAD_COMMIT,
        sourceMethod: "render.skinning",
      };
    default:
      return undefined;
  }
}

function envelopeFrom(disk: DbscEvaluation, derivative: DbscDerivative): DbscEnvelopePointPair {
  const velocity = Math.hypot(derivative.x, derivative.y);
  if (velocity < 1e-12) return { left: disk.center, right: disk.center, admissible: false };
  const rawSine = -derivative.radiusRate / velocity;
  const sine = Math.max(-1, Math.min(1, rawSine));
  const cosine = Math.sqrt(Math.max(0, 1 - sine * sine));
  const tangent = { x: derivative.x / velocity, y: derivative.y / velocity };
  const normal = { x: -tangent.y, y: tangent.x };
  const along = disk.radius * sine;
  const across = disk.radius * cosine;
  return {
    left: {
      x: disk.center.x + tangent.x * along + normal.x * across,
      y: disk.center.y + tangent.y * along + normal.y * across,
    },
    right: {
      x: disk.center.x + tangent.x * along - normal.x * across,
      y: disk.center.y + tangent.y * along - normal.y * across,
    },
    admissible: Math.abs(rawSine) < 1,
  };
}

function sampleAt(evaluator: DbscEvaluator, u: number, predecessorV1 = false): DbscSample {
  const disk = evaluator.evaluate(u);
  const derivative = predecessorV1 ? evaluator.predecessorV1Derivative(u) : evaluator.derivative(u);
  return { ...disk, derivative, envelope: envelopeFrom(disk, derivative) };
}

function curvatureAt(evaluator: DbscEvaluator, u: number, predecessorV1: boolean, threshold: number): number {
  const first = predecessorV1 ? evaluator.predecessorV1Derivative(u) : evaluator.derivative(u);
  const epsilon = 0.0001;
  const second = predecessorV1 ? evaluator.predecessorV1Derivative(u + epsilon) : evaluator.derivative(u + epsilon);
  const numerator = Math.abs(first.x * ((second.y - first.y) / epsilon) - first.y * ((second.x - first.x) / epsilon));
  const denominator = Math.pow(first.x * first.x + first.y * first.y, 1.5);
  return denominator > threshold ? numerator / denominator : 0;
}

function predecessorSamples(
  evaluator: DbscEvaluator,
  options: DbscRenderOptions,
  version: "v1" | "head",
): DbscSample[] {
  const [start, end] = evaluator.domain;
  const effectiveBase = Math.max(options.baseSamples, Math.min(200, Math.round(evaluator.preparedControlDiskCount * 20)));
  const uniform = Array.from({ length: effectiveBase }, (_, index) => {
    const u = start + index / (effectiveBase - 1) * (end - start);
    return {
      sample: sampleAt(evaluator, u, version === "v1"),
      curvature: curvatureAt(evaluator, u, version === "v1", version === "v1" ? 0.0001 : 1e-6),
    };
  });
  const maximumCurvature = Math.max(0, ...uniform.map(({ curvature }) => curvature));
  const samples: DbscSample[] = [];
  for (let index = 0; index < uniform.length - 1; index += 1) {
    const current = uniform[index]!;
    const next = uniform[index + 1]!;
    samples.push(current.sample);
    const normalized = maximumCurvature > 0 ? current.curvature / maximumCurvature : 0;
    const segmentLength = Math.hypot(
      next.sample.center.x - current.sample.center.x,
      next.sample.center.y - current.sample.center.y,
    );
    const add = version === "head"
      ? normalized > 0.15
      : normalized > 0.15 && samples.length < options.maxSamples && segmentLength > 0.5;
    if (!add) continue;
    const extra = version === "head"
      ? Math.floor(normalized * 4)
      : Math.min(4, Math.floor(normalized * 4 * (segmentLength / 10)));
    for (let offset = 1; offset <= extra; offset += 1) {
      const u = current.sample.u + offset / (extra + 1) * (next.sample.u - current.sample.u);
      samples.push(sampleAt(evaluator, u, version === "v1"));
    }
  }
  samples.push(uniform.at(-1)!.sample);
  return samples;
}

function pointSegmentDistance(point: Point, start: Point, end: Point): number {
  const x = end.x - start.x;
  const y = end.y - start.y;
  const lengthSquared = x * x + y * y;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const parameter = Math.max(0, Math.min(1, ((point.x - start.x) * x + (point.y - start.y) * y) / lengthSquared));
  return Math.hypot(point.x - (start.x + parameter * x), point.y - (start.y + parameter * y));
}

function adaptiveSamples(
  evaluator: DbscEvaluator,
  options: DbscRenderOptions,
  diagnostics: RenderDiagnostic<DbscDiagnosticCode>[],
): DbscSample[] {
  const [start, end] = evaluator.domain;
  const initialSegments = options.baseSamples - 1;
  const result: DbscSample[] = [];
  const cache = new Map<number, DbscSample>();
  const get = (u: number) => {
    const existing = cache.get(u);
    if (existing) return existing;
    const value = sampleAt(evaluator, u);
    cache.set(u, value);
    return value;
  };
  const visit = (left: DbscSample, right: DbscSample, depth: number): void => {
    const middle = get((left.u + right.u) / 2);
    const error = Math.max(
      pointSegmentDistance(middle.center, left.center, right.center),
      pointSegmentDistance(middle.envelope.left, left.envelope.left, right.envelope.left),
      pointSegmentDistance(middle.envelope.right, left.envelope.right, right.envelope.right),
      Math.abs(middle.radius - (left.radius + right.radius) / 2),
    );
    if (error > options.tolerance && depth < options.maxDepth && result.length + cache.size < options.maxSamples) {
      visit(left, middle, depth + 1);
      visit(middle, right, depth + 1);
      return;
    }
    if (error > options.tolerance) {
      diagnostics.push({
        code: "approximation.tolerance-not-met",
        severity: "warning",
        parameterRanges: [{ start: left.u, end: right.u }],
        details: { measuredError: error, tolerance: options.tolerance, maxDepth: options.maxDepth },
      });
    }
    result.push(left);
  };
  for (let segment = 0; segment < initialSegments; segment += 1) {
    const left = get(start + segment / initialSegments * (end - start));
    const right = get(start + (segment + 1) / initialSegments * (end - start));
    visit(left, right, 0);
  }
  result.push(get(end));
  return result;
}

function skinningSamples(
  evaluator: DbscEvaluator,
  options: DbscRenderOptions,
  diagnostics: RenderDiagnostic<DbscDiagnosticCode>[],
): DbscSample[] {
  const [start, end] = evaluator.domain;
  const count = Math.max(100, evaluator.preparedControlDiskCount * 25);
  const all = Array.from({ length: count }, (_, index) => sampleAt(evaluator, start + index / (count - 1) * (end - start)));
  const margin = options.admissibilityMargin || 0.01;
  let rangeStart: number | undefined;
  for (const sample of all) {
    const admissible = evaluator.isAdmissible(sample.u, margin);
    if (!admissible && rangeStart === undefined) rangeStart = sample.u;
    if (admissible && rangeStart !== undefined) {
      diagnostics.push({ code: "geometry.cusp", severity: "warning", parameterRanges: [{ start: rangeStart, end: sample.u }] });
      rangeStart = undefined;
    }
  }
  if (rangeStart !== undefined) diagnostics.push({ code: "geometry.cusp", severity: "warning", parameterRanges: [{ start: rangeStart, end }] });
  const admissible = all.filter((sample) => evaluator.isAdmissible(sample.u, margin));
  if (admissible.length >= 2) return admissible;

  diagnostics.push({
    code: "solver.admissibility-failure",
    severity: "error",
    parameterRanges: [{ start, end }],
    details: { admissibleSampleCount: admissible.length, fallback: "domain-endpoints" },
  });
  // Match the predecessor's last-resort behavior while making the loss of
  // admissibility explicit in the numerical result.
  return [all[0]!, all.at(-1)!];
}

function simpleSides(samples: readonly DbscSample[]): { left: Point[]; right: Point[] } {
  const left: Point[] = [];
  const right: Point[] = [];
  let previousNormal = { x: 1, y: 0 };
  for (const sample of samples) {
    const length = Math.hypot(sample.derivative.x, sample.derivative.y);
    const normal = length > 0.0001
      ? { x: -sample.derivative.y / length, y: sample.derivative.x / length }
      : previousNormal;
    previousNormal = normal;
    left.push({ x: sample.center.x + normal.x * sample.radius, y: sample.center.y + normal.y * sample.radius });
    right.push({ x: sample.center.x - normal.x * sample.radius, y: sample.center.y - normal.y * sample.radius });
  }
  return { left, right };
}

function predecessorV1Sides(
  samples: readonly DbscSample[],
  evaluator: DbscEvaluator,
): { left: Point[]; right: Point[] } {
  const [start, end] = evaluator.domain;
  const withSourceNormals = samples.map((sample, index) => ({
    ...sample,
    // v1.0.0 generated adaptive disk positions, then recomputed outline
    // normals on a uniform parameter sequence of the resulting length.
    derivative: evaluator.predecessorV1Derivative(
      start + index / Math.max(1, samples.length - 1) * (end - start),
    ),
  }));
  return simpleSides(withSourceNormals);
}

function analyticalSides(samples: readonly DbscSample[]): { left: Point[]; right: Point[] } {
  return {
    left: samples.map(({ envelope }) => envelope.left),
    right: samples.map(({ envelope }) => envelope.right),
  };
}

function circleTangents(first: DbscSample, second: DbscSample): {
  leftFirst: Point;
  leftSecond: Point;
  rightFirst: Point;
  rightSecond: Point;
} | undefined {
  const x = second.center.x - first.center.x;
  const y = second.center.y - first.center.y;
  const distance = Math.hypot(x, y);
  if (distance <= Math.abs(first.radius - second.radius)) return undefined;
  const angle = Math.atan2(y, x);
  const offset = Math.acos((first.radius - second.radius) / distance);
  return {
    leftFirst: { x: first.center.x + first.radius * Math.cos(angle + offset), y: first.center.y + first.radius * Math.sin(angle + offset) },
    leftSecond: { x: second.center.x + second.radius * Math.cos(angle + offset), y: second.center.y + second.radius * Math.sin(angle + offset) },
    rightFirst: { x: first.center.x + first.radius * Math.cos(angle - offset), y: first.center.y + first.radius * Math.sin(angle - offset) },
    rightSecond: { x: second.center.x + second.radius * Math.cos(angle - offset), y: second.center.y + second.radius * Math.sin(angle - offset) },
  };
}

function skinningSides(
  samples: readonly DbscSample[],
  diagnostics: RenderDiagnostic<DbscDiagnosticCode>[],
): { left: Point[]; right: Point[] } {
  const left: Point[] = [];
  const right: Point[] = [];
  for (let index = 0; index < samples.length - 1; index += 1) {
    const first = samples[index]!;
    const second = samples[index + 1]!;
    const tangents = circleTangents(first, second);
    if (!tangents) {
      diagnostics.push({
        code: "dbsc.compatibility-tangent-failure",
        severity: "warning",
        parameterRanges: [{ start: first.u, end: second.u }],
      });
      continue;
    }
    if (left.length === 0) {
      left.push(tangents.leftFirst);
      right.push(tangents.rightFirst);
    }
    left.push(tangents.leftSecond);
    right.push(tangents.rightSecond);
  }
  return { left, right };
}

function normalizedPositive(angle: number): number {
  const period = Math.PI * 2;
  return ((angle % period) + period) % period;
}

function arcThrough(
  center: Point,
  radius: number,
  from: Point,
  to: Point,
  through: Point,
  segments: number,
): Point[] {
  const fromAngle = Math.atan2(from.y - center.y, from.x - center.x);
  const toAngle = Math.atan2(to.y - center.y, to.x - center.x);
  const throughAngle = Math.atan2(through.y - center.y, through.x - center.x);
  const counterclockwiseTotal = normalizedPositive(toAngle - fromAngle);
  const counterclockwiseThrough = normalizedPositive(throughAngle - fromAngle);
  const delta = counterclockwiseThrough <= counterclockwiseTotal + 1e-12
    ? counterclockwiseTotal
    : counterclockwiseTotal - Math.PI * 2;
  return Array.from({ length: segments }, (_, index) => {
    const angle = fromAngle + delta * ((index + 1) / segments);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

function signedArea(points: readonly Point[]): number {
  let result = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    result += current.x * next.y - next.x * current.y;
  }
  return result / 2;
}

function contour(id: string, points: readonly Point[]): NumericalContour {
  return {
    id,
    points,
    closed: true,
    winding: signedArea(points) < 0 ? "clockwise" : "counterclockwise",
  };
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point, tolerance: number): Point | undefined {
  const ab = { x: b.x - a.x, y: b.y - a.y };
  const cd = { x: d.x - c.x, y: d.y - c.y };
  const denominator = ab.x * cd.y - ab.y * cd.x;
  if (Math.abs(denominator) <= tolerance) return undefined;
  const ac = { x: c.x - a.x, y: c.y - a.y };
  const first = (ac.x * cd.y - ac.y * cd.x) / denominator;
  const second = (ac.x * ab.y - ac.y * ab.x) / denominator;
  if (first <= tolerance || first >= 1 - tolerance || second <= tolerance || second >= 1 - tolerance) return undefined;
  return { x: a.x + first * ab.x, y: a.y + first * ab.y };
}

function addGeometryDiagnostics(
  samples: readonly DbscSample[],
  closed: boolean,
  options: DbscRenderOptions,
  diagnostics: RenderDiagnostic<DbscDiagnosticCode>[],
): void {
  let rangeStart: number | undefined;
  for (let index = 0; index < samples.length; index += 1) {
    const admissible = samples[index]!.envelope.admissible &&
      Math.abs(samples[index]!.derivative.radiusRate) < Math.hypot(samples[index]!.derivative.x, samples[index]!.derivative.y) * (1 - options.admissibilityMargin);
    if (!admissible && rangeStart === undefined) rangeStart = samples[index]!.u;
    if (admissible && rangeStart !== undefined) {
      diagnostics.push({ code: "geometry.cusp", severity: "warning", parameterRanges: [{ start: rangeStart, end: samples[index - 1]!.u }] });
      rangeStart = undefined;
    }
  }
  if (rangeStart !== undefined) diagnostics.push({ code: "geometry.cusp", severity: "warning", parameterRanges: [{ start: rangeStart, end: samples.at(-1)!.u }] });

  const points = samples.map(({ center }) => center);
  for (let first = 0; first < points.length - 1; first += 1) {
    for (let second = first + 2; second < points.length - 1; second += 1) {
      if (closed && first === 0 && second === points.length - 2) continue;
      const point = segmentIntersection(points[first]!, points[first + 1]!, points[second]!, points[second + 1]!, options.tolerance * 1e-3);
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
}

function circleMark(center: Point, radius: number, segments: number): Point[] {
  return Array.from({ length: segments * 2 }, (_, index) => {
    const angle = index / (segments * 2) * Math.PI * 2;
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

export function renderDbsc(
  model: DbscModel,
  options: Partial<DbscRenderOptions> = {},
): DbscContourResult {
  const initiallyResolved = resolveOptions(options);
  const predecessorV1DefaultBase = Math.min(100, Math.max(50, Math.round(model.controlDisks.slice(1).reduce(
    (length, disk, index) => length + Math.hypot(
      disk.center.x - model.controlDisks[index]!.center.x,
      disk.center.y - model.controlDisks[index]!.center.y,
    ),
    0,
  ))));
  const resolved: DbscRenderOptions = initiallyResolved.methodId === DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH
    ? {
        ...initiallyResolved,
        baseSamples: options.baseSamples ?? predecessorV1DefaultBase,
        maxSamples: options.maxSamples ?? (options.baseSamples ?? predecessorV1DefaultBase) * 2,
      }
    : initiallyResolved;
  const evaluator = new DbscEvaluator(model);
  const diagnostics: RenderDiagnostic<DbscDiagnosticCode>[] = [];
  const compatibility = compatibilityFor(resolved.methodId);
  if (!evaluator.valid) {
    diagnostics.push({
      code: "dbsc.insufficient-control-disks",
      severity: "error",
      details: { controlDiskCount: model.controlDisks.length, degree: model.degree, required: model.degree + 1 },
    });
    return {
      kind: "numerical-contours",
      id: `${model.id}:dbsc:${DBSC_RENDERER_VERSION}`,
      topology: "unresolved",
      fillRule: resolved.fillRule,
      outerContours: [],
      holes: [],
      diagnostics,
      methodId: resolved.methodId,
      samples: [],
      ...(compatibility ? { compatibility } : {}),
      provenance: {
        processorId: DBSC_RENDERER_ID,
        processorVersion: DBSC_RENDERER_VERSION,
        options: { ...resolved, ...(compatibility ? { compatibility } : {}) },
        sourceIds: [model.id],
      },
    };
  }

  let samples: DbscSample[];
  if (resolved.methodId === DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH) {
    samples = predecessorSamples(evaluator, resolved, "v1");
  } else if (resolved.methodId === DBSC_METHOD_DBSC_SVG_HEAD_SKINNING) {
    samples = skinningSamples(evaluator, resolved, diagnostics);
  } else if (resolved.methodId === DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE || resolved.methodId === DBSC_METHOD_DBSC_SVG_HEAD_ANALYTICAL) {
    samples = predecessorSamples(evaluator, resolved, "head");
  } else {
    samples = adaptiveSamples(evaluator, resolved, diagnostics);
  }

  addGeometryDiagnostics(samples, model.closed, resolved, diagnostics);
  const centerBounds = samples.reduce((bounds, sample) => ({
    minX: Math.min(bounds.minX, sample.center.x),
    minY: Math.min(bounds.minY, sample.center.y),
    maxX: Math.max(bounds.maxX, sample.center.x),
    maxY: Math.max(bounds.maxY, sample.center.y),
  }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const centerExtent = Math.hypot(centerBounds.maxX - centerBounds.minX, centerBounds.maxY - centerBounds.minY);
  let outerContours: NumericalContour[] = [];
  let holes: DbscContourResult["holes"] = [];
  if (centerExtent <= resolved.tolerance) {
    const sample = samples[0]!;
    const points = circleMark(sample.center, sample.radius, resolved.capSegments);
    outerContours = [contour(`${model.id}:outer:0`, points)];
    diagnostics.push({ code: "geometry.degenerate-trajectory", severity: "info", points: [sample.center], details: { resolution: "disk-mark" } });
  } else {
    const sides = resolved.methodId === DBSC_METHOD_DBSC_SVG_HEAD_SKINNING
      ? skinningSides(samples, diagnostics)
      : resolved.methodId === DBSC_METHOD_DBSC_SVG_V1_TO_SVG_PATH
        ? predecessorV1Sides(samples, evaluator)
        : resolved.methodId === DBSC_METHOD_DBSC_SVG_HEAD_SIMPLE
        ? simpleSides(samples)
        : analyticalSides(samples);
    if (sides.left.length === 0 || sides.right.length === 0) {
      diagnostics.push({
        code: "solver.admissibility-failure",
        severity: "error",
        parameterRanges: [{ start: samples[0]!.u, end: samples.at(-1)!.u }],
        details: { resolution: "no-contour" },
      });
    } else if (model.closed && resolved.methodId === DBSC_METHOD_STROKE_TOOLS_ANALYTICAL) {
      const left = sides.left.slice(0, -1);
      const right = sides.right.slice(0, -1);
      const leftArea = Math.abs(signedArea(left));
      const rightArea = Math.abs(signedArea(right));
      const outerPoints = leftArea >= rightArea ? left : right;
      const holePoints = leftArea >= rightArea ? right.slice().reverse() : left.slice().reverse();
      const outer = contour(`${model.id}:outer:0`, outerPoints);
      outerContours = [outer];
      const oppositeHolePoints = Math.sign(signedArea(holePoints)) === Math.sign(signedArea(outerPoints))
        ? holePoints.slice().reverse()
        : holePoints;
      holes = [{ ...contour(`${model.id}:hole:0`, oppositeHolePoints), outerContourId: outer.id }];
    } else if (model.closed) {
      outerContours = [contour(`${model.id}:outer:0`, [...sides.left, ...sides.right.slice().reverse()])];
    } else {
      const first = samples[0]!;
      const last = samples.at(-1)!;
      const endTip = {
        x: last.center.x + last.derivative.x / Math.max(1e-12, Math.hypot(last.derivative.x, last.derivative.y)) * last.radius,
        y: last.center.y + last.derivative.y / Math.max(1e-12, Math.hypot(last.derivative.x, last.derivative.y)) * last.radius,
      };
      const startTip = {
        x: first.center.x - first.derivative.x / Math.max(1e-12, Math.hypot(first.derivative.x, first.derivative.y)) * first.radius,
        y: first.center.y - first.derivative.y / Math.max(1e-12, Math.hypot(first.derivative.x, first.derivative.y)) * first.radius,
      };
      const endCap = arcThrough(last.center, last.radius, sides.left.at(-1)!, sides.right.at(-1)!, endTip, resolved.capSegments);
      const rightBack = sides.right.slice(0, -1).reverse();
      const startCap = arcThrough(first.center, first.radius, sides.right[0]!, sides.left[0]!, startTip, resolved.capSegments);
      outerContours = [contour(`${model.id}:outer:0`, [...sides.left, ...endCap, ...rightBack, ...startCap])];
    }
  }

  return {
    kind: "numerical-contours",
    id: `${model.id}:dbsc:${DBSC_RENDERER_VERSION}:${resolved.methodId}`,
    topology: "unresolved",
    fillRule: resolved.fillRule,
    outerContours,
    holes,
    diagnostics,
    methodId: resolved.methodId,
    samples,
    ...(compatibility ? { compatibility } : {}),
    provenance: {
      processorId: DBSC_RENDERER_ID,
      processorVersion: DBSC_RENDERER_VERSION,
      options: { ...resolved, ...(compatibility ? { compatibility } : {}) },
      sourceIds: [model.id],
    },
  };
}
