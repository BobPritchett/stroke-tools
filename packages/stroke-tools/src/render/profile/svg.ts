import type { NumericalContour, NumericalContourResult, SvgAdapterResult } from "../types.js";
import type { SvgContourAdapterOptions } from "./types.js";

export const SVG_CONTOUR_ADAPTER_ID = "adapter.svg.contours" as const;
export const SVG_CONTOUR_ADAPTER_VERSION = "0.1.0" as const;

function formatNumber(value: number, precision: number): string {
  const normalized = Object.is(value, -0) ? 0 : value;
  return normalized.toFixed(precision).replace(/\.0+$|(?<=\.[0-9]*?)0+$/u, "");
}

function contourPath(contour: NumericalContour, precision: number): string {
  return contour.points.map((point, index) =>
    `${index === 0 ? "M" : "L"}${formatNumber(point.x, precision)} ${formatNumber(point.y, precision)}`,
  ).join(" ") + " Z";
}

export function adaptContoursToSvg<Code extends string>(
  result: NumericalContourResult<Code>,
  options: Partial<SvgContourAdapterOptions> & Pick<SvgContourAdapterOptions, "width" | "height">,
): SvgAdapterResult {
  const resolved: SvgContourAdapterOptions = {
    fill: "#182b4a",
    precision: 6,
    fillRule: result.fillRule,
    ...options,
  };
  if (!Number.isInteger(resolved.precision) || resolved.precision < 0 || resolved.precision > 15) {
    throw new RangeError("precision must be an integer in [0, 15]");
  }
  const allContours = [...result.outerContours, ...result.holes];
  const d = allContours.map((contour) => contourPath(contour, resolved.precision)).join(" ");
  const path = { d, fillRule: resolved.fillRule } as const;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${formatNumber(resolved.width, resolved.precision)} ${formatNumber(resolved.height, resolved.precision)}"><path d="${d}" fill="${resolved.fill}" fill-rule="${resolved.fillRule}"/></svg>`;
  return {
    kind: "svg-presentation",
    id: `${result.id}:svg:${SVG_CONTOUR_ADAPTER_VERSION}`,
    paths: [path],
    svg,
    provenance: {
      processorId: SVG_CONTOUR_ADAPTER_ID,
      processorVersion: SVG_CONTOUR_ADAPTER_VERSION,
      options: resolved,
      sourceIds: [result.id],
    },
  };
}
