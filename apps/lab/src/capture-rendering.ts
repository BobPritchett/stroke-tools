/**
 * Compatibility aliases for older Lab imports. The Lab and standalone Capture
 * surfaces intentionally execute the same renderer implementation from stroke-tools/fit.
 */
export {
  CAPTURE_COLORS as LAB_CAPTURE_COLORS,
  CAPTURE_RENDERERS as LAB_CAPTURE_RENDERERS,
  WIDTH_PATTERNS as LAB_WIDTH_PATTERNS,
  renderCaptureRecording as renderLabCapture,
  resolveCapturePressure as resolveLabCapturePressure,
  widthPatternFactor as labWidthPatternFactor,
} from "stroke-tools/fit";

export type {
  CaptureColorId as LabCaptureColor,
  CapturePreviewOptions as LabCaptureRenderOptions,
  CapturePreviewResult as LabCaptureRenderResult,
  CaptureRendererKind as LabCaptureRenderer,
  WidthPatternId as LabWidthPattern,
} from "stroke-tools/fit";
