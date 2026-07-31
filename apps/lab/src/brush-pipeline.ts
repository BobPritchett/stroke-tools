import type { StrokeDocument } from "stroke-tools/data";
import { runStampedBrushPipeline, type StampedBrushPipelineResult } from "stroke-tools/render";

export function executeBrushLabCase(document: StrokeDocument): StampedBrushPipelineResult | null {
  if (document.kind !== "stroke-lab-case" || document.pipeline.model.kind !== "stamped-brush") return null;
  return runStampedBrushPipeline(document);
}
