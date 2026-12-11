import { describe, it, expect, vi } from "vitest";
import {
  calculateEstimatedCost,
  logRecommendationEvent,
} from "../app/services/cost.server.js";

describe("Cost calculation and structured logging", () => {
  it("34. calculates estimated cost from configured token rates", () => {
    const result = calculateEstimatedCost({
      aiCallAttempted: true,
      usage: { input_tokens: 1000, output_tokens: 200 },
      inputCostPerMillion: 3.0,
      outputCostPerMillion: 15.0,
    });

    // (1000 / 1_000_000) * 3.0 + (200 / 1_000_000) * 15.0 = 0.003 + 0.003 = 0.006
    expect(result.inputTokens).toBe(1000);
    expect(result.outputTokens).toBe(200);
    expect(result.estimatedCostUsd).toBe(0.006);
  });

  it("35. reports 'unavailable' when pricing is not configured", () => {
    const result = calculateEstimatedCost({
      aiCallAttempted: true,
      usage: { input_tokens: 500, output_tokens: 100 },
      inputCostPerMillion: null,
      outputCostPerMillion: null,
    });

    expect(result.inputTokens).toBe(500);
    expect(result.outputTokens).toBe(100);
    expect(result.estimatedCostUsd).toBe("unavailable");
  });

  it("reports 0 cost when AI call was not attempted (cache hit / fallback)", () => {
    const result = calculateEstimatedCost({
      aiCallAttempted: false,
      usage: null,
      inputCostPerMillion: null,
      outputCostPerMillion: null,
    });

    expect(result.estimatedCostUsd).toBe(0);
  });

  it("reports 'unknown' when a failed AI call returns no token usage", () => {
    const result = calculateEstimatedCost({
      aiCallAttempted: true,
      aiCallFailed: true,
      usage: null,
      inputCostPerMillion: 3.0,
      outputCostPerMillion: 15.0,
    });

    expect(result.estimatedCostUsd).toBe("unknown");
  });

  it("emits structured JSON log without secrets", () => {
    const logger = vi.fn();
    const payload = logRecommendationEvent(
      {
        mainProductId: "gid://shopify/Product/1001",
        aiEnabled: true,
        cacheStatus: "HIT",
        source: "AI",
        aiCallAttempted: false,
        candidateCount: 5,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        durationMs: 12,
        fallbackReason: null,
        returnedCount: 4,
        rejectedCount: 1,
        dailyAiUsage: 1,
      },
      logger,
    );

    expect(logger).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(logger.mock.calls[0][0]);
    expect(parsed.cacheStatus).toBe("HIT");
    expect(parsed.estimatedCostUsd).toBe(0);
    expect(payload.returnedCount).toBe(4);
  });
});

