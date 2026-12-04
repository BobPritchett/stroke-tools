import type { CaptureToolState, RawStroke } from "../../data/index.js";
import type { NormalizedStroke, VelocityStroke } from "../../input/types.js";
import type { BrushMaterial, StampedBrushModel, StampedBrushModelOptions } from "./types.js";

export const STAMPED_BRUSH_MODEL_ID = "model.stamped-brush" as const;
export const STAMPED_BRUSH_MODEL_VERSION = "0.1.0" as const;

const DEFAULT_OPTIONS: StampedBrushModelOptions = {
  defaultColor: "#182b4a",
  defaultDeposition: 1,
};

function parseHexColor(value: string): readonly [number, number, number] {
  if (!/^#[0-9a-f]{6}$/iu.test(value)) throw new RangeError("defaultColor must be a six-digit hex color");
  return [
    Number.parseInt(value.slice(1, 3), 16) / 255,
    Number.parseInt(value.slice(3, 5), 16) / 255,
    Number.parseInt(value.slice(5, 7), 16) / 255,
  ];
}

function resolveMaterial(tool: CaptureToolState, options: StampedBrushModelOptions): BrushMaterial {
  if (tool.blendMode !== "source-over") throw new Error(`Stamped brush v0.1.0 does not support blend mode ${tool.blendMode}`);
  const color = tool.colorSelection.kind === "explicit"
    ? tool.colorSelection.color
    : { colorSpace: "srgb" as const, components: parseHexColor(options.defaultColor), alpha: 1 };
  return {
    color,
    opacity: tool.opacity,
    blendMode: "source-over",
    deposition: options.defaultDeposition,
  };
}

export function buildStampedBrushModel(
  normalized: NormalizedStroke,
  raw: RawStroke,
  coordinateSpaceId: string,
  velocity?: VelocityStroke,
  options: Partial<StampedBrushModelOptions> = {},
): StampedBrushModel {
  const resolved: StampedBrushModelOptions = {
    defaultColor: options.defaultColor ?? DEFAULT_OPTIONS.defaultColor,
    defaultDeposition: options.defaultDeposition ?? DEFAULT_OPTIONS.defaultDeposition,
  };
  if (!(resolved.defaultDeposition >= 0 && resolved.defaultDeposition <= 1)) {
    throw new RangeError("defaultDeposition must be in [0, 1]");
  }
  let distance = 0;
  const distances = normalized.samples.map((sample, index) => {
    const previous = normalized.samples[index - 1];
    if (previous) distance += Math.hypot(sample.point.x - previous.point.x, sample.point.y - previous.point.y);
    return distance;
  });
  const totalDistance = distances.at(-1) ?? 0;
  const rawBySequence = new Map(raw.samples.map((sample) => [sample.sequence, sample]));
  const velocityBySequence = velocity
    ? new Map(velocity.samples.map((sample) => [sample.sequence, sample]))
    : undefined;
  const trajectory = normalized.samples.map((sample, index) => {
    const rawSample = rawBySequence.get(sample.sequence);
    const velocitySample = velocityBySequence?.get(sample.sequence);
    return {
      sourceSampleId: sample.sourceId,
      sequence: sample.sequence,
      time: sample.time,
      point: { ...sample.point },
      distance: distances[index]!,
      u: totalDistance === 0 ? 0 : distances[index]! / totalDistance,
      ...(rawSample?.pressure === undefined ? {} : { pressure: rawSample.pressure, pressureSource: "hardware" as const }),
      ...(velocitySample?.speed === undefined ? {} : { speed: velocitySample.speed }),
    };
  });
  return {
    kind: "stamped-brush-model",
    id: `${normalized.id}:stamped-brush:${STAMPED_BRUSH_MODEL_VERSION}`,
    sourceStrokeId: raw.id,
    coordinateSpaceId,
    trajectory,
    nominalWidth: raw.captureToolState.nominalWidth,
    nib: raw.captureToolState.nib,
    material: resolveMaterial(raw.captureToolState, resolved),
    provenance: {
      processorId: STAMPED_BRUSH_MODEL_ID,
      processorVersion: STAMPED_BRUSH_MODEL_VERSION,
      options: resolved,
      sourceIds: [normalized.id, raw.id, ...(velocity ? [velocity.id] : [])],
    },
  };
}
