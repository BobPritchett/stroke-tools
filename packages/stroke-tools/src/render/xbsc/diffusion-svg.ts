import type { XbscDiffusionFieldResult, XbscDiffusionSvgAdapterResult, XbscDiffusionSvgRun } from "./types.js";

export const XBSC_DIFFUSION_SVG_ADAPTER_ID = "adapter.svg.xbsc-diffusion-grid" as const;
export const XBSC_DIFFUSION_SVG_ADAPTER_VERSION = "0.1.0" as const;

function byte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value * 255)));
}

function format(value: number): string {
  return String(Number(value.toFixed(6)));
}

export function adaptXbscDiffusionToSvg(field: XbscDiffusionFieldResult): XbscDiffusionSvgAdapterResult {
  const runs: XbscDiffusionSvgRun[] = [];
  for (let row = 0; row < field.height; row += 1) {
    let column = 0;
    while (column < field.width) {
      const index = row * field.width + column;
      if (!field.inside[index]) {
        column += 1;
        continue;
      }
      const offset = index * 4;
      const rgba = [byte(field.rgba[offset]!), byte(field.rgba[offset + 1]!), byte(field.rgba[offset + 2]!), byte(field.rgba[offset + 3]!)] as const;
      let end = column + 1;
      while (end < field.width) {
        const nextIndex = row * field.width + end;
        const nextOffset = nextIndex * 4;
        if (!field.inside[nextIndex] || byte(field.rgba[nextOffset]!) !== rgba[0] || byte(field.rgba[nextOffset + 1]!) !== rgba[1] || byte(field.rgba[nextOffset + 2]!) !== rgba[2] || byte(field.rgba[nextOffset + 3]!) !== rgba[3]) break;
        end += 1;
      }
      runs.push({
        x: column * field.cellSize,
        y: row * field.cellSize,
        width: (end - column) * field.cellSize,
        height: field.cellSize,
        fill: `rgb(${rgba[0]} ${rgba[1]} ${rgba[2]})`,
        opacity: rgba[3] / 255,
      });
      column = end;
    }
  }
  const elements = runs.map((run) => `<rect x="${format(run.x)}" y="${format(run.y)}" width="${format(run.width)}" height="${format(run.height)}" fill="${run.fill}" opacity="${format(run.opacity)}"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${format(field.width * field.cellSize)} ${format(field.height * field.cellSize)}" shape-rendering="crispEdges">${elements.join("")}</svg>`;
  return {
    kind: "svg-xbsc-diffusion-presentation", id: `${field.id}:svg:${XBSC_DIFFUSION_SVG_ADAPTER_VERSION}`, runs, svg,
    provenance: {
      processorId: XBSC_DIFFUSION_SVG_ADAPTER_ID,
      processorVersion: XBSC_DIFFUSION_SVG_ADAPTER_VERSION,
      options: { quantization: "rgba8", cellCoalescing: "horizontal-identical-runs", shapeRendering: "crispEdges" },
      sourceIds: [field.id],
    },
  };
}
