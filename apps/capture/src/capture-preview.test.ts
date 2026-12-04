import { describe, expect, test } from "vitest";

import { RECORDING_SCHEMA_ID, RECORDING_SCHEMA_VERSION, type StrokeRecording } from "stroke-tools/data";

import {
  CAPTURE_COLORS,
  captureEditKey,
  createCaptureStrokeCache,
  renderCaptureRecording,
  resolveCapturePressure,
  widthFromPressure,
  widthPatternFactor,
  type CaptureRendererKind,
} from "./capture-preview";

function recording(pointerType: "mouse" | "pen"): StrokeRecording {
  const pressure = pointerType === "pen" ? [0, 0.3, 0.8, 0] : [undefined, undefined, undefined, undefined];
  return {
    schema: RECORDING_SCHEMA_ID,
    schemaVersion: RECORDING_SCHEMA_VERSION,
    kind: "stroke-recording",
    id: `${pointerType}-preview-recording`,
    application: { id: "stroke-tools-capture", version: "0.1.0" },
    timing: { clock: "event-time-stamp", unit: "milliseconds", origin: "recording-start" },
    surface: { logicalWidth: 640, logicalHeight: 320, clientToLogical: [1, 0, 0, 1, 0, 0] },
    environment: { pointerEvents: true, coalescedEvents: false, predictedEvents: false, pointerRawUpdate: false },
    preview: { rendererId: "capture.centerline-profile", rendererVersion: "0.1.0", quality: "interactive", options: {} },
    provenance: { origin: "local-playground" },
    strokes: [{
      id: `${pointerType}-stroke`, pointerId: 1, endReason: "up",
      captureToolState: { toolId: "pointer", presetId: "centerline-profile:pressure", colorSelection: { kind: "default" }, nominalWidth: 28, opacity: 1, blendMode: "source-over", nib: { kind: "round" }, settings: {} },
      samples: [
        { sequence: 0, time: 0, phase: "down", source: "dispatched", clientX: 80, clientY: 170, ...(pressure[0] === undefined ? {} : { pressure: pressure[0] }), buttons: 1, pointerType, isPrimary: true },
        { sequence: 1, time: 16, phase: "move", source: "dispatched", clientX: 220, clientY: 130, ...(pressure[1] === undefined ? {} : { pressure: pressure[1] }), buttons: 1, pointerType, isPrimary: true },
        { sequence: 2, time: 40, phase: "move", source: "dispatched", clientX: 390, clientY: 185, ...(pressure[2] === undefined ? {} : { pressure: pressure[2] }), buttons: 1, pointerType, isPrimary: true },
        { sequence: 3, time: 72, phase: "up", source: "dispatched", clientX: 550, clientY: 145, ...(pressure[3] === undefined ? {} : { pressure: pressure[3] }), buttons: 0, pointerType, isPrimary: true },
      ],
    }],
  };
}

function straightPatternRecording(pattern: "thin-thick" | "thin-thick-thin"): StrokeRecording {
  const source = recording("pen");
  return {
    ...source,
    id: `${pattern}-recording`,
    strokes: [{
      ...source.strokes[0]!,
      id: `${pattern}-stroke`,
      captureToolState: {
        ...source.strokes[0]!.captureToolState,
        nominalWidth: 40,
        settings: { widthPattern: pattern },
      },
      samples: Array.from({ length: 5 }, (_, index) => ({
        ...source.strokes[0]!.samples[Math.min(index, source.strokes[0]!.samples.length - 1)]!,
        sequence: index,
        time: index * 16,
        phase: index === 0 ? "down" as const : index === 4 ? "up" as const : "move" as const,
        clientX: 80 + index * 100,
        clientY: 160,
        pressure: index === 2 ? 1 : 0,
      })),
    }],
  };
}

describe("capture renderer previews", () => {
  test("mouse pressure is inferred from immutable velocity while pen pressure stays raw", () => {
    const mouse = recording("mouse");
    const before = JSON.stringify(mouse);
    const mousePressure = resolveCapturePressure(mouse);
    expect(mousePressure.strokes[0]!.samples.every(({ source }) => source === "velocity-inferred")).toBe(true);
    expect(mousePressure.provenance.processorId).toBe("pressure.hardware-or-velocity");
    expect(mousePressure.provenance.processorVersion).toBe("0.2.0");
    expect(mousePressure.provenance.options).toMatchObject({ recursivePressureResponse: 0.275, endpointTaper: "none" });
    expect(JSON.stringify(mouse)).toBe(before);

    const penPressure = resolveCapturePressure(recording("pen"));
    expect(penPressure.strokes[0]!.samples.map(({ source }) => source)).toEqual(["hardware", "hardware", "hardware", "hardware"]);
    expect(penPressure.strokes[0]!.samples.map(({ rawPressure }) => rawPressure)).toEqual([0, 0.3, 0.8, 0]);
  });

  test("all three real numerical renderers return deterministic visible contours", () => {
    const source = recording("mouse");
    const renderers: CaptureRendererKind[] = ["centerline-profile", "dbsc", "xbsc"];
    for (const renderer of renderers) {
      const options = { renderer, widthPattern: "thin-thick-thin" as const, nominalWidth: 30, color: "blue" as const };
      const first = renderCaptureRecording(source, options);
      const second = renderCaptureRecording(source, options);
      expect(first).toEqual(second);
      expect(first.strokes[0]!.paths[0]!.length).toBeGreaterThan(20);
      expect(first.strokes[0]!.fill).toBe("#26352f");
      expect(first.strokes[0]!.pressureSources).toContain("velocity-inferred");
    }
  });

  test("width patterns and capture colors retain explicit semantics", () => {
    expect(widthPatternFactor("thin-thick", 0)).toBeCloseTo(0, 12);
    expect(widthPatternFactor("thin-thick", 1)).toBeCloseTo(1, 12);
    expect(widthPatternFactor("thin-thick-thin", 0.5)).toBeCloseTo(1, 12);
    expect(widthPatternFactor("thick-thin", 1)).toBeCloseTo(0, 12);
    expect(widthFromPressure(40, 0.75, 0)).toBeCloseTo(10, 12);
    expect(widthFromPressure(40, 0.75, 0.5)).toBeCloseTo(40, 12);
    expect(widthFromPressure(40, 0.75, 1)).toBeCloseTo(70, 12);
    expect(CAPTURE_COLORS.find(({ id }) => id === "default")!.selection).toEqual({ kind: "default" });
    expect(CAPTURE_COLORS.find(({ id }) => id === "black")!.selection.kind).toBe("explicit");
  });

  test("explicit centerline patterns define the full width envelope instead of multiplying hardware pressure", () => {
    const source = straightPatternRecording("thin-thick");
    const before = JSON.stringify(source);
    const stroke = renderCaptureRecording(source, {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0 },
    }).strokes[0]!;

    expect(stroke.widthProfile[0]).toMatchObject({ u: 0, pressure: 0, width: 10 });
    expect(stroke.widthProfile.at(-1)).toMatchObject({ u: 1, pressure: 1, width: 70 });
    expect(JSON.stringify(source)).toBe(before);
  });

  test("pressure-aware simplification retains a width extremum on a geometrically straight stroke", () => {
    const stroke = renderCaptureRecording(straightPatternRecording("thin-thick-thin"), {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0, reductionTolerance: 8, pressureWeight: 1, maximumControlPoints: 4 },
    }).strokes[0]!;

    expect(stroke.reducedPoints).toContainEqual({ x: 280, y: 160 });
    expect(Math.max(...stroke.widthProfile.map(({ width }) => width))).toBeCloseTo(70, 10);
  });

  test("centerline curve conversion is smooth by default and can be reduced to exact line segments", () => {
    const source = recording("mouse");
    const options = { renderer: "centerline-profile" as const, widthPattern: "pressure" as const, nominalWidth: 30, color: "default" as const };
    const smooth = renderCaptureRecording(source, options).strokes[0]!;
    const polyline = renderCaptureRecording(source, { ...options, curve: { curveTension: 0 } }).strokes[0]!;

    expect(smooth.centerlinePath).toContain("C");
    expect(polyline.centerlinePath).not.toContain("C");
    expect(polyline.centerlinePath).toContain("L");
  });

  test("renderer-specific manual edits move derived controls without mutating captured samples", () => {
    const source = recording("pen");
    const before = JSON.stringify(source);
    const options = { renderer: "dbsc" as const, widthPattern: "pressure" as const, nominalWidth: 30, color: "default" as const };
    const automatic = renderCaptureRecording(source, options).strokes[0]!;
    const first = automatic.controls[0]!;
    const moved = { x: first.center.x + 12, y: first.center.y - 9 };
    const edited = renderCaptureRecording(source, {
      ...options,
      manualEdits: {
        [captureEditKey(source.strokes[0]!.id, "dbsc")]: [{ sourceSampleId: first.sourceSampleId, center: moved, leftRadius: 18, rightRadius: 18 }],
      },
    }).strokes[0]!;

    expect(edited.controls[0]).toMatchObject({ center: moved, leftRadius: 18, rightRadius: 18 });
    expect(edited.paths).not.toEqual(automatic.paths);
    expect(JSON.stringify(source)).toBe(before);
  });

  test("XBSC edit controls preserve independent left and right radii", () => {
    const source = recording("pen");
    const options = { renderer: "xbsc" as const, widthPattern: "pressure" as const, nominalWidth: 30, color: "default" as const };
    const first = renderCaptureRecording(source, options).strokes[0]!.controls[1]!;
    const edited = renderCaptureRecording(source, {
      ...options,
      manualEdits: {
        [captureEditKey(source.strokes[0]!.id, "xbsc")]: [{ sourceSampleId: first.sourceSampleId, leftRadius: 7, rightRadius: 19 }],
      },
    }).strokes[0]!.controls[1]!;

    expect(edited.leftRadius).toBe(7);
    expect(edited.rightRadius).toBe(19);
  });

  test("DBSC and XBSC expose true B-spline skeletons plus control polygons, and stroke cache reuses unchanged strokes", () => {
    const source = recording("pen");
    const cache = createCaptureStrokeCache();
    const dbsc = renderCaptureRecording(source, { renderer: "dbsc", widthPattern: "pressure", nominalWidth: 30, color: "default" }, cache);
    const stroke = dbsc.strokes[0]!;
    expect(stroke.controlPolygonPath.length).toBeGreaterThan(0);
    expect(stroke.centerlinePath).not.toBe(stroke.controlPolygonPath);
    expect(stroke.controls[0]!.normal).toBeDefined();

    // Repeating with the same stroke and cache reuses the exact cached CapturePreviewStroke object.
    const second = renderCaptureRecording(source, { renderer: "dbsc", widthPattern: "pressure", nominalWidth: 30, color: "default" }, cache);
    expect(second.strokes[0]).toBe(stroke);
  });

  test("derived stroke overrides support recoloring, moving, and changing centerline thickness stories without mutating raw data", () => {
    const source = straightPatternRecording("thin-thick");
    const strokeId = source.strokes[0]!.id;
    const before = JSON.stringify(source);
    const updated = renderCaptureRecording(source, {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0 },
      strokeOverrides: {
        [strokeId]: {
          color: "#b6462d",
          widthPattern: "thick-thin",
          nominalWidth: 50,
          offset: { x: 15, y: -10 },
        },
      },
    }).strokes[0]!;

    expect(updated.fill).toBe("#b6462d");
    expect(updated.effectivePattern).toBe("thick-thin");
    expect(updated.effectiveNominalWidth).toBe(50);
    expect(updated.widthProfile[0]!.width).toBeGreaterThan(updated.widthProfile.at(-1)!.width);
    expect(updated.controls[0]!.center.x).toBeCloseTo(95, 6);
    expect(updated.controls[0]!.center.y).toBeCloseTo(150, 6);
    expect(JSON.stringify(source)).toBe(before);
  });

  test("per-disk color overrides produce smooth interpolated color spans along DBSC and XBSC strokes", () => {
    const source = recording("pen");
    const strokeId = source.strokes[0]!.id;
    const base = renderCaptureRecording(source, { renderer: "dbsc", widthPattern: "pressure", nominalWidth: 30, color: "default" }).strokes[0]!;
    expect(base.colorSpans).toHaveLength(0);

    const midControl = base.controls[1]!;
    const colored = renderCaptureRecording(source, {
      renderer: "dbsc",
      widthPattern: "pressure",
      nominalWidth: 30,
      color: "default",
      manualEdits: {
        [captureEditKey(strokeId, "dbsc")]: [{ sourceSampleId: midControl.sourceSampleId, color: "#ff0000" }],
      },
    }).strokes[0]!;

    expect(colored.controls[1]!.color).toBe("#ff0000");
    expect(colored.colorSpans.length).toBeGreaterThan(5);
    expect(new Set(colored.colorSpans.map((s) => s.fill)).size).toBeGreaterThan(2);
    expect(colored.colorSpans.some((s) => s.startColor !== s.endColor)).toBe(true);

    // Tighter gradientStep produces finer color subdivision along color-varying spans.
    const fineGradients = renderCaptureRecording(source, {
      renderer: "dbsc",
      widthPattern: "pressure",
      nominalWidth: 30,
      color: "default",
      curve: { gradientStep: 2 },
      manualEdits: {
        [captureEditKey(strokeId, "dbsc")]: [{ sourceSampleId: midControl.sourceSampleId, color: "#ff0000" }],
      },
    }).strokes[0]!;
    const coarseGradients = renderCaptureRecording(source, {
      renderer: "dbsc",
      widthPattern: "pressure",
      nominalWidth: 30,
      color: "default",
      curve: { gradientStep: 32 },
      manualEdits: {
        [captureEditKey(strokeId, "dbsc")]: [{ sourceSampleId: midControl.sourceSampleId, color: "#ff0000" }],
      },
    }).strokes[0]!;
    expect(fineGradients.colorSpans.length).toBeGreaterThan(coarseGradients.colorSpans.length);
  });

  test("length-aware minControlSpacing thins overly dense control points while preserving endpoints", () => {
    const source = straightPatternRecording("thin-thick-thin");
    const dense = {
      ...source,
      strokes: [{
        ...source.strokes[0]!,
        samples: Array.from({ length: 21 }, (_, index) => ({
          ...source.strokes[0]!.samples[0]!,
          sequence: index,
          time: index * 8,
          phase: index === 0 ? "down" as const : index === 20 ? "up" as const : "move" as const,
          clientX: 40 + index * 20,
          clientY: 160 + Math.sin(index * 0.7) * 14,
          pressure: 0.2 + 0.6 * Math.sin((index / 20) * Math.PI),
        })),
      }],
    };
    const fine = renderCaptureRecording(dense, {
      renderer: "dbsc",
      widthPattern: "pressure",
      nominalWidth: 28,
      color: "default",
      curve: { streamline: 0, reductionTolerance: 0.5, minControlSpacing: 0 },
    }).strokes[0]!;
    const spaced = renderCaptureRecording(dense, {
      renderer: "dbsc",
      widthPattern: "pressure",
      nominalWidth: 28,
      color: "default",
      curve: { streamline: 0, reductionTolerance: 0.5, minControlSpacing: 60 },
    }).strokes[0]!;

    expect(spaced.controls.length).toBeLessThan(fine.controls.length);
    expect(spaced.controls[0]!.center).toEqual(fine.controls[0]!.center);
    expect(spaced.controls.at(-1)!.center).toEqual(fine.controls.at(-1)!.center);
  });

  test("zero-phase path smoothing preserves symmetry without directional lag", () => {
    const source = straightPatternRecording("thin-thick-thin");
    const symmetricArc = {
      ...source,
      strokes: [{
        ...source.strokes[0]!,
        samples: Array.from({ length: 11 }, (_, index) => {
          const t = index / 10;
          return {
            ...source.strokes[0]!.samples[0]!,
            sequence: index,
            time: index * 10,
            phase: index === 0 ? "down" as const : index === 10 ? "up" as const : "move" as const,
            clientX: 100 + t * 200,
            clientY: 200 - Math.sin(Math.PI * t) * 80,
            pressure: 0.5,
          };
        }),
      }],
    };
    const smoothed = renderCaptureRecording(symmetricArc, {
      renderer: "centerline-profile",
      widthPattern: "uniform",
      nominalWidth: 20,
      color: "default",
      curve: { streamline: 0.5, reductionTolerance: 0, minControlSpacing: 0 },
    }).strokes[0]!;
    // Peak should stay centered at x = 200 (zero phase lag) rather than drifting right.
    const mid = smoothed.controls[5]!;
    expect(mid.center.x).toBeCloseTo(200, 6);
    expect(smoothed.controls[0]!.center).toEqual({ x: 100, y: 200 });
    expect(smoothed.controls.at(-1)!.center).toEqual({ x: 300, y: 200 });
  });

  test("Illustrator width presets and independent left/right centerline profiles produce asymmetric geometry", () => {
    // Double swell has two peaks around u=0.24 and u=0.76 with a pinched waist at u=0.5.
    expect(widthPatternFactor("double-swell", 0.24)).toBeCloseTo(1, 3);
    expect(widthPatternFactor("double-swell", 0.5)).toBeLessThan(0.5);
    expect(widthPatternFactor("double-swell", 0.76)).toBeCloseTo(1, 3);
    // Capsule rises rapidly near the ends and stays full across the middle.
    expect(widthPatternFactor("rounded-capsule", 0.15)).toBeGreaterThan(widthPatternFactor("thin-thick-thin", 0.15));
    // Hourglass is thick at both ends and pinched at center.
    expect(widthPatternFactor("hourglass", 0)).toBeCloseTo(1, 6);
    expect(widthPatternFactor("hourglass", 0.5)).toBeLessThan(0.3);
    expect(widthPatternFactor("hourglass", 1)).toBeCloseTo(1, 6);
    // Skewed swell peaks early (~0.25) and tapers gradually.
    expect(widthPatternFactor("skewed-swell", 0.25)).toBeGreaterThan(widthPatternFactor("skewed-swell", 0.75));

    const source = straightPatternRecording("thin-thick-thin");
    const strokeId = source.strokes[0]!.id;
    const before = JSON.stringify(source);

    // Profile 5 (asymmetric-swell): left side arches, right side sits flush at 0.
    const halfLens = renderCaptureRecording(source, {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      widthPatternOverride: "asymmetric-swell",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0, minControlSpacing: 0 },
    }).strokes[0]!;
    expect(halfLens.effectiveLeftPattern).toBe("thin-thick-thin");
    expect(halfLens.effectiveRightPattern).toBe("flat");
    expect(halfLens.controls.every((c) => c.rightRadius === 0)).toBe(true);
    expect(Math.max(...halfLens.controls.map((c) => c.leftRadius))).toBeGreaterThan(15);

    // Split L/R via strokeOverride: left = thick-thin, right = thin-thick.
    const split = renderCaptureRecording(source, {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0, minControlSpacing: 0 },
      strokeOverrides: {
        [strokeId]: {
          leftWidthPattern: "thick-thin",
          rightWidthPattern: "thin-thick",
        },
      },
    }).strokes[0]!;
    expect(split.effectiveLeftPattern).toBe("thick-thin");
    expect(split.effectiveRightPattern).toBe("thin-thick");
    expect(split.controls[0]!.leftRadius).toBeGreaterThan(split.controls[0]!.rightRadius);
    expect(split.controls.at(-1)!.rightRadius).toBeGreaterThan(split.controls.at(-1)!.leftRadius);

    // Even a short straight stroke with Capsule / Teardrop renders a richly curved contour (not a 5-sided polygon).
    const capsule = renderCaptureRecording(source, {
      renderer: "centerline-profile",
      widthPattern: "pressure",
      widthPatternOverride: "rounded-capsule",
      nominalWidth: 40,
      color: "default",
      curve: { streamline: 0, minControlSpacing: 0 },
    }).strokes[0]!;
    const capsuleSegments = capsule.paths[0]!.split("L").length;
    expect(capsuleSegments).toBeGreaterThan(40);
    expect(JSON.stringify(source)).toBe(before);
  });
});
