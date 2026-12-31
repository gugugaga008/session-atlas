// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPreview, SessionSummary } from "../src/types";
import { setLanguage } from "../src/i18n";
import {
  defaultSessionFilters,
  newSelection,
  notifyState,
  state,
} from "../src/state";
import { sessionListRequestPayload } from "../src/api";
import { describeActiveFilters } from "../src/lib/sessionFilters";
import { defaultTablePrefs } from "../src/lib/sessionTable";
import { SessionsToolbar } from "../src/components/sessions/SessionsToolbar";
import { SessionTableView } from "../src/components/sessions/SessionTableView";
import { SessionCardView } from "../src/components/sessions/SessionCardView";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import {
  buildSessionMarkdown,
  previewMetaBadges,
  renderHtmlViewPane,
  renderMetadataPane,
} from "../src/views/sessions/transcriptRenderer";

vi.mock("../src/lib/sessionData", () => ({
  refreshSessionsData: vi.fn(async () => undefined),
  loadMoreSessionsData: vi.fn(async () => undefined),
}));

function sampleSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    device_id: "local",
    device_label: "Local",
    local: true,
    source_id: "antigravity",
    agent: "antigravity",
    relative_path: "brain/11111111-1111-1111-1111-111111111111/task.md",
    path: "/tmp/brain/11111111-1111-1111-1111-111111111111/task.md",
    size: 2048,
    mtime_ns: 1_700_000_000_000_000_000,
    title: "Refactor auth flow",
    project: "session-atlas",
    turns: 4,
    account: "alice@example.com",
    ...overrides,
  };
}

function samplePreview(overrides: Partial<SessionPreview> = {}): SessionPreview {
  return {
    device_id: "local",
    device_label: "Local",
    local: true,
    source_id: "antigravity",
    agent: "antigravity",
    relative_path: "brain/11111111-1111-1111-1111-111111111111/task.md",
    path: "/tmp/brain/11111111-1111-1111-1111-111111111111/task.md",
    size: 2048,
    mtime_ns: 1_700_000_000_000_000_000,
    format: "markdown",
    truncated: false,
    title: "Refactor auth flow",
    account: "alice@example.com",
    turns: [
      { turn_index: 0, role: "user", text: "Hello Antigravity" },
      { turn_index: 1, role: "assistant", text: "Done." },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  setLanguage("en");
  localStorage.clear();
  state.sessions.filters = defaultSessionFilters();
  state.sessions.facets = null;
  state.sessions.list = [];
  state.sessions.catalogTotal = 0;
  state.sessions.catalogLoaded = false;
  state.sessions.total = 0;
  state.sessions.loaded = 0;
  state.sessions.selection = newSelection();
  state.sessions.previewKey = null;
  state.sessions.advancedOpen = false;
});

function renderToolbar() {
  return render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(SessionsToolbar, {
        viewMode: "table",
        onViewModeChange: vi.fn(),
        tablePrefs: defaultTablePrefs(),
        onTablePrefsChange: vi.fn(),
        onFileSearch: vi.fn(),
        onDigests: vi.fn(),
        onSortChange: vi.fn(),
        onAISummarize: vi.fn(),
        onAIChat: vi.fn(),
        onAIHandoff: vi.fn(),
        onAIGenerateTitles: vi.fn(),
        onAIExtractCards: vi.fn(),
      }),
    ),
  );
}

describe("Antigravity Google account filtering & UI", () => {
  it("serializes account filter into sessionListRequestPayload and active filter summary", () => {
    expect(sessionListRequestPayload(0, 50).account).toBeNull();
    state.sessions.filters.account = "alice@example.com";
    expect(sessionListRequestPayload(0, 50).account).toBe("alice@example.com");
    expect(describeActiveFilters()).toContain("alice@example.com");

    state.sessions.filters.account = "__unassigned__";
    expect(sessionListRequestPayload(0, 50).account).toBe("__unassigned__");
    expect(describeActiveFilters()).toContain("Unassigned");
  });

  it("shows filtered and indexed hit counts with interpolated labels", () => {
    state.sessions.total = 2;
    state.sessions.catalogTotal = 10;
    state.sessions.catalogLoaded = true;
    state.sessions.facets = {
      total: 10,
      local: 10,
      remote: 0,
      recovered: 0,
      agents: {},
      projects: [],
      accounts: [],
    };
    renderToolbar();

    expect(screen.getByText("2 / 10")).not.toBeNull();
    expect(document.body.textContent).not.toContain("{x}");
    expect(document.body.textContent).not.toContain("{y}");
  });

  it("reveals the account toolbar filter with account facets and applies the selected account", async () => {
    const user = userEvent.setup();
    renderToolbar();

    expect(screen.queryByRole("button", { name: /All accounts/i })).toBeNull();

    act(() => {
      state.sessions.facets = {
        total: 3,
        local: 3,
        remote: 0,
        recovered: 0,
        agents: { antigravity: 3 },
        projects: [],
        accounts: [
          { name: "alice@example.com", count: 2 },
          { name: "bob@example.com", count: 1 },
        ],
      };
      notifyState();
    });

    const trigger = screen.getByRole("button", { name: /All accounts/i });
    await user.click(trigger);
    const alice = await screen.findByRole("button", { name: /alice@example.com/i });
    await user.click(alice);

    expect(state.sessions.filters.account).toBe("alice@example.com");
    const applied = await screen.findByRole("button", { name: /alice@example.com/i });
    expect(applied.className).toContain("bg-brand-soft");
  });

  it("keeps account pills out of table titles and shows them on cards with an account", () => {
    const sessions = [
      sampleSession({ account: "alice@example.com", has_thinking: true, has_tool_calls: true }),
      sampleSession({
        relative_path: "brain/22222222-2222-2222-2222-222222222222/task.md",
        account: "",
      }),
    ];
    const table = render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(SessionTableView, {
          sessions,
          prefs: defaultTablePrefs(),
          onPrefsChange: vi.fn(),
          sort: "last_activity",
          sortDir: "desc",
          onSort: vi.fn(),
          onOpen: vi.fn(),
          onToggleRow: vi.fn(),
          onTogglePage: vi.fn(),
          onExportOne: vi.fn(),
          onLocate: vi.fn(),
        }),
      ),
    );
    expect(table.container.querySelector(".account-pill")).toBeNull();
    expect(table.container.textContent).not.toContain("alice@example.com");
    const title = screen.getAllByText("Refactor auth flow")[0].closest("td");
    expect(title?.querySelectorAll("svg")).toHaveLength(2);
    cleanup();

    const cards = render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(SessionCardView, {
          sessions,
          onOpen: vi.fn(),
          onToggleRow: vi.fn(),
          onExportOne: vi.fn(),
          onLocate: vi.fn(),
        }),
      ),
    );
    const cardPills = cards.container.querySelectorAll(".account-pill");
    expect(cardPills).toHaveLength(1);
    expect(cardPills[0].textContent).toBe("alice@example.com");
    expect(cards.container.textContent).toContain("4 conversation turns");
    expect(cards.container.textContent).not.toContain("{n}");
  });

  it("displays account in preview badges, metadata pane, markdown, and HTML chat view", () => {
    const preview = samplePreview({ account: "alice@example.com" });
    const { badges } = previewMetaBadges(preview);
    expect(
      badges.some(
        (element) =>
          element.classList.contains("account-pill") &&
          element.textContent === "alice@example.com",
      ),
    ).toBe(true);

    const metaPane = renderMetadataPane(preview);
    expect(metaPane.textContent).toContain("Account");
    expect(metaPane.textContent).toContain("alice@example.com");
    expect(buildSessionMarkdown(preview)).toContain("alice@example.com");

    const htmlPane = renderHtmlViewPane(preview);
    expect(htmlPane.querySelector(".chat-bubble-user")?.textContent).toContain("Hello Antigravity");
    expect(htmlPane.querySelector(".chat-bubble-assistant")?.textContent).toContain("Done.");
  });
});
