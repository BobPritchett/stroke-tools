import type { SrgbaColor } from "../../data/types.js";
import type { BrushCoverageGrid, RgbaBrushAdapterResult } from "./types.js";

export const RGBA_COVERAGE_ADAPTER_ID = "adapter.rgba.brush-coverage" as const;
export const RGBA_COVERAGE_ADAPTER_VERSION = "0.1.0" as const;

export function adaptBrushCoverageToRgba(
  coverage: BrushCoverageGrid,
  color: SrgbaColor,
): RgbaBrushAdapterResult {
  const data = new Uint8ClampedArray(coverage.width * coverage.height * 4);
  const red = Math.round(color.components[0] * 255);
  const green = Math.round(color.components[1] * 255);
  const blue = Math.round(color.components[2] * 255);
  for (let index = 0; index < coverage.alpha.length; index += 1) {
    const offset = index * 4;
    data[offset] = red;
    data[offset + 1] = green;
    data[offset + 2] = blue;
    data[offset + 3] = Math.round(coverage.alpha[index]! * 255);
  }
  return {
    kind: "rgba-brush-presentation",
    id: `${coverage.id}:rgba:${RGBA_COVERAGE_ADAPTER_VERSION}`,
    width: coverage.width,
    height: coverage.height,
    data,
    provenance: {
      processorId: RGBA_COVERAGE_ADAPTER_ID,
      processorVersion: RGBA_COVERAGE_ADAPTER_VERSION,
      options: {
        color: {
          colorSpace: color.colorSpace,
          components: [...color.components],
          alpha: color.alpha,
        },
        alphaSource: "coverage.source-over",
        pixelBasis: "coverage-cell",
      },
      sourceIds: [coverage.id],
    },
  };
}
