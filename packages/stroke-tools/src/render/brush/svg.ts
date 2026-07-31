import type { SrgbaColor } from "../../data/types.js";
import type { BrushStamp, StampedBrushStrokeResult, SvgBrushAdapterOptions, SvgBrushAdapterResult } from "./types.js";

export const SVG_BRUSH_ADAPTER_ID = "adapter.svg.brush-stamps" as const;
export const SVG_BRUSH_ADAPTER_VERSION = "0.1.0" as const;

function formatNumber(value: number, precision: number): string {
  const normalized = Object.is(value, -0) ? 0 : value;
  return normalized.toFixed(precision).replace(/\.0+$|(?<=\.[0-9]*?)0+$/u, "");
}

function colorToCss(color: SrgbaColor): string {
  const channels = color.components.map((component) => Math.round(component * 255));
  return `rgb(${channels.join(" ")})`;
}

function stampElement(stamp: BrushStamp, precision: number): string {
  const transform = `translate(${formatNumber(stamp.center.x, precision)} ${formatNumber(stamp.center.y, precision)}) rotate(${formatNumber(stamp.rotation * 180 / Math.PI, precision)})`;
  const attributes = `fill="${colorToCss(stamp.color)}" fill-opacity="${formatNumber(stamp.color.alpha * stamp.opacity * stamp.deposition, precision)}" style="mix-blend-mode:normal" transform="${transform}"`;
  if (stamp.shape.kind === "ellipse") {
    return `<ellipse cx="0" cy="0" rx="${formatNumber(stamp.shape.width / 2, precision)}" ry="${formatNumber(stamp.shape.height / 2, precision)}" ${attributes}/>`;
  }
  const shape = stamp.shape;
  const points = shape.points
    .map((point) => `${formatNumber(point.x * shape.scale, precision)},${formatNumber(point.y * shape.scale, precision)}`)
    .join(" ");
  return `<polygon points="${points}" ${attributes}/>`;
}

export function adaptBrushStampsToSvg(
  results: readonly StampedBrushStrokeResult[],
  options: SvgBrushAdapterOptions,
): SvgBrushAdapterResult {
  if (!Number.isInteger(options.precision) || options.precision < 0 || options.precision > 15) {
    throw new RangeError("precision must be an integer in [0, 15]");
  }
  const elements = results.flatMap((result) => result.stamps.map((stamp) => stampElement(stamp, options.precision)));
  const sourceIds = results.map(({ id }) => id);
  const id = `${sourceIds.join("+")}:svg-brush:${SVG_BRUSH_ADAPTER_VERSION}`;
  return {
    kind: "svg-brush-presentation",
    id,
    elements,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatNumber(options.width, options.precision)} ${formatNumber(options.height, options.precision)}">${elements.join("")}</svg>`,
    provenance: {
      processorId: SVG_BRUSH_ADAPTER_ID,
      processorVersion: SVG_BRUSH_ADAPTER_VERSION,
      options,
      sourceIds,
    },
  };
}
