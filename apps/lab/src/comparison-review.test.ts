import { describe, expect, it } from "vitest";

import { benchmarkFixturePipeline, compareRgbaBuffers } from "./comparison-review";

describe("comparison review", () => {
  it("tolerates bounded channel differences and reports material pixel changes", () => {
    const reference = new Uint8ClampedArray([0, 0, 0, 255, 20, 20, 20, 255]);
    const withinTolerance = new Uint8ClampedArray([4, 0, 0, 255, 25, 20, 20, 255]);
    const changed = new Uint8ClampedArray([0, 0, 0, 255, 200, 20, 20, 255]);
    expect(compareRgbaBuffers(reference, withinTolerance, 2, 1, ["a", "b"]).status).toBe("pass");
    const report = compareRgbaBuffers(reference, changed, 2, 1, ["a", "b"]);
    expect(report.status).toBe("review");
    expect(report.changedPixels).toBe(1);
    expect(report.changedPixelRatio).toBe(0.5);
    expect(report.provenance.processorId).toBe("lab.review.raster-difference");
  });

  it("records a fixture-sized percentile report without turning planning targets into gates", () => {
    let executions = 0;
    const times = [0, 1, 10, 12, 20, 24];
    let timeIndex = 0;
    const report = benchmarkFixturePipeline(
      () => { executions += 1; },
      {
        fixtureId: "case-profile-pressure-ramp",
        strokeCount: 1,
        sampleCount: 3,
        warmupRuns: 2,
        sampleRuns: 3,
        quality: "interactive",
        frameBudgetMs: 8,
        runtime: "test-runtime",
      },
      () => times[timeIndex++]!,
    );
    expect(executions).toBe(5);
    expect(report.minimumMs).toBe(1);
    expect(report.medianMs).toBe(2);
    expect(report.p95Ms).toBe(4);
    expect(report.remainingFrameBudgetMs).toBe(6);
    expect(report.acceptanceGate).toBe(false);
    expect(report.provenance.processorId).toBe("lab.review.fixture-benchmark");
  });
});
