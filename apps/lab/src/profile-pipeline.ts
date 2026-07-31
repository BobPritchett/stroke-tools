import type { JsonObject, LabCase, StrokeDocument } from "stroke-tools/data";
import {
  runBaselineProfilePipeline,
  type BaselineProfilePipelineResult,
} from "stroke-tools/render/profile";

export function executeProfileLabCase(
  document: StrokeDocument,
  controls?: ProfilePipelineControls,
): BaselineProfilePipelineResult | null {
  if (document.kind !== "stroke-lab-case" || document.pipeline.model.kind !== "centerline-profile") {
    return null;
  }
  return runBaselineProfilePipeline(controls ? configureProfileLabCase(document, controls) : document);
}

export type ComparisonPipelineId = "a" | "b";

export interface ProfilePipelineControls {
  readonly normalizationEnabled: boolean;
  readonly pressureEnabled: boolean;
  readonly fallbackPressure: number;
  readonly widthScale: number;
  readonly tolerance: number;
  readonly roundSegments: number;
  readonly fillRule: "nonzero" | "evenodd";
}

export interface ProfilePipelineState {
  readonly id: ComparisonPipelineId;
  readonly controls: ProfilePipelineControls;
  readonly result: BaselineProfilePipelineResult | null;
  readonly error: string | null;
}

function numericOption(options: JsonObject, key: string, fallback: number): number {
  const value = options[key];
  return typeof value === "number" ? value : fallback;
}

export function initialProfilePipelineControls(document: StrokeDocument): ProfilePipelineControls | null {
  if (document.kind !== "stroke-lab-case" || document.pipeline.model.kind !== "centerline-profile") return null;
  const normalization = document.pipeline.processors.find(({ id }) => id === "normalize.client-to-logical");
  const pressure = document.pipeline.processors.find(({ id }) => id === "pressure.hardware");
  return {
    normalizationEnabled: normalization?.enabled ?? false,
    pressureEnabled: pressure?.enabled ?? false,
    fallbackPressure: numericOption(pressure?.options ?? {}, "fallback", 0.5),
    widthScale: numericOption(document.pipeline.model.options, "widthScale", document.recording.strokes[0]?.captureToolState.nominalWidth ?? 1),
    tolerance: numericOption(document.pipeline.renderer.options, "tolerance", 1e-6),
    roundSegments: numericOption(document.pipeline.renderer.options, "roundSegments", 16),
    fillRule: document.pipeline.renderer.options.fillRule === "evenodd" ? "evenodd" : "nonzero",
  };
}

export function comparisonProfilePipelineControls(controls: ProfilePipelineControls): ProfilePipelineControls {
  return {
    ...controls,
    widthScale: controls.widthScale * 1.5,
    roundSegments: Math.max(4, Math.round(controls.roundSegments / 2)),
  };
}

export function configureProfileLabCase(labCase: LabCase, controls: ProfilePipelineControls): LabCase {
  return {
    ...labCase,
    pipeline: {
      processors: labCase.pipeline.processors.map((processor) => {
        if (processor.id === "normalize.client-to-logical") return { ...processor, enabled: controls.normalizationEnabled };
        if (processor.id === "pressure.hardware") {
          return { ...processor, enabled: controls.pressureEnabled, options: { ...processor.options, fallback: controls.fallbackPressure } };
        }
        return processor;
      }),
      model: {
        ...labCase.pipeline.model,
        options: { ...labCase.pipeline.model.options, widthScale: controls.widthScale },
      },
      renderer: {
        ...labCase.pipeline.renderer,
        options: {
          ...labCase.pipeline.renderer.options,
          tolerance: controls.tolerance,
          roundSegments: controls.roundSegments,
          fillRule: controls.fillRule,
        },
      },
    },
  };
}

export function executeProfilePipelineState(
  document: StrokeDocument,
  id: ComparisonPipelineId,
  controls: ProfilePipelineControls | null,
): ProfilePipelineState {
  if (!controls) return { id, controls: {
    normalizationEnabled: false,
    pressureEnabled: false,
    fallbackPressure: 0.5,
    widthScale: 1,
    tolerance: 1e-6,
    roundSegments: 16,
    fillRule: "nonzero",
  }, result: null, error: "This document has no compatible profile pipeline." };
  try {
    return { id, controls, result: executeProfileLabCase(document, controls), error: null };
  } catch (cause) {
    return {
      id,
      controls,
      result: null,
      error: cause instanceof Error ? cause.message : "The pipeline could not be executed.",
    };
  }
}
