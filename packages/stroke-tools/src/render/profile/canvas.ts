import type { NumericalContourResult, CanvasAdapterResult, CanvasPathCommand } from "../types.js";

export const CANVAS_CONTOUR_ADAPTER_ID = "adapter.canvas.contours" as const;
export const CANVAS_CONTOUR_ADAPTER_VERSION = "0.1.0" as const;

export function adaptContoursToCanvas<Code extends string>(result: NumericalContourResult<Code>): CanvasAdapterResult {
  const commands: CanvasPathCommand[] = [];
  for (const contour of [...result.outerContours, ...result.holes]) {
    contour.points.forEach((point, index) => {
      commands.push({ kind: index === 0 ? "move-to" : "line-to", point: { x: point.x, y: point.y } });
    });
    commands.push({ kind: "close-path" });
  }
  return {
    kind: "canvas-presentation",
    id: `${result.id}:canvas:${CANVAS_CONTOUR_ADAPTER_VERSION}`,
    paths: [{ commands, fillRule: result.fillRule }],
    provenance: {
      processorId: CANVAS_CONTOUR_ADAPTER_ID,
      processorVersion: CANVAS_CONTOUR_ADAPTER_VERSION,
      options: { fillRule: result.fillRule },
      sourceIds: [result.id],
    },
  };
}
