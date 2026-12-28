import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "./export-batch";

function deferred() {
  let resolve: (value: number) => void = () => {};
  const promise = new Promise<number>((res) => { resolve = res; });
  return { promise, resolve };
}

describe("mapWithConcurrency (QA-032: exportación en lotes de 2)", () => {
  it("nunca supera 2 tareas en vuelo y preserva el orden con 5 tareas", async () => {
    const items = [1, 2, 3, 4, 5];
    const gates = items.map(() => deferred());
    let inFlight = 0;
    let peak = 0;

    const pending = mapWithConcurrency(items, 2, async (_item, index) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      const value = await gates[index].promise;
      inFlight -= 1;
      return value;
    });

    await Promise.resolve();
    expect(peak).toBe(2); // solo los dos primeros corriendo
    expect(inFlight).toBe(2);

    // Resolver en orden inverso para probar que el resultado conserva el orden.
    for (const index of [4, 3, 2, 1, 0]) {
      gates[index].resolve(index * 10);
      await Promise.resolve();
      await Promise.resolve();
    }

    const results = await pending;
    expect(results).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
  });

  it("funciona con listas vacías y límites mayores que la lista", async () => {
    expect(await mapWithConcurrency([], 2, async () => 1)).toEqual([]);
    expect(await mapWithConcurrency([7], 2, async (v) => v * 2)).toEqual([14]);
  });
});
