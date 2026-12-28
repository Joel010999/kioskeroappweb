export function sanitizeSheetCell(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trimStart();
  if (trimmed === "-" || trimmed === "+" || trimmed === "@") return value;
  if (trimmed.startsWith("=") || trimmed.startsWith("+") || trimmed.startsWith("-") || trimmed.startsWith("@")) {
    return `'${value}`;
  }
  return value;
}

export function sanitizeSheetCells<T>(aoa: T[][]): T[][] {
  return aoa.map((row) => row.map((cell) => sanitizeSheetCell(cell) as T));
}

const WINDOWS_INVALID_FILENAME = new RegExp('[<>:"/\\\\|?*\\x00-\\x1f]', "g");

export function safeExcelFilename(name: string): string {
  const base = name.replace(/\.xlsx$/i, "");
  const clean = base
    .replace(WINDOWS_INVALID_FILENAME, "_")
    .replace(/\s+$/, "")
    .replace(/\.+$/, "")
    .slice(0, 160) || "export";
  return `${clean}.xlsx`;
}
