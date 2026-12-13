// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionPreview, SessionSummary } from "../src/types";
import { setLanguage } from "../src/i18n";
import { defaultSessionFilters, newSelection, state } from "../src/state";
import { sessionListRequestPayload } from "../src/api";
import { buildToolbar, describeActiveFilters, refreshToolbar, toolbarRefs } from "../src/views/sessions/toolbar";
import { renderTable } from "../src/views/sessions/tableView";
import { renderCards } from "../src/views/sessions/cardView";
import {
  buildSessionMarkdown,
  previewMetaBadges,
  renderHtmlViewPane,
  renderMetadataPane,
} from "../src/views/sessions/transcriptRenderer";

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
  state.sessions.total = 0;
  state.sessions.loaded = 0;
  state.sessions.selection = newSelection();
});

afterEach(() => {
  document.body.replaceChildren();
});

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

  it("hides account toolbar filter when no account facets exist and reveals it when accounts are present", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const onFiltersChanged = vi.fn();

    buildToolbar(host, {
      onFiltersChanged,
      onRefresh: vi.fn(),
      onViewModeChanged: vi.fn(),
      onExport: vi.fn(),
      onToggleAdvanced: vi.fn(),
      onSelectionChanged: vi.fn(),
    });

    const refs = toolbarRefs()!;
    expect(refs.account.hidden).toBe(true);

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
    refreshToolbar();
    expect(refs.account.hidden).toBe(false);

    // Selecting an account from the popover updates filter state & active chip.
    refs.account.click();
    const items = Array.from(document.querySelectorAll<HTMLButtonElement>(".popover-item"));
    const aliceItem = items.find((btn) => btn.textContent?.includes("alice@example.com"));
    expect(aliceItem).toBeTruthy();
    aliceItem!.click();
    expect(state.sessions.filters.account).toBe("alice@example.com");
    expect(onFiltersChanged).toHaveBeenCalled();

    refreshToolbar();
    expect(host.querySelector("#filter-chips")?.textContent).toContain("alice@example.com");
  });

  it("renders account pills in table view and card view only when account is present", () => {
    const tableHost = document.createElement("div");
    const sessions = [
      sampleSession({ account: "alice@example.com" }),
      sampleSession({ relative_path: "brain/22222222-2222-2222-2222-222222222222/task.md", account: "" }),
    ];
    renderTable(tableHost, sessions, {
      sort: "last_activity",
      sortDir: "desc",
      onSort: vi.fn(),
      onOpen: vi.fn(),
      onToggleRow: vi.fn(),
      onTogglePage: vi.fn(),
      onExportOne: vi.fn(),
      onLocate: vi.fn(),
      isSelected: () => false,
      previewKey: null,
    });
    const tablePills = tableHost.querySelectorAll(".account-pill");
    expect(tablePills.length).toBe(1);
    expect(tablePills[0].textContent).toBe("alice@example.com");

    const cardHost = document.createElement("div");
    renderCards(cardHost, sessions, {
      onOpen: vi.fn(),
      onToggleRow: vi.fn(),
      onExportOne: vi.fn(),
      onLocate: vi.fn(),
      isSelected: () => false,
      previewKey: null,
    });
    const cardPills = cardHost.querySelectorAll(".account-pill");
    expect(cardPills.length).toBe(1);
    expect(cardPills[0].textContent).toBe("alice@example.com");
  });

  it("displays account in preview badges, metadata pane, markdown, and preserves default HTML chat view", () => {
    const preview = samplePreview({ account: "alice@example.com" });
    const { badges } = previewMetaBadges(preview);
    expect(badges.some((el) => el.classList.contains("account-pill") && el.textContent === "alice@example.com")).toBe(true);

    const metaPane = renderMetadataPane(preview);
    expect(metaPane.textContent).toContain("Account");
    expect(metaPane.textContent).toContain("alice@example.com");

    expect(buildSessionMarkdown(preview)).toContain("alice@example.com");

    const htmlPane = renderHtmlViewPane(preview);
    expect(htmlPane.querySelector(".chat-bubble-user")?.textContent).toContain("Hello Antigravity");
    expect(htmlPane.querySelector(".chat-bubble-assistant")?.textContent).toContain("Done.");
  });
});
