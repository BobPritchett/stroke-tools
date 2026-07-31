import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { RECORDING_SCHEMA_ID, RECORDING_SCHEMA_VERSION, type CaptureToolState, type RawPointerPhase, type RawPointerSample, type RawStroke, type StrokeRecording } from "stroke-tools/data";
import {
  POINTER_CAPTURE_PROCESSOR_ID,
  POINTER_CAPTURE_PROCESSOR_VERSION,
  PointerCaptureSession,
  attachPointerCapture,
  snapshotBrowserSurface,
  type PointerCaptureBinding,
} from "stroke-tools/input";

import {
  CAPTURE_COLORS,
  CAPTURE_RENDERERS,
  DEFAULT_CAPTURE_CURVE_OPTIONS,
  DEFAULT_WIDTH_VARIATION,
  WIDTH_PATTERNS,
  captureEditKey,
  renderCaptureRecording,
  type CaptureColorId,
  type CaptureControlOverride,
  type CaptureCurveOptions,
  type CaptureManualEdits,
  type CapturePreviewStroke,
  type CaptureRendererKind,
  type WidthPatternId,
} from "./capture-preview";

interface OverlayState {
  readonly fill: boolean;
  readonly raw: boolean;
  readonly reduced: boolean;
  readonly centerline: boolean;
  readonly normals: boolean;
  readonly diagnostics: boolean;
}

export const CAPTURE_GUIDE_PRESENTATION = Object.freeze({
  guideColor: "#315fbd",
  rawPointDiameter: 2,
  rawPointStrokeWidth: 0.5,
  rawPointOpacity: 0.25,
  centerlineStrokeWidth: 1,
  centerlineOpacity: 0.5,
  reducedPointDiameter: 5,
  reducedPointStrokeWidth: 1,
  fillOpacityWithGuides: 0.25,
});

const DEFAULT_OVERLAYS: OverlayState = { fill: true, raw: false, reduced: false, centerline: false, normals: false, diagnostics: false };

type InteractionMode = "draw" | "edit";
type EditHandle = "center" | "radius" | "left-radius" | "right-radius";

interface ActiveEdit {
  readonly pointerId: number;
  readonly sourceStrokeId: string;
  readonly sourceSampleId: string;
  readonly handle: EditHandle;
}

const CONTROL_HELP = Object.freeze({
  streamline: "Smooths incoming pointer positions before curve fitting. Zero keeps the captured positions; higher values suppress more hand jitter.",
  reductionTolerance: "Maximum spatial fitting error in logical pixels. Higher values use fewer reduced controls.",
  pressureWeight: "How strongly width changes protect a point from spatial simplification. This changes retained detail, not stroke width.",
  maximumControlPoints: "Hard limit on reduced controls kept for each stroke after simplification.",
  velocitySmoothingWindow: "Number of neighboring samples used to stabilize velocity before mouse pressure is inferred.",
  pressureResponse: "How quickly velocity-inferred pressure follows speed changes over traveled distance.",
  referenceSpeed: "Logical speed treated as the fast end of velocity-to-pressure inference. Lower values make ordinary motion thinner.",
  curveTension: "Strength of the smooth cubic tangent through reduced controls. Zero connects controls with straight segments.",
  degree: "Polynomial degree used by DBSC and XBSC. Higher degrees are smoother but spread a control edit across more of the stroke.",
  renderTolerance: "Maximum numerical approximation error, in logical pixels, when the model is sampled into a contour.",
  baseSamples: "Initial number of samples used by DBSC and XBSC before adaptive refinement.",
  maximumSamples: "Safety limit for adaptive DBSC and XBSC contour sampling.",
});

/** Shared copy for Lab review controls so both surfaces explain identical options. */
export const CAPTURE_CONTROL_HELP = CONTROL_HELP;

function captureEnvironment(): StrokeRecording["environment"] {
  const pointerPrototype = typeof PointerEvent === "undefined" ? undefined : PointerEvent.prototype;
  return {
    pointerEvents: pointerPrototype !== undefined,
    coalescedEvents: pointerPrototype !== undefined && "getCoalescedEvents" in pointerPrototype,
    predictedEvents: pointerPrototype !== undefined && "getPredictedEvents" in pointerPrototype,
    pointerRawUpdate: "onpointerrawupdate" in window,
  };
}

function eventSamples(event: PointerEvent, phase: RawPointerPhase, recordingStartTime: number, sequenceStart: number): RawPointerSample[] {
  const coalesced = event.getCoalescedEvents?.() ?? [];
  const measurements = (coalesced.length === 0 ? [event] : coalesced)
    .map((sample, index) => ({ sample, index }))
    .sort((left, right) => left.sample.timeStamp - right.sample.timeStamp || left.index - right.index);
  return measurements.map(({ sample }, index) => {
    const samplePhase = phase === "down" && index === 0 ? "down" : (phase === "up" || phase === "cancel") && index === measurements.length - 1 ? phase : "move";
    return {
      sequence: sequenceStart + index,
      time: Math.max(0, sample.timeStamp - recordingStartTime),
      phase: samplePhase,
      source: coalesced.length === 0 ? "dispatched" : "coalesced",
      clientX: sample.clientX,
      clientY: sample.clientY,
      pressure: sample.pressure,
      tangentialPressure: sample.tangentialPressure,
      tiltX: sample.tiltX,
      tiltY: sample.tiltY,
      altitudeAngle: sample.altitudeAngle,
      azimuthAngle: sample.azimuthAngle,
      twist: sample.twist,
      contactWidth: sample.width,
      contactHeight: sample.height,
      buttons: sample.buttons,
      pointerType: sample.pointerType,
      isPrimary: sample.isPrimary,
    };
  });
}

function PatternPreview({ values }: { readonly values: readonly number[] }) {
  const top = values.map((value, index) => `${index / (values.length - 1) * 64 + 4},${13 - value * 8}`).join(" ");
  const bottom = [...values].reverse().map((value, reverseIndex) => `${(values.length - 1 - reverseIndex) / (values.length - 1) * 64 + 4},${13 + value * 8}`).join(" ");
  return <svg viewBox="0 0 72 26" aria-hidden="true"><polygon points={`${top} ${bottom}`} /></svg>;
}

function ModelControls({
  renderer,
  stroke,
  interactive,
  onBegin,
}: {
  readonly renderer: CaptureRendererKind;
  readonly stroke: CapturePreviewStroke;
  readonly interactive: boolean;
  readonly onBegin: (event: ReactPointerEvent<SVGElement>, sourceSampleId: string, handle: EditHandle) => void;
}) {
  const blue = CAPTURE_GUIDE_PRESENTATION.guideColor;
  return <g className={`model-controls model-controls-${renderer}`} opacity={interactive ? 0.9 : 0.65}>
    {stroke.controls.map((control) => {
      const begin = (handle: EditHandle) => interactive ? { onPointerDown: (event: ReactPointerEvent<SVGElement>) => onBegin(event, control.sourceSampleId, handle) } : {};
      if (renderer === "centerline-profile") {
        return <circle key={control.sourceSampleId} cx={control.center.x} cy={control.center.y} r={CAPTURE_GUIDE_PRESENTATION.reducedPointDiameter / 2} fill="#fff" stroke={blue} strokeWidth={CAPTURE_GUIDE_PRESENTATION.reducedPointStrokeWidth} className={interactive ? "draggable-control" : undefined} {...begin("center")} />;
      }
      if (renderer === "dbsc") {
        const radius = (control.leftRadius + control.rightRadius) / 2;
        return <g key={control.sourceSampleId}>
          <circle cx={control.center.x} cy={control.center.y} r={radius} fill="none" stroke={blue} strokeWidth="0.75" opacity=".5" />
          <line x1={control.center.x} y1={control.center.y} x2={control.rightHandle.x} y2={control.rightHandle.y} stroke={blue} strokeWidth="0.75" />
          <circle cx={control.center.x} cy={control.center.y} r="2.25" fill="#fff" stroke={blue} strokeWidth="1" className={interactive ? "draggable-control" : undefined} {...begin("center")} />
          <circle cx={control.rightHandle.x} cy={control.rightHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" className={interactive ? "draggable-control radius-control" : undefined} {...begin("radius")} />
        </g>;
      }
      return <g key={control.sourceSampleId}>
        <line x1={control.leftHandle.x} y1={control.leftHandle.y} x2={control.rightHandle.x} y2={control.rightHandle.y} stroke={blue} strokeWidth="0.75" />
        <circle cx={control.center.x} cy={control.center.y} r="2.25" fill="#fff" stroke={blue} strokeWidth="1" className={interactive ? "draggable-control" : undefined} {...begin("center")} />
        <circle cx={control.leftHandle.x} cy={control.leftHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" className={interactive ? "draggable-control radius-control" : undefined} {...begin("left-radius")} />
        <circle cx={control.rightHandle.x} cy={control.rightHandle.y} r="2.75" fill="#fff" stroke={blue} strokeWidth="1" className={interactive ? "draggable-control radius-control" : undefined} {...begin("right-radius")} />
      </g>;
    })}
  </g>;
}

export interface CapturePanelProps {
  readonly onRecordingChange?: (recording: StrokeRecording | null) => void;
}

export function CapturePanel({ onRecordingChange }: CapturePanelProps = {}) {
  const surfaceRef = useRef<SVGSVGElement>(null);
  const sessionRef = useRef<PointerCaptureSession | null>(null);
  const bindingRef = useRef<PointerCaptureBinding | null>(null);
  const recordingRef = useRef<StrokeRecording | null>(null);
  const activeStrokeRef = useRef<RawStroke | null>(null);
  const activeEditRef = useRef<ActiveEdit | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordingStartRef = useRef<number | null>(null);
  const createdAtRef = useRef<string | null>(null);
  const [recording, setRecordingState] = useState<StrokeRecording | null>(null);
  const [liveRecording, setLiveRecording] = useState<StrokeRecording | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [mode, setMode] = useState<InteractionMode>("draw");
  const [renderer, setRenderer] = useState<CaptureRendererKind>("centerline-profile");
  const [widthPattern, setWidthPattern] = useState<WidthPatternId>("pressure");
  const [color, setColor] = useState<CaptureColorId>("default");
  const [nominalWidth, setNominalWidth] = useState(24);
  const [widthVariation, setWidthVariation] = useState(DEFAULT_WIDTH_VARIATION);
  const [curve, setCurve] = useState<CaptureCurveOptions>(DEFAULT_CAPTURE_CURVE_OPTIONS);
  const [manualEdits, setManualEdits] = useState<CaptureManualEdits>({});
  const [overlays, setOverlays] = useState<OverlayState>(DEFAULT_OVERLAYS);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedPattern = WIDTH_PATTERNS.find(({ id }) => id === widthPattern)!;
  const selectedColor = CAPTURE_COLORS.find((option) => option.id === color) ?? CAPTURE_COLORS[0]!;
  const displayRecording = liveRecording ?? recording;
  const rendered = useMemo(() => displayRecording === null ? null : renderCaptureRecording(displayRecording, { renderer, widthPattern, color, nominalWidth, widthVariation, curve, manualEdits }), [displayRecording, renderer, widthPattern, color, nominalWidth, widthVariation, curve, manualEdits]);
  const diagnosticCount = rendered?.strokes.reduce((count, stroke) => count + stroke.diagnostics.length, 0) ?? 0;
  const diagnosticGroups = useMemo(() => {
    const groups = new Map<string, { readonly code: string; readonly severity: string; readonly message: string; count: number }>();
    for (const stroke of rendered?.strokes ?? []) {
      for (const diagnostic of stroke.diagnostics) {
        const existing = groups.get(diagnostic.code);
        if (existing) existing.count += 1;
        else groups.set(diagnostic.code, { code: diagnostic.code, severity: diagnostic.severity, message: diagnostic.message, count: 1 });
      }
    }
    return [...groups.values()];
  }, [rendered]);
  const guidesVisible = mode === "edit" || overlays.raw || overlays.reduced || overlays.centerline || overlays.normals || overlays.diagnostics;

  const setRecording = (next: StrokeRecording | null) => {
    recordingRef.current = next;
    setRecordingState(next);
    onRecordingChange?.(next);
  };

  const detach = () => {
    bindingRef.current?.detach();
    bindingRef.current = null;
  };

  useEffect(() => () => detach(), []);

  const buildPreviewRecording = (activeStroke: RawStroke): StrokeRecording => {
    const surface = surfaceRef.current;
    if (!surface || !recordingIdRef.current) throw new Error("The drawing surface is unavailable.");
    const existing = recordingRef.current;
    return {
      schema: RECORDING_SCHEMA_ID,
      schemaVersion: RECORDING_SCHEMA_VERSION,
      kind: "stroke-recording",
      id: recordingIdRef.current,
      ...(createdAtRef.current ? { createdAt: createdAtRef.current } : {}),
      application: { id: "stroke-tools-capture", version: "0.5.0" },
      timing: { clock: "event-time-stamp", unit: "milliseconds", origin: "recording-start" },
      surface: existing?.surface ?? snapshotBrowserSurface(surface, 1000, 600),
      environment: existing?.environment ?? captureEnvironment(),
      preview: { rendererId: `capture.${renderer}`, rendererVersion: "0.5.0", quality: "interactive", options: { live: true } },
      provenance: { origin: "local-playground", generator: { id: POINTER_CAPTURE_PROCESSOR_ID, version: POINTER_CAPTURE_PROCESSOR_VERSION } },
      strokes: [...(existing?.strokes ?? []), activeStroke],
    };
  };

  const updateLiveStroke = (event: PointerEvent, phase: RawPointerPhase) => {
    const active = activeStrokeRef.current;
    const started = recordingStartRef.current;
    if (!active || started === null || active.pointerId !== event.pointerId) return;
    const appended = eventSamples(event, phase, started, active.samples.length);
    const samples = [...active.samples, ...appended].map((sample, index, all) => ({
      ...sample,
      sequence: index,
      phase: index === 0 ? "down" as const : index === all.length - 1 && (phase === "up" || phase === "cancel") ? phase : "move" as const,
    }));
    const next = { ...active, samples };
    activeStrokeRef.current = next;
    setLiveRecording(buildPreviewRecording(next));
  };

  const beginStroke = (event: PointerEvent) => {
    const surface = surfaceRef.current;
    if (!surface || sessionRef.current) return;
    const firstStroke = recordingIdRef.current === null;
    if (firstStroke) {
      recordingIdRef.current = `playground-${globalThis.crypto.randomUUID()}`;
      recordingStartRef.current = event.timeStamp;
      createdAtRef.current = new Date().toISOString();
    }
    const recordingId = recordingIdRef.current!;
    const recordingStartTime = recordingStartRef.current!;
    const strokeIndex = recordingRef.current?.strokes.length ?? 0;
    const strokeId = `${recordingId}:stroke:${strokeIndex}`;
    const presetId = `${renderer}:${renderer === "centerline-profile" ? widthPattern : "pressure"}`;
    const toolState: CaptureToolState = {
      toolId: "pointer",
      presetId,
      colorSelection: selectedColor.selection,
      nominalWidth,
      opacity: 1,
      blendMode: "source-over",
      nib: { kind: "round" },
      settings: { pressureAware: true, missingPressure: "velocity-inferred", rendererAtCapture: renderer, widthPattern: renderer === "centerline-profile" ? widthPattern : "pressure", widthVariation },
    };
    const session = new PointerCaptureSession({
      recordingId,
      recordingStartTime,
      ...(createdAtRef.current ? { createdAt: createdAtRef.current } : {}),
      application: { id: "stroke-tools-capture", version: "0.5.0" },
      surface: recordingRef.current?.surface ?? snapshotBrowserSurface(surface, 1000, 600),
      environment: captureEnvironment(),
      preview: { rendererId: `capture.${renderer}`, rendererVersion: "0.5.0", presetId, quality: "interactive", options: { live: true, nominalWidth, widthVariation, widthPattern, color } },
      provenance: { origin: "local-playground", generator: { id: POINTER_CAPTURE_PROCESSOR_ID, version: POINTER_CAPTURE_PROCESSOR_VERSION } },
      captureToolState: () => toolState,
      strokeId: () => strokeId,
    });
    sessionRef.current = session;
    session.begin(event);
    try { surface.setPointerCapture(event.pointerId); } catch (cause) { session.pointerCaptureFailed(event, cause); }
    bindingRef.current = attachPointerCapture(surface, session);
    const active: RawStroke = { id: strokeId, pointerId: event.pointerId, captureToolState: toolState, endReason: "up", samples: [] };
    activeStrokeRef.current = active;
    setDrawing(true);
    setError(null);
    updateLiveStroke(event, "down");
  };

  const commitStroke = (event: PointerEvent, endReason: "up" | "cancel") => {
    if (!sessionRef.current || activeStrokeRef.current?.pointerId !== event.pointerId) return;
    updateLiveStroke(event, endReason);
    try {
      const result = sessionRef.current.finish();
      const capturedStroke = result.recording.strokes[0]!;
      const existing = recordingRef.current;
      const next: StrokeRecording = {
        ...result.recording,
        preview: { ...result.recording.preview, rendererId: `capture.${renderer}`, rendererVersion: "0.5.0", options: { live: true } },
        strokes: [...(existing?.strokes ?? []), capturedStroke],
      };
      setRecording(next);
      setLiveRecording(null);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The stroke could not be captured.");
    } finally {
      detach();
      sessionRef.current = null;
      activeStrokeRef.current = null;
      setDrawing(false);
    }
  };

  const clear = () => {
    detach();
    sessionRef.current = null;
    activeStrokeRef.current = null;
    recordingIdRef.current = null;
    recordingStartRef.current = null;
    createdAtRef.current = null;
    setRecording(null);
    setLiveRecording(null);
    setManualEdits({});
    setDrawing(false);
    setError(null);
  };

  const undo = () => {
    if (drawing || !recordingRef.current) return;
    const strokes = recordingRef.current.strokes.slice(0, -1);
    setRecording(strokes.length === 0 ? null : { ...recordingRef.current, strokes });
    setManualEdits({});
  };

  const updateCurve = <Key extends keyof CaptureCurveOptions>(key: Key, value: CaptureCurveOptions[Key]) => {
    setCurve((current) => ({ ...current, [key]: value }));
    setManualEdits({});
  };
  const resetCurve = () => {
    setCurve(DEFAULT_CAPTURE_CURVE_OPTIONS);
    setManualEdits({});
  };
  const toggleOverlay = (key: keyof OverlayState) => setOverlays((current) => ({ ...current, [key]: !current[key] }));

  const updateManualEdit = (sourceStrokeId: string, sourceSampleId: string, patch: Omit<CaptureControlOverride, "sourceSampleId">) => {
    const key = captureEditKey(sourceStrokeId, renderer);
    setManualEdits((current) => {
      const controls = current[key] ?? [];
      const previous = controls.find((control) => control.sourceSampleId === sourceSampleId) ?? { sourceSampleId };
      return { ...current, [key]: [...controls.filter((control) => control.sourceSampleId !== sourceSampleId), { ...previous, ...patch }] };
    });
  };

  const logicalPoint = (event: PointerEvent) => {
    const surface = surfaceRef.current;
    if (!surface) return null;
    const bounds = surface.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return null;
    return {
      x: (event.clientX - bounds.left) / bounds.width * 1000,
      y: (event.clientY - bounds.top) / bounds.height * 600,
    };
  };

  const beginControlEdit = (event: ReactPointerEvent<SVGElement>, sourceStrokeId: string, sourceSampleId: string, handle: EditHandle) => {
    if (mode !== "edit") return;
    event.stopPropagation();
    activeEditRef.current = { pointerId: event.pointerId, sourceStrokeId, sourceSampleId, handle };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const dragControl = (event: PointerEvent) => {
    const active = activeEditRef.current;
    if (!active || active.pointerId !== event.pointerId) return false;
    const point = logicalPoint(event);
    const stroke = rendered?.strokes.find(({ sourceStrokeId }) => sourceStrokeId === active.sourceStrokeId);
    const control = stroke?.controls.find(({ sourceSampleId }) => sourceSampleId === active.sourceSampleId);
    if (!point || !control) return true;
    if (active.handle === "center") updateManualEdit(active.sourceStrokeId, active.sourceSampleId, { center: point });
    else {
      const radius = Math.max(0.5, Math.hypot(point.x - control.center.x, point.y - control.center.y));
      if (active.handle === "radius") updateManualEdit(active.sourceStrokeId, active.sourceSampleId, { leftRadius: radius, rightRadius: radius });
      else if (active.handle === "left-radius") updateManualEdit(active.sourceStrokeId, active.sourceSampleId, { leftRadius: radius });
      else updateManualEdit(active.sourceStrokeId, active.sourceSampleId, { rightRadius: radius });
    }
    return true;
  };

  const finishControlEdit = (event: PointerEvent) => {
    if (activeEditRef.current?.pointerId !== event.pointerId) return false;
    activeEditRef.current = null;
    return true;
  };

  return (
    <section className="drawing-workspace" id="draw">
      <div className="drawing-toolbar" aria-label="Drawing tools">
        <div className="toolbar-group mode-tools segmented" aria-label="Interaction mode">
          <button type="button" aria-pressed={mode === "draw"} title="Draw new variable-width strokes" onClick={() => setMode("draw")}>Draw</button>
          <button type="button" aria-pressed={mode === "edit"} title="Drag fitted centers and model-specific width handles" onClick={() => setMode("edit")} disabled={drawing}>Edit</button>
        </div>

        <div className="toolbar-group model-tools" aria-label="Line model">
          <div className="segmented">
            {CAPTURE_RENDERERS.map((option) => <button type="button" key={option.id} aria-pressed={renderer === option.id} title={option.description} onClick={() => setRenderer(option.id)}>{option.label}</button>)}
          </div>
        </div>

        {renderer === "centerline-profile" ? <div className="toolbar-group pattern-tools">
          <details className="pattern-picker"><summary title="Width pattern for the next centerline stroke"><PatternPreview values={selectedPattern.preview} /><span>{selectedPattern.label}</span></summary><div className="pattern-menu">
            {WIDTH_PATTERNS.map((pattern) => <button type="button" key={pattern.id} aria-pressed={widthPattern === pattern.id} onClick={(event) => { setWidthPattern(pattern.id); event.currentTarget.closest("details")?.removeAttribute("open"); }}><PatternPreview values={pattern.preview} /><span>{pattern.label}</span></button>)}
          </div></details>
        </div> : null}

        <div className="toolbar-group color-tools"><div className="color-picker" role="radiogroup" aria-label="Next stroke color">
          {CAPTURE_COLORS.map((option) => <button type="button" role="radio" aria-checked={color === option.id} key={option.id} title={option.label} onClick={() => setColor(option.id)}><i style={{ background: option.css }} /></button>)}
        </div></div>

        <label className="toolbar-group width-tools" title="Base diameter at neutral pressure (50%)."><span>Width</span><input type="range" min="4" max="64" value={nominalWidth} onChange={(event) => setNominalWidth(Number(event.target.value))} /><b>{nominalWidth}</b></label>
        <label className="toolbar-group variation-tools" title="Symmetric pressure range around the base width. 75% maps pressure from 25% to 175% of Width."><span>Variation</span><input type="range" min="0" max="100" step="5" value={widthVariation * 100} onChange={(event) => setWidthVariation(Number(event.target.value) / 100)} /><b>{Math.round(widthVariation * 100)}%</b></label>

        <div className="toolbar-actions">
          <button type="button" onClick={undo} disabled={drawing || !recording?.strokes.length}>Undo</button>
          <button type="button" onClick={clear} disabled={!drawing && !recording}>Clear</button>
          <button type="button" aria-pressed={controlsOpen} onClick={() => setControlsOpen((value) => !value)}>Curve controls</button>
          <button type="button" aria-pressed={diagnosticsOpen} onClick={() => setDiagnosticsOpen((value) => !value)}>Diagnostics</button>
        </div>
      </div>

      <div className="canvas-stage">
        <svg
          ref={surfaceRef}
          className={`drawing-surface is-${mode}`}
          viewBox="0 0 1000 600"
          onPointerDown={(event) => { if (mode === "draw") beginStroke(event.nativeEvent); }}
          onPointerMove={(event) => { if (!dragControl(event.nativeEvent) && sessionRef.current) updateLiveStroke(event.nativeEvent, "move"); }}
          onPointerUp={(event) => { if (!finishControlEdit(event.nativeEvent)) commitStroke(event.nativeEvent, "up"); }}
          onPointerCancel={(event) => { if (!finishControlEdit(event.nativeEvent)) commitStroke(event.nativeEvent, "cancel"); }}
          aria-label="Variable-width drawing canvas"
        >
          <defs><pattern id="canvas-grid" width="25" height="25" patternUnits="userSpaceOnUse"><path d="M25 0H0V25" fill="none" stroke="#dfe5e2" strokeWidth="0.7" /></pattern></defs>
          <rect width="1000" height="600" fill="url(#canvas-grid)" />
          {rendered?.strokes.map((stroke) => <g key={stroke.sourceStrokeId}>
            {overlays.centerline || mode === "edit" ? <path d={stroke.centerlinePath} fill="none" stroke={CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={CAPTURE_GUIDE_PRESENTATION.centerlineStrokeWidth} opacity={CAPTURE_GUIDE_PRESENTATION.centerlineOpacity} /> : null}
            {overlays.normals ? stroke.normals.map((normal, index) => <line key={`normal-${index}`} x1={normal.start.x} y1={normal.start.y} x2={normal.end.x} y2={normal.end.y} stroke="#9b4eaa" strokeWidth="1" opacity=".7" />) : null}
            {overlays.raw ? stroke.rawPoints.map((point, index) => <circle key={`raw-${index}`} cx={point.x} cy={point.y} r={CAPTURE_GUIDE_PRESENTATION.rawPointDiameter / 2} fill="none" stroke={CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={CAPTURE_GUIDE_PRESENTATION.rawPointStrokeWidth} opacity={CAPTURE_GUIDE_PRESENTATION.rawPointOpacity} />) : null}
            {overlays.reduced || mode === "edit" ? <ModelControls renderer={renderer} stroke={stroke} interactive={mode === "edit"} onBegin={(event, sourceSampleId, handle) => beginControlEdit(event, stroke.sourceStrokeId, sourceSampleId, handle)} /> : null}
            {overlays.diagnostics ? stroke.diagnostics.flatMap((diagnostic, diagnosticIndex) => diagnostic.points.map((point, pointIndex) => <g key={`diagnostic-${diagnosticIndex}-${pointIndex}`}><circle cx={point.x} cy={point.y} r="7" fill="#fff" stroke="#d33442" strokeWidth="2" /><path d={`M${point.x - 4} ${point.y - 4}L${point.x + 4} ${point.y + 4}M${point.x + 4} ${point.y - 4}L${point.x - 4} ${point.y + 4}`} stroke="#d33442" strokeWidth="1.5" /></g>)) : null}
          </g>)}
          {overlays.fill ? rendered?.strokes.map((stroke) => <g key={`fill-${stroke.sourceStrokeId}`}>{stroke.paths.map((d, index) => <path key={index} d={d} fill={stroke.fill} fillRule="nonzero" opacity={guidesVisible ? CAPTURE_GUIDE_PRESENTATION.fillOpacityWithGuides : 1} pointerEvents="none" />)}</g>) : null}
          {!displayRecording ? <text x="500" y="294" textAnchor="middle">{mode === "draw" ? "Draw anywhere — the variable-width stroke appears live" : "Draw a stroke first, then switch to Edit"}</text> : null}
        </svg>

        <div className="canvas-status" aria-live="polite">
          <span className={drawing ? "live" : ""}>{drawing ? "Drawing live" : `${mode === "edit" ? "Editing" : "Draw"} · ${recording?.strokes.length ?? 0} strokes`}</span>
          <span>{renderer === "centerline-profile" ? "Centerline + width profile" : renderer.toUpperCase()}</span>
          <span>{displayRecording && rendered?.strokes.some((stroke) => stroke.pressureSources.includes("velocity-inferred")) ? "Velocity pressure" : "Pressure ready"}</span>
          {diagnosticCount > 0 ? <span className="warning">{diagnosticCount} diagnostics</span> : null}
        </div>

        {controlsOpen ? <aside className="side-panel curve-panel" aria-label="Curve controls">
          <header><strong>Curve conversion</strong><div className="panel-header-actions"><button type="button" className="panel-reset" onClick={resetCurve}>Reset</button><button type="button" onClick={() => setControlsOpen(false)} aria-label="Close curve controls">×</button></div></header>
          <p className="panel-instruction"><em>Changes auto-refit all strokes and reset manual edits.</em></p>
          <ControlSlider label="Input streamline" help={CONTROL_HELP.streamline} value={curve.streamline} min={0} max={1} step={0.05} onChange={(value) => updateCurve("streamline", value)} />
          <ControlSlider label="Path tolerance" help={CONTROL_HELP.reductionTolerance} value={curve.reductionTolerance} min={0} max={8} step={0.25} suffix=" px" onChange={(value) => updateCurve("reductionTolerance", value)} />
          <ControlSlider label="Width detail" help={CONTROL_HELP.pressureWeight} value={curve.pressureWeight} min={0} max={3} step={0.1} onChange={(value) => updateCurve("pressureWeight", value)} />
          <ControlSlider label="Maximum controls" help={CONTROL_HELP.maximumControlPoints} value={curve.maximumControlPoints} min={4} max={96} step={1} onChange={(value) => updateCurve("maximumControlPoints", value)} />
          <ControlSlider label="Velocity window" help={CONTROL_HELP.velocitySmoothingWindow} value={curve.velocitySmoothingWindow} min={1} max={9} step={1} onChange={(value) => updateCurve("velocitySmoothingWindow", value)} />
          <ControlSlider label="Pressure response" help={CONTROL_HELP.pressureResponse} value={curve.pressureResponse} min={0.05} max={1} step={0.025} onChange={(value) => updateCurve("pressureResponse", value)} />
          <ControlSlider label="Reference speed" help={CONTROL_HELP.referenceSpeed} value={curve.referenceSpeed} min={400} max={4000} step={100} suffix=" px/s" onChange={(value) => updateCurve("referenceSpeed", value)} />
          {renderer === "centerline-profile" ? <ControlSlider label="Curve tension" help={CONTROL_HELP.curveTension} value={curve.curveTension} min={0} max={1} step={0.05} onChange={(value) => updateCurve("curveTension", value)} /> : <>
            <div className="panel-control" title={CONTROL_HELP.degree}><span>Spline degree <i className="control-help" aria-label={`Spline degree: ${CONTROL_HELP.degree}`}>?</i></span><div className="degree-buttons">{([2, 3, 4] as const).map((degree) => <button type="button" key={degree} aria-pressed={curve.degree === degree} onClick={() => updateCurve("degree", degree)}>{degree}</button>)}</div></div>
          </>}
          <ControlSlider label="Render tolerance" help={CONTROL_HELP.renderTolerance} value={curve.renderTolerance} min={0.1} max={2} step={0.05} suffix=" px" onChange={(value) => updateCurve("renderTolerance", value)} />
          {renderer !== "centerline-profile" ? <>
            <ControlSlider label="Base samples" help={CONTROL_HELP.baseSamples} value={curve.baseSamples} min={4} max={64} step={1} onChange={(value) => updateCurve("baseSamples", value)} />
            <ControlSlider label="Maximum samples" help={CONTROL_HELP.maximumSamples} value={curve.maximumSamples} min={128} max={4096} step={128} onChange={(value) => updateCurve("maximumSamples", value)} />
          </> : null}
        </aside> : null}

        {diagnosticsOpen ? <aside className={`side-panel diagnostics-panel ${controlsOpen ? "is-second" : ""}`} aria-label="Diagnostic overlays">
          <header><strong>Diagnostics</strong><button type="button" onClick={() => setDiagnosticsOpen(false)} aria-label="Close diagnostics">×</button></header>
          {([['fill', 'Rendered fill'], ['raw', 'Raw input points'], ['reduced', 'Reduced controls'], ['centerline', 'Centerline'], ['normals', 'Normals'], ['diagnostics', 'Cusps & diagnostics']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={overlays[key]} onChange={() => toggleOverlay(key)} /><span>{label}</span></label>)}
          <p className="overlay-note">The rendered fill dims to 25% while any guide or diagnostic overlay is visible.</p>
          <div className="diagnostic-summary"><b>{diagnosticCount}</b><span>reported diagnostics</span></div>
          <div className="diagnostic-list" aria-live="polite">
            {diagnosticGroups.length === 0 ? <p>No renderer diagnostics.</p> : diagnosticGroups.map((diagnostic) => <article key={diagnostic.code} className={`severity-${diagnostic.severity}`}><div><code>{diagnostic.code}</code><b>{diagnostic.count}</b></div><p>{diagnostic.message}</p></article>)}
          </div>
        </aside> : null}
      </div>
      {error ? <div className="error" role="alert">{error}</div> : null}
    </section>
  );
}

function ControlSlider({ label, help, value, min, max, step, suffix = "", onChange }: { readonly label: string; readonly help: string; readonly value: number; readonly min: number; readonly max: number; readonly step: number; readonly suffix?: string; readonly onChange: (value: number) => void }) {
  return <label className="panel-control" title={help}><span>{label} <i className="control-help" aria-label={`${label}: ${help}`}>?</i><b>{value}{suffix}</b></span><input type="range" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} /></label>;
}
