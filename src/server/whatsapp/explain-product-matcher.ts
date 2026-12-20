import { calculateProductSimilarity, normalizeFuzzyText } from "@/server/catalog/fuzzy-search";

export type ExplainMatchableItem = {
  article_id: number;
  description: string | null;
  suggested_quantity: number | null;
  package_units?: number | null;
};

export type ExplainProductMatch<T extends ExplainMatchableItem> =
  | { kind: "match"; item: T; score: number }
  | { kind: "ambiguous"; candidates: T[] }
  | { kind: "none"; candidates: T[] };

export function normalizeProductReferenceText(input: string): string {
  return normalizeFuzzyText(input)
    .replace(/\b(\d+)\s+(cc|ml|gr|g|kg|lt|l)\b/g, "$1$2")
    .replace(/\b(\d+)\s+litros?\b/g, "$1l")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreCandidate(search: string, description: string): number {
  return calculateProductSimilarity(
    normalizeProductReferenceText(search),
    normalizeProductReferenceText(description),
  ).score;
}

function positiveSuggestionScore(item: ExplainMatchableItem): number {
  return item.suggested_quantity !== null && item.suggested_quantity > 0 ? 1 : 0;
}

export function matchesMentionedQuantity(item: ExplainMatchableItem, mentionedQuantity?: number): boolean {
  if (!mentionedQuantity || mentionedQuantity <= 0 || item.suggested_quantity === null) return false;
  if (item.suggested_quantity === mentionedQuantity) return true;
  if (!item.package_units || item.package_units <= 1) return false;
  const packs = item.suggested_quantity / item.package_units;
  return packs >= 0.5 && Math.round(packs) === mentionedQuantity;
}

export function findExplainProductMatch<T extends ExplainMatchableItem>(
  items: T[],
  params: { productSearch?: string; articleId?: number; mentionedQuantity?: number },
): ExplainProductMatch<T> {
  if (params.articleId !== undefined) {
    const byId = items.find((item) => item.article_id === params.articleId);
    return byId
      ? { kind: "match", item: byId, score: 1 }
      : { kind: "none", candidates: [] };
  }

  const search = normalizeProductReferenceText(params.productSearch ?? "");
  if (!search) return { kind: "none", candidates: [] };

  const scored = items
    .filter((item) => Boolean(item.description))
    .map((item) => ({ item, score: scoreCandidate(search, item.description ?? "") }))
    .filter((entry) => entry.score >= 0.45)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const positiveDiff = positiveSuggestionScore(b.item) - positiveSuggestionScore(a.item);
      if (positiveDiff !== 0) return positiveDiff;
      const suggestionDiff = (b.item.suggested_quantity ?? -1) - (a.item.suggested_quantity ?? -1);
      if (suggestionDiff !== 0) return suggestionDiff;
      return (a.item.description ?? "").localeCompare(b.item.description ?? "");
    });

  const candidates = scored.filter((entry) => entry.score >= 0.55);
  if (candidates.length === 0) {
    return { kind: "none", candidates: scored.slice(0, 5).map((entry) => entry.item) };
  }

  const quantityMatches = candidates.filter((entry) =>
    matchesMentionedQuantity(entry.item, params.mentionedQuantity),
  );
  if (quantityMatches.length === 1) {
    return { kind: "match", item: quantityMatches[0].item, score: quantityMatches[0].score };
  }
  if (quantityMatches.length > 1) {
    return { kind: "ambiguous", candidates: quantityMatches.slice(0, 7).map((entry) => entry.item) };
  }

  const best = candidates[0];
  const second = candidates[1];
  const gap = second ? best.score - second.score : best.score;
  if ((best.score >= 0.55 && gap >= 0.1) || (best.score >= 0.9 && (!second || best.score > second.score))) {
    return { kind: "match", item: best.item, score: best.score };
  }

  return { kind: "ambiguous", candidates: candidates.slice(0, 7).map((entry) => entry.item) };
}

export function buildQuantityContrast(params: {
  mentionedQuantity?: number;
  suggestedQuantity: number | null;
  packageUnits?: number | null;
}): { kind: "match" | "mismatch" | "no_suggestion"; text: string } | null {
  const { mentionedQuantity, suggestedQuantity, packageUnits } = params;
  if (!mentionedQuantity || mentionedQuantity <= 0) return null;

  if (suggestedQuantity === null || suggestedQuantity <= 0) {
    return {
      kind: "no_suggestion",
      text: `Ojo: mencionaste ${mentionedQuantity}, pero el sistema no sugiere pedir nada de este producto. Capaz viste el número de otro renglón.`,
    };
  }

  const matchesUnits = suggestedQuantity === mentionedQuantity;
  const packs = packageUnits && packageUnits > 1 ? suggestedQuantity / packageUnits : null;
  const matchesPacks = packs !== null && packs >= 0.5 && Math.round(packs) === mentionedQuantity;

  if (matchesUnits || matchesPacks) {
    return { kind: "match", text: "" };
  }

  return {
    kind: "mismatch",
    text: `Ojo: el sistema no sugiere ${mentionedQuantity}. Capaz viste el número de otro producto o renglón.`,
  };
}
