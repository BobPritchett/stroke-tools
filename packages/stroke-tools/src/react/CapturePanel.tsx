import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  type CaptureToolState,
  type Point,
  type RawPointerPhase,
  type RawPointerSample,
  type RawStroke,
  type StrokeRecording,
} from "../data/index.js";
import {
  CAPTURE_COLORS,
  CAPTURE_RENDERERS,
  DEFAULT_CAPTURE_CURVE_OPTIONS,
  DEFAULT_WIDTH_VARIATION,
  captureEditKey,
  createCaptureStrokeCache,
  renderCaptureRecording,
  resolveWidthPatternSides,
  type CaptureColorId,
  type CaptureControlOverride,
  type CaptureCurveOptions,
  type CaptureManualEdits,
  type CapturePreviewStroke,
  type CaptureRendererKind,
  type CaptureStrokeOverride,
  type CaptureStrokeOverrides,
  type WidthPatternId,
} from "../fit/index.js";
import {
  POINTER_CAPTURE_PROCESSOR_ID,
  POINTER_CAPTURE_PROCESSOR_VERSION,
  PointerCaptureSession,
  attachPointerCapture,
  snapshotBrowserSurface,
  type DispatchedPointerEvent,
  type PointerCaptureBinding,
  type PointerCaptureTarget,
  type PointerEventMeasurement,
} from "../input/index.js";
import {
  HelpTooltip,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  UiTooltip,
} from "./ui-primitives.js";
import { WidthProfilePicker } from "./WidthProfilePicker.js";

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
type EditHandle = "center" | "radius" | "left-radius" | "right-radius" | "stroke";

interface ActiveEdit {
  readonly pointerId: number;
  readonly sourceStrokeId: string;
  readonly sourceSampleId?: string;
  readonly handle: EditHandle;
  readonly startPointer?: Point;
  readonly startOffset?: Point;
}

interface SelectedControl {
  readonly strokeId: string;
  readonly sourceSampleId: string;
}

  const CONTROL_HELP = Object.freeze({
  streamline: "Zero-phase symmetric smoothing applied to the derived path before simplification. Suppresses digitizer jitter without directional lag or endpoint hooks.",
  reductionTolerance: "Maximum spatial fitting error in logical pixels. Naturally scales control count with stroke length and curvature.",
  pressureWeight: "How strongly width changes protect a point from simplification. Affects retained detail, not stroke width.",
  minControlSpacing: "Minimum arc-length spacing in pixels between retained controls. Prevents clustered knots that cause angular kinks in B-splines.",
  maximumControlPoints: "Safety ceiling on controls per stroke after simplification.",
  velocitySmoothingWindow: "Neighboring samples averaged to stabilize velocity before mouse pressure is inferred.",
  pressureResponse: "How quickly velocity-inferred pressure follows speed changes over traveled distance.",
  referenceSpeed: "Logical speed treated as the fast end of velocity-to-pressure inference. Lower values make ordinary motion thinner.",
  curveTension: "Strength of the smooth cubic tangent through reduced controls. Zero connects controls with straight segments.",
  degree: "Polynomial degree used by DBSC and XBSC. Higher degrees are smoother and spread control edits across more of the stroke.",
  renderTolerance: "Maximum numerical approximation error, in logical pixels, when sampling the model into a contour.",
  gradientStep: "Maximum spacing in pixels between SVG gradient segments when controls have different colors. Smaller values curve color transitions tighter.",
  baseSamples: "Minimum initial samples used by DBSC and XBSC before breadth-first adaptive refinement.",
  maximumSamples: "Safety limit for adaptive DBSC and XBSC contour sampling.",
});

/** Shared copy for Lab review controls so both surfaces explain identical options. */
export const CAPTURE_CONTROL_HELP = CONTROL_HELP;

/** Curve options that do NOT alter reduced control indices and therefore preserve manual edits. */
const EDIT_PRESERVING_CURVE_KEYS = new Set<keyof CaptureCurveOptions>([
  "curveTension",
  "degree",
  "renderTolerance",
  "gradientStep",
  "baseSamples",
  "maximumSamples",
]);

function captureEnvironment(): StrokeRecording["environment"] {
  const pointerPrototype = typeof PointerEvent === "undefined" ? undefined : PointerEvent.prototype;
  return {
    pointerEvents: pointerPrototype !== undefined,
    coalescedEvents: pointerPrototype !== undefined && "getCoalescedEvents" in pointerPrototype,
    predictedEvents: pointerPrototype !== undefined && "getPredictedEvents" in pointerPrototype,
    pointerRawUpdate: typeof window !== "undefined" && "onpointerrawupdate" in window,
  };
}

function eventSamples(event: DispatchedPointerEvent, phase: RawPointerPhase, recordingStartTime: number, sequenceStart: number): RawPointerSample[] {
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
      ...(sample.pressure === undefined ? {} : { pressure: sample.pressure }),
      ...(sample.tangentialPressure === undefined ? {} : { tangentialPressure: sample.tangentialPressure }),
      ...(sample.tiltX === undefined ? {} : { tiltX: sample.tiltX }),
      ...(sample.tiltY === undefined ? {} : { tiltY: sample.tiltY }),
      ...(sample.altitudeAngle === undefined ? {} : { altitudeAngle: sample.altitudeAngle }),
      ...(sample.azimuthAngle === undefined ? {} : { azimuthAngle: sample.azimuthAngle }),
      ...(sample.twist === undefined ? {} : { twist: sample.twist }),
      ...(sample.width === undefined ? {} : { contactWidth: sample.width }),
      ...(sample.height === undefined ? {} : { contactHeight: sample.height }),
      buttons: sample.buttons,
      pointerType: sample.pointerType,
      isPrimary: sample.isPrimary,
    };
  });
}

function CenterHandle({
  point,
  visibleRadius,
  hitRadius,
  fill = "#fff",
  selected = false,
  invZoom,
  interactive,
  onPointerDown,
}: {
  readonly point: Point;
  readonly visibleRadius: number;
  readonly hitRadius: number;
  readonly fill?: string;
  readonly selected?: boolean;
  readonly invZoom: number;
  readonly interactive: boolean;
  readonly onPointerDown?: (event: ReactPointerEvent<SVGElement>) => void;
}) {
  const blue = CAPTURE_GUIDE_PRESENTATION.guideColor;
  const r = (selected ? visibleRadius + 0.9 : visibleRadius) * invZoom;
  return <>
    {selected ? <circle cx={point.x} cy={point.y} r={(visibleRadius + 4.4) * invZoom} fill="none" stroke="#2563eb" strokeWidth={1.6 * invZoom} opacity="0.88" pointerEvents="none" /> : null}
    {interactive ? <circle cx={point.x} cy={point.y} r={hitRadius} fill="transparent" className="draggable-control center-control" onPointerDown={onPointerDown} /> : null}
    <circle cx={point.x} cy={point.y} r={r} fill={fill} stroke={selected ? "#1d4ed8" : blue} strokeWidth={(selected ? 1.75 : 1.15) * invZoom} pointerEvents="none" />
  </>;
}

function WidthHandle({
  point,
  hitRadius,
  strokeColor,
  fillColor,
  selected = false,
  invZoom,
  interactive,
  onPointerDown,
}: {
  readonly point: Point;
  readonly hitRadius: number;
  readonly strokeColor: string;
  readonly fillColor: string;
  readonly selected?: boolean;
  readonly invZoom: number;
  readonly interactive: boolean;
  readonly onPointerDown?: (event: ReactPointerEvent<SVGElement>) => void;
}) {
  const half = (selected ? 4.2 : 3.2) * invZoom;
  const diamond = `M${point.x} ${point.y - half}L${point.x + half} ${point.y}L${point.x} ${point.y + half}L${point.x - half} ${point.y}Z`;
  return <>
    {interactive ? <circle cx={point.x} cy={point.y} r={hitRadius} fill="transparent" className="draggable-control radius-control" onPointerDown={onPointerDown} /> : null}
    <path d={diamond} fill={fillColor} stroke={strokeColor} strokeWidth={(selected ? 1.5 : 1.15) * invZoom} pointerEvents="none" />
  </>;
}

function ModelControls({
  renderer,
  stroke,
  interactive,
  isSelectedStroke,
  selectedSampleId,
  zoom,
  onBegin,
}: {
  readonly renderer: CaptureRendererKind;
  readonly stroke: CapturePreviewStroke;
  readonly interactive: boolean;
  readonly isSelectedStroke: boolean;
  readonly selectedSampleId: string | null;
  readonly zoom: number;
  readonly onBegin: (event: ReactPointerEvent<SVGElement>, sourceSampleId: string, handle: Exclude<EditHandle, "stroke">) => void;
}) {
  const blue = CAPTURE_GUIDE_PRESENTATION.guideColor;
  const invZoom = 1 / zoom;
  const minGrabDist = 13 * invZoom;
  const amber = "#d97706";
  const amberSoft = "#fef3c7";
  const violet = "#7c3aed";
  const violetSoft = "#ede9fe";

  const widthHandlePoint = (center: Point, normal: Point, sign: 1 | -1, radius: number, isSelected: boolean): Point => {
    const dist = isSelected ? Math.max(radius, minGrabDist) : radius;
    return { x: center.x + normal.x * sign * dist, y: center.y + normal.y * sign * dist };
  };

  return <g className={`model-controls model-controls-${renderer} ${isSelectedStroke ? "is-selected-stroke" : ""}`} opacity={interactive ? (isSelectedStroke ? 1 : 0.72) : 0.65}>
    {stroke.controlPolygonPath ? (
      <path d={stroke.controlPolygonPath} fill="none" stroke={blue} strokeWidth={0.85 * invZoom} strokeDasharray={`${3 * invZoom} ${3 * invZoom}`} opacity={isSelectedStroke ? 0.55 : 0.35} />
    ) : null}
    {stroke.controls.map((control) => {
      const isSelected = selectedSampleId === control.sourceSampleId;
      const centerFill = control.color ?? (isSelected ? "#2563eb" : "#fff");
      const begin = (handle: Exclude<EditHandle, "stroke">) => (event: ReactPointerEvent<SVGElement>) => onBegin(event, control.sourceSampleId, handle);
      const meanRadius = (control.leftRadius + control.rightRadius) / 2;

      if (renderer === "centerline-profile") {
        const isAsymmetricStroke = stroke.effectiveLeftPattern !== stroke.effectiveRightPattern
          || Math.abs(control.leftRadius - control.rightRadius) > 0.25;
        if (isAsymmetricStroke) {
          const showLeft = interactive && (isSelected || control.leftRadius >= 12 * invZoom);
          const showRight = interactive && (isSelected || control.rightRadius >= 12 * invZoom);
          const leftPt = widthHandlePoint(control.center, control.normal, 1, control.leftRadius, isSelected);
          const rightPt = widthHandlePoint(control.center, control.normal, -1, control.rightRadius, isSelected);
          const minSideDist = Math.min(
            showLeft ? Math.hypot(leftPt.x - control.center.x, leftPt.y - control.center.y) : Infinity,
            showRight ? Math.hypot(rightPt.x - control.center.x, rightPt.y - control.center.y) : Infinity,
          );
          const centerHit = Number.isFinite(minSideDist) ? Math.min(9.5 * invZoom, Math.max(4.5 * invZoom, minSideDist * 0.46)) : 10 * invZoom;
          return <g key={control.sourceSampleId}>
            <line
              x1={leftPt.x}
              y1={leftPt.y}
              x2={rightPt.x}
              y2={rightPt.y}
              stroke={isSelected ? "#2563eb" : blue}
              strokeWidth={(isSelected ? 1.2 : 0.75) * invZoom}
              strokeDasharray={`${2.5 * invZoom} ${2 * invZoom}`}
              opacity={isSelected ? 0.9 : 0.55}
            />
            {showLeft ? (
              <WidthHandle
                point={leftPt}
                hitRadius={Math.min(8.5 * invZoom, Math.max(4 * invZoom, Math.hypot(leftPt.x - control.center.x, leftPt.y - control.center.y) * 0.44))}
                strokeColor={amber}
                fillColor={isSelected ? amber : amberSoft}
                selected={isSelected}
                invZoom={invZoom}
                interactive={interactive}
                onPointerDown={begin("left-radius")}
              />
            ) : null}
            {showRight ? (
              <WidthHandle
                point={rightPt}
                hitRadius={Math.min(8.5 * invZoom, Math.max(4 * invZoom, Math.hypot(rightPt.x - control.center.x, rightPt.y - control.center.y) * 0.44))}
                strokeColor={violet}
                fillColor={isSelected ? violet : violetSoft}
                selected={isSelected}
                invZoom={invZoom}
                interactive={interactive}
                onPointerDown={begin("right-radius")}
              />
            ) : null}
            <CenterHandle
              point={control.center}
              visibleRadius={3}
              hitRadius={centerHit}
              fill={centerFill}
              selected={isSelected}
              invZoom={invZoom}
              interactive={interactive}
              onPointerDown={begin("center")}
            />
          </g>;
        }
        const showWidth = interactive && (isSelected || control.rightRadius >= 12 * invZoom);
        const handlePt = widthHandlePoint(control.center, control.normal, -1, control.rightRadius, isSelected);
        const dist = Math.hypot(handlePt.x - control.center.x, handlePt.y - control.center.y);
        const centerHit = showWidth ? Math.min(9.5 * invZoom, Math.max(4.5 * invZoom, dist * 0.48)) : 10 * invZoom;
        const widthHit = Math.min(8.5 * invZoom, Math.max(4 * invZoom, dist * 0.44));
        return <g key={control.sourceSampleId}>
          {showWidth ? (
            <line
              x1={control.center.x}
              y1={control.center.y}
              x2={handlePt.x}
              y2={handlePt.y}
              stroke={amber}
              strokeWidth={(isSelected ? 1.25 : 0.85) * invZoom}
              strokeDasharray={`${2.5 * invZoom} ${2 * invZoom}`}
              opacity={isSelected ? 0.95 : 0.55}
            />
          ) : null}
          {showWidth ? (
            <WidthHandle
              point={handlePt}
              hitRadius={widthHit}
              strokeColor={amber}
              fillColor={isSelected ? amber : amberSoft}
              selected={isSelected}
              invZoom={invZoom}
              interactive={interactive}
              onPointerDown={begin("radius")}
            />
          ) : null}
          <CenterHandle
            point={control.center}
            visibleRadius={3}
            hitRadius={centerHit}
            fill={centerFill}
            selected={isSelected}
            invZoom={invZoom}
            interactive={interactive}
            onPointerDown={begin("center")}
          />
        </g>;
      }

      if (renderer === "dbsc") {
        const showWidth = interactive && (isSelected || meanRadius >= 12 * invZoom);
        const handlePt = widthHandlePoint(control.center, control.normal, -1, meanRadius, isSelected);
        const dist = Math.hypot(handlePt.x - control.center.x, handlePt.y - control.center.y);
        const centerHit = showWidth ? Math.min(9.5 * invZoom, Math.max(4.5 * invZoom, dist * 0.48)) : 10 * invZoom;
        const widthHit = Math.min(8.5 * invZoom, Math.max(4 * invZoom, dist * 0.44));
        return <g key={control.sourceSampleId}>
          <circle
            cx={control.center.x}
            cy={control.center.y}
            r={meanRadius}
            fill={isSelected && control.color ? control.color : "none"}
            fillOpacity={isSelected && control.color ? 0.14 : 0}
            stroke={isSelected ? "#2563eb" : (control.color ?? blue)}
            strokeWidth={(isSelected ? 1.4 : 0.75) * invZoom}
            opacity={isSelected ? 0.92 : 0.42}
          />
          {showWidth ? (
            <line
              x1={control.center.x}
              y1={control.center.y}
              x2={handlePt.x}
              y2={handlePt.y}
              stroke={amber}
              strokeWidth={(isSelected ? 1.25 : 0.85) * invZoom}
              strokeDasharray={`${2.5 * invZoom} ${2 * invZoom}`}
              opacity={isSelected ? 0.95 : 0.58}
            />
          ) : null}
          {showWidth ? (
            <WidthHandle
              point={handlePt}
              hitRadius={widthHit}
              strokeColor={amber}
              fillColor={isSelected ? amber : amberSoft}
              selected={isSelected}
              invZoom={invZoom}
              interactive={interactive}
              onPointerDown={begin("radius")}
            />
          ) : null}
          <CenterHandle
            point={control.center}
            visibleRadius={3}
            hitRadius={centerHit}
            fill={centerFill}
            selected={isSelected}
            invZoom={invZoom}
            interactive={interactive}
            onPointerDown={begin("center")}
          />
        </g>;
      }

      // XBSC: distinct left (amber) and right (violet) diamond width handles + blue circle center
      const showLeft = interactive && (isSelected || control.leftRadius >= 12 * invZoom);
      const showRight = interactive && (isSelected || control.rightRadius >= 12 * invZoom);
      const leftPt = widthHandlePoint(control.center, control.normal, 1, control.leftRadius, isSelected);
      const rightPt = widthHandlePoint(control.center, control.normal, -1, control.rightRadius, isSelected);
      const minSideDist = Math.min(
        showLeft ? Math.hypot(leftPt.x - control.center.x, leftPt.y - control.center.y) : Infinity,
        showRight ? Math.hypot(rightPt.x - control.center.x, rightPt.y - control.center.y) : Infinity,
      );
      const centerHit = Number.isFinite(minSideDist) ? Math.min(9.5 * invZoom, Math.max(4.5 * invZoom, minSideDist * 0.46)) : 10 * invZoom;
      return <g key={control.sourceSampleId}>
        <line
          x1={leftPt.x}
          y1={leftPt.y}
          x2={rightPt.x}
          y2={rightPt.y}
          stroke={isSelected ? "#2563eb" : (control.color ?? blue)}
          strokeWidth={(isSelected ? 1.2 : 0.75) * invZoom}
          strokeDasharray={`${2.5 * invZoom} ${2 * invZoom}`}
          opacity={isSelected ? 0.9 : 0.55}
        />
        {showLeft ? (
          <WidthHandle
            point={leftPt}
            hitRadius={Math.min(8.5 * invZoom, Math.max(4 * invZoom, Math.hypot(leftPt.x - control.center.x, leftPt.y - control.center.y) * 0.44))}
            strokeColor={amber}
            fillColor={isSelected ? amber : amberSoft}
            selected={isSelected}
            invZoom={invZoom}
            interactive={interactive}
            onPointerDown={begin("left-radius")}
          />
        ) : null}
        {showRight ? (
          <WidthHandle
            point={rightPt}
            hitRadius={Math.min(8.5 * invZoom, Math.max(4 * invZoom, Math.hypot(rightPt.x - control.center.x, rightPt.y - control.center.y) * 0.44))}
            strokeColor={violet}
            fillColor={isSelected ? violet : violetSoft}
            selected={isSelected}
            invZoom={invZoom}
            interactive={interactive}
            onPointerDown={begin("right-radius")}
          />
        ) : null}
        <CenterHandle
          point={control.center}
          visibleRadius={3}
          hitRadius={centerHit}
          fill={centerFill}
          selected={isSelected}
          invZoom={invZoom}
          interactive={interactive}
          onPointerDown={begin("center")}
        />
      </g>;
    })}
  </g>;
}

export interface CapturePanelProps {
  readonly onRecordingChange?: (recording: StrokeRecording | null) => void;
}

export function CapturePanel({ onRecordingChange }: CapturePanelProps = {}) {
  const workspaceRef = useRef<HTMLElement>(null);
  const surfaceRef = useRef<SVGSVGElement>(null);
  const sessionRef = useRef<PointerCaptureSession | null>(null);
  const bindingRef = useRef<PointerCaptureBinding | null>(null);
  const recordingRef = useRef<StrokeRecording | null>(null);
  const activeStrokeMetaRef = useRef<Omit<RawStroke, "samples"> | null>(null);
  const activeStrokeSamplesRef = useRef<RawPointerSample[]>([]);
  const activePreviewRafRef = useRef<number | null>(null);
  const activeEditRef = useRef<ActiveEdit | null>(null);
  const panDragRef = useRef<{ readonly pointerId: number; readonly startClientX: number; readonly startClientY: number; readonly startPanX: number; readonly startPanY: number; moved: boolean } | null>(null);
  const recordingIdRef = useRef<string | null>(null);
  const recordingStartRef = useRef<number | null>(null);
  const createdAtRef = useRef<string | null>(null);
  const activeCaptureSurfaceRef = useRef<StrokeRecording["surface"] | null>(null);
  const strokeCacheRef = useRef(createCaptureStrokeCache());

  const [surfaceSize, setSurfaceSize] = useState<{ readonly width: number; readonly height: number }>({ width: 1000, height: 600 });
  const [viewport, setViewport] = useState<{ readonly zoom: number; readonly panX: number; readonly panY: number }>({ zoom: 1, panX: 0, panY: 0 });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const [spacePressed, setSpacePressed] = useState(false);
  const [panning, setPanning] = useState(false);
  const [recording, setRecordingState] = useState<StrokeRecording | null>(null);
  const [liveRecording, setLiveRecording] = useState<StrokeRecording | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [mode, setMode] = useState<InteractionMode>("draw");
  const [renderer, setRenderer] = useState<CaptureRendererKind>("centerline-profile");
  const [widthPattern, setWidthPattern] = useState<WidthPatternId>("pressure");
  const [leftWidthPattern, setLeftWidthPattern] = useState<WidthPatternId>("pressure");
  const [rightWidthPattern, setRightWidthPattern] = useState<WidthPatternId>("pressure");
  const [color, setColor] = useState<CaptureColorId>("default");
  const [customColor, setCustomColor] = useState<string | null>(null);
  const [nominalWidth, setNominalWidth] = useState(24);
  const [widthVariation, setWidthVariation] = useState(DEFAULT_WIDTH_VARIATION);
  const [curve, setCurve] = useState<CaptureCurveOptions>(DEFAULT_CAPTURE_CURVE_OPTIONS);
  const [manualEdits, setManualEdits] = useState<CaptureManualEdits>({});
  const [strokeOverrides, setStrokeOverrides] = useState<CaptureStrokeOverrides>({});
  const [selectedStrokeId, setSelectedStrokeId] = useState<string | null>(null);
  const [selectedControl, setSelectedControl] = useState<SelectedControl | null>(null);
  const [overlays, setOverlays] = useState<OverlayState>(DEFAULT_OVERLAYS);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedColorOption = CAPTURE_COLORS.find((option) => option.id === color) ?? CAPTURE_COLORS[0]!;
  const displayRecording = liveRecording ?? recording;
  const viewWidth = displayRecording?.surface.logicalWidth ?? surfaceSize.width;
  const viewHeight = displayRecording?.surface.logicalHeight ?? surfaceSize.height;

  const rendered = useMemo(
    () => displayRecording === null
      ? null
      : renderCaptureRecording(
          displayRecording,
          { renderer, widthPattern, leftWidthPattern, rightWidthPattern, color, nominalWidth, widthVariation, curve, manualEdits, strokeOverrides },
          strokeCacheRef.current,
        ),
    [displayRecording, renderer, widthPattern, leftWidthPattern, rightWidthPattern, color, nominalWidth, widthVariation, curve, manualEdits, strokeOverrides],
  );

  const selectedRenderedStroke = useMemo(
    () => selectedStrokeId ? rendered?.strokes.find((s) => s.sourceStrokeId === selectedStrokeId) ?? null : null,
    [rendered, selectedStrokeId],
  );
  const selectedRenderedControl = useMemo(
    () => selectedControl && selectedRenderedStroke && selectedRenderedStroke.sourceStrokeId === selectedControl.strokeId
      ? selectedRenderedStroke.controls.find((c) => c.sourceSampleId === selectedControl.sourceSampleId) ?? null
      : null,
    [selectedControl, selectedRenderedStroke],
  );
  const selectedControlIndex = useMemo(
    () => selectedControl && selectedRenderedStroke
      ? selectedRenderedStroke.controls.findIndex((c) => c.sourceSampleId === selectedControl.sourceSampleId)
      : -1,
    [selectedControl, selectedRenderedStroke],
  );

  const activeLeftPattern: WidthPatternId = mode === "edit" && selectedRenderedStroke
    ? selectedRenderedStroke.effectiveLeftPattern
    : leftWidthPattern;
  const activeRightPattern: WidthPatternId = mode === "edit" && selectedRenderedStroke
    ? selectedRenderedStroke.effectiveRightPattern
    : rightWidthPattern;
  const activeWidthValue = mode === "edit" && selectedRenderedStroke
    ? Math.round(selectedRenderedStroke.effectiveNominalWidth)
    : nominalWidth;
  const activeVariationValue = mode === "edit" && selectedRenderedStroke
    ? selectedRenderedStroke.effectiveWidthVariation
    : widthVariation;
  const activeColorCss = mode === "edit" && selectedRenderedControl
    ? (selectedRenderedControl.color ?? selectedRenderedStroke?.fill ?? selectedColorOption.css)
    : mode === "edit" && selectedRenderedStroke
      ? selectedRenderedStroke.fill
      : (customColor ?? selectedColorOption.css);

  const diagnosticCount = rendered?.strokes.reduce((count, stroke) => count + stroke.diagnostics.length, 0) ?? 0;
  const warningDiagnosticCount = rendered?.strokes.reduce(
    (count, stroke) => count + stroke.diagnostics.filter((d) => d.severity !== "info").length,
    0,
  ) ?? 0;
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
  const isZoomedOrPanned = Math.abs(viewport.zoom - 1) > 0.001 || Math.abs(viewport.panX) > 0.5 || Math.abs(viewport.panY) > 0.5;
  const viewBoxWidth = viewWidth / viewport.zoom;
  const viewBoxHeight = viewHeight / viewport.zoom;
  const invZoom = 1 / viewport.zoom;

  const setRecording = useCallback((next: StrokeRecording | null) => {
    recordingRef.current = next;
    setRecordingState(next);
    onRecordingChange?.(next);
  }, [onRecordingChange]);

  const cancelPreviewRaf = () => {
    if (activePreviewRafRef.current !== null && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(activePreviewRafRef.current);
      activePreviewRafRef.current = null;
    }
  };

  const detach = () => {
    cancelPreviewRaf();
    bindingRef.current?.detach();
    bindingRef.current = null;
  };

  useEffect(() => () => detach(), []);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || typeof ResizeObserver === "undefined") return;
    const syncSize = () => {
      const rect = surface.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      setSurfaceSize((current) => current.width === width && current.height === height ? current : { width, height });
    };
    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  const zoomAtLogical = useCallback((nextZoomRaw: number, anchorX: number, anchorY: number) => {
    setViewport((current) => {
      const nextZoom = Math.max(0.25, Math.min(12, nextZoomRaw));
      const scale = current.zoom / nextZoom;
      return {
        zoom: nextZoom,
        panX: anchorX - (anchorX - current.panX) * scale,
        panY: anchorY - (anchorY - current.panY) * scale,
      };
    });
  }, []);

  const zoomBy = useCallback((factor: number) => {
    const current = viewportRef.current;
    const centerX = current.panX + viewWidth / (2 * current.zoom);
    const centerY = current.panY + viewHeight / (2 * current.zoom);
    zoomAtLogical(current.zoom * factor, centerX, centerY);
  }, [viewHeight, viewWidth, zoomAtLogical]);

  const resetZoom = useCallback(() => {
    setViewport({ zoom: 1, panX: 0, panY: 0 });
  }, []);

  const fitToStrokes = useCallback(() => {
    if (!rendered || rendered.strokes.length === 0) {
      resetZoom();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const stroke of rendered.strokes) {
      for (const control of stroke.controls) {
        const pad = Math.max(control.leftRadius, control.rightRadius, 6);
        minX = Math.min(minX, control.center.x - pad);
        minY = Math.min(minY, control.center.y - pad);
        maxX = Math.max(maxX, control.center.x + pad);
        maxY = Math.max(maxY, control.center.y + pad);
      }
      for (const pt of stroke.rawPoints) {
        minX = Math.min(minX, pt.x);
        minY = Math.min(minY, pt.y);
        maxX = Math.max(maxX, pt.x);
        maxY = Math.max(maxY, pt.y);
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      resetZoom();
      return;
    }
    const margin = 44;
    const contentW = Math.max(24, maxX - minX + margin * 2);
    const contentH = Math.max(24, maxY - minY + margin * 2);
    const nextZoom = Math.max(0.25, Math.min(6, Math.min(viewWidth / contentW, viewHeight / contentH)));
    const boxW = viewWidth / nextZoom;
    const boxH = viewHeight / nextZoom;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    setViewport({
      zoom: nextZoom,
      panX: midX - boxW / 2,
      panY: midY - boxH / 2,
    });
  }, [rendered, resetZoom, viewHeight, viewWidth]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const current = viewportRef.current;
      const curW = viewWidth / current.zoom;
      const curH = viewHeight / current.zoom;
      const anchorX = current.panX + ((event.clientX - rect.left) / rect.width) * curW;
      const anchorY = current.panY + ((event.clientY - rect.top) / rect.height) * curH;
      const clampedDelta = Math.max(-180, Math.min(180, event.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0018);
      zoomAtLogical(current.zoom * factor, anchorX, anchorY);
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, [viewHeight, viewWidth, zoomAtLogical]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.tagName === "BUTTON")) return;
      if (workspaceRef.current?.contains(target) || document.activeElement === workspaceRef.current) {
        event.preventDefault();
        setSpacePressed(true);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpacePressed(false);
    };
    const onBlur = () => setSpacePressed(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const currentLogicalDimensions = (surface: SVGSVGElement): { readonly width: number; readonly height: number } => {
    const rect = surface.getBoundingClientRect();
    return {
      width: rect.width > 0 ? Math.round(rect.width) : surfaceSize.width,
      height: rect.height > 0 ? Math.round(rect.height) : surfaceSize.height,
    };
  };

  const mapPointerForCapture = useCallback((event: PointerEvent, refSurface: StrokeRecording["surface"]): DispatchedPointerEvent => {
    const vp = viewportRef.current;
    const surface = surfaceRef.current;
    if (!surface || (Math.abs(vp.zoom - 1) <= 1e-6 && Math.abs(vp.panX) <= 1e-6 && Math.abs(vp.panY) <= 1e-6)) {
      return event as unknown as DispatchedPointerEvent;
    }
    const matrix = refSurface.clientToLogical ?? [1, 0, 0, 1, 0, 0];
    const sx = matrix[0] || 1;
    const sy = matrix[3] || 1;
    const tx = matrix[4] || 0;
    const ty = matrix[5] || 0;
    const ctm = typeof surface.getScreenCTM === "function" ? surface.getScreenCTM() : null;
    const invCtm = ctm && ctm.a !== 0 && ctm.d !== 0 ? ctm.inverse() : null;
    const bounds = invCtm ? null : surface.getBoundingClientRect();
    const project = (clientX: number, clientY: number): { readonly clientX: number; readonly clientY: number } => {
      let lx: number;
      let ly: number;
      if (invCtm) {
        lx = invCtm.a * clientX + invCtm.c * clientY + invCtm.e;
        ly = invCtm.b * clientX + invCtm.d * clientY + invCtm.f;
      } else if (bounds && bounds.width > 0 && bounds.height > 0) {
        lx = vp.panX + ((clientX - bounds.left) / bounds.width) * (viewWidth / vp.zoom);
        ly = vp.panY + ((clientY - bounds.top) / bounds.height) * (viewHeight / vp.zoom);
      } else {
        return { clientX, clientY };
      }
      return { clientX: (lx - tx) / sx, clientY: (ly - ty) / sy };
    };
    const wrapMeasurement = (sample: PointerEvent): PointerEventMeasurement => {
      const mapped = project(sample.clientX, sample.clientY);
      return {
        pointerId: sample.pointerId,
        timeStamp: sample.timeStamp,
        clientX: mapped.clientX,
        clientY: mapped.clientY,
        pressure: sample.pressure,
        tangentialPressure: sample.tangentialPressure,
        tiltX: sample.tiltX,
        tiltY: sample.tiltY,
        altitudeAngle: sample.altitudeAngle,
        azimuthAngle: sample.azimuthAngle,
        twist: sample.twist,
        width: sample.width,
        height: sample.height,
        buttons: sample.buttons,
        pointerType: sample.pointerType,
        isPrimary: sample.isPrimary,
      };
    };
    const base = wrapMeasurement(event);
    const coalesced = event.getCoalescedEvents?.().map(wrapMeasurement);
    return {
      type: event.type,
      ...base,
      ...(coalesced ? { getCoalescedEvents: () => coalesced } : {}),
    };
  }, [viewHeight, viewWidth]);

  const buildPreviewRecording = (activeStroke: RawStroke): StrokeRecording => {
    const surface = surfaceRef.current;
    if (!surface || !recordingIdRef.current) throw new Error("The drawing surface is unavailable.");
    const existing = recordingRef.current;
    const dims = currentLogicalDimensions(surface);
    return {
      schema: RECORDING_SCHEMA_ID,
      schemaVersion: RECORDING_SCHEMA_VERSION,
      kind: "stroke-recording",
      id: recordingIdRef.current,
      ...(createdAtRef.current ? { createdAt: createdAtRef.current } : {}),
      application: { id: "stroke-tools-capture", version: "0.5.0" },
      timing: { clock: "event-time-stamp", unit: "milliseconds", origin: "recording-start" },
      surface: existing?.surface ?? snapshotBrowserSurface(surface, dims.width, dims.height),
      environment: existing?.environment ?? captureEnvironment(),
      preview: { rendererId: `capture.${renderer}`, rendererVersion: "0.5.0", quality: "interactive", options: { live: true } },
      provenance: { origin: "local-playground", generator: { id: POINTER_CAPTURE_PROCESSOR_ID, version: POINTER_CAPTURE_PROCESSOR_VERSION } },
      strokes: [...(existing?.strokes ?? []), activeStroke],
    };
  };

  const flushLiveStroke = () => {
    activePreviewRafRef.current = null;
    const meta = activeStrokeMetaRef.current;
    if (!meta || activeStrokeSamplesRef.current.length === 0) return;
    const activeStroke: RawStroke = {
      ...meta,
      samples: [...activeStrokeSamplesRef.current],
    };
    setLiveRecording(buildPreviewRecording(activeStroke));
  };

  const updateLiveStroke = (event: PointerEvent, phase: RawPointerPhase, immediate = false) => {
    const meta = activeStrokeMetaRef.current;
    const started = recordingStartRef.current;
    const captureSurface = activeCaptureSurfaceRef.current;
    if (!meta || started === null || !captureSurface || meta.pointerId !== event.pointerId) return;
    const buffer = activeStrokeSamplesRef.current;
    const mapped = mapPointerForCapture(event, captureSurface);
    const appended = eventSamples(mapped, phase, started, buffer.length);
    for (const sample of appended) {
      buffer.push(sample);
    }
    if (buffer.length > 0) {
      if (buffer[0]!.phase !== "down") {
        buffer[0] = { ...buffer[0]!, phase: "down" };
      }
      if ((phase === "up" || phase === "cancel") && buffer.length > 1) {
        const lastIndex = buffer.length - 1;
        buffer[lastIndex] = { ...buffer[lastIndex]!, phase };
      }
    }
    if (immediate || typeof requestAnimationFrame === "undefined") {
      cancelPreviewRaf();
      flushLiveStroke();
    } else if (activePreviewRafRef.current === null) {
      activePreviewRafRef.current = requestAnimationFrame(flushLiveStroke);
    }
  };

  const selectionForNextStroke = (): CaptureToolState["colorSelection"] => {
    if (!customColor) return selectedColorOption.selection;
    const match = /^#([0-9a-f]{6})$/iu.exec(customColor);
    if (!match) return selectedColorOption.selection;
    const hex = match[1]!;
    return {
      kind: "explicit",
      paletteId: `custom:${hex.toLowerCase()}`,
      color: {
        colorSpace: "srgb",
        components: [
          Number.parseInt(hex.slice(0, 2), 16) / 255,
          Number.parseInt(hex.slice(2, 4), 16) / 255,
          Number.parseInt(hex.slice(4, 6), 16) / 255,
        ],
        alpha: 1,
      },
    };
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
      colorSelection: selectionForNextStroke(),
      nominalWidth,
      opacity: 1,
      blendMode: "source-over",
      nib: { kind: "round" },
      settings: {
        pressureAware: true,
        missingPressure: "velocity-inferred",
        rendererAtCapture: renderer,
        widthPattern: renderer === "centerline-profile" ? widthPattern : "pressure",
        leftWidthPattern: renderer === "centerline-profile" ? leftWidthPattern : "pressure",
        rightWidthPattern: renderer === "centerline-profile" ? rightWidthPattern : "pressure",
        widthVariation,
      },
    };
    const dims = currentLogicalDimensions(surface);
    const captureSurface = recordingRef.current?.surface ?? snapshotBrowserSurface(surface, dims.width, dims.height);
    activeCaptureSurfaceRef.current = captureSurface;
    const session = new PointerCaptureSession({
      recordingId,
      recordingStartTime,
      ...(createdAtRef.current ? { createdAt: createdAtRef.current } : {}),
      application: { id: "stroke-tools-capture", version: "0.5.0" },
      surface: captureSurface,
      environment: captureEnvironment(),
      preview: { rendererId: `capture.${renderer}`, rendererVersion: "0.5.0", presetId, quality: "interactive", options: { live: true, nominalWidth, widthVariation, widthPattern, color } },
      provenance: { origin: "local-playground", generator: { id: POINTER_CAPTURE_PROCESSOR_ID, version: POINTER_CAPTURE_PROCESSOR_VERSION } },
      captureToolState: () => toolState,
      strokeId: () => strokeId,
    });
    sessionRef.current = session;
    session.begin(mapPointerForCapture(event, captureSurface));
    try { surface.setPointerCapture(event.pointerId); } catch (cause) { session.pointerCaptureFailed(mapPointerForCapture(event, captureSurface), cause); }
    const listenerWrappers = new Map<EventListenerOrEventListenerObject, EventListener>();
    const captureTarget: PointerCaptureTarget = {
      addEventListener(type, listener) {
        const wrapped: EventListener = (nativeEvent) => {
          const transformed = mapPointerForCapture(nativeEvent as PointerEvent, captureSurface) as unknown as Event;
          if (typeof listener === "function") listener(transformed);
          else listener.handleEvent(transformed);
        };
        listenerWrappers.set(listener, wrapped);
        surface.addEventListener(type, wrapped);
      },
      removeEventListener(type, listener) {
        const wrapped = listenerWrappers.get(listener);
        listenerWrappers.delete(listener);
        surface.removeEventListener(type, wrapped ?? listener);
      },
      setPointerCapture(pointerId) { surface.setPointerCapture(pointerId); },
      releasePointerCapture(pointerId) { surface.releasePointerCapture(pointerId); },
    };
    bindingRef.current = attachPointerCapture(captureTarget, session);
    activeStrokeMetaRef.current = { id: strokeId, pointerId: event.pointerId, captureToolState: toolState, endReason: "up" };
    activeStrokeSamplesRef.current = [];
    setSelectedStrokeId(null);
    setSelectedControl(null);
    setDrawing(true);
    setError(null);
    updateLiveStroke(event, "down", true);
  };

  const finalizeActiveStroke = (pointerId: number, event?: PointerEvent, endReason?: "up" | "cancel") => {
    if (!sessionRef.current || activeStrokeMetaRef.current?.pointerId !== pointerId) return;
    if (event && endReason) {
      updateLiveStroke(event, endReason, true);
    }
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
      setLiveRecording(null);
      setError(cause instanceof Error ? cause.message : "The stroke could not be captured.");
    } finally {
      detach();
      sessionRef.current = null;
      activeStrokeMetaRef.current = null;
      activeStrokeSamplesRef.current = [];
      setDrawing(false);
    }
  };

  const clear = () => {
    detach();
    sessionRef.current = null;
    activeStrokeMetaRef.current = null;
    activeStrokeSamplesRef.current = [];
    activeEditRef.current = null;
    activeCaptureSurfaceRef.current = null;
    recordingIdRef.current = null;
    recordingStartRef.current = null;
    createdAtRef.current = null;
    strokeCacheRef.current.clear();
    setRecording(null);
    setLiveRecording(null);
    setManualEdits({});
    setStrokeOverrides({});
    setSelectedStrokeId(null);
    setSelectedControl(null);
    setDrawing(false);
    setError(null);
  };

  const deleteStroke = useCallback((strokeId: string) => {
    if (drawing || !recordingRef.current) return;
    const strokes = recordingRef.current.strokes.filter(({ id }) => id !== strokeId);
    setRecording(strokes.length === 0 ? null : { ...recordingRef.current, strokes });
    if (strokes.length === 0) {
      recordingIdRef.current = null;
      recordingStartRef.current = null;
      createdAtRef.current = null;
      setManualEdits({});
      setStrokeOverrides({});
    } else {
      const prefix = `${strokeId}::`;
      setManualEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix))));
      setStrokeOverrides((current) => {
        const { [strokeId]: _removed, ...rest } = current;
        return rest;
      });
    }
    setSelectedStrokeId((current) => current === strokeId ? null : current);
    setSelectedControl((current) => current?.strokeId === strokeId ? null : current);
  }, [drawing, setRecording]);

  const undo = useCallback(() => {
    if (drawing || !recordingRef.current) return;
    const removed = recordingRef.current.strokes.at(-1);
    if (removed) deleteStroke(removed.id);
  }, [deleteStroke, drawing]);

  const updateCurve = <Key extends keyof CaptureCurveOptions>(key: Key, value: CaptureCurveOptions[Key]) => {
    setCurve((current) => ({ ...current, [key]: value }));
    if (!EDIT_PRESERVING_CURVE_KEYS.has(key)) {
      setManualEdits({});
      setSelectedControl(null);
    }
  };
  const resetCurve = () => {
    setCurve(DEFAULT_CAPTURE_CURVE_OPTIONS);
    setManualEdits({});
    setSelectedControl(null);
  };
  const toggleOverlay = (key: keyof OverlayState) => setOverlays((current) => ({ ...current, [key]: !current[key] }));

  const updateManualEdit = useCallback((sourceStrokeId: string, sourceSampleId: string, patch: Omit<CaptureControlOverride, "sourceSampleId">) => {
    const key = captureEditKey(sourceStrokeId, renderer);
    setManualEdits((current) => {
      const controls = current[key] ?? [];
      const previous = controls.find((control) => control.sourceSampleId === sourceSampleId) ?? { sourceSampleId };
      const merged: CaptureControlOverride = { ...previous, ...patch };
      return { ...current, [key]: [...controls.filter((control) => control.sourceSampleId !== sourceSampleId), merged] };
    });
  }, [renderer]);

  const clearControlOverride = useCallback((sourceStrokeId: string, sourceSampleId: string) => {
    const key = captureEditKey(sourceStrokeId, renderer);
    setManualEdits((current) => {
      const controls = (current[key] ?? []).filter((control) => control.sourceSampleId !== sourceSampleId);
      if (controls.length === 0) {
        const { [key]: _removed, ...rest } = current;
        return rest;
      }
      return { ...current, [key]: controls };
    });
  }, [renderer]);

  const updateStrokeOverride = useCallback((sourceStrokeId: string, patch: Partial<CaptureStrokeOverride>) => {
    setStrokeOverrides((current) => ({
      ...current,
      [sourceStrokeId]: { ...(current[sourceStrokeId] ?? {}), ...patch },
    }));
  }, []);

  const applyColorChoice = (css: string, presetId?: CaptureColorId) => {
    if (mode === "edit" && selectedControl) {
      updateManualEdit(selectedControl.strokeId, selectedControl.sourceSampleId, { color: css });
      return;
    }
    if (mode === "edit" && selectedStrokeId) {
      updateStrokeOverride(selectedStrokeId, { color: css });
      return;
    }
    if (presetId) {
      setColor(presetId);
      setCustomColor(null);
    } else {
      setCustomColor(css);
    }
  };

  const clearCenterlineRadiusEdits = (strokeId: string) => {
    const key = captureEditKey(strokeId, "centerline-profile");
    setManualEdits((current) => {
      const existing = current[key];
      if (!existing) return current;
      const cleaned = existing
        .map(({ leftRadius: _l, rightRadius: _r, ...rest }) => rest)
        .filter((entry) => entry.center !== undefined || entry.color !== undefined);
      return { ...current, [key]: cleaned };
    });
  };

  const applyPatternChoice = (nextPattern: WidthPatternId) => {
    const [nextLeft, nextRight] = resolveWidthPatternSides(nextPattern);
    if (mode === "edit" && selectedStrokeId && renderer === "centerline-profile") {
      updateStrokeOverride(selectedStrokeId, {
        widthPattern: nextPattern,
        leftWidthPattern: nextLeft,
        rightWidthPattern: nextRight,
      });
      clearCenterlineRadiusEdits(selectedStrokeId);
      return;
    }
    setWidthPattern(nextPattern);
    setLeftWidthPattern(nextLeft);
    setRightWidthPattern(nextRight);
  };

  const applySidePatterns = (nextLeft: WidthPatternId, nextRight: WidthPatternId) => {
    if (mode === "edit" && selectedStrokeId && renderer === "centerline-profile") {
      updateStrokeOverride(selectedStrokeId, {
        widthPattern: nextLeft === nextRight ? nextLeft : "pressure",
        leftWidthPattern: nextLeft,
        rightWidthPattern: nextRight,
      });
      clearCenterlineRadiusEdits(selectedStrokeId);
      return;
    }
    setWidthPattern(nextLeft === nextRight ? nextLeft : "pressure");
    setLeftWidthPattern(nextLeft);
    setRightWidthPattern(nextRight);
  };

  const applyWidthSlider = (value: number) => {
    if (mode === "edit" && selectedStrokeId) {
      updateStrokeOverride(selectedStrokeId, { nominalWidth: value });
      return;
    }
    setNominalWidth(value);
  };

  const applyVariationSlider = (value: number) => {
    if (mode === "edit" && selectedStrokeId) {
      updateStrokeOverride(selectedStrokeId, { widthVariation: value });
      return;
    }
    setWidthVariation(value);
  };

  const logicalPoint = (event: PointerEvent): Point | null => {
    const surface = surfaceRef.current;
    if (!surface) return null;
    const ctm = typeof surface.getScreenCTM === "function" ? surface.getScreenCTM() : null;
    if (ctm && ctm.a !== 0 && ctm.d !== 0) {
      const inverse = ctm.inverse();
      return {
        x: inverse.a * event.clientX + inverse.c * event.clientY + inverse.e,
        y: inverse.b * event.clientX + inverse.d * event.clientY + inverse.f,
      };
    }
    const bounds = surface.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return null;
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * viewWidth,
      y: ((event.clientY - bounds.top) / bounds.height) * viewHeight,
    };
  };

  const beginControlEdit = (event: ReactPointerEvent<SVGElement>, sourceStrokeId: string, sourceSampleId: string, handle: Exclude<EditHandle, "stroke">) => {
    if (mode !== "edit") return;
    event.stopPropagation();
    setSelectedStrokeId(sourceStrokeId);
    setSelectedControl({ strokeId: sourceStrokeId, sourceSampleId });
    workspaceRef.current?.focus({ preventScroll: true });
    activeEditRef.current = { pointerId: event.pointerId, sourceStrokeId, sourceSampleId, handle };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* synthetic test events may not support pointer capture */
    }
  };

  const beginStrokeDrag = (event: ReactPointerEvent<SVGElement>, sourceStrokeId: string) => {
    if (mode !== "edit") return;
    event.stopPropagation();
    const startPointer = logicalPoint(event.nativeEvent);
    if (!startPointer) return;
    setSelectedStrokeId(sourceStrokeId);
    setSelectedControl(null);
    workspaceRef.current?.focus({ preventScroll: true });
    const startOffset = strokeOverrides[sourceStrokeId]?.offset ?? { x: 0, y: 0 };
    activeEditRef.current = {
      pointerId: event.pointerId,
      sourceStrokeId,
      handle: "stroke",
      startPointer,
      startOffset,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const dragControl = (event: PointerEvent) => {
    const active = activeEditRef.current;
    if (!active || active.pointerId !== event.pointerId) return false;
    const point = logicalPoint(event);
    if (!point) return true;
    if (active.handle === "stroke") {
      if (active.startPointer && active.startOffset) {
        updateStrokeOverride(active.sourceStrokeId, {
          offset: {
            x: active.startOffset.x + (point.x - active.startPointer.x),
            y: active.startOffset.y + (point.y - active.startPointer.y),
          },
        });
      }
      return true;
    }
    const stroke = rendered?.strokes.find(({ sourceStrokeId }) => sourceStrokeId === active.sourceStrokeId);
    const control = stroke?.controls.find(({ sourceSampleId }) => sourceSampleId === active.sourceSampleId);
    if (!control || !active.sourceSampleId) return true;
    const currentOffset = strokeOverrides[active.sourceStrokeId]?.offset ?? { x: 0, y: 0 };
    if (active.handle === "center") {
      updateManualEdit(active.sourceStrokeId, active.sourceSampleId, {
        center: { x: point.x - currentOffset.x, y: point.y - currentOffset.y },
      });
    } else {
      const dx = point.x - control.center.x;
      const dy = point.y - control.center.y;
      const sign = active.handle === "left-radius" ? 1 : -1;
      const projected = dx * (control.normal.x * sign) + dy * (control.normal.y * sign);
      const radius = Math.max(0.5, projected);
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

  const adjustSelectedRadius = useCallback((delta: number) => {
    if (selectedControl && selectedRenderedControl) {
      const nextLeft = Math.max(0.5, selectedRenderedControl.leftRadius + delta);
      const nextRight = Math.max(0.5, selectedRenderedControl.rightRadius + delta);
      updateManualEdit(selectedControl.strokeId, selectedControl.sourceSampleId, { leftRadius: nextLeft, rightRadius: nextRight });
    } else if (selectedStrokeId && selectedRenderedStroke) {
      const nextWidth = Math.max(2, Math.min(96, selectedRenderedStroke.effectiveNominalWidth + delta * 2));
      updateStrokeOverride(selectedStrokeId, { nominalWidth: nextWidth });
    }
  }, [selectedControl, selectedRenderedControl, selectedRenderedStroke, selectedStrokeId, updateManualEdit, updateStrokeOverride]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && (event.key === "=" || event.key === "+")) {
      event.preventDefault();
      zoomBy(1.25);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "-") {
      event.preventDefault();
      zoomBy(0.8);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "0") {
      event.preventDefault();
      resetZoom();
      return;
    }
    if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey && !drawing) {
      event.preventDefault();
      fitToStrokes();
      return;
    }
    if (event.key.toLowerCase() === "d" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      setMode("draw");
      return;
    }
    if (event.key.toLowerCase() === "e" && !event.metaKey && !event.ctrlKey && !event.altKey && !drawing) {
      setMode("edit");
      if (!selectedStrokeId && recording?.strokes.length) {
        setSelectedStrokeId(recording.strokes.at(-1)!.id);
      }
      return;
    }
    if (event.key === "Escape") {
      if (selectedControl) setSelectedControl(null);
      else if (selectedStrokeId) setSelectedStrokeId(null);
      else if (mode === "edit") setMode("draw");
      return;
    }
    if (mode !== "edit") return;

    const arrowDeltas: Record<string, readonly [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const dir = arrowDeltas[event.key];
    if (dir && (selectedControl || selectedStrokeId)) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = dir[0] * step;
      const dy = dir[1] * step;
      if (selectedControl && selectedRenderedControl) {
        const currentOffset = strokeOverrides[selectedControl.strokeId]?.offset ?? { x: 0, y: 0 };
        updateManualEdit(selectedControl.strokeId, selectedControl.sourceSampleId, {
          center: {
            x: selectedRenderedControl.center.x - currentOffset.x + dx,
            y: selectedRenderedControl.center.y - currentOffset.y + dy,
          },
        });
      } else if (selectedStrokeId) {
        const prev = strokeOverrides[selectedStrokeId]?.offset ?? { x: 0, y: 0 };
        updateStrokeOverride(selectedStrokeId, { offset: { x: prev.x + dx, y: prev.y + dy } });
      }
      return;
    }

    if (event.key === "Tab" && selectedControl && selectedRenderedStroke && selectedRenderedStroke.controls.length > 1) {
      event.preventDefault();
      const count = selectedRenderedStroke.controls.length;
      const nextIndex = (selectedControlIndex + (event.shiftKey ? -1 : 1) + count) % count;
      setSelectedControl({
        strokeId: selectedControl.strokeId,
        sourceSampleId: selectedRenderedStroke.controls[nextIndex]!.sourceSampleId,
      });
      return;
    }

    if (event.key === "[" || event.key === "-") {
      event.preventDefault();
      adjustSelectedRadius(event.shiftKey ? -5 : -1);
      return;
    }
    if (event.key === "]" || event.key === "=" || event.key === "+") {
      event.preventDefault();
      adjustSelectedRadius(event.shiftKey ? 5 : 1);
      return;
    }

    if ((event.key === "Delete" || event.key === "Backspace") && selectedStrokeId) {
      event.preventDefault();
      if (event.altKey && selectedControl) {
        clearControlOverride(selectedControl.strokeId, selectedControl.sourceSampleId);
      } else {
        deleteStroke(selectedStrokeId);
      }
    }
  };

  const enterEditMode = () => {
    setMode("edit");
    if (!selectedStrokeId && recording?.strokes.length) {
      setSelectedStrokeId(recording.strokes.at(-1)!.id);
    }
  };

  const editingTargetLabel = mode === "edit" && selectedRenderedControl
    ? `Point ${selectedControlIndex + 1}`
    : mode === "edit" && selectedRenderedStroke
      ? "Stroke"
      : null;

  return (
    <section
      ref={workspaceRef}
      className="drawing-workspace"
      id="draw"
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <Toolbar className="drawing-toolbar" aria-label="Drawing tools">
        <ToolbarGroup className="toolbar-group mode-tools segmented" aria-label="Interaction mode">
          <UiTooltip label="Draw new strokes" shortcut="D">
            <ToolbarButton type="button" aria-pressed={mode === "draw"} onClick={() => setMode("draw")}>Draw</ToolbarButton>
          </UiTooltip>
          <UiTooltip label="Select, move, color, and reshape strokes or points" shortcut="E">
            <ToolbarButton type="button" aria-pressed={mode === "edit"} onClick={enterEditMode} disabled={drawing}>Edit</ToolbarButton>
          </UiTooltip>
        </ToolbarGroup>

        <ToolbarGroup className="toolbar-group model-tools" aria-label="Line model">
          <div className="segmented">
            {CAPTURE_RENDERERS.map((option) => (
              <UiTooltip key={option.id} label={option.description}>
                <ToolbarButton type="button" aria-pressed={renderer === option.id} onClick={() => setRenderer(option.id)}>
                  {option.label}
                </ToolbarButton>
              </UiTooltip>
            ))}
          </div>
        </ToolbarGroup>

        {renderer === "centerline-profile" ? (
          <div className="toolbar-group pattern-tools">
            <WidthProfilePicker
              leftPattern={activeLeftPattern}
              rightPattern={activeRightPattern}
              tooltipLabel={editingTargetLabel ? "Change selected stroke thickness profile (both or per side)" : "Width profile for next stroke (both or per side)"}
              useToolbarButton
              onSelectPreset={applyPatternChoice}
              onSelectSides={applySidePatterns}
            />
          </div>
        ) : null}

        <div className="toolbar-group color-tools">
          <div className="color-picker" role="radiogroup" aria-label={editingTargetLabel ? `Color for ${editingTargetLabel.toLowerCase()}` : "Next stroke color"}>
            {CAPTURE_COLORS.map((option) => {
              const checked = activeColorCss.toLowerCase() === option.css.toLowerCase();
              return (
                <UiTooltip key={option.id} label={editingTargetLabel ? `${option.label} (${editingTargetLabel.toLowerCase()})` : option.label}>
                  <ToolbarButton
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-label={option.label}
                    onClick={() => applyColorChoice(option.css, option.id)}
                  >
                    <i style={{ background: option.css }} />
                  </ToolbarButton>
                </UiTooltip>
              );
            })}
            <UiTooltip label={editingTargetLabel ? `Custom color (${editingTargetLabel.toLowerCase()})` : "Custom color"}>
              <label className="custom-color-swatch" aria-label="Custom color">
                <input
                  type="color"
                  value={/^#[0-9a-f]{6}$/iu.test(activeColorCss) ? activeColorCss : "#26352f"}
                  onChange={(event) => applyColorChoice(event.target.value)}
                />
                <i style={{ background: activeColorCss }} />
              </label>
            </UiTooltip>
          </div>
        </div>

        <label className="toolbar-group width-tools">
          <span>Width</span>
          <input type="range" min="4" max="64" value={activeWidthValue} onChange={(event) => applyWidthSlider(Number(event.target.value))} />
          <b>{activeWidthValue}</b>
        </label>
        <label className="toolbar-group variation-tools">
          <span>Variation</span>
          <input type="range" min="0" max="100" step="5" value={Math.round(activeVariationValue * 100)} onChange={(event) => applyVariationSlider(Number(event.target.value) / 100)} />
          <b>{Math.round(activeVariationValue * 100)}%</b>
        </label>

        <ToolbarSeparator className="toolbar-separator" />

        <ToolbarGroup className="toolbar-actions" aria-label="Canvas actions">
          <UiTooltip label="Undo last stroke" shortcut="Mod+Z">
            <ToolbarButton type="button" onClick={undo} disabled={drawing || !recording?.strokes.length}>Undo</ToolbarButton>
          </UiTooltip>
          <UiTooltip label="Clear canvas">
            <ToolbarButton type="button" onClick={clear} disabled={!drawing && !recording}>Clear</ToolbarButton>
          </UiTooltip>
          <UiTooltip label="Curve fitting & sampling options">
            <ToolbarButton type="button" aria-pressed={controlsOpen} onClick={() => setControlsOpen((value) => !value)}>Curve controls</ToolbarButton>
          </UiTooltip>
          <UiTooltip label="Overlays & geometry diagnostics">
            <ToolbarButton type="button" aria-pressed={diagnosticsOpen} onClick={() => setDiagnosticsOpen((value) => !value)}>Diagnostics</ToolbarButton>
          </UiTooltip>
        </ToolbarGroup>
      </Toolbar>

      <div className="canvas-stage">
        <svg
          ref={surfaceRef}
          className={`drawing-surface is-${mode}${spacePressed ? " is-pan-ready" : ""}${panning ? " is-panning" : ""}`}
          viewBox={`${viewport.panX} ${viewport.panY} ${viewBoxWidth} ${viewBoxHeight}`}
          onPointerDown={(event) => {
            const native = event.nativeEvent;
            const wantsPan = native.button === 1 || spacePressed || (mode === "edit" && native.button === 0);
            if (wantsPan && (native.button === 1 || spacePressed || mode === "edit")) {
              if (native.button === 1) event.preventDefault();
              const current = viewportRef.current;
              panDragRef.current = {
                pointerId: native.pointerId,
                startClientX: native.clientX,
                startClientY: native.clientY,
                startPanX: current.panX,
                startPanY: current.panY,
                moved: false,
              };
              setPanning(true);
              try { event.currentTarget.setPointerCapture(native.pointerId); } catch { /* ignore */ }
              return;
            }
            if (mode === "draw" && native.button === 0) {
              beginStroke(native);
            }
          }}
          onPointerMove={(event) => {
            const panDrag = panDragRef.current;
            if (panDrag && panDrag.pointerId === event.nativeEvent.pointerId) {
              const surface = surfaceRef.current;
              const rect = surface?.getBoundingClientRect();
              if (rect && rect.width > 0 && rect.height > 0) {
                const dxClient = event.nativeEvent.clientX - panDrag.startClientX;
                const dyClient = event.nativeEvent.clientY - panDrag.startClientY;
                if (Math.hypot(dxClient, dyClient) > 3) panDrag.moved = true;
                const current = viewportRef.current;
                const dxLogical = (dxClient / rect.width) * (viewWidth / current.zoom);
                const dyLogical = (dyClient / rect.height) * (viewHeight / current.zoom);
                setViewport({
                  zoom: current.zoom,
                  panX: panDrag.startPanX - dxLogical,
                  panY: panDrag.startPanY - dyLogical,
                });
              }
              return;
            }
            if (!dragControl(event.nativeEvent) && sessionRef.current) updateLiveStroke(event.nativeEvent, "move");
          }}
          onPointerUp={(event) => {
            const panDrag = panDragRef.current;
            if (panDrag && panDrag.pointerId === event.nativeEvent.pointerId) {
              const wasClick = !panDrag.moved;
              panDragRef.current = null;
              setPanning(false);
              if (wasClick && mode === "edit") {
                setSelectedStrokeId(null);
                setSelectedControl(null);
              }
              return;
            }
            if (!finishControlEdit(event.nativeEvent)) finalizeActiveStroke(event.nativeEvent.pointerId, event.nativeEvent, "up");
          }}
          onPointerCancel={(event) => {
            if (panDragRef.current?.pointerId === event.nativeEvent.pointerId) {
              panDragRef.current = null;
              setPanning(false);
              return;
            }
            if (!finishControlEdit(event.nativeEvent)) finalizeActiveStroke(event.nativeEvent.pointerId, event.nativeEvent, "cancel");
          }}
          onLostPointerCapture={(event) => {
            if (panDragRef.current?.pointerId === event.nativeEvent.pointerId) {
              panDragRef.current = null;
              setPanning(false);
              return;
            }
            if (!finishControlEdit(event.nativeEvent)) {
              finalizeActiveStroke(event.nativeEvent.pointerId);
            }
          }}
          aria-label="Variable-width drawing canvas"
        >
          <defs><pattern id="canvas-grid" width="25" height="25" patternUnits="userSpaceOnUse"><path d="M25 0H0V25" fill="none" stroke="#dfe5e2" strokeWidth={0.7 * invZoom} /></pattern></defs>
          <rect x={viewport.panX} y={viewport.panY} width={viewBoxWidth} height={viewBoxHeight} fill="url(#canvas-grid)" />
          {isZoomedOrPanned ? (
            <rect
              x={0}
              y={0}
              width={viewWidth}
              height={viewHeight}
              fill="none"
              stroke="#b7c5be"
              strokeWidth={1 * invZoom}
              strokeDasharray={`${5 * invZoom} ${4 * invZoom}`}
              pointerEvents="none"
            />
          ) : null}

          {overlays.fill ? rendered?.strokes.map((stroke, strokeIndex) => {
            const isSelected = mode === "edit" && selectedStrokeId === stroke.sourceStrokeId;
            const fillOpacity = guidesVisible ? (isSelected ? 0.38 : CAPTURE_GUIDE_PRESENTATION.fillOpacityWithGuides) : 1;
            const safeStrokeKey = `st_${strokeIndex}_${stroke.sourceStrokeId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
            const clipId = `${safeStrokeKey}_clip`;
            return (
              <g key={`fill-${stroke.sourceStrokeId}`}>
                {stroke.colorSpans.length > 0 ? (
                  <>
                    <defs>
                      <clipPath id={clipId}>
                        {stroke.paths.map((d, index) => (
                          <path key={index} d={d} clipRule="nonzero" />
                        ))}
                      </clipPath>
                      {stroke.colorSpans.map((span, index) => {
                        if (span.startColor === span.endColor) return null;
                        return (
                          <linearGradient
                            key={index}
                            id={`${safeStrokeKey}_g_${index}`}
                            gradientUnits="userSpaceOnUse"
                            x1={span.x1}
                            y1={span.y1}
                            x2={span.x2}
                            y2={span.y2}
                          >
                            <stop offset="0%" stopColor={span.startColor} />
                            <stop offset="100%" stopColor={span.endColor} />
                          </linearGradient>
                        );
                      })}
                    </defs>
                    <g opacity={fillOpacity} clipPath={`url(#${clipId})`} pointerEvents="none">
                      {stroke.colorSpans.map((span, index) => {
                        const paint = span.startColor === span.endColor ? span.fill : `url(#${safeStrokeKey}_g_${index})`;
                        return <path key={index} d={span.d} fill={paint} stroke={paint} strokeWidth="0.9" />;
                      })}
                    </g>
                  </>
                ) : null}
                {stroke.paths.map((d, index) => (
                  <path
                    key={index}
                    d={d}
                    fill={stroke.colorSpans.length > 0 ? "transparent" : stroke.fill}
                    stroke={isSelected ? "#2563eb" : "none"}
                    strokeWidth={isSelected ? 1.25 * invZoom : 0}
                    strokeOpacity={isSelected ? 0.55 : 0}
                    fillRule="nonzero"
                    opacity={stroke.colorSpans.length > 0 ? 1 : fillOpacity}
                    className={mode === "edit" ? "selectable-stroke" : undefined}
                    onPointerDown={mode === "edit" && !spacePressed ? (event) => {
                      if (event.nativeEvent.button !== 0) return;
                      beginStrokeDrag(event, stroke.sourceStrokeId);
                    } : undefined}
                  />
                ))}
              </g>
            );
          }) : null}

          {rendered?.strokes.map((stroke) => {
            const isSelectedStroke = selectedStrokeId === stroke.sourceStrokeId;
            const selectedSampleId = selectedControl?.strokeId === stroke.sourceStrokeId ? selectedControl.sourceSampleId : null;
            return (
              <g key={stroke.sourceStrokeId}>
                {overlays.centerline || mode === "edit" ? <path d={stroke.centerlinePath} fill="none" stroke={isSelectedStroke ? "#2563eb" : CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={(isSelectedStroke ? 1.35 : CAPTURE_GUIDE_PRESENTATION.centerlineStrokeWidth) * invZoom} opacity={isSelectedStroke ? 0.8 : CAPTURE_GUIDE_PRESENTATION.centerlineOpacity} /> : null}
                {overlays.normals ? stroke.normals.map((normal, index) => <line key={`normal-${index}`} x1={normal.start.x} y1={normal.start.y} x2={normal.end.x} y2={normal.end.y} stroke="#9b4eaa" strokeWidth={1 * invZoom} opacity=".7" />) : null}
                {overlays.raw ? stroke.rawPoints.map((point, index) => <circle key={`raw-${index}`} cx={point.x} cy={point.y} r={(CAPTURE_GUIDE_PRESENTATION.rawPointDiameter / 2) * invZoom} fill="none" stroke={CAPTURE_GUIDE_PRESENTATION.guideColor} strokeWidth={CAPTURE_GUIDE_PRESENTATION.rawPointStrokeWidth * invZoom} opacity={CAPTURE_GUIDE_PRESENTATION.rawPointOpacity} />) : null}
                {overlays.reduced || mode === "edit" ? <ModelControls renderer={renderer} stroke={stroke} interactive={mode === "edit" && !spacePressed} isSelectedStroke={isSelectedStroke} selectedSampleId={selectedSampleId} zoom={viewport.zoom} onBegin={(event, sourceSampleId, handle) => beginControlEdit(event, stroke.sourceStrokeId, sourceSampleId, handle)} /> : null}
                {overlays.diagnostics ? stroke.diagnostics.flatMap((diagnostic, diagnosticIndex) => diagnostic.points.map((point, pointIndex) => {
                  const markerColor = diagnostic.severity === "info" ? "#2563eb" : "#d33442";
                  const r = 6.5 * invZoom;
                  const cross = 3.5 * invZoom;
                  return <g key={`diagnostic-${diagnosticIndex}-${pointIndex}`}><circle cx={point.x} cy={point.y} r={r} fill="#fff" stroke={markerColor} strokeWidth={1.75 * invZoom} /><path d={`M${point.x - cross} ${point.y - cross}L${point.x + cross} ${point.y + cross}M${point.x + cross} ${point.y - cross}L${point.x - cross} ${point.y + cross}`} stroke={markerColor} strokeWidth={1.4 * invZoom} /></g>;
                })) : null}
              </g>
            );
          })}

          {!displayRecording ? <text x={viewWidth / 2} y={viewHeight / 2} textAnchor="middle">{mode === "draw" ? "Draw anywhere — the variable-width stroke appears live" : "Draw a stroke first, then switch to Edit"}</text> : null}
        </svg>

        {mode === "edit" && selectedRenderedStroke ? (
          <div className="selection-bar" role="region" aria-label="Selection controls">
            <span className="selection-badge">
              {selectedRenderedControl
                ? `${renderer === "dbsc" ? "Disk" : "Point"} ${selectedControlIndex + 1} / ${selectedRenderedStroke.controls.length}`
                : `Stroke · ${selectedRenderedStroke.controls.length} controls`}
            </span>
            <span className="handle-legend" aria-hidden="true">
              <i className="legend-center" />{renderer === "dbsc" ? "Disk" : "Node"}
              <i className="legend-width" />Width
            </span>
            {selectedRenderedControl ? (
              <>
                <span className="selection-readout">
                  {renderer === "xbsc" || (renderer === "centerline-profile" && Math.abs(selectedRenderedControl.leftRadius - selectedRenderedControl.rightRadius) > 0.05)
                    ? `L ${selectedRenderedControl.leftRadius.toFixed(1)} · R ${selectedRenderedControl.rightRadius.toFixed(1)}`
                    : `r ${((selectedRenderedControl.leftRadius + selectedRenderedControl.rightRadius) / 2).toFixed(1)}`}
                </span>
                <UiTooltip label="Decrease radius" shortcut="[">
                  <button type="button" onClick={() => adjustSelectedRadius(-1)}>−</button>
                </UiTooltip>
                <UiTooltip label="Increase radius" shortcut="]">
                  <button type="button" onClick={() => adjustSelectedRadius(1)}>+</button>
                </UiTooltip>
                <UiTooltip label="Reset this point's manual edits">
                  <button type="button" onClick={() => clearControlOverride(selectedRenderedStroke.sourceStrokeId, selectedRenderedControl.sourceSampleId)}>Reset point</button>
                </UiTooltip>
              </>
            ) : (
              <span className="selection-hint">Drag stroke to move · Click any node to edit or recolor</span>
            )}
            <span className="selection-keys">↑↓←→ nudge</span>
            <UiTooltip label="Delete selected stroke" shortcut="Backspace">
              <button type="button" className="danger" onClick={() => deleteStroke(selectedRenderedStroke.sourceStrokeId)}>Delete</button>
            </UiTooltip>
          </div>
        ) : null}

        <div className="canvas-status" aria-live="polite">
          <span className={drawing ? "live" : ""}>{drawing ? "Drawing" : `${mode === "edit" ? "Edit" : "Draw"} · ${recording?.strokes.length ?? 0} ${recording?.strokes.length === 1 ? "stroke" : "strokes"}`}</span>
          <span>{renderer === "centerline-profile" ? "Centerline" : renderer.toUpperCase()}</span>
          {warningDiagnosticCount > 0
            ? <span className="warning">{warningDiagnosticCount} {warningDiagnosticCount === 1 ? "warning" : "warnings"}</span>
            : diagnosticCount > 0
              ? <span className="info">{diagnosticCount} {diagnosticCount === 1 ? "crossing" : "crossings"}</span>
              : null}
        </div>

        <div className="zoom-controls" role="group" aria-label="Canvas zoom">
          <UiTooltip label="Zoom out" shortcut="Mod+-">
            <button type="button" onClick={() => zoomBy(0.8)} aria-label="Zoom out">−</button>
          </UiTooltip>
          <UiTooltip label="Reset zoom to 100%" shortcut="Mod+0">
            <button type="button" className="zoom-readout" onClick={resetZoom} aria-label="Reset zoom to 100%">
              {Math.round(viewport.zoom * 100)}%
            </button>
          </UiTooltip>
          <UiTooltip label="Zoom in" shortcut="Mod++">
            <button type="button" onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
          </UiTooltip>
          <UiTooltip label="Fit strokes to view" shortcut="F">
            <button type="button" onClick={fitToStrokes} disabled={!rendered?.strokes.length}>Fit</button>
          </UiTooltip>
          {isZoomedOrPanned ? (
            <UiTooltip label="Reset zoom and pan">
              <button type="button" onClick={resetZoom}>Reset</button>
            </UiTooltip>
          ) : null}
        </div>

        {controlsOpen ? <aside className="side-panel curve-panel" aria-label="Curve controls">
          <header><strong>Curve conversion</strong><div className="panel-header-actions"><button type="button" className="panel-reset" onClick={resetCurve}>Reset</button><button type="button" onClick={() => setControlsOpen(false)} aria-label="Close curve controls">×</button></div></header>
          <ControlSlider label="Path smoothing" help={CONTROL_HELP.streamline} value={curve.streamline} min={0} max={1} step={0.05} onChange={(value) => updateCurve("streamline", value)} />
          <ControlSlider label="Path tolerance" help={CONTROL_HELP.reductionTolerance} value={curve.reductionTolerance} min={0} max={8} step={0.25} suffix=" px" onChange={(value) => updateCurve("reductionTolerance", value)} />
          <ControlSlider label="Width detail" help={CONTROL_HELP.pressureWeight} value={curve.pressureWeight} min={0} max={3} step={0.1} onChange={(value) => updateCurve("pressureWeight", value)} />
          <ControlSlider label="Min control spacing" help={CONTROL_HELP.minControlSpacing} value={curve.minControlSpacing} min={0} max={40} step={2} suffix=" px" onChange={(value) => updateCurve("minControlSpacing", value)} />
          <ControlSlider label="Velocity window" help={CONTROL_HELP.velocitySmoothingWindow} value={curve.velocitySmoothingWindow} min={1} max={9} step={1} onChange={(value) => updateCurve("velocitySmoothingWindow", value)} />
          <ControlSlider label="Pressure response" help={CONTROL_HELP.pressureResponse} value={curve.pressureResponse} min={0.05} max={1} step={0.025} onChange={(value) => updateCurve("pressureResponse", value)} />
          <ControlSlider label="Reference speed" help={CONTROL_HELP.referenceSpeed} value={curve.referenceSpeed} min={400} max={4000} step={100} suffix=" px/s" onChange={(value) => updateCurve("referenceSpeed", value)} />
          {renderer === "centerline-profile" ? <ControlSlider label="Curve tension" help={CONTROL_HELP.curveTension} value={curve.curveTension} min={0} max={1} step={0.05} onChange={(value) => updateCurve("curveTension", value)} /> : (
            <div className="panel-control">
              <span>Spline degree <HelpTooltip label="Spline degree" content={CONTROL_HELP.degree} /></span>
              <div className="degree-buttons">{([2, 3, 4] as const).map((degree) => <button type="button" key={degree} aria-pressed={curve.degree === degree} onClick={() => updateCurve("degree", degree)}>{degree}</button>)}</div>
            </div>
          )}
          <ControlSlider label="Render tolerance" help={CONTROL_HELP.renderTolerance} value={curve.renderTolerance} min={0.1} max={2} step={0.05} suffix=" px" onChange={(value) => updateCurve("renderTolerance", value)} />
          <ControlSlider label="Gradient step" help={CONTROL_HELP.gradientStep} value={curve.gradientStep} min={2} max={32} step={2} suffix=" px" onChange={(value) => updateCurve("gradientStep", value)} />
          {renderer !== "centerline-profile" ? <>
            <ControlSlider label="Base samples" help={CONTROL_HELP.baseSamples} value={curve.baseSamples} min={4} max={64} step={1} onChange={(value) => updateCurve("baseSamples", value)} />
            <ControlSlider label="Maximum samples" help={CONTROL_HELP.maximumSamples} value={curve.maximumSamples} min={128} max={4096} step={128} onChange={(value) => updateCurve("maximumSamples", value)} />
          </> : null}
        </aside> : null}

        {diagnosticsOpen ? <aside className={`side-panel diagnostics-panel ${controlsOpen ? "is-second" : ""}`} aria-label="Diagnostic overlays">
          <header><strong>Diagnostics</strong><button type="button" onClick={() => setDiagnosticsOpen(false)} aria-label="Close diagnostics">×</button></header>
          {([['fill', 'Rendered fill'], ['raw', 'Raw input points'], ['reduced', 'Reduced controls'], ['centerline', 'Centerline'], ['normals', 'Normals'], ['diagnostics', 'Cusps & diagnostics']] as const).map(([key, label]) => <label key={key}><input type="checkbox" checked={overlays[key]} onChange={() => toggleOverlay(key)} /><span>{label}</span></label>)}
          <div className="diagnostic-summary"><b>{diagnosticCount}</b><span>diagnostics</span></div>
          <div className="diagnostic-list" aria-live="polite">
            {diagnosticGroups.length === 0 ? <p>None</p> : diagnosticGroups.map((diagnostic) => <article key={diagnostic.code} className={`severity-${diagnostic.severity}`}><div><code>{diagnostic.code}</code><b>{diagnostic.count}</b></div><p>{diagnostic.message}</p></article>)}
          </div>
        </aside> : null}
      </div>
      {error ? <div className="error" role="alert">{error}</div> : null}
    </section>
  );
}

function ControlSlider({ label, help, value, min, max, step, suffix = "", onChange }: { readonly label: string; readonly help: string; readonly value: number; readonly min: number; readonly max: number; readonly step: number; readonly suffix?: string; readonly onChange: (value: number) => void }) {
  return (
    <label className="panel-control">
      <span>{label} <HelpTooltip label={label} content={help} /><b>{value}{suffix}</b></span>
      <input type="range" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}
