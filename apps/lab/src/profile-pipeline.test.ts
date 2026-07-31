import { describe, expect, it } from "vitest";

import { serializeCanonicalJson } from "stroke-tools/data";

import { examples } from "./App";
import {
  comparisonProfilePipelineControls,
  executeProfileLabCase,
  executeProfilePipelineState,
  initialProfilePipelineControls,
} from "./profile-pipeline";

describe("tracked baseline profile pipeline", () => {
  it("executes every stage and leaves canonical source export unchanged", () => {
    const example = examples.find(({ document }) => document.id === "case-profile-pressure-ramp");
    expect(example).toBeDefined();
    expect(example!.document.kind).toBe("stroke-lab-case");
    const before = serializeCanonicalJson(example!.document);
    const result = executeProfileLabCase(example!.document);
    expect(result).not.toBeNull();
    expect(result!.normalized.strokes[0]?.samples).toHaveLength(3);
    expect(result!.pressure.strokes[0]?.samples.map(({ value }) => value)).toEqual([0.15, 0.5, 0.9]);
    expect(result!.strokes[0]?.model.profile.map(({ width }) => width)).toEqual([2.4, 8, 14.4]);
    expect(result!.strokes[0]?.contours.outerContours).toHaveLength(1);
    expect(result!.strokes[0]?.svg.svg).toContain("fill-rule=\"nonzero\"");
    expect(result!.strokes[0]?.canvas.kind).toBe("canvas-presentation");
    expect(result!.strokes[0]?.canvas.paths[0]?.commands.at(-1)?.kind).toBe("close-path");
    expect(serializeCanonicalJson(example!.document)).toBe(before);
  });

  it("keeps independent A/B controls and never mutates the embedded case", () => {
    const example = examples.find(({ document }) => document.id === "case-profile-pressure-ramp")!;
    const before = serializeCanonicalJson(example.document);
    const controlsA = initialProfilePipelineControls(example.document)!;
    const controlsB = comparisonProfilePipelineControls(controlsA);
    const stateA = executeProfilePipelineState(example.document, "a", controlsA);
    const stateB = executeProfilePipelineState(example.document, "b", controlsB);
    expect(stateA.error).toBeNull();
    expect(stateB.error).toBeNull();
    expect(stateA.result!.strokes[0]!.model.profile.map(({ width }) => width)).toEqual([2.4, 8, 14.4]);
    stateB.result!.strokes[0]!.model.profile.forEach(({ width }, index) => {
      expect(width).toBeCloseTo([3.6, 12, 21.6][index]!, 12);
    });
    expect(stateA.controls.roundSegments).toBe(16);
    expect(stateB.controls.roundSegments).toBe(8);
    expect(serializeCanonicalJson(example.document)).toBe(before);
  });

  it("reports disabled required processors as pipeline state instead of throwing through the lab", () => {
    const example = examples.find(({ document }) => document.id === "case-profile-pressure-ramp")!;
    const controls = initialProfilePipelineControls(example.document)!;
    const state = executeProfilePipelineState(example.document, "b", { ...controls, pressureEnabled: false });
    expect(state.result).toBeNull();
    expect(state.error).toContain("pressure.hardware");
  });
});
