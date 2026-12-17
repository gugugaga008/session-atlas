// @vitest-environment jsdom
import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AIEstimateResult } from "../src/aiTypes";
import { SummaryDialog } from "../src/components/sessions/AIModals";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";

const aiMocks = vi.hoisted(() => ({
  aiChat: vi.fn(),
  aiEstimateContext: vi.fn(),
  aiGenerateHandoff: vi.fn(),
  aiGenerateTitle: vi.fn(),
  aiGetSummary: vi.fn(async () => null),
  aiSummarize: vi.fn(),
}));

vi.mock("../src/aiApi", () => aiMocks);

const estimate: AIEstimateResult = {
  session_count: 2,
  turn_count: 17,
  estimated_chars: 4200,
  estimated_tokens: 1234,
  compact: true,
  redacted_hits: [],
  preview_text: "redacted preview",
};

const key = { device_id: "local", source_id: "codex", relative_path: "session.jsonl" };

beforeEach(() => {
  aiMocks.aiEstimateContext.mockReset();
  aiMocks.aiEstimateContext.mockResolvedValue(estimate);
  aiMocks.aiGetSummary.mockClear();
});

it.each([
  ["zh", "2 条会话 · 17 条上下文消息（含工具结果） · 约 1,234 tokens"],
  ["en", "2 sessions · 17 context messages (incl. tool results) · ~1,234 tokens"],
] as const)("labels AI context estimates as messages in %s", async (lang, expected) => {
  setLanguage(lang);
  render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(SummaryDialog, {
        open: true,
        onOpenChange: vi.fn(),
        keys: [key],
        titleHint: "Estimate",
      }),
    ),
  );

  expect(await screen.findByText(expected)).not.toBeNull();
  expect(screen.queryByText(/17 轮|17 turns/)).toBeNull();
});
