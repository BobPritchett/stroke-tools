import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, test } from "vitest";

import {
  LAB_CASE_SCHEMA_ID,
  LAB_CASE_SCHEMA_VERSION,
  RECORDING_SCHEMA_ID,
  RECORDING_SCHEMA_VERSION,
  type LabCase,
  type StrokeRecording,
} from "stroke-tools/data";

import { CaptureWorkspace } from "./CaptureWorkspace";
import { LAB_CAPTURE_RENDERERS, renderLabCapture, resolveLabCapturePressure, type LabCaptureRenderer } from "./capture-rendering";
import { LabReviewToolbar, collectLabReviewDiagnostics, initialLabReviewMode } from "./LabCaptureReview";

function mouseRecording(): StrokeRecording {
  return {
    schema: RECORDING_SCHEMA_ID,
    schemaVersion: RECORDING_SCHEMA_VERSION,
    kind: "stroke-recording",
    id: "lab-mouse-preview",
    application: { id: "stroke-tools-lab", version: "0.1.0" },
    timing: { clock: "event-time-stamp", unit: "milliseconds", origin: "recording-start" },
    surface: { logicalWidth: 640, logicalHeight: 360, clientToLogical: [1, 0, 0, 1, 0, 0] },
    environment: { pointerEvents: true, coalescedEvents: false, predictedEvents: false, pointerRawUpdate: false },
    preview: { rendererId: "lab.capture.centerline-profile", rendererVersion: "0.1.0", quality: "interactive", options: {} },
    provenance: { origin: "maintainer-created" },
    strokes: [{
      id: "lab-mouse-stroke",
      pointerId: 1,
      endReason: "up",
      captureToolState: { toolId: "pointer", presetId: "centerline-profile:pressure", colorSelection: { kind: "default" }, nominalWidth: 28, opacity: 1, blendMode: "source-over", nib: { kind: "round" }, settings: {} },
      samples: [
        { sequence: 0, time: 0, phase: "down", source: "dispatched", clientX: 80, clientY: 180, buttons: 1, pointerType: "mouse", isPrimary: true },
        { sequence: 1, time: 18, phase: "move", source: "dispatched", clientX: 240, clientY: 120, buttons: 1, pointerType: "mouse", isPrimary: true },
        { sequence: 2, time: 44, phase: "move", source: "dispatched", clientX: 400, clientY: 205, buttons: 1, pointerType: "mouse", isPrimary: true },
        { sequence: 3, time: 76, phase: "up", source: "dispatched", clientX: 560, clientY: 150, buttons: 0, pointerType: "mouse", isPrimary: true },
      ],
    }],
  };
}

describe("Lab capture rendering", () => {
  test("the Lab dialog embeds the standalone draw/edit capture workspace", () => {
    const markup = renderToStaticMarkup(createElement(CaptureWorkspace, { open: true, onClose: () => {}, onUseRecording: () => {} }));
    for (const renderer of LAB_CAPTURE_RENDERERS) expect(markup).toContain(renderer.label);
    expect(markup).toContain(">Draw<");
    expect(markup).toContain(">Edit<");
    expect(markup).toContain("Curve controls");
    expect(markup).toContain("Diagnostics");
    expect(markup).toContain("Draw a stroke to enable Lab import");
    expect(markup).not.toContain("Start recording");
  });

  test("the Lab review toolbar exposes tracked pipeline and all variable-line models", () => {
    const markup = renderToStaticMarkup(createElement(LabReviewToolbar, {
      mode: "centerline-profile",
      pipelineAvailable: true,
      pattern: "pressure",
      widthScale: 1,
      widthVariation: 0.75,
      controlsOpen: false,
      diagnosticsOpen: false,
      onModeChange: () => {},
      onPatternChange: () => {},
      onWidthScaleChange: () => {},
      onWidthVariationChange: () => {},
      onControlsToggle: () => {},
      onDiagnosticsToggle: () => {},
    }));
    for (const label of ["Pipeline", "Centerline", "DBSC", "XBSC", "Curve controls", "Diagnostics"]) expect(markup).toContain(label);
    expect(markup).toContain("Width");
    expect(markup).toContain("Variation");
  });

  test("mouse pressure is inferred without mutating raw samples", () => {
    const source = mouseRecording();
    const before = JSON.stringify(source);
    const pressure = resolveLabCapturePressure(source);
    expect(pressure.strokes[0]!.samples.every(({ source: pressureSource }) => pressureSource === "velocity-inferred")).toBe(true);
    expect(JSON.stringify(source)).toBe(before);
  });

  test("all three selected models render deterministic numerical contours", () => {
    const source = mouseRecording();
    const before = JSON.stringify(source);
    for (const renderer of ["centerline-profile", "dbsc", "xbsc"] satisfies LabCaptureRenderer[]) {
      const options = { renderer, widthPattern: "thin-thick-thin" as const, widthPatternOverride: "thin-thick-thin" as const, nominalWidth: 30, widthVariationOverride: 0.8, widthScale: 1.25, color: "blue" as const };
      const first = renderLabCapture(source, options);
      expect(first).toEqual(renderLabCapture(source, options));
      expect(first.strokes[0]!.paths[0]!.length).toBeGreaterThan(20);
      expect(first.strokes[0]!.fill).toBe("#26352f");
      expect(first.strokes[0]!.pressureSources).toContain("velocity-inferred");
    }
    expect(JSON.stringify(source)).toBe(before);
  });

  test("review mode defaults follow tracked pipelines for lab cases and centerline-profile for raw recordings", () => {
    const source = mouseRecording();
    expect(initialLabReviewMode(source)).toBe("centerline-profile");
    const labCase: LabCase = {
      schema: LAB_CASE_SCHEMA_ID,
      schemaVersion: LAB_CASE_SCHEMA_VERSION,
      kind: "stroke-lab-case",
      id: "case-test",
      title: "Test case",
      tags: [],
      recording: source,
      pipeline: {
        processors: [],
        model: { kind: "xbsc-diffusion", options: {} },
        renderer: { id: "render.xbsc.diffusion-grid", version: "0.1.0", options: {} },
      },
    };
    expect(initialLabReviewMode(labCase)).toBe("pipeline");
    const preview = renderLabCapture(source, { renderer: "dbsc", widthPattern: "pressure", nominalWidth: 30, color: "default" });
    const diagnostics = collectLabReviewDiagnostics(preview, null, null, null);
    expect(diagnostics.every(({ message }) => message.length > 0)).toBe(true);
  });
});
