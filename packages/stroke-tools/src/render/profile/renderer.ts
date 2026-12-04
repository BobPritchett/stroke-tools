import type { Point } from "../../data/types.js";
import type { NumericalContourResult, RenderDiagnostic } from "../types.js";
import type { BaselineProfileRendererOptions, SampledCenterlineProfileModel } from "./types.js";

export const BASELINE_PROFILE_RENDERER_ID = "render.profile" as const;
export const BASELINE_PROFILE_RENDERER_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: BaselineProfileRendererOptions = {
  cap: "round",
  join: "round",
  fillRule: "nonzero",
  tolerance: 1e-6,
  roundSegments: 16,
};

function signedArea(points: readonly Point[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    area += current.x * next.y - next.x * current.y;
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
  if (t <= eps || t >= 1 - eps || u <= eps || u >= 1 - eps) return undefined;
  return { x: a.x + t * abx, y: a.y + t * aby };
}

function centerlineDiagnostics(
  model: SampledCenterlineProfileModel,
  tolerance: number,
): RenderDiagnostic[] {
  const diagnostics: RenderDiagnostic[] = [];
  const points = model.centerline.map(({ point }) => point);
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    const next = points[index + 1]!;
    const incoming = { x: current.x - previous.x, y: current.y - previous.y };
    const outgoing = { x: next.x - current.x, y: next.y - current.y };
    const product = Math.hypot(incoming.x, incoming.y) * Math.hypot(outgoing.x, outgoing.y);
    if (product > 1e-12 && (incoming.x * outgoing.x + incoming.y * outgoing.y) / product < -1 + 1e-3) {
      diagnostics.push({
        code: "geometry.cusp",
        severity: "warning",
        points: [current],
        parameterRanges: [{ start: model.centerline[index]!.u, end: model.centerline[index]!.u }],
      });
    }
  }
  for (let first = 0; first < points.length - 1; first += 1) {
    for (let second = first + 2; second < points.length - 1; second += 1) {
      const intersection = segmentIntersection(points[first]!, points[first + 1]!, points[second]!, points[second + 1]!);
      if (intersection) {
        diagnostics.push({
          code: "geometry.self-intersection",
          severity: "warning",
          points: [intersection],
          parameterRanges: [
            { start: model.centerline[first]!.u, end: model.centerline[first + 1]!.u },
            { start: model.centerline[second]!.u, end: model.centerline[second + 1]!.u },
          ],
        });
      }
    }
  }
  return diagnostics;
}

function markPoints(model: SampledCenterlineProfileModel, segments: number): Point[] {
  const center = model.centerline[0]!.point;
  const width = model.profile.reduce((best, entry) => Math.max(best, entry.width), model.profile[0]!.width);
  const radius = width / 2;
  const nib = model.nib;
  if (nib.kind === "convex-polygon") {
    return nib.points.map((point) => ({
      x: center.x + (point.x - nib.origin.x) * width,
      y: center.y + (point.y - nib.origin.y) * width,
    }));
  }
  const aspectRatio = nib.kind === "ellipse" ? nib.aspectRatio : 1;
  const angle = nib.kind === "ellipse" ? nib.angle : 0;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return Array.from({ length: segments }, (_, index) => {
    const theta = (index / segments) * Math.PI * 2;
    const localX = Math.cos(theta) * radius;
    const localY = Math.sin(theta) * radius * aspectRatio;
    return {
      x: center.x + localX * cosine - localY * sine,
      y: center.y + localX * sine + localY * cosine,
    };
  });
}

function tangentAt(points: readonly Point[], index: number, tolerance: number): Point {
  let previous = index - 1;
  while (previous >= 0 && Math.hypot(points[index]!.x - points[previous]!.x, points[index]!.y - points[previous]!.y) <= tolerance) previous -= 1;
  let next = index + 1;
  while (next < points.length && Math.hypot(points[next]!.x - points[index]!.x, points[next]!.y - points[index]!.y) <= tolerance) next += 1;
  const from = previous >= 0 ? points[previous]! : points[index]!;
  const to = next < points.length ? points[next]! : points[index]!;
  let x = to.x - from.x;
  let y = to.y - from.y;
  let length = Math.hypot(x, y);
  if (length <= tolerance && previous >= 0) {
    x = points[index]!.x - points[previous]!.x;
    y = points[index]!.y - points[previous]!.y;
    length = Math.hypot(x, y);
  }
  return length <= tolerance ? { x: 1, y: 0 } : { x: x / length, y: y / length };
}

function arc(center: Point, radius: number, start: number, end: number, segments: number): Point[] {
  return Array.from({ length: segments + 1 }, (_, index) => {
    const angle = start + (end - start) * (index / segments);
    return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
  });
}

export function renderBaselineProfile(
  model: SampledCenterlineProfileModel,
  options: Partial<BaselineProfileRendererOptions> = {},
): NumericalContourResult {
  const resolved: BaselineProfileRendererOptions = {
    cap: options.cap ?? DEFAULT_OPTIONS.cap,
    join: options.join ?? DEFAULT_OPTIONS.join,
    fillRule: options.fillRule ?? DEFAULT_OPTIONS.fillRule,
    tolerance: options.tolerance ?? DEFAULT_OPTIONS.tolerance,
    roundSegments: options.roundSegments ?? DEFAULT_OPTIONS.roundSegments,
  };
  if (!(resolved.tolerance > 0) || !Number.isFinite(resolved.tolerance)) throw new RangeError("tolerance must be positive and finite");
  if (!Number.isInteger(resolved.roundSegments) || resolved.roundSegments < 4) throw new RangeError("roundSegments must be an integer of at least 4");
  if (model.centerline.length === 0) throw new Error("A sampled profile model must contain at least one centerline point");
  const diagnostics = centerlineDiagnostics(model, resolved.tolerance);
  const points = model.centerline.map(({ point }) => point);
  const totalLength = model.centerline.at(-1)!.distance;
  let contourPoints: Point[];
  if (totalLength <= resolved.tolerance) {
    contourPoints = markPoints(model, resolved.roundSegments * 2);
    diagnostics.push({
      code: "geometry.degenerate-trajectory",
      severity: "info",
      points: [points[0]!],
      details: { resolution: "nib-shaped-mark" },
    });
  } else {
    const tangents = points.map((_, index) => tangentAt(points, index, resolved.tolerance));
    const left = points.map((point, index) => {
      const tangent = tangents[index]!;
      const radius = model.profile[index]!.width / 2;
      return { x: point.x - tangent.y * radius, y: point.y + tangent.x * radius };
    });
    const right = points.map((point, index) => {
      const tangent = tangents[index]!;
      const radius = model.profile[index]!.width / 2;
      return { x: point.x + tangent.y * radius, y: point.y - tangent.x * radius };
    });
    const last = points.length - 1;
    const endAngle = Math.atan2(tangents[last]!.y, tangents[last]!.x);
    const startAngle = Math.atan2(tangents[0]!.y, tangents[0]!.x);
    const endCap = arc(points[last]!, model.profile[last]!.width / 2, endAngle + Math.PI / 2, endAngle - Math.PI / 2, resolved.roundSegments);
    const startCap = arc(points[0]!, model.profile[0]!.width / 2, startAngle - Math.PI / 2, startAngle - Math.PI * 3 / 2, resolved.roundSegments);
    contourPoints = [...left, ...endCap.slice(1), ...right.slice().reverse().slice(1), ...startCap.slice(1, -1)];
  }
  return {
    kind: "numerical-contours",
    id: `${model.id}:contours:${BASELINE_PROFILE_RENDERER_VERSION}`,
    topology: "unresolved",
    fillRule: resolved.fillRule,
    outerContours: [{
      id: `${model.id}:outer:0`,
      points: contourPoints,
      closed: true,
      winding: signedArea(contourPoints) < 0 ? "clockwise" : "counterclockwise",
    }],
    holes: [],
    diagnostics,
    provenance: {
      processorId: BASELINE_PROFILE_RENDERER_ID,
      processorVersion: BASELINE_PROFILE_RENDERER_VERSION,
      options: resolved,
      sourceIds: [model.id],
    },
  };
}
