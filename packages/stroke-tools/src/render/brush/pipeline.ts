import type { JsonObject, LabCase } from "../../data/types.js";
import { normalizeClientToLogical } from "../../input/normalization.js";
import { calculateVelocity } from "../../input/velocity.js";
import { buildStampedBrushModel } from "./model.js";
import { combineBrushCoverage, renderStampedBrush } from "./renderer.js";
import { adaptBrushStampsToSvg } from "./svg.js";
import type { StampedBrushPipelineResult, StampedBrushRendererOptions } from "./types.js";

export const STAMPED_BRUSH_PIPELINE_ID = "pipeline.stamped-brush" as const;
export const STAMPED_BRUSH_PIPELINE_VERSION = "0.1.0" as const;

function numberOption(options: JsonObject, key: string): number | undefined {
  return typeof options[key] === "number" ? options[key] : undefined;
}

function rendererOptions(options: JsonObject): Partial<StampedBrushRendererOptions> {
  const numericKeys = [
    "spacing", "seed", "positionJitter", "rotationJitter", "sizeJitter",
    "pressureSizeInfluence", "velocitySpacingInfluence", "velocitySpreadInfluence",
    "velocityDepositionInfluence", "referenceSpeed", "coverageCellSize", "maxStamps",
  ] as const;
  const numeric = Object.fromEntries(numericKeys.flatMap((key) => {
    const value = numberOption(options, key);
    return value === undefined ? [] : [[key, value]];
  }));
  return {
    ...numeric,
    ...(options.spacingBasis === "arc-length" ? { spacingBasis: "arc-length" as const } : {}),
    ...(options.orientation === "trajectory" || options.orientation === "nib" ? { orientation: options.orientation } : {}),
    ...(options.composite === "source-over" ? { composite: "source-over" as const } : {}),
  };
}

export function runStampedBrushPipeline(labCase: LabCase): StampedBrushPipelineResult {
  if (labCase.pipeline.model.kind !== "stamped-brush") {
    throw new Error(`Stamped brush pipeline does not support model kind ${labCase.pipeline.model.kind}`);
  }
  const normalization = labCase.pipeline.processors.find(({ id, enabled }) => enabled && id === "normalize.client-to-logical");
  if (normalization?.version !== "0.1.0") throw new Error("The stamped brush pipeline requires normalize.client-to-logical v0.1.0");
  if (labCase.pipeline.renderer.id !== "render.stamps" || labCase.pipeline.renderer.version !== "0.1.0") {
    throw new Error("The stamped brush pipeline requires render.stamps v0.1.0");
  }
  const velocityConfiguration = labCase.pipeline.processors.find(({ id, enabled }) => enabled && id === "signals.velocity.backward-difference");
  if (velocityConfiguration && velocityConfiguration.version !== "0.1.0") {
    throw new Error("The stamped brush pipeline supports signals.velocity.backward-difference v0.1.0");
  }
  const normalized = normalizeClientToLogical(labCase.recording);
  const smoothingWindow = velocityConfiguration ? numberOption(velocityConfiguration.options, "smoothingWindow") : undefined;
  const velocity = velocityConfiguration
    ? calculateVelocity(normalized, smoothingWindow === undefined ? {} : { smoothingWindow })
    : undefined;
  const strokes = normalized.strokes.map((normalizedStroke) => {
    const rawStroke = labCase.recording.strokes.find(({ id }) => id === normalizedStroke.sourceStrokeId)!;
    const velocityStroke = velocity?.strokes.find(({ sourceStrokeId }) => sourceStrokeId === rawStroke.id);
    const model = buildStampedBrushModel(
      normalizedStroke,
      rawStroke,
      normalized.coordinateSpace.id,
      velocityStroke,
      {
        defaultColor: typeof labCase.pipeline.model.options.defaultColor === "string"
          ? labCase.pipeline.model.options.defaultColor
          : "#182b4a",
        defaultDeposition: numberOption(labCase.pipeline.model.options, "defaultDeposition") ?? 1,
      },
    );
    return renderStampedBrush(
      model,
      { width: labCase.recording.surface.logicalWidth, height: labCase.recording.surface.logicalHeight },
      rendererOptions(labCase.pipeline.renderer.options),
    );
  });
  const svg = adaptBrushStampsToSvg(strokes, {
    width: labCase.recording.surface.logicalWidth,
    height: labCase.recording.surface.logicalHeight,
    precision: 6,
  });
  const coverage = combineBrushCoverage(strokes.map((stroke) => stroke.coverage));
  return {
    kind: "stamped-brush-pipeline",
    id: `${labCase.id}:stamped-brush-pipeline:${STAMPED_BRUSH_PIPELINE_VERSION}`,
    normalized,
    ...(velocity === undefined ? {} : { velocity }),
    strokes,
    coverage,
    svg,
    provenance: {
      processorId: STAMPED_BRUSH_PIPELINE_ID,
      processorVersion: STAMPED_BRUSH_PIPELINE_VERSION,
      options: { caseId: labCase.id },
      sourceIds: [labCase.id, labCase.recording.id, normalized.id, ...(velocity ? [velocity.id] : [])],
    },
  };
}
