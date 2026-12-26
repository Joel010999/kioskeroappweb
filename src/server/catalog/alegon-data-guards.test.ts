import { describe, expect, it } from "vitest";
import {
  sqlInt4ArticleIdGuard,
  sqlSafeArticleIdCast,
  sqlSafeFedepoDateCast,
  sqlSafeFedepoTimestampCast,
  sqlValidFedepoGuard,
} from "./alegon-data-guards";

// El regex POSIX de Postgres y el de JS comparten la semántica de clases \d y
// alternancia para este patrón, así que validar la lógica en JS es representativo
// del comportamiento en la base para los formatos de fecha relevantes.
function extractPosixRegex(fragment: string): RegExp {
  const match = fragment.match(/~\s*'(.+)'$/s);
  if (!match) throw new Error(`No se encontró regex en: ${fragment}`);
  return new RegExp(match[1].replace(/\\d/g, "\\d"));
}

describe("QA-012: guardas contra datos sucios de Alegón", () => {
  describe("sqlInt4ArticleIdGuard", () => {
    const regex = extractPosixRegex(sqlInt4ArticleIdGuard("m.idarti"));

    it.each([
      ["123", true],
      ["0000123", true],
      ["999999999", true], // 9 dígitos: máximo int4-seguro
      ["7790001234567", false], // EAN-13 real: desbordaba integer (XLS/prod)
      ["1234567890", false], // 10 dígitos: puede exceder int4
      ["", false],
      ["ABC123", false],
      ["12.5", false],
    ])("idarti '%s' -> guard=%s", (input, expected) => {
      expect(regex.test(input)).toBe(expected);
    });

    it("el cast seguro produce NULL para entradas no conformes", () => {
      const fragment = sqlSafeArticleIdCast("m.idarti");
      expect(fragment).toContain("CASE WHEN");
      expect(fragment).toContain("ELSE NULL END");
    });
  });

  describe("sqlValidFedepoGuard", () => {
    const regex = extractPosixRegex(sqlValidFedepoGuard("m.fedepo"));

    it.each([
      ["2025-11-21T14:32:05", true],
      ["2025-11-21 14:32:05", true], // separador espacio
      ["2025-11-21", true], // solo fecha
      ["2025-01-15T10:30:00.123", true], // fracción de segundo
      ["2025-01-15T10:30:00Z", true], // UTC
      ["2025-01-15T10:30:00-03:00", true], // offset con ':'
      ["2025-01-15T10:30:00-0300", true], // offset sin ':'
      ["2025-02-30", true], // día inexistente pasa el regex estructural (residual documentado)
      ["2025-13-01", false], // mes 13 inválido
      ["2025-00-10", false], // mes 00 inválido
      ["2025-01-32", false], // día 32 inválido
      ["2025-01-15T25:00:00", false], // hora 25 inválida
      ["2025-01-15T10:65:00", false], // minuto 65 inválido
      ["", false],
      ["ayer", false],
      ["21/11/2025", false], // formato latino
      ["20251121", false], // sin separadores
      ["NULL", false],
    ])("fedepo '%s' -> guard=%s", (input, expected) => {
      expect(regex.test(input)).toBe(expected);
    });
  });

  describe("casts protegidos", () => {
    it("el cast a timestamp evalúa la guarda antes que el cast vía CASE", () => {
      const fragment = sqlSafeFedepoTimestampCast("m.fedepo");
      expect(fragment).toMatch(/^\(CASE WHEN m\.fedepo ~ '.+' THEN m\.fedepo::timestamp END\)$/);
    });

    it("el cast a date evalúa la guarda antes que el cast vía CASE", () => {
      const fragment = sqlSafeFedepoDateCast("m.fedepo");
      expect(fragment).toMatch(/^\(CASE WHEN m\.fedepo ~ '.+' THEN m\.fedepo::date END\)$/);
    });

    it("una comparación con el cast protegido excluye filas malformadas (NULL no es verdadero)", () => {
      // Documenta la semántica SQL: NULL >= fecha es NULL, no TRUE — la fila se excluye
      // en vez de tumbar la consulta completa con error de cast.
      const fragment = `${sqlSafeFedepoTimestampCast("m.fedepo")} >= $4::date`;
      expect(fragment).toContain("CASE WHEN");
      expect(fragment).toContain("END) >= $4::date");
    });
  });
});
