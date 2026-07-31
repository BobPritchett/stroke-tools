import { describe, expect, it } from "vitest";

import type { StrokeRecording } from "stroke-tools/data";
import { SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID } from "stroke-tools/data";

import {
  artworkOpacityFor,
  examples,
  getRecording,
  getTimelineBounds,
  getTimelineSamples,
  initialOverlaysFor,
  profileNormalGuides,
  resolveSamplePressure,
  transformSamples,
} from "./App";
import { executeProfileLabCase } from "./profile-pipeline";

describe("lab example discovery", () => {
  it("discovers recording and self-contained case fixtures", () => {
    expect(examples.length).toBeGreaterThanOrEqual(11);
    expect(examples.some(({ document }) => document.kind === "stroke-recording")).toBe(true);
    expect(examples.some(({ document }) => document.kind === "stroke-lab-case")).toBe(true);
  });

  it("unwraps embedded recordings without changing their source data", () => {
    const example = examples.find(({ document }) => document.kind === "stroke-lab-case");
    expect(example).toBeDefined();
    const recording = getRecording(example!.document);
    expect(recording.kind).toBe("stroke-recording");
    expect(recording).toBe(
      example!.document.kind === "stroke-lab-case" ? example!.document.recording : example!.document,
    );
  });

  it("maps client samples into logical surface coordinates", () => {
    const recording = getRecording(examples[0]!.document);
    const stroke = recording.strokes[0]!;
    const transformed = transformSamples(stroke, {
      ...recording,
      surface: {
        ...recording.surface,
        clientToLogical: [2, 0, 0, 3, 4, 5],
      },
    });
    expect(transformed[0]?.x).toBe(stroke.samples[0]!.clientX * 2 + 4);
    expect(transformed[0]?.y).toBe(stroke.samples[0]!.clientY * 3 + 5);
  });

  it("orders timeline samples across strokes without mutating their sequence", () => {
    const highlighter = examples.find(({ document }) => document.id === "case-highlighter-coverage");
    expect(highlighter).toBeDefined();
    const recording = getRecording(highlighter!.document);
    const timeline = getTimelineSamples(recording);
    expect(timeline.map(({ sample }) => sample.time)).toEqual([0, 30, 40, 70]);
    expect(timeline.map(({ sequence }) => sequence)).toEqual([0, 1, 0, 1]);
    expect(getTimelineBounds(recording)).toEqual([0, 70]);
  });

  it("prefers raw pressure and resolves versioned MOBISIG normalized pressure", () => {
    const ramp = examples.find(({ document }) => document.id === "case-profile-pressure-ramp");
    expect(ramp).toBeDefined();
    const recording = getRecording(ramp!.document);
    const stroke = recording.strokes[0]!;
    expect(resolveSamplePressure(recording, stroke.id, 0)).toEqual({ value: 0.15, source: "raw" });

    const withoutRaw: StrokeRecording = {
      ...recording,
      strokes: recording.strokes.map((candidate) => ({
        ...candidate,
        samples: candidate.samples.map(({ pressure: _pressure, ...sample }) => sample),
      })),
      derivations: [
        ...(recording.derivations ?? []),
        {
          id: "normalized-pressure",
          sourceIds: [stroke.id],
          processorId: "signals.pressure.normalize-mobisig",
          processorVersion: "0.1.0",
          options: {},
          resultSchema: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
          result: { valuesByStroke: { [stroke.id]: [0.25, 0.5, 1] } },
        },
      ],
    };
    expect(resolveSamplePressure(withoutRaw, stroke.id, 0)).toEqual({ value: 0.25, source: "normalized" });
  });

  it("shows compatible rendered output automatically and dims artwork under guides", () => {
    const ramp = examples.find(({ document }) => document.id === "case-profile-pressure-ramp")!;
    const overlays = initialOverlaysFor(ramp.document);
    expect(overlays.has("rendered")).toBe(true);
    expect(overlays.has("diagnostics")).toBe(true);
    expect(executeProfileLabCase(ramp.document)).not.toBeNull();
    expect(artworkOpacityFor(overlays)).toBe(0.25);
    for (const guide of ["raw-samples", "normalized-samples", "centerline", "normals", "diagnostics"]) {
      overlays.delete(guide);
    }
    expect(artworkOpacityFor(overlays)).toBe(1);

    const rawCase = examples.find(({ document }) => document.id === "case-zero-length-nib-mark")!;
    expect(initialOverlaysFor(rawCase.document).has("rendered")).toBe(true);

    const xbsc = examples.find(({ document }) => document.id === "case-xbsc-asymmetric-caps")!;
    expect(initialOverlaysFor(xbsc.document).has("rendered")).toBe(true);
    const diffusion = examples.find(({ document }) => document.id === "case-xbsc-diffusion")!;
    expect(initialOverlaysFor(diffusion.document).has("rendered")).toBe(true);
  });

  it("derives profile-normal guides from pressure-aware total widths", () => {
    const ramp = examples.find(({ document }) => document.id === "case-profile-pressure-ramp")!;
    const model = executeProfileLabCase(ramp.document)!.strokes[0]!.model;
    const guides = profileNormalGuides(model);
    expect(guides).toHaveLength(3);
    expect(guides.map(({ start, end }) => [start.y, end.y])).toEqual([
      [98.8, 101.2],
      [96, 104],
      [92.8, 107.2],
    ]);
  });
});
