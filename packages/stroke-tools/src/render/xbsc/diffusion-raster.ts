import type { XbscDiffusionFieldResult, XbscDiffusionRgbaAdapterResult } from "./types.js";

export const XBSC_DIFFUSION_RGBA_ADAPTER_ID = "adapter.rgba.xbsc-diffusion-grid" as const;
export const XBSC_DIFFUSION_RGBA_ADAPTER_VERSION = "0.1.0" as const;

export function adaptXbscDiffusionToRgba(field: XbscDiffusionFieldResult): XbscDiffusionRgbaAdapterResult {
  const data = new Uint8ClampedArray(field.width * field.height * 4);
  for (let index = 0; index < field.rgba.length; index += 1) data[index] = Math.round(field.rgba[index]! * 255);
  return {
    kind: "rgba-xbsc-diffusion-presentation", id: `${field.id}:rgba:${XBSC_DIFFUSION_RGBA_ADAPTER_VERSION}`,
    width: field.width, height: field.height, data,
    provenance: {
      processorId: XBSC_DIFFUSION_RGBA_ADAPTER_ID,
      processorVersion: XBSC_DIFFUSION_RGBA_ADAPTER_VERSION,
      options: { quantization: "rgba8", pixelBasis: "diffusion-cell", colorSpace: "srgb" },
      sourceIds: [field.id],
    },
  };
}
