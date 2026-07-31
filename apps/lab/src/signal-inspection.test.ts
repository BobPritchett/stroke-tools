import { describe, expect, it } from "vitest";

import type { StrokeRecording } from "stroke-tools/data";
import {
  SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
  SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
} from "stroke-tools/data";

import { examples, getRecording } from "./App";
import {
  getPressureSignalSeries,
  getSignalValue,
  getVelocitySignalSeries,
} from "./signal-inspection";

function rampRecording(): StrokeRecording {
  const example = examples.find(({ document }) => document.id === "case-profile-pressure-ramp");
  expect(example).toBeDefined();
  return getRecording(example!.document);
}

describe("signal inspection", () => {
  it("keeps normalized and exact MOBISIG source pressure as distinct series", () => {
    const recording = rampRecording();
    const stroke = recording.strokes[0]!;
    const withoutRaw: StrokeRecording = {
      ...recording,
      strokes: [{
        ...stroke,
        samples: stroke.samples.map(({ pressure: _pressure, ...sample }, index) => ({
          ...sample,
          sequence: 10 + index * 10,
        })),
      }],
      derivations: [
        {
          id: "mobisig-source-channels",
          sourceIds: [stroke.id],
          processorId: "import.mobisig.csv",
          processorVersion: "0.1.0",
          options: { sourceChannels: "preserved verbatim" },
          resultSchema: SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
          result: {
            columns: ["x", "y", "pressure", "velocityx", "velocityy"],
            rows: [[0, 0, 1.075, 3, 4], [1, 1, 0.75, 6, 8], [2, 2, -0.1, 0, 0]],
          },
        },
        {
          id: "mobisig-normalized-pressure",
          sourceIds: [stroke.id, "mobisig-source-channels"],
          processorId: "signals.pressure.normalize-mobisig",
          processorVersion: "0.1.0",
          options: { mapping: "clamp", outputRange: [0, 1] },
          resultSchema: SCALAR_SERIES_BY_STROKE_RESULT_SCHEMA_ID,
          result: { valuesByStroke: { [stroke.id]: [1, 0.75, 0] } },
        },
      ],
    };
    const before = JSON.stringify(withoutRaw);

    const series = getPressureSignalSeries(withoutRaw);

    expect(series.map((candidate) => candidate.label)).toEqual([
      "Normalized pressure",
      "MOBISIG source pressure",
    ]);
    expect(series[0]!.points.map((point) => point.value)).toEqual([1, 0.75, 0]);
    expect(series[1]!.points.map((point) => point.value)).toEqual([1.075, 0.75, -0.1]);
    expect(getSignalValue(series[0]!, stroke.id, 10)).toBe(1);
    expect(series[0]!.provenance).toMatchObject({
      kind: "derivation",
      processorId: "signals.pressure.normalize-mobisig",
      processorVersion: "0.1.0",
      derivationId: "mobisig-normalized-pressure",
      sourceIds: [stroke.id, "mobisig-source-channels"],
    });
    expect(JSON.stringify(withoutRaw)).toBe(before);
  });

  it("computes logical segment velocity with explicit preview provenance", () => {
    const recording = rampRecording();
    const transformed: StrokeRecording = {
      ...recording,
      surface: { ...recording.surface, clientToLogical: [2, 0, 0, 3, 4, 5] },
    };
    const series = getVelocitySignalSeries(transformed).find(
      (candidate) => candidate.id === "lab-preview-segment-velocity",
    );
    expect(series).toBeDefined();
    const first = recording.strokes[0]!.samples[0]!;
    const second = recording.strokes[0]!.samples[1]!;
    const expected = Math.hypot(
      (second.clientX - first.clientX) * 2,
      (second.clientY - first.clientY) * 3,
    ) * 1000 / (second.time - first.time);
    expect(series!.points[0]!.value).toBeCloseTo(expected);
    expect(series!.provenance).toEqual({
      kind: "preview-derivation",
      processorId: "lab.signals.segment-velocity",
      processorVersion: "0.1.0",
      sourceIds: recording.strokes.map((stroke) => stroke.id),
      options: {
        coordinateSpace: "logical",
        method: "backward finite difference",
        timeUnit: "milliseconds",
        zeroElapsedTime: "omit",
      },
    });
  });

  it("derives MOBISIG velocity magnitude from preserved source channels", () => {
    const recording = rampRecording();
    const stroke = recording.strokes[0]!;
    const withChannels: StrokeRecording = {
      ...recording,
      derivations: [{
        id: "mobisig-source-channels",
        sourceIds: [stroke.id],
        processorId: "import.mobisig.csv",
        processorVersion: "0.1.0",
        options: {},
        resultSchema: SOURCE_CHANNEL_TABLE_RESULT_SCHEMA_ID,
        result: {
          columns: ["velocityx", "velocityy"],
          rows: [[3, 4], [6, 8], [0, 0]],
        },
      }],
    };

    const source = getVelocitySignalSeries(withChannels)[0]!;
    expect(source.label).toBe("MOBISIG velocity magnitude");
    expect(source.points.map((point) => point.value)).toEqual([5, 10, 0]);
    expect(source.provenance).toMatchObject({
      kind: "preview-derivation",
      processorId: "lab.signals.vector-magnitude",
      processorVersion: "0.1.0",
      sourceIds: ["mobisig-source-channels"],
    });
  });
});
