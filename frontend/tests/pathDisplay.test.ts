// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { compactPath } from "../src/lib/pathDisplay";
import { SourcesPage } from "../src/pages/SourcesPage";
import { defaultPreferences, state } from "../src/state";
import type { ArchiveData } from "../src/types";

vi.mock("../src/api", () => ({
  openPath: vi.fn(async () => true),
  perform: vi.fn(async () => null),
  setSourceEnabled: vi.fn(async () => true),
}));

function archiveWithLongSource(path: string): ArchiveData {
  return {
    archive_root: "E:\\idea\\session-atlas\\_tmp\\qa-sandbox\\archive",
    device_id: "local",
    device_label: "Local",
    preferences: { ...defaultPreferences(), language: "en" },
    sources: [
      {
        id: "dsh-attachments",
        agent: "dsh",
        path,
        required: false,
        enabled: true,
        exists: true,
        files: 2,
        bytes: 128,
      },
    ],
  };
}

describe("compactPath", () => {
  it("leaves short Windows and Unix paths unchanged", () => {
    expect(compactPath("E:\\work\\archive")).toBe("E:\\work\\archive");
    expect(compactPath("/Users/demo/.claude")).toBe("/Users/demo/.claude");
    expect(compactPath("")).toBe("");
  });

  it("keeps the drive and useful trailing segments of a long Windows path", () => {
    const path = "E:\\idea\\session-atlas\\_tmp\\qa-sandbox\\archive\\SessionAtlasArchive";
    const compact = compactPath(path);

    expect(compact.length).toBeLessThanOrEqual(48);
    expect(compact.startsWith("E:\\…\\")).toBe(true);
    expect(compact.endsWith("\\qa-sandbox\\archive\\SessionAtlasArchive")).toBe(true);
  });

  it("keeps the root and trailing directories of a long Unix path", () => {
    const path = "/Users/alice/projects/session-atlas/frontend/src/components/layout/OnboardingDialog.tsx";
    const compact = compactPath(path);

    expect(compact.length).toBeLessThanOrEqual(48);
    expect(compact.startsWith("/…/")).toBe(true);
    expect(compact.endsWith("/components/layout/OnboardingDialog.tsx")).toBe(true);
  });

  it("preserves the end of a single long segment", () => {
    const filename = `${"a".repeat(72)}-transcript.jsonl`;
    const compact = compactPath(`C:\\Users\\demo\\${filename}`);

    expect(compact.length).toBeLessThanOrEqual(48);
    expect(compact.startsWith("C:\\…\\")).toBe(true);
    expect(compact.endsWith("-transcript.jsonl")).toBe(true);
    expect(compact).not.toContain(filename);
  });
});

describe("compact path presentation", () => {
  beforeEach(() => {
    localStorage.clear();
    setLanguage("en");
    state.sourceFilter = "all";
    state.sourceQuery = "";
  });

  afterEach(() => {
    cleanup();
    state.data = null;
  });

  it("shows the readable path tail while keeping the full path in the Tooltip", async () => {
    const user = userEvent.setup();
    const fullPath =
      "E:\\idea\\session-atlas\\_tmp\\qa-sandbox\\DSH_HOME\\attachments\\deep\\transcript.jsonl";
    state.data = archiveWithLongSource(fullPath);
    const expected = compactPath(fullPath);

    render(
      createElement(
        TooltipProvider,
        { delayDuration: 0 },
        createElement(SourcesPage),
      ),
    );

    const pathNode = screen.getByText(expected);
    expect(pathNode.textContent).toContain("attachments");
    expect(pathNode.textContent).toContain("transcript.jsonl");

    await user.hover(pathNode);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toBe(fullPath);
  });
});
