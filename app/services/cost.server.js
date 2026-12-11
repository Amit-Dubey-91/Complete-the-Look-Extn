/**
 * AI cost calculation and structured operational logging.
 * Never logs API keys, Shopify tokens, or customer PII.
 */

/**
 * Calculates estimated AI cost in USD from actual token usage and configured rates.
 *
 * @param {object} params
 * @param {boolean} params.aiCallAttempted
 * @param {boolean} [params.aiCallFailed=false]
 * @param {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number } | null} [params.usage=null]
 * @param {number | null} params.inputCostPerMillion
 * @param {number | null} params.outputCostPerMillion
 * @returns {{ inputTokens: number, outputTokens: number, estimatedCostUsd: number | "unavailable" | "unknown" }}
 */
export function calculateEstimatedCost({
  aiCallAttempted,
  aiCallFailed = false,
  usage = null,
  inputCostPerMillion,
  outputCostPerMillion,
}) {
  // Cache hits and requests that do not invoke AI incur zero additional AI cost
  if (!aiCallAttempted) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
    };
  }

  // Failed API requests without returned token usage must report "unknown"
  if (
    !usage ||
    typeof usage.input_tokens !== "number" ||
    typeof usage.output_tokens !== "number"
  ) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: aiCallFailed ? "unknown" : "unavailable",
    };
  }

  const inputTokens = Math.max(0, usage.input_tokens);
  const outputTokens = Math.max(0, usage.output_tokens);

  // Additional token categories if present on usage (billable at input rate if not separately configured)
  const cacheCreationTokens =
    typeof usage.cache_creation_input_tokens === "number"
      ? Math.max(0, usage.cache_creation_input_tokens)
      : 0;
  const cacheReadTokens =
    typeof usage.cache_read_input_tokens === "number"
      ? Math.max(0, usage.cache_read_input_tokens)
      : 0;

  if (
    inputCostPerMillion === null ||
    inputCostPerMillion === undefined ||
    outputCostPerMillion === null ||
    outputCostPerMillion === undefined
  ) {
    return {
      inputTokens,
      outputTokens,
      estimatedCostUsd: "unavailable",
    };
  }

  const totalInputEquivalent = inputTokens + cacheCreationTokens + cacheReadTokens;
  const inputCost = (totalInputEquivalent / 1_000_000) * inputCostPerMillion;
  const outputCost = (outputTokens / 1_000_000) * outputCostPerMillion;
  const totalCost = Number((inputCost + outputCost).toFixed(8));

  return {
    inputTokens,
    outputTokens,
    estimatedCostUsd: totalCost,
  };
}

/**
 * Emits a structured JSON operational log line for a recommendation request.
 *
 * @param {object} entry
 * @param {(line: string) => void} [logger=console.info]
 */
export function logRecommendationEvent(entry, logger = console.info) {
  const safePayload = {
    event: "complete_the_look.recommendation",
    timestamp: new Date().toISOString(),
    mainProductId: entry.mainProductId,
    aiEnabled: Boolean(entry.aiEnabled),
    cacheStatus: entry.cacheStatus,
    source: entry.source,
    aiCallAttempted: Boolean(entry.aiCallAttempted),
    candidateCount: entry.candidateCount ?? 0,
    inputTokens: entry.inputTokens ?? 0,
    outputTokens: entry.outputTokens ?? 0,
    estimatedCostUsd: entry.estimatedCostUsd ?? 0,
    durationMs: Math.round(entry.durationMs ?? 0),
    fallbackReason: entry.fallbackReason ?? null,
    returnedCount: entry.returnedCount ?? 0,
    rejectedCount: entry.rejectedCount ?? 0,
    dailyAiUsage: entry.dailyAiUsage ?? 0,
  };

  logger(JSON.stringify(safePayload));
  return safePayload;
}

