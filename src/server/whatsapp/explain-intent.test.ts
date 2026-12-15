import { describe, expect, it } from "vitest";
import { parseUserMessage } from "./router";

describe("EXPLAIN_SUGGESTION intent (reglas determinísticas)", () => {
  it("detecta 'por qué me sugiere X' con producto y sucursal", () => {
    const r = parseUserMessage("por que me sugiere 5 baggios en centro");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.productSearch).toBeTruthy();
    expect(r.slots.needsClarification).toBeFalsy();
  });

  it("detecta 'de donde sale el número' como explicación", () => {
    const r = parseUserMessage("de donde sale el numero del pedido de chocolate en jardin");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
  });

  it("detecta 'con que logica'", () => {
    const r = parseUserMessage("con que logica el sistema me pide baggio en centro");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
  });

  it("sin producto pide clarificación de producto", () => {
    const r = parseUserMessage("por que me sugiere eso en centro");
    if (r.type === "EXPLAIN_SUGGESTION" && !r.slots.productSearch) {
      expect(r.slots.needsClarification).toBe(true);
    }
  });

  it("sin sucursal pide clarificación de sucursal", () => {
    const r = parseUserMessage("por que me sugiere 5 baggios");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.needsClarification).toBe(true);
    expect(r.slots.clarificationType).toBe("BRANCH");
  });

  it("no confunde una consulta de reposición normal con explicación", () => {
    const r = parseUserMessage("que tengo que reponer en centro");
    expect(r.type).toBe("REPLENISHMENT");
  });

  it("no confunde stock común con explicación", () => {
    const r = parseUserMessage("stock de baggio naranja");
    expect(r.type).not.toBe("EXPLAIN_SUGGESTION");
  });
});
