import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  formatValidationIssues,
  validateLabCase,
  validateStrokeRecording,
} from "../src/data/index.js";
import { discoverExampleFiles } from "./example-files.js";

const examplesRoot = resolve(import.meta.dirname, "../../../examples");
const includeLocal = process.argv.includes("--include-local");
const files = (await discoverExampleFiles(examplesRoot)).filter(
  (file) => includeLocal || !file.relativePath.startsWith("local/"),
);

if (files.length === 0) {
  throw new Error(`No examples found under ${examplesRoot}.`);
}

let failed = false;
for (const file of files) {
  try {
    const value = JSON.parse(await readFile(file.absolutePath, "utf8")) as unknown;
    const result =
      file.kind === "recording"
        ? validateStrokeRecording(value)
        : validateLabCase(value);
    if (!result.ok) {
      failed = true;
      console.error(`${file.relativePath}:\n${formatValidationIssues(result.issues)}`);
    }
  } catch (error) {
    failed = true;
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`${file.relativePath}: ${detail}`);
  }
}

if (failed) {
  process.exitCode = 1;
} else {
  console.log(
    `Validated ${files.length} ${includeLocal ? "built-in and local" : "built-in"} example files.`,
  );
}
