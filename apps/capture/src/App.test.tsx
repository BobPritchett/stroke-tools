import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { App } from "./App";
import { CAPTURE_GUIDE_PRESENTATION } from "./CapturePanel";
import { DEFAULT_CAPTURE_CURVE_OPTIONS } from "./capture-preview";

describe("simple capture workspace", () => {
  test("defaults to an always-ready local sandbox with the full @ui-sdk toolbar", () => {
    const markup = renderToStaticMarkup(<App />);
    expect(markup).toContain("Draw anywhere — the variable-width stroke appears live");
    expect(markup).toContain("Centerline");
    expect(markup).toContain("DBSC");
    expect(markup).toContain("XBSC");
    expect(markup).toContain("Width profile: Pressure");
    expect(markup).toContain("aria-label=\"Brown\"");
    expect(markup).toContain("aria-label=\"Custom color\"");
    expect(markup).toContain(">Draw<");
    expect(markup).toContain(">Edit<");
    expect(markup).toContain("Curve controls");
    expect(markup).toContain("Diagnostics");
    expect(markup).toContain("aria-label=\"Canvas zoom\"");
    expect(markup).toContain("100%");
    expect(markup).toContain(">Fit<");
    expect(markup).not.toContain("title=");
  });

  test("has simple draw/edit interaction without an acknowledgement gate, finish step, or upload action", () => {
    const markup = renderToStaticMarkup(<App />);
    expect(markup).not.toContain("Known task");
    expect(markup).not.toContain("Capture mode");
    expect(markup).not.toContain("checkbox");
    expect(markup).not.toContain("Finish &amp; render");
    expect(markup).not.toContain("Prepare task submission");
    expect(markup).toContain("Sandbox drawings stay in this page");
  });

  test("uses restrained guide geometry and length-aware default curve options", () => {
    expect(CAPTURE_GUIDE_PRESENTATION).toEqual({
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
    expect(DEFAULT_CAPTURE_CURVE_OPTIONS).toMatchObject({
      streamline: 0.35,
      reductionTolerance: 2,
      pressureWeight: 1,
      minControlSpacing: 12,
      maximumControlPoints: 256,
      pressureResponse: 0.275,
      curveTension: 0.7,
      maximumSamples: 2048,
    });
  });
});
