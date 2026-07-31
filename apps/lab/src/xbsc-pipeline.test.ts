import { describe, expect, it } from "vitest";

import { examples } from "./App";
import { executeXbscLabCase } from "./xbsc-pipeline";

describe("XBSC geometry lab pipeline", () => {
  it("executes the tracked asymmetric case and preserves its embedded recording", () => {
    const example = examples.find(({ document }) => document.id === "case-xbsc-asymmetric-caps");
    expect(example).toBeDefined();
    const before = JSON.stringify(example!.document);
    const result = executeXbscLabCase(example!.document);
    expect(result?.capability).toBe("xbsc.geometry.v1");
    expect(result?.model.kind).toBe("xbsc-geometry");
    expect(result?.model.controlPoints).toHaveLength(4);
    expect(result?.contours.outerContours).toHaveLength(1);
    expect(result?.svg.svg).toContain("<path");
    expect(result?.canvas.paths[0]?.commands.at(-1)?.kind).toBe("close-path");
    expect(JSON.stringify(example!.document)).toBe(before);
  });

  it("does not claim unrelated documents", () => {
    const profile = examples.find(({ document }) => document.id === "case-profile-pressure-ramp")!;
    expect(executeXbscLabCase(profile.document)).toBeNull();
  });

  it("executes independent side colors through the numerical diffusion field", () => {
    const example = examples.find(({ document }) => document.id === "case-xbsc-diffusion");
    expect(example).toBeDefined();
    const before = JSON.stringify(example!.document);
    const result = executeXbscLabCase(example!.document);
    expect(result?.kind).toBe("xbsc-diffusion-pipeline");
    if (result?.kind !== "xbsc-diffusion-pipeline") throw new Error("Expected diffusion pipeline");
    expect(result.capability).toBe("xbsc.diffusion-color.v1");
    expect(result.colorModel.controls).toHaveLength(4);
    expect(result.diffusion.converged).toBe(true);
    expect(result.diffusionSvg.runs.length).toBeGreaterThan(0);
    expect(result.rgba.data).toHaveLength(result.diffusion.width * result.diffusion.height * 4);
    expect(JSON.stringify(example!.document)).toBe(before);
  });
});
