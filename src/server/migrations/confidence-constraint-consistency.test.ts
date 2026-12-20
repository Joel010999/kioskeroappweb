import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const migrationsDir = join(process.cwd(), "migrations");

function finalAllowedConfidenceValues(): string[] {
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  let allowed: string[] | null = null;
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), "utf-8");
    if (!/order_items_confidence_at_creation_check/i.test(sql)) continue;
    const match = sql.match(/confidence_at_creation\s+IN\s*\(([^)]+)\)/i);
    if (!match) throw new Error(`${file}: constraint present but IN list not found`);
    allowed = match[1].split(",").map((v) => v.trim().replace(/^'|'$/g, ""));
  }
  if (!allowed) throw new Error("no migration defines the confidence_at_creation CHECK");
  return allowed;
}

function confidenceLiteralsInsertedByCode(): { file: string; value: string }[] {
  const files = [
    "src/server/orders/excel-import.ts",
    "src/server/orders/internal-replenishment.ts",
  ];
  const literals: { file: string; value: string }[] = [];
  for (const file of files) {
    const source = readFileSync(join(process.cwd(), file), "utf-8");
    const inserts = source.match(/INSERT INTO order_items[\s\S]*?VALUES\s*\([^`]+\)/g) ?? [];
    for (const insert of inserts) {
      // In every order_items INSERT the confidence literal is the first uppercase
      // string in the VALUES list; status_at_creation literals come after it.
      const first = insert.match(/'([A-Z_]+)'/);
      if (first) literals.push({ file, value: first[1] });
    }
  }
  return literals;
}

describe("confidence_at_creation constraint consistency", () => {
  it("every confidence literal inserted by the code is allowed by the final CHECK constraint", () => {
    const allowed = finalAllowedConfidenceValues();
    const literals = confidenceLiteralsInsertedByCode();
    for (const { file, value } of literals) {
      expect({ file, value, allowed }).toEqual(
        expect.objectContaining({ value: expect.stringMatching(new RegExp(`^(${allowed.join("|")})$`)) })
      );
    }
  });

  it("the final constraint includes the values used historically", () => {
    const allowed = finalAllowedConfidenceValues();
    for (const value of ["ALTA", "MEDIA", "BAJA", "INSUFICIENTE", "SEMANAL", "EXCEL"]) {
      expect(allowed).toContain(value);
    }
  });
});
