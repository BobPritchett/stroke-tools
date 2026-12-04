import type { Point } from "../../data/types.js";
import type {
  BrushCoverageGrid,
  BrushDiagnosticCode,
  BrushStamp,
  BrushStampShape,
  StampedBrushModel,
  StampedBrushRendererOptions,
  StampedBrushStrokeResult,
} from "./types.js";

export const STAMPED_BRUSH_RENDERER_ID = "render.stamps" as const;
export const STAMPED_BRUSH_RENDERER_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: StampedBrushRendererOptions = {
  spacing: 4,
  spacingBasis: "arc-length",
  orientation: "nib",
  composite: "source-over",
  seed: 1,
  positionJitter: 0,
  rotationJitter: 0,
  sizeJitter: 0,
  pressureSizeInfluence: 0,
  velocitySpacingInfluence: 0,
  velocitySpreadInfluence: 0,
  velocityDepositionInfluence: 0,
  referenceSpeed: 1_000,
  coverageCellSize: 2,
  maxStamps: 100_000,
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}

function randomFactory(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function resolveOptions(options: Partial<StampedBrushRendererOptions>): StampedBrushRendererOptions {
  const resolved: StampedBrushRendererOptions = {
    spacing: options.spacing ?? DEFAULT_OPTIONS.spacing,
    spacingBasis: options.spacingBasis ?? DEFAULT_OPTIONS.spacingBasis,
    orientation: options.orientation ?? DEFAULT_OPTIONS.orientation,
    composite: options.composite ?? DEFAULT_OPTIONS.composite,
    seed: options.seed ?? DEFAULT_OPTIONS.seed,
    positionJitter: options.positionJitter ?? DEFAULT_OPTIONS.positionJitter,
    rotationJitter: options.rotationJitter ?? DEFAULT_OPTIONS.rotationJitter,
    sizeJitter: options.sizeJitter ?? DEFAULT_OPTIONS.sizeJitter,
    pressureSizeInfluence: options.pressureSizeInfluence ?? DEFAULT_OPTIONS.pressureSizeInfluence,
    velocitySpacingInfluence: options.velocitySpacingInfluence ?? DEFAULT_OPTIONS.velocitySpacingInfluence,
    velocitySpreadInfluence: options.velocitySpreadInfluence ?? DEFAULT_OPTIONS.velocitySpreadInfluence,
    velocityDepositionInfluence: options.velocityDepositionInfluence ?? DEFAULT_OPTIONS.velocityDepositionInfluence,
    referenceSpeed: options.referenceSpeed ?? DEFAULT_OPTIONS.referenceSpeed,
    coverageCellSize: options.coverageCellSize ?? DEFAULT_OPTIONS.coverageCellSize,
    maxStamps: options.maxStamps ?? DEFAULT_OPTIONS.maxStamps,
  };
  if (!(resolved.spacing > 0)) throw new RangeError("spacing must be greater than zero");
  if (!(resolved.coverageCellSize > 0)) throw new RangeError("coverageCellSize must be greater than zero");
  if (!(resolved.referenceSpeed > 0)) throw new RangeError("referenceSpeed must be greater than zero");
  if (!Number.isInteger(resolved.seed)) throw new RangeError("seed must be an integer");
  if (!Number.isInteger(resolved.maxStamps) || resolved.maxStamps < 1) throw new RangeError("maxStamps must be a positive integer");
  return resolved;
}

interface InterpolatedPoint {
  readonly point: Point;
  readonly u: number;
  readonly sourceSampleIds: readonly string[];
  readonly pressure?: number;
  readonly speed?: number;
  readonly tangent: number;
}

function interpolate(model: StampedBrushModel, arcLength: number, cursor: { index: number }): InterpolatedPoint {
  const points = model.trajectory;
  const last = points.at(-1)!;
  if (points.length === 1 || arcLength <= 0) {
    const next = points[1];
    return {
      point: { ...points[0]!.point },
      u: points[0]!.u,
      sourceSampleIds: [points[0]!.sourceSampleId],
      ...(points[0]!.pressure === undefined ? {} : { pressure: points[0]!.pressure }),
      ...(points[0]!.speed === undefined ? {} : { speed: points[0]!.speed }),
      tangent: next ? Math.atan2(next.point.y - points[0]!.point.y, next.point.x - points[0]!.point.x) : 0,
    };
  }
  while (cursor.index < points.length - 1 && points[cursor.index]!.distance < arcLength) {
    cursor.index += 1;
  }
  const rightIndex = Math.max(1, Math.min(cursor.index, points.length - 1));
  const right = points[rightIndex] ?? last;
  const left = points[rightIndex - 1] ?? right;
  const span = right.distance - left.distance;
  const amount = span === 0 ? 0 : clamp((arcLength - left.distance) / span, 0, 1);
  const interpolateOptional = (a?: number, b?: number): number | undefined =>
    a === undefined || b === undefined ? undefined : a + (b - a) * amount;
  const pressure = interpolateOptional(left.pressure, right.pressure);
  const speed = interpolateOptional(left.speed, right.speed) ?? left.speed ?? right.speed;
  return {
    point: {
      x: left.point.x + (right.point.x - left.point.x) * amount,
      y: left.point.y + (right.point.y - left.point.y) * amount,
    },
    u: left.u + (right.u - left.u) * amount,
    sourceSampleIds: left === right ? [left.sourceSampleId] : [left.sourceSampleId, right.sourceSampleId],
    ...(pressure === undefined ? {} : { pressure }),
    ...(speed === undefined ? {} : { speed }),
    tangent: Math.atan2(right.point.y - left.point.y, right.point.x - left.point.x),
  };
}

function nibRotation(model: StampedBrushModel): number {
  return model.nib.kind === "ellipse" ? model.nib.angle : 0;
}

function stampShape(model: StampedBrushModel, scale: number, spread: number): BrushStampShape {
  if (model.nib.kind === "convex-polygon") {
    const nib = model.nib;
    return {
      kind: "convex-polygon",
      points: nib.points.map((point) => ({
        x: point.x - nib.origin.x,
        y: point.y - nib.origin.y,
      })),
      scale: model.nominalWidth * scale,
    };
  }
  const aspectRatio = model.nib.kind === "ellipse" ? model.nib.aspectRatio : 1;
  return {
    kind: "ellipse",
    width: model.nominalWidth * scale,
    height: model.nominalWidth * aspectRatio * scale * spread,
  };
}

function stampContainsPrepared(
  stamp: BrushStamp,
  px: number,
  py: number,
  cosine: number,
  sine: number,
): boolean {
  const dx = px - stamp.center.x;
  const dy = py - stamp.center.y;
  const x = dx * cosine - dy * sine;
  const y = dx * sine + dy * cosine;
  if (stamp.shape.kind === "ellipse") {
    const radiusX = stamp.shape.width / 2;
    const radiusY = stamp.shape.height / 2;
    return radiusX > 0 && radiusY > 0 && (x * x) / (radiusX * radiusX) + (y * y) / (radiusY * radiusY) <= 1;
  }
  const points = stamp.shape.points;
  const scale = stamp.shape.scale;
  if (points.length < 3 || scale <= 1e-12) return false;
  const sx = x / scale;
  const sy = y / scale;
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const cross = (b.x - a.x) * (sy - a.y) - (b.y - a.y) * (sx - a.x);
    if (cross !== 0) {
      const nextSign = Math.sign(cross);
      if (sign !== 0 && nextSign !== sign) return false;
      sign = nextSign;
    }
  }
  return true;
}

function accumulateCoverage(
  resultId: string,
  stamps: readonly BrushStamp[],
  width: number,
  height: number,
  options: StampedBrushRendererOptions,
): BrushCoverageGrid {
  const columns = Math.ceil(width / options.coverageCellSize);
  const rows = Math.ceil(height / options.coverageCellSize);
  const layers = new Array<number>(columns * rows).fill(0);
  const alpha = new Array<number>(columns * rows).fill(0);
  let maximumLayers = 0;
  for (const stamp of stamps) {
    if (stamp.shape.kind === "convex-polygon" && stamp.shape.points.length < 3) continue;
    const radius = stamp.shape.kind === "ellipse"
      ? Math.max(stamp.shape.width, stamp.shape.height) / 2
      : stamp.shape.points.reduce((best, point) => Math.max(best, Math.hypot(point.x, point.y)), 0) * stamp.shape.scale;
    const minColumn = clamp(Math.floor((stamp.center.x - radius) / options.coverageCellSize), 0, columns - 1);
    const maxColumn = clamp(Math.floor((stamp.center.x + radius) / options.coverageCellSize), 0, columns - 1);
    const minRow = clamp(Math.floor((stamp.center.y - radius) / options.coverageCellSize), 0, rows - 1);
    const maxRow = clamp(Math.floor((stamp.center.y + radius) / options.coverageCellSize), 0, rows - 1);
    const cosine = Math.cos(-stamp.rotation);
    const sine = Math.sin(-stamp.rotation);
    const sourceAlpha = clamp(stamp.color.alpha * stamp.opacity * stamp.deposition, 0, 1);
    for (let row = minRow; row <= maxRow; row += 1) {
      const py = (row + 0.5) * options.coverageCellSize;
      const rowOffset = row * columns;
      for (let column = minColumn; column <= maxColumn; column += 1) {
        const px = (column + 0.5) * options.coverageCellSize;
        if (!stampContainsPrepared(stamp, px, py, cosine, sine)) continue;
        const index = rowOffset + column;
        const nextLayers = layers[index]! + 1;
        layers[index] = nextLayers;
        if (nextLayers > maximumLayers) maximumLayers = nextLayers;
        const prevAlpha = alpha[index]!;
        alpha[index] = prevAlpha + (1 - prevAlpha) * sourceAlpha;
      }
    }
  }
  return {
    kind: "brush-coverage-grid",
    id: `${resultId}:coverage`,
    origin: { x: 0, y: 0 },
    cellSize: options.coverageCellSize,
    width: columns,
    height: rows,
    layers,
    alpha,
    maximumLayers,
    provenance: {
      processorId: "accumulate.coverage.source-over",
      processorVersion: "0.1.0",
      options: {
        cellSize: options.coverageCellSize,
        composite: options.composite,
        gridLogicalWidth: width,
        gridLogicalHeight: height,
        sampleLocation: "cell-center",
      },
      sourceIds: [resultId, ...stamps.map(({ id }) => id)],
    },
  };
}

export function renderStampedBrush(
  model: StampedBrushModel,
  surface: { readonly width: number; readonly height: number },
  options: Partial<StampedBrushRendererOptions> = {},
): StampedBrushStrokeResult {
  const resolved = resolveOptions(options);
  const resultId = `${model.id}:stamps:${STAMPED_BRUSH_RENDERER_VERSION}`;
  const diagnostics: StampedBrushStrokeResult["diagnostics"][number][] = [];
  if (model.trajectory.length === 0) {
    diagnostics.push({ code: "brush.empty-trajectory", severity: "warning", message: "No brush stamps were produced for an empty trajectory." });
  }
  if (model.nib.kind === "preset") {
    diagnostics.push({ code: "brush.unsupported-nib-preset", severity: "error", message: `Nib preset ${model.nib.id} has no resolved numerical shape.` });
  }
  const random = randomFactory(resolved.seed);
  const totalLength = model.trajectory.at(-1)?.distance ?? 0;
  const stamps: BrushStamp[] = [];
  let distance = 0;
  const cursor = { index: 1 };
  while (model.trajectory.length > 0 && model.nib.kind !== "preset") {
    const sample = interpolate(model, Math.min(distance, totalLength), cursor);
    const normalizedSpeed = clamp((sample.speed ?? resolved.referenceSpeed) / resolved.referenceSpeed, 0, 4);
    const pressureScale = sample.pressure === undefined
      ? 1
      : Math.max(0.01, 1 + resolved.pressureSizeInfluence * (sample.pressure - 0.5) * 2);
    const sizeScale = Math.max(0.01, pressureScale * (1 + (random() * 2 - 1) * resolved.sizeJitter));
    const spread = Math.max(0.01, 1 + resolved.velocitySpreadInfluence * (normalizedSpeed - 1));
    const deposition = clamp(model.material.deposition * (1 - resolved.velocityDepositionInfluence * (normalizedSpeed - 1)), 0, 1);
    const jitterAngle = random() * Math.PI * 2;
    const jitterRadius = random() * resolved.positionJitter;
    const rotation = (resolved.orientation === "trajectory" ? sample.tangent : nibRotation(model))
      + (random() * 2 - 1) * resolved.rotationJitter;
    stamps.push({
      id: `${resultId}:stamp:${stamps.length}`,
      sourceStrokeId: model.sourceStrokeId,
      sourceSampleIds: sample.sourceSampleIds,
      index: stamps.length,
      arcLength: Math.min(distance, totalLength),
      u: sample.u,
      center: {
        x: sample.point.x + Math.cos(jitterAngle) * jitterRadius,
        y: sample.point.y + Math.sin(jitterAngle) * jitterRadius,
      },
      rotation,
      shape: stampShape(model, sizeScale, spread),
      color: model.material.color,
      opacity: model.material.opacity,
      deposition,
      blendMode: model.material.blendMode,
      ...(sample.pressure === undefined ? {} : { pressure: sample.pressure }),
      ...(sample.speed === undefined ? {} : { speed: sample.speed }),
    });
    if (stamps.length >= resolved.maxStamps) {
      diagnostics.push({
        code: "brush.stamp-limit" satisfies BrushDiagnosticCode,
        severity: "warning",
        message: `Stamp generation stopped at the configured limit of ${resolved.maxStamps}.`,
        details: { maxStamps: resolved.maxStamps, remainingArcLength: Math.max(0, totalLength - distance) },
      });
      break;
    }
    if (totalLength === 0 || distance >= totalLength) break;
    const spacingFactor = Math.max(0.05, 1 + resolved.velocitySpacingInfluence * (normalizedSpeed - 1));
    const step = resolved.spacing * spacingFactor;
    const nextDistance = distance + step;
    distance = totalLength - nextDistance <= 1e-9 ? totalLength : Math.min(totalLength, nextDistance);
  }
  const coverage = accumulateCoverage(resultId, stamps, surface.width, surface.height, resolved);
  return {
    kind: "numerical-brush-stamps",
    id: resultId,
    model,
    stamps,
    coverage,
    diagnostics,
    provenance: {
      processorId: STAMPED_BRUSH_RENDERER_ID,
      processorVersion: STAMPED_BRUSH_RENDERER_VERSION,
      options: resolved,
      sourceIds: [model.id],
    },
  };
}

export function combineBrushCoverage(grids: readonly BrushCoverageGrid[]): BrushCoverageGrid {
  const first = grids[0];
  if (!first) {
    return {
      kind: "brush-coverage-grid",
      id: "brush-coverage:empty",
      origin: { x: 0, y: 0 },
      cellSize: 1,
      width: 0,
      height: 0,
      layers: [],
      alpha: [],
      maximumLayers: 0,
      provenance: {
        processorId: "accumulate.coverage.source-over",
        processorVersion: "0.1.0",
        options: { composite: "source-over", inputs: 0 },
        sourceIds: [],
      },
    };
  }
  for (const grid of grids) {
    if (grid.width !== first.width || grid.height !== first.height || grid.cellSize !== first.cellSize) {
      throw new Error("Coverage grids must share dimensions and cell size");
    }
  }
  const layers = new Array<number>(first.layers.length).fill(0);
  const alpha = new Array<number>(first.alpha.length).fill(0);
  let maximumLayers = 0;
  for (const grid of grids) {
    for (let index = 0; index < layers.length; index += 1) {
      layers[index] = layers[index]! + grid.layers[index]!;
      maximumLayers = Math.max(maximumLayers, layers[index]!);
      alpha[index] = alpha[index]! + (1 - alpha[index]!) * grid.alpha[index]!;
    }
  }
  return {
    kind: "brush-coverage-grid",
    id: `${grids.map(({ id }) => id).join("+")}:combined`,
    origin: { ...first.origin },
    cellSize: first.cellSize,
    width: first.width,
    height: first.height,
    layers,
    alpha,
    maximumLayers,
    provenance: {
      processorId: "accumulate.coverage.source-over",
      processorVersion: "0.1.0",
      options: { composite: "source-over", inputs: grids.length, sampleLocation: "cell-center" },
      sourceIds: grids.map(({ id }) => id),
    },
  };
}
