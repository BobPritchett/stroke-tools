import type { CaptureToolState, SrgbaColor } from "../../data/types.js";
import type { StampedBrushRendererOptions } from "./types.js";

export const TRADITIONAL_HIGHLIGHTER_PRESET_ID = "preset.highlighter.traditional" as const;
export const TRADITIONAL_HIGHLIGHTER_PRESET_VERSION = "0.1.0" as const;

export interface TraditionalHighlighterPresetOptions {
  readonly color?: SrgbaColor;
  readonly nominalWidth?: number;
  readonly opacity?: number;
  readonly aspectRatio?: number;
  readonly angle?: number;
}

const DEFAULT_COLOR: SrgbaColor = {
  colorSpace: "srgb",
  components: [1, 0.85, 0],
  alpha: 1,
};

export function createTraditionalHighlighterToolState(
  options: TraditionalHighlighterPresetOptions = {},
): CaptureToolState {
  const nominalWidth = options.nominalWidth ?? 28;
  const opacity = options.opacity ?? 0.35;
  const aspectRatio = options.aspectRatio ?? 0.35;
  if (!(nominalWidth > 0)) throw new RangeError("nominalWidth must be greater than zero");
  if (!(opacity >= 0 && opacity <= 1)) throw new RangeError("opacity must be in [0, 1]");
  if (!(aspectRatio > 0 && aspectRatio <= 1)) throw new RangeError("aspectRatio must be in (0, 1]");
  const color = options.color ?? DEFAULT_COLOR;
  return {
    toolId: "highlighter",
    presetId: TRADITIONAL_HIGHLIGHTER_PRESET_ID,
    colorSelection: {
      kind: "explicit",
      paletteId: "traditional-highlighter-yellow",
      color: {
        colorSpace: color.colorSpace,
        components: [...color.components],
        alpha: color.alpha,
      },
    },
    nominalWidth,
    opacity,
    blendMode: "source-over",
    nib: { kind: "ellipse", aspectRatio, angle: options.angle ?? 0 },
    settings: {
      presetVersion: TRADITIONAL_HIGHLIGHTER_PRESET_VERSION,
      depositionModel: "coverage-aware-source-over",
    },
  };
}

export const TRADITIONAL_HIGHLIGHTER_RENDERER_OPTIONS: Readonly<Partial<StampedBrushRendererOptions>> = {
  spacing: 4,
  spacingBasis: "arc-length",
  orientation: "nib",
  composite: "source-over",
  seed: 1,
  coverageCellSize: 2,
};
