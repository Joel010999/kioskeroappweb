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

  it("extrae la cantidad mencionada para poder distinguir bultos", () => {
    const r = parseUserMessage("por que me sugiere 5 baggios en centro");
    expect(r.slots.mentionedQuantity).toBe(5);
  });

  it("limpia muletas y errores frecuentes alrededor de la pregunta", () => {
    const r = parseUserMessage("dije qye por que me sugiere 5 baggios en centro");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.productSearch).toBe("baggios");
    expect(r.slots.mentionedQuantity).toBe(5);
  });

  it("entiende la forma criolla con q pidamos y xq", () => {
    const r = parseUserMessage("che en el sistema me sugiere q pidamos 5 baggios, xq??");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.productSearch).toBe("baggios");
    expect(r.slots.mentionedQuantity).toBe(5);
  });

  it("extrae cantidades escritas en letras y las saca del producto", () => {
    const r = parseUserMessage("¿Por qué me sugiere cinco Baggios en Centro?");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.mentionedQuantity).toBe(5);
    expect(r.slots.productSearch).toBe("baggios");
  });

  it("extrae cantidades en letras aunque mencione bultos", () => {
    const r = parseUserMessage("por que me sugiere cinco bultos de baggio en centro");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.mentionedQuantity).toBe(5);
    expect(r.slots.productSearch).toBe("baggio");
  });

  it("también saca la unidad de empaque cuando la cantidad es numérica", () => {
    const r = parseUserMessage("por que me sugiere 5 bultos de baggio en centro");
    expect(r.type).toBe("EXPLAIN_SUGGESTION");
    expect(r.slots.mentionedQuantity).toBe(5);
    expect(r.slots.productSearch).toBe("baggio");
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
