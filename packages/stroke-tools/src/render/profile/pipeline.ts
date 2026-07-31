import type { JsonObject, LabCase } from "../../data/types.js";
import { normalizeClientToLogical } from "../../input/normalization.js";
import { resolvePressure } from "../../input/pressure.js";
import { sampleCenterlineProfile } from "./model.js";
import { renderBaselineProfile } from "./renderer.js";
import { adaptContoursToCanvas } from "./canvas.js";
import { adaptContoursToSvg } from "./svg.js";
import type {
  BaselineProfilePipelineResult,
  BaselineProfileRendererOptions,
} from "./types.js";

function numberOption(options: JsonObject, key: string): number | undefined {
  const value = options[key];
  return typeof value === "number" ? value : undefined;
}

export function runBaselineProfilePipeline(labCase: LabCase): BaselineProfilePipelineResult {
  if (labCase.pipeline.model.kind !== "centerline-profile") {
    throw new Error(`Baseline profile pipeline does not support model kind ${labCase.pipeline.model.kind}`);
  }
  const normalization = labCase.pipeline.processors.find((processor) => processor.enabled && processor.id === "normalize.client-to-logical");
  if (!normalization || normalization.version !== "0.1.0") throw new Error("The baseline pipeline requires normalize.client-to-logical v0.1.0");
  const pressureConfig = labCase.pipeline.processors.find((processor) => processor.enabled && processor.id === "pressure.hardware");
  if (!pressureConfig || pressureConfig.version !== "0.1.0") throw new Error("The baseline pipeline requires pressure.hardware v0.1.0");
  if (labCase.pipeline.model.fitterId !== "fit.sampled-profile" || labCase.pipeline.model.fitterVersion !== "0.1.0") {
    throw new Error("The baseline pipeline requires fit.sampled-profile v0.1.0");
  }
  if (labCase.pipeline.renderer.id !== "render.profile" || labCase.pipeline.renderer.version !== "0.1.0") {
    throw new Error("The baseline pipeline requires render.profile v0.1.0");
  }

  const normalized = normalizeClientToLogical(labCase.recording);
  const pressure = resolvePressure(labCase.recording, normalized, {
    fallbackPressure: numberOption(pressureConfig.options, "fallback") ?? 0.5,
  });
  const rendererOptions = labCase.pipeline.renderer.options;
  const tolerance = numberOption(rendererOptions, "tolerance");
  const roundSegments = numberOption(rendererOptions, "roundSegments");
  const options: Partial<BaselineProfileRendererOptions> = {
    ...(rendererOptions.cap === "round" ? { cap: "round" as const } : {}),
    ...(rendererOptions.join === "round" ? { join: "round" as const } : {}),
    fillRule: rendererOptions.fillRule === "evenodd" ? "evenodd" : "nonzero",
    ...(tolerance === undefined ? {} : { tolerance }),
    ...(roundSegments === undefined ? {} : { roundSegments }),
  };

  const strokes = normalized.strokes.map((normalizedStroke) => {
    const rawStroke = labCase.recording.strokes.find((stroke) => stroke.id === normalizedStroke.sourceStrokeId)!;
    const pressureStroke = pressure.strokes.find((stroke) => stroke.sourceStrokeId === normalizedStroke.sourceStrokeId)!;
    const model = sampleCenterlineProfile(normalizedStroke, pressureStroke, rawStroke.captureToolState, {
      widthScale: numberOption(labCase.pipeline.model.options, "widthScale") ?? rawStroke.captureToolState.nominalWidth,
    });
    const contours = renderBaselineProfile(model, options);
    const svg = adaptContoursToSvg(contours, {
      width: labCase.recording.surface.logicalWidth,
      height: labCase.recording.surface.logicalHeight,
      fillRule: contours.fillRule,
    });
    const canvas = adaptContoursToCanvas(contours);
    return { model, contours, svg, canvas };
  });
  return {
    kind: "baseline-profile-pipeline",
    id: `${labCase.id}:baseline-profile-pipeline:0.1.0`,
    normalized,
    pressure,
    strokes,
    provenance: {
      processorId: "pipeline.baseline-profile",
      processorVersion: "0.1.0",
      options: { caseId: labCase.id },
      sourceIds: [labCase.id, labCase.recording.id],
    },
  };
}
