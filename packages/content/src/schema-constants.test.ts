/**
 * The schema version is a CONSTANT, so a host with no filesystem can run the
 * boot gate. `schema.integration.test.ts` is what holds the constants equal to
 * the DDL; this is the half that needs no disk: the functions every caller
 * uses answer from the constants and nothing else.
 */
import { describe, expect, it } from "vitest";

import {
  SCHEMA_COMPATIBLE_FROM,
  SCHEMA_VERSION,
  declaredSchemaMeta,
  schemaCompatibleFrom,
  schemaVersion,
} from "./schema.js";

describe("the schema version needs no filesystem", () => {
  it("schemaVersion() and schemaCompatibleFrom() answer from the constants", () => {
    expect(schemaVersion()).toBe(SCHEMA_VERSION);
    expect(schemaCompatibleFrom()).toBe(SCHEMA_COMPATIBLE_FROM);
  });

  it("declaredSchemaMeta reads both ends of the schema_meta row from DDL text", () => {
    expect(
      declaredSchemaMeta(
        "CREATE TABLE x ();\nINSERT INTO schema_meta (schema_version, compatible_from) VALUES ('9.1', '8.0');\n",
      ),
    ).toEqual({ version: "9.1", compatibleFrom: "8.0" });
  });

  it("refuses DDL that declares no schema_meta row, naming what is missing", () => {
    expect(() => declaredSchemaMeta("CREATE TABLE x ();")).toThrow(/schema_meta/);
  });
});
