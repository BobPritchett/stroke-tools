import type { LabCase, StrokeRecording } from "./types.js";
import {
  LAB_CASE_SCHEMA_VERSION,
  RECORDING_SCHEMA_VERSION,
} from "./types.js";
import { toCanonicalJsonValue } from "./serialization.js";
import { assertLabCase, assertStrokeRecording } from "./validation.js";

export interface SchemaMigration {
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly migrate: (document: unknown) => unknown;
}

export class SchemaMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaMigrationError";
  }
}

function readVersion(document: unknown): string {
  if (typeof document !== "object" || document === null) {
    throw new SchemaMigrationError("Document must be a JSON object.");
  }
  const version = Reflect.get(document, "schemaVersion");
  if (typeof version !== "string" || version.length === 0) {
    throw new SchemaMigrationError("Document has no usable schemaVersion.");
  }
  return version;
}

function migrateTo<T>(
  document: unknown,
  targetVersion: string,
  migrations: readonly SchemaMigration[],
  assertCurrent: (value: unknown) => T,
): T {
  let current: unknown = toCanonicalJsonValue(document);
  let version = readVersion(current);
  const visited = new Set<string>();

  while (version !== targetVersion) {
    if (visited.has(version)) {
      throw new SchemaMigrationError(`Migration cycle detected at ${version}.`);
    }
    visited.add(version);

    const candidates = migrations.filter((migration) => migration.fromVersion === version);
    if (candidates.length === 0) {
      throw new SchemaMigrationError(
        `No migration is registered from ${version} to ${targetVersion}.`,
      );
    }
    if (candidates.length > 1) {
      throw new SchemaMigrationError(`Multiple migrations are registered from ${version}.`);
    }

    const migration = candidates[0];
    if (migration === undefined) {
      throw new SchemaMigrationError(`Migration lookup failed for ${version}.`);
    }
    current = migration.migrate(current);
    const migratedVersion = readVersion(current);
    if (migratedVersion !== migration.toVersion) {
      throw new SchemaMigrationError(
        `Migration ${migration.fromVersion} -> ${migration.toVersion} produced ${migratedVersion}.`,
      );
    }
    version = migratedVersion;
  }

  return assertCurrent(current);
}

export function migrateStrokeRecording(
  recording: unknown,
  migrations: readonly SchemaMigration[] = [],
): StrokeRecording {
  return migrateTo(
    recording,
    RECORDING_SCHEMA_VERSION,
    migrations,
    assertStrokeRecording,
  );
}

export function migrateLabCase(
  labCase: unknown,
  migrations: readonly SchemaMigration[] = [],
): LabCase {
  return migrateTo(labCase, LAB_CASE_SCHEMA_VERSION, migrations, assertLabCase);
}
