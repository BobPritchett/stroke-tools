import { useEffect, useRef, type ReactNode } from "react";

import type { StrokeDocument, StrokeRecording } from "stroke-tools/data";
import {
  CAPTURE_RENDERERS,
  resolveWidthPatternSides,
  type CaptureCurveOptions,
  type CapturePreviewResult,
  type CapturePreviewStroke,
  type CaptureRendererKind,
  type WidthPatternId,
} from "stroke-tools/fit";
import {
  CAPTURE_CONTROL_HELP,
  CAPTURE_GUIDE_PRESENTATION,
  HelpTooltip,
  UiTooltip,
  WidthProfilePicker,
} from "stroke-tools/react";
import type { StampedBrushPipelineResult, XbscPipelineResult } from "stroke-tools/render";
import type { BaselineProfilePipelineResult } from "stroke-tools/render/profile";

export type LabReviewMode = "pipeline" | CaptureRendererKind;

export interface LabReviewDiagnostic {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
  readonly count: number;
}

const SUPPORTED_PIPELINE_KINDS = new Set([
  "centerline-profile",
  "stamped-brush",
  "xbsc-geometry",
  "xbsc-diffusion",
]);

export function initialLabReviewMode(document: StrokeDocument): LabReviewMode {
  if (document.kind === "stroke-lab-case" && SUPPORTED_PIPELINE_KINDS.has(document.pipeline.model.kind)) {
    return "pipeline";
  }
  return "centerline-profile";
}

function fallbackDiagnosticMessage(code: string): string {
  return code.replaceAll(".", " ").replaceAll("-", " ");
}

export function collectLabReviewDiagnostics(
  preview: CapturePreviewResult | null,
  profile: BaselineProfilePipelineResult | null,
  brush: StampedBrushPipelineResult | null,
  xbsc: XbscPipelineResult | null,
): LabReviewDiagnostic[] {
  const diagnostics = preview
    ? preview.strokes.flatMap((stroke) => stroke.diagnostics)
    : [
        ...(profile?.strokes.flatMap((stroke) => stroke.contours.diagnostics) ?? []),
        ...(brush?.strokes.flatMap((stroke) => stroke.diagnostics) ?? []),
        ...(xbsc?.contours.diagnostics ?? []),
        ...(xbsc?.kind === "xbsc-diffusion-pipeline" ? xbsc.diffusion.diagnostics : []),
      ];
  const groups = new Map<string, LabReviewDiagnostic>();
  for (const diagnostic of diagnostics) {
    const current = groups.get(diagnostic.code);
    groups.set(diagnostic.code, {
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: diagnostic.message ?? fallbackDiagnosticMessage(diagnostic.code),
      count: (current?.count ?? 0) + 1,
    });
  }
  return [...groups.values()].sort((left, right) => left.code.localeCompare(right.code));
}

export function LabReviewToolbar({
  mode,
  pipelineAvailable,
  pattern,
  leftPattern,
  rightPattern,
  widthScale,
  widthVariation,
  controlsOpen,
  diagnosticsOpen,
  onModeChange,
  onPatternChange,
  onSidePatternsChange,
  onWidthScaleChange,
  onWidthVariationChange,
  onControlsToggle,
  onDiagnosticsToggle,
}: {
  readonly mode: LabReviewMode;
  readonly pipelineAvailable: boolean;
  readonly pattern: WidthPatternId;
  readonly leftPattern?: WidthPatternId;
  readonly rightPattern?: WidthPatternId;
  readonly widthScale: number;
  readonly widthVariation: number;
  readonly controlsOpen: boolean;
  readonly diagnosticsOpen: boolean;
  readonly onModeChange: (mode: LabReviewMode) => void;
  readonly onPatternChange: (pattern: WidthPatternId) => void;
  readonly onSidePatternsChange?: (left: WidthPatternId, right: WidthPatternId) => void;
  readonly onWidthScaleChange: (scale: number) => void;
  readonly onWidthVariationChange: (variation: number) => void;
  readonly onControlsToggle: () => void;
  readonly onDiagnosticsToggle: () => void;
}) {
  const [resolvedLeft, resolvedRight] = resolveWidthPatternSides(pattern, leftPattern, rightPattern);
  return <>
    <div className="lab-model-control segmented" aria-label="Line model">
      {pipelineAvailable ? (
        <UiTooltip label="Run the processors declared by this tracked Lab case">
          <button type="button" aria-pressed={mode === "pipeline"} onClick={() => onModeChange("pipeline")}>Pipeline</button>
        </UiTooltip>
      ) : null}
      {CAPTURE_RENDERERS.map((renderer) => (
        <UiTooltip key={renderer.id} label={renderer.description}>
          <button type="button" aria-pressed={mode === renderer.id} onClick={() => onModeChange(renderer.id)}>{renderer.label}</button>
        </UiTooltip>
      ))}
    </div>
    {mode === "centerline-profile" ? (
      <WidthProfilePicker
        leftPattern={resolvedLeft}
        rightPattern={resolvedRight}
        tooltipLabel="Override width profile while reviewing (both or per side)"
        triggerClassName="lab-pattern-trigger"
        onSelectPreset={(preset) => {
          onPatternChange(preset);
          const [nextLeft, nextRight] = resolveWidthPatternSides(preset);
          onSidePatternsChange?.(nextLeft, nextRight);
        }}
        onSelectSides={(nextLeft, nextRight) => {
          onPatternChange(nextLeft === nextRight ? nextLeft : "pressure");
          onSidePatternsChange?.(nextLeft, nextRight);
        }}
      />
    ) : null}
    {mode !== "pipeline" ? <>
      <label className="lab-inline-slider"><span>Width</span><input type="range" min="0.25" max="3" step="0.05" value={widthScale} onChange={(event) => onWidthScaleChange(Number(event.target.value))} /><b>{Math.round(widthScale * 100)}%</b></label>
      <label className="lab-inline-slider"><span>Variation</span><input type="range" min="0" max="1" step="0.05" value={widthVariation} onChange={(event) => onWidthVariationChange(Number(event.target.value))} /><b>{Math.round(widthVariation * 100)}%</b></label>
    </> : null}
    {mode !== "pipeline" ? <button type="button" className={`lab-panel-toggle ${controlsOpen ? "is-active" : ""}`} aria-pressed={controlsOpen} onClick={onControlsToggle}>Curve controls</button> : null}
    <button type="button" className={`lab-panel-toggle ${diagnosticsOpen ? "is-active" : ""}`} aria-pressed={diagnosticsOpen} onClick={onDiagnosticsToggle}>Diagnostics</button>
  </>;
}

function ControlSlider({ label, help, value, min, max, step, suffix = "", onChange }: { readonly label: string; readonly help: string; readonly value: number; readonly min: number; readonly max: number; readonly step: number; readonly suffix?: string; readonly onChange: (value: number) => void }) {
  return <label className="lab-review-control"><span>{label} <HelpTooltip label={label} content={help} /><b>{value}{suffix}</b></span><input type="range" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}

const overlayOptions = [
  ["rendered", "Rendered fill"],
  ["raw-samples", "Raw input points"],
  ["normalized-samples", "Logical samples"],
  ["reduced-controls", "Reduced controls"],
  ["centerline", "Centerline"],
  ["normals", "Normals / radii"],
  ["diagnostics", "Cusps & diagnostics"],
] as const;

export function LabReviewPanels({
  mode,
  curve,
  overlays,
  diagnostics,
  controlsOpen,
  diagnosticsOpen,
  brushAvailable,
  diffusionAvailable,
  onCurveChange,
  onCurveReset,
  onOverlayToggle,
  onControlsClose,
  onDiagnosticsClose,
}: {
  readonly mode: LabReviewMode;
  readonly curve: CaptureCurveOptions;
  readonly overlays: ReadonlySet<string>;
  readonly diagnostics: readonly LabReviewDiagnostic[];
  readonly controlsOpen: boolean;
  readonly diagnosticsOpen: boolean;
  readonly brushAvailable: boolean;
  readonly diffusionAvailable: boolean;
  readonly onCurveChange: (key: keyof CaptureCurveOptions, value: number) => void;
  readonly onCurveReset: () => void;
  readonly onOverlayToggle: (overlay: string) => void;
  readonly onControlsClose: () => void;
  readonly onDiagnosticsClose: () => void;
}) {
  const diagnosticCount = diagnostics.reduce((total, diagnostic) => total + diagnostic.count, 0);
  return <>
    {controlsOpen ? <aside className="lab-review-panel lab-curve-panel" aria-label="Curve controls">
      <header><strong>Curve conversion</strong><div><button type="button" onClick={onCurveReset}>Reset</button><button type="button" onClick={onControlsClose} aria-label="Close curve controls">×</button></div></header>
      <ControlSlider label="Path smoothing" help={CAPTURE_CONTROL_HELP.streamline} value={curve.streamline} min={0} max={1} step={0.05} onChange={(value) => onCurveChange("streamline", value)} />
      <ControlSlider label="Path tolerance" help={CAPTURE_CONTROL_HELP.reductionTolerance} value={curve.reductionTolerance} min={0} max={8} step={0.25} suffix=" px" onChange={(value) => onCurveChange("reductionTolerance", value)} />
      <ControlSlider label="Width detail" help={CAPTURE_CONTROL_HELP.pressureWeight} value={curve.pressureWeight} min={0} max={3} step={0.1} onChange={(value) => onCurveChange("pressureWeight", value)} />
      <ControlSlider label="Min control spacing" help={CAPTURE_CONTROL_HELP.minControlSpacing} value={curve.minControlSpacing} min={0} max={40} step={2} suffix=" px" onChange={(value) => onCurveChange("minControlSpacing", value)} />
      <ControlSlider label="Velocity window" help={CAPTURE_CONTROL_HELP.velocitySmoothingWindow} value={curve.velocitySmoothingWindow} min={1} max={9} step={1} onChange={(value) => onCurveChange("velocitySmoothingWindow", value)} />
      <ControlSlider label="Pressure response" help={CAPTURE_CONTROL_HELP.pressureResponse} value={curve.pressureResponse} min={0.05} max={1} step={0.025} onChange={(value) => onCurveChange("pressureResponse", value)} />
      <ControlSlider label="Reference speed" help={CAPTURE_CONTROL_HELP.referenceSpeed} value={curve.referenceSpeed} min={400} max={4000} step={100} suffix=" px/s" onChange={(value) => onCurveChange("referenceSpeed", value)} />
      {mode === "centerline-profile" || mode === "pipeline" ? <ControlSlider label="Curve tension" help={CAPTURE_CONTROL_HELP.curveTension} value={curve.curveTension} min={0} max={1} step={0.05} onChange={(value) => onCurveChange("curveTension", value)} /> : <div className="lab-review-control"><span>Spline degree <HelpTooltip label="Spline degree" content={CAPTURE_CONTROL_HELP.degree} /></span><div className="lab-degree-buttons">{([2, 3, 4] as const).map((degree) => <button type="button" key={degree} aria-pressed={curve.degree === degree} onClick={() => onCurveChange("degree", degree)}>{degree}</button>)}</div></div>}
      <ControlSlider label="Render tolerance" help={CAPTURE_CONTROL_HELP.renderTolerance} value={curve.renderTolerance} min={0.1} max={2} step={0.05} suffix=" px" onChange={(value) => onCurveChange("renderTolerance", value)} />
      <ControlSlider label="Gradient step" help={CAPTURE_CONTROL_HELP.gradientStep} value={curve.gradientStep} min={2} max={32} step={2} suffix=" px" onChange={(value) => onCurveChange("gradientStep", value)} />
      {mode !== "centerline-profile" && mode !== "pipeline" ? <><ControlSlider label="Base samples" help={CAPTURE_CONTROL_HELP.baseSamples} value={curve.baseSamples} min={4} max={64} step={1} onChange={(value) => onCurveChange("baseSamples", value)} /><ControlSlider label="Maximum samples" help={CAPTURE_CONTROL_HELP.maximumSamples} value={curve.maximumSamples} min={128} max={4096} step={128} onChange={(value) => onCurveChange("maximumSamples", value)} /></> : null}
    </aside> : null}
    {diagnosticsOpen ? <aside className={`lab-review-panel lab-diagnostics-panel ${controlsOpen ? "is-second" : ""}`} aria-label="Diagnostic overlays">
      <header><strong>Diagnostics</strong><button type="button" onClick={onDiagnosticsClose} aria-label="Close diagnostics">×</button></header>
      {overlayOptions.map(([key, label]) => <label key={key}><input type="checkbox" checked={overlays.has(key)} onChange={() => onOverlayToggle(key)} /><span>{label}</span></label>)}
      {brushAvailable ? <><label><input type="checkbox" checked={overlays.has("stamp-centers")} onChange={() => onOverlayToggle("stamp-centers")} /><span>Brush stamp centers</span></label><label><input type="checkbox" checked={overlays.has("coverage")} onChange={() => onOverlayToggle("coverage")} /><span>Coverage grid</span></label></> : null}
      {diffusionAvailable ? <label><input type="checkbox" checked={overlays.has("diffusion-boundary")} onChange={() => onOverlayToggle("diffusion-boundary")} /><span>Diffusion boundary</span></label> : null}
      <div className="lab-diagnostic-summary"><b>{diagnosticCount}</b><span>diagnostics</span></div>
      <div className="lab-diagnostic-list" aria-live="polite">{diagnostics.length === 0 ? <p>None</p> : diagnostics.map((diagnostic) => <article key={diagnostic.code} className={`severity-${diagnostic.severity}`}><div><code>{diagnostic.code}</code><b>{diagnostic.count}</b></div><p>{diagnostic.message}</p></article>)}</div>
    </aside> : null}
  </>;
}

function ModelControls({ renderer, stroke }: { readonly renderer: CaptureRendererKind; readonly stroke: CapturePreviewStroke }) {
  const blue = CAPTURE_GUIDE_PRESENTATION.guideColor;
  return <g className={`lab-model-guides lab-model-guides-${renderer}`}>
    {stroke.controlPolygonPath ? <path d={stroke.controlPolygonPath} fill="none" stroke={blue} strokeWidth="0.75" strokeDasharray="3 3" opacity="0.4" vectorEffect="non-scaling-stroke" /> : null}
    {stroke.controls.map((control) => {
      if (renderer === "centerline-profile") return <circle key={control.sourceSampleId} cx={control.center.x} cy={control.center.y} r={CAPTURE_GUIDE_PRESENTATION.reducedPointDiameter / 2} fill="#fff" stroke={blue} strokeWidth={CAPTURE_GUIDE_PRESENTATION.reducedPointStrokeWidth} />;
      if (renderer === "dbsc") {
        const radius = (control.leftRadius + control.rightRadius) / 2;
        return <g key={control.sourceSampleId}><circle cx={control.center.x} cy={control.center.y} r={radius} fill="none" stroke={blue} strokeWidth="0.75" opacity=".5" /><line x1={control.center.x} y1={control.center.y} x2={control.rightHandle.x} y2={control.rightHandle.y} stroke={blue} strokeWidth="0.75" /><circle cx={control.center.x} cy={control.center.y} r="2.25" fill="#fff" stroke={blue} strokeWidth="1" /><circle cx={control.rightHandle.x} cy={control.rightHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" /></g>;
      }
      return <g key={control.sourceSampleId}><line x1={control.leftHandle.x} y1={control.leftHandle.y} x2={control.rightHandle.x} y2={control.rightHandle.y} stroke={blue} strokeWidth="0.75" /><circle cx={control.center.x} cy={control.center.y} r="2.25" fill="#fff" stroke={blue} strokeWidth="1" /><circle cx={control.leftHandle.x} cy={control.leftHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" /><circle cx={control.rightHandle.x} cy={control.rightHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" /></g>;
    })}
  </g>;
}

function guidesVisible(overlays: ReadonlySet<string>): boolean {
  return ["raw-samples", "normalized-samples", "reduced-controls", "centerline", "normals", "diagnostics", "stamp-centers", "coverage", "diffusion-boundary"].some((key) => overlays.has(key));
}

function ReviewSvg({ recording, preview, renderer, overlays, playhead, selection, onSelect }: { readonly recording: StrokeRecording; readonly preview: CapturePreviewResult; readonly renderer: CaptureRendererKind; readonly overlays: ReadonlySet<string>; readonly playhead: number; readonly selection: { readonly strokeId: string; readonly sequence: number } | null; readonly onSelect: (selection: { readonly strokeId: string; readonly sequence: number }) => void }) {
  const opacity = guidesVisible(overlays) ? CAPTURE_GUIDE_PRESENTATION.fillOpacityWithGuides : 1;
  return <svg className="render-surface" viewBox={`0 0 ${recording.surface.logicalWidth} ${recording.surface.logicalHeight}`} role="img" aria-label={`${renderer} review of ${recording.id}`}>
    {preview.strokes.map((stroke, strokeIndex) => {
      const sourceStroke = recording.strokes[strokeIndex];
      const visibleRaw = stroke.rawPoints.filter((_, index) => (sourceStroke?.samples[index]?.time ?? Number.POSITIVE_INFINITY) <= playhead);
      return <g key={`guides-${stroke.sourceStrokeId}`}>
        {overlays.has("centerline") ? <path d={stroke.centerlinePath} fill="none" stroke={CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={CAPTURE_GUIDE_PRESENTATION.centerlineStrokeWidth} opacity={CAPTURE_GUIDE_PRESENTATION.centerlineOpacity} vectorEffect="non-scaling-stroke" /> : null}
        {overlays.has("normals") ? stroke.normals.map((normal, index) => <line key={`normal-${index}`} x1={normal.start.x} y1={normal.start.y} x2={normal.end.x} y2={normal.end.y} stroke="#9b4eaa" strokeWidth="1" opacity=".7" vectorEffect="non-scaling-stroke" />) : null}
        {overlays.has("raw-samples") ? visibleRaw.map((point, index) => <circle key={`raw-${index}`} cx={point.x} cy={point.y} r={CAPTURE_GUIDE_PRESENTATION.rawPointDiameter / 2} fill="none" stroke={CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={CAPTURE_GUIDE_PRESENTATION.rawPointStrokeWidth} opacity={CAPTURE_GUIDE_PRESENTATION.rawPointOpacity} vectorEffect="non-scaling-stroke" className="selectable-sample" role="button" tabIndex={0} aria-label={`Select ${stroke.sourceStrokeId} sample ${sourceStroke?.samples[index]?.sequence ?? index}`} onClick={() => onSelect({ strokeId: stroke.sourceStrokeId, sequence: sourceStroke?.samples[index]?.sequence ?? index })} />) : null}
        {overlays.has("normalized-samples") ? visibleRaw.map((point, index) => <circle key={`logical-${index}`} cx={point.x} cy={point.y} r="1.2" fill="#00a6a6" opacity=".55" />) : null}
        {overlays.has("reduced-controls") ? <ModelControls renderer={renderer} stroke={stroke} /> : null}
        {overlays.has("diagnostics") ? stroke.diagnostics.flatMap((diagnostic, diagnosticIndex) => diagnostic.points.map((point, pointIndex) => <g key={`${diagnosticIndex}-${pointIndex}`} className="diagnostic-marker"><circle cx={point.x} cy={point.y} r="5" /><path d={`M ${point.x - 3} ${point.y - 3} L ${point.x + 3} ${point.y + 3} M ${point.x + 3} ${point.y - 3} L ${point.x - 3} ${point.y + 3}`} /><title>{diagnostic.code}: {diagnostic.message}</title></g>)) : null}
        {selection?.strokeId === stroke.sourceStrokeId ? (() => { const index = sourceStroke?.samples.findIndex(({ sequence }) => sequence === selection.sequence) ?? -1; const point = index >= 0 ? stroke.rawPoints[index] : undefined; return point ? <circle cx={point.x} cy={point.y} r="6" fill="none" stroke="#4263eb" strokeWidth="1.5" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" pointerEvents="none" /> : null; })() : null}
      </g>;
    })}
    {overlays.has("rendered") ? preview.strokes.map((stroke) => <g key={`fill-${stroke.sourceStrokeId}`}>{stroke.paths.map((d, index) => <path key={index} d={d} fill={stroke.fill} fillRule="nonzero" opacity={opacity} pointerEvents="none" className="rendered-artwork" data-testid="lab-review-path" />)}</g>) : null}
  </svg>;
}

function ReviewCanvas({ recording, preview, renderer, overlays, playhead, selection }: { readonly recording: StrokeRecording; readonly preview: CapturePreviewResult; readonly renderer: CaptureRendererKind; readonly overlays: ReadonlySet<string>; readonly playhead: number; readonly selection: { readonly strokeId: string; readonly sequence: number } | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const ratio = 2;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.save();
    context.scale(ratio, ratio);
    preview.strokes.forEach((stroke, strokeIndex) => {
      const sourceStroke = recording.strokes[strokeIndex];
      const visibleRaw = stroke.rawPoints.filter((_, index) => (sourceStroke?.samples[index]?.time ?? Number.POSITIVE_INFINITY) <= playhead);
      if (overlays.has("centerline") && stroke.centerlinePath) {
        context.strokeStyle = CAPTURE_GUIDE_PRESENTATION.guideColor;
        context.globalAlpha = CAPTURE_GUIDE_PRESENTATION.centerlineOpacity;
        context.lineWidth = CAPTURE_GUIDE_PRESENTATION.centerlineStrokeWidth;
        context.stroke(new Path2D(stroke.centerlinePath));
      }
      if (overlays.has("normals")) {
        context.strokeStyle = "#9b4eaa";
        context.globalAlpha = 0.7;
        context.lineWidth = 1;
        for (const normal of stroke.normals) {
          context.beginPath();
          context.moveTo(normal.start.x, normal.start.y);
          context.lineTo(normal.end.x, normal.end.y);
          context.stroke();
        }
      }
      if (overlays.has("raw-samples")) {
        context.strokeStyle = CAPTURE_GUIDE_PRESENTATION.guideColor;
        context.globalAlpha = CAPTURE_GUIDE_PRESENTATION.rawPointOpacity;
        context.lineWidth = CAPTURE_GUIDE_PRESENTATION.rawPointStrokeWidth;
        for (const point of visibleRaw) {
          context.beginPath();
          context.arc(point.x, point.y, CAPTURE_GUIDE_PRESENTATION.rawPointDiameter / 2, 0, Math.PI * 2);
          context.stroke();
        }
      }
      if (overlays.has("normalized-samples")) {
        context.fillStyle = "#00a6a6";
        context.globalAlpha = 0.55;
        for (const point of visibleRaw) {
          context.beginPath();
          context.arc(point.x, point.y, 1.2, 0, Math.PI * 2);
          context.fill();
        }
      }
      if (overlays.has("reduced-controls")) {
        context.strokeStyle = CAPTURE_GUIDE_PRESENTATION.guideColor;
        if (stroke.controlPolygonPath) {
          context.globalAlpha = 0.4;
          context.lineWidth = 0.75;
          context.setLineDash([3, 3]);
          context.stroke(new Path2D(stroke.controlPolygonPath));
          context.setLineDash([]);
        }
        context.globalAlpha = 0.65;
        context.lineWidth = 1;
        for (const control of stroke.controls) {
          context.beginPath();
          context.arc(control.center.x, control.center.y, 2.5, 0, Math.PI * 2);
          context.stroke();
          if (renderer === "dbsc") {
            context.beginPath();
            context.arc(control.center.x, control.center.y, (control.leftRadius + control.rightRadius) / 2, 0, Math.PI * 2);
            context.stroke();
          } else if (renderer === "xbsc") {
            context.beginPath();
            context.moveTo(control.leftHandle.x, control.leftHandle.y);
            context.lineTo(control.rightHandle.x, control.rightHandle.y);
            context.stroke();
          }
        }
      }
      if (overlays.has("diagnostics")) {
        context.strokeStyle = "#b43b4b";
        context.globalAlpha = 1;
        context.lineWidth = 1.2;
        for (const diagnostic of stroke.diagnostics) {
          for (const point of diagnostic.points) {
            context.beginPath();
            context.arc(point.x, point.y, 5, 0, Math.PI * 2);
            context.stroke();
          }
        }
      }
      if (selection?.strokeId === stroke.sourceStrokeId) {
        const index = sourceStroke?.samples.findIndex(({ sequence }) => sequence === selection.sequence) ?? -1;
        const point = index >= 0 ? stroke.rawPoints[index] : undefined;
        if (point) {
          context.strokeStyle = "#4263eb";
          context.globalAlpha = 1;
          context.lineWidth = 1.5;
          context.setLineDash([2, 2]);
          context.beginPath();
          context.arc(point.x, point.y, 6, 0, Math.PI * 2);
          context.stroke();
          context.setLineDash([]);
        }
      }
    });
    if (overlays.has("rendered")) {
      context.globalAlpha = guidesVisible(overlays) ? CAPTURE_GUIDE_PRESENTATION.fillOpacityWithGuides : 1;
      for (const stroke of preview.strokes) {
        context.fillStyle = stroke.fill;
        for (const d of stroke.paths) context.fill(new Path2D(d), "nonzero");
      }
    }
    context.restore();
  }, [overlays, playhead, preview, recording.strokes, renderer, selection]);
  return <canvas ref={ref} className="render-surface" width={recording.surface.logicalWidth * 2} height={recording.surface.logicalHeight * 2} aria-label={`${renderer} Canvas review of ${recording.id}`} />;
}

export function LabCaptureReviewViewport({ viewMode, recording, preview, renderer, overlays, playhead, selection, onSelect, zoom }: { readonly viewMode: "svg" | "canvas"; readonly recording: StrokeRecording; readonly preview: CapturePreviewResult; readonly renderer: CaptureRendererKind; readonly overlays: ReadonlySet<string>; readonly playhead: number; readonly selection: { readonly strokeId: string; readonly sequence: number } | null; readonly onSelect: (selection: { readonly strokeId: string; readonly sequence: number }) => void; readonly zoom: number }) {
  const surface: ReactNode = viewMode === "svg"
    ? <ReviewSvg recording={recording} preview={preview} renderer={renderer} overlays={overlays} playhead={playhead} selection={selection} onSelect={onSelect} />
    : <ReviewCanvas recording={recording} preview={preview} renderer={renderer} overlays={overlays} playhead={playhead} selection={selection} />;
  return <div className="canvas-wrap" style={{ transform: `scale(${zoom})` }}><span className="axis-label axis-x">{recording.surface.logicalWidth} units</span><span className="axis-label axis-y">{recording.surface.logicalHeight}</span>{surface}</div>;
}
