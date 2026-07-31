import type { StrokeDocument } from "stroke-tools/data";
import { runXbscPipeline, type XbscPipelineResult } from "stroke-tools/render";

export function executeXbscLabCase(document: StrokeDocument): XbscPipelineResult | null {
  if (document.kind !== "stroke-lab-case" || !["xbsc-geometry", "xbsc-diffusion"].includes(document.pipeline.model.kind)) return null;
  return runXbscPipeline(document);
}
