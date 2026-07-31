import { describe, expect, test } from "vitest";

import { RECORDING_SCHEMA_ID, RECORDING_SCHEMA_VERSION, type StrokeRecording } from "stroke-tools/data";

import {
  CAPTURE_COLORS,
  captureEditKey,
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
});
