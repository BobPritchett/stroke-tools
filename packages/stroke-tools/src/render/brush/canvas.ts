import type { CanvasBrushAdapterResult, CanvasBrushCommand, StampedBrushStrokeResult } from "./types.js";

export const CANVAS_BRUSH_ADAPTER_ID = "adapter.canvas.brush-stamps" as const;
export const CANVAS_BRUSH_ADAPTER_VERSION = "0.1.0" as const;

function colorToCss(components: readonly [number, number, number]): string {
  return `rgb(${components.map((component) => Math.round(component * 255)).join(" ")})`;
}

export function adaptBrushStampsToCanvas(results: readonly StampedBrushStrokeResult[]): CanvasBrushAdapterResult {
  const commands: CanvasBrushCommand[] = [];
  for (const { stamps } of results) {
    for (const stamp of stamps) {
      commands.push(
        { kind: "save" },
        { kind: "translate", x: stamp.center.x, y: stamp.center.y },
        { kind: "rotate", radians: stamp.rotation },
        {
          kind: "set-source-over",
          color: colorToCss(stamp.color.components),
          alpha: stamp.color.alpha * stamp.opacity * stamp.deposition,
        },
      );
      if (stamp.shape.kind === "ellipse") {
        commands.push({ kind: "fill-ellipse", radiusX: stamp.shape.width / 2, radiusY: stamp.shape.height / 2 });
      } else {
        commands.push({ kind: "fill-polygon", points: stamp.shape.points, scale: stamp.shape.scale });
      }
      commands.push({ kind: "restore" });
    }
  }
  const sourceIds = results.map(({ id }) => id);
  return {
    kind: "canvas-brush-presentation",
    id: `${sourceIds.join("+")}:canvas-brush:${CANVAS_BRUSH_ADAPTER_VERSION}`,
    commands,
    provenance: {
      processorId: CANVAS_BRUSH_ADAPTER_ID,
      processorVersion: CANVAS_BRUSH_ADAPTER_VERSION,
      options: { composite: "source-over", alphaIncludesDeposition: true },
      sourceIds,
    },
  };
}
