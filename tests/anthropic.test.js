import { describe, it, expect, vi } from "vitest";
import { getConfig } from "../app/services/config.server.js";
import { filterEligiblePool } from "../app/services/rules.server.js";
import {
  rankWithAnthropic,
  parseAnthropicResponse,
} from "../app/services/anthropic.server.js";
import {
  SAMPLE_DATASET,
  classicCasualShirt,
  casualChinos,
  leatherBelt,
} from "./fixtures/products.js";

const candidates = SAMPLE_DATASET.filter((p) => p.id !== classicCasualShirt.id);
const baseConfig = getConfig({
  AI_ENABLED: "true",
  ANTHROPIC_API_KEY: "test-key",
  ANTHROPIC_MODEL: "test-model",
  AI_TIMEOUT_MS: "200",
  AI_MAX_TOKENS: "512",
});
const { eligible } = filterEligiblePool(candidates, classicCasualShirt, baseConfig);

describe("Anthropic AI integration", () => {
  it("15. does not invoke Anthropic when AI is disabled", async () => {
    const createMock = vi.fn();
    const res = await rankWithAnthropic({
      mainProduct: classicCasualShirt,
      eligibleEntries: eligible,
      config: { ...baseConfig, aiEnabled: false },
      clientFactory: () => ({ messages: { create: createMock } }),
    });

    expect(res.ok).toBe(false);
    expect(res.attempted).toBe(false);
    expect(res.reason).toBe("ai_disabled");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("16. activates fallback when API key is missing", async () => {
    const createMock = vi.fn();
    const res = await rankWithAnthropic({
      mainProduct: classicCasualShirt,
      eligibleEntries: eligible,
      config: { ...baseConfig, anthropicApiKey: "" },
      clientFactory: () => ({ messages: { create: createMock } }),
    });

    expect(res.ok).toBe(false);
    expect(res.attempted).toBe(false);
    expect(res.reason).toBe("missing_api_key");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("17. activates fallback when AI times out", async () => {
    const createMock = vi.fn((_body, opts) => {
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => {
          const err = new Error("Request aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const res = await rankWithAnthropic({
      mainProduct: classicCasualShirt,
      eligibleEntries: eligible,
      config: { ...baseConfig, aiTimeoutMs: 50 },
      clientFactory: () => ({ messages: { create: createMock } }),
    });

    expect(res.ok).toBe(false);
    expect(res.attempted).toBe(true);
    expect(res.reason).toBe("ai_timeout");
  });

  it("18. activates fallback on AI API error", async () => {
    const createMock = vi.fn().mockRejectedValue(new Error("Upstream 500"));
    const res = await rankWithAnthropic({
      mainProduct: classicCasualShirt,
      eligibleEntries: eligible,
      config: baseConfig,
      clientFactory: () => ({ messages: { create: createMock } }),
    });

    expect(res.ok).toBe(false);
    expect(res.attempted).toBe(true);
    expect(res.reason).toBe("ai_api_error");
  });

  it("19. activates fallback on invalid JSON text response", () => {
    const allowlist = new Set([casualChinos.id, leatherBelt.id]);
    const parsed = parseAnthropicResponse(
      {
        stop_reason: "end_turn",
        content: [{ type: "text", text: "{not-valid-json" }],
      },
      allowlist,
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe("invalid_ai_json");
  });

  it("20. activates fallback on invalid structured output", () => {
    const allowlist = new Set([casualChinos.id, leatherBelt.id]);
    const parsed = parseAnthropicResponse(
      {
        stop_reason: "tool_use",
        content: [
          {
            type: "tool_use",
            name: "submit_recommendations",
            input: { wrongField: [casualChinos.id] },
          },
        ],
      },
      allowlist,
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe("invalid_ai_schema");
  });

  it("21. rejects invented product IDs while retaining valid allowlisted IDs", () => {
    const allowlist = new Set([casualChinos.id, leatherBelt.id]);
    const parsed = parseAnthropicResponse(
      {
        stop_reason: "tool_use",
        content: [
          {
            type: "tool_use",
            name: "submit_recommendations",
            input: {
              recommendedProductIds: [
                "gid://shopify/Product/999999",
                casualChinos.id,
                casualChinos.id, // duplicate
              ],
            },
          },
        ],
      },
      allowlist,
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.rankedIds).toEqual([casualChinos.id]);
    expect(parsed.rejectedIds).toEqual(["gid://shopify/Product/999999"]);
  });

  it("discards response completely if all returned IDs are invented", () => {
    const allowlist = new Set([casualChinos.id]);
    const parsed = parseAnthropicResponse(
      {
        stop_reason: "tool_use",
        content: [
          {
            type: "tool_use",
            name: "submit_recommendations",
            input: {
              recommendedProductIds: ["gid://shopify/Product/999999"],
            },
          },
        ],
      },
      allowlist,
    );

    expect(parsed.ok).toBe(false);
    expect(parsed.reason).toBe("all_ai_ids_rejected");
  });
});

