// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionsPage } from "../src/pages/SessionsPage";
import { SessionsToolbar } from "../src/components/sessions/SessionsToolbar";
import { SessionTableView } from "../src/components/sessions/SessionTableView";
import { useResponsiveSidebar } from "../src/components/layout/Sidebar";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage, t } from "../src/i18n";
import { defaultTablePrefs, readTablePrefs, saveTablePrefs, TABLE_COLUMNS } from "../src/lib/sessionTable";
import {
  defaultSessionFilters,
  newSelection,
  SIDEBAR_COLLAPSE_KEY,
  state,
} from "../src/state";
import type { SessionSummary } from "../src/types";

vi.mock("../src/lib/sessionData", () => ({
  defaultSortDir: () => "desc",
  refreshSessionsData: vi.fn(async () => undefined),
  loadMoreSessionsData: vi.fn(async () => undefined),
}));

const ORIGINAL_WIDTH = window.innerWidth;

function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    device_id: "local",
    device_label: "Local",
    local: true,
    source_id: "codex",
    agent: "codex",
    relative_path: "sessions/example.jsonl",
    path: "C:\\sessions\\example.jsonl",
    size: 4096,
    mtime_ns: 1_700_000_000_000_000_000,
    title: "Investigate sticky columns",
    project: "session-atlas",
    turns: 3,
    ...overrides,
  };
}

function renderToolbar(viewMode: "table" | "card" = "table") {
  return render(
    createElement(
      TooltipProvider,
      TOOLTIP_PROVIDER_PROPS,
      createElement(SessionsToolbar, {
        viewMode,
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

beforeEach(() => {
  localStorage.clear();
  setLanguage("en");
  setViewportWidth(1024);
  state.sessions.filters = defaultSessionFilters();
  state.sessions.facets = null;
  state.sessions.list = [];
  state.sessions.total = 0;
  state.sessions.loaded = 0;
  state.sessions.selection = newSelection();
  state.sessions.previewKey = null;
  state.sessions.advancedOpen = false;
});

afterEach(() => {
  cleanup();
  setViewportWidth(ORIGINAL_WIDTH);
});

describe("Batch 2 regression coverage", () => {
  it("gives the session index a compact page header and constrained toolbar", () => {
    state.sessions.total = 1;
    state.sessions.list = [session()];

    render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(SessionsPage),
      ),
    );

    const header = document.querySelector("[data-sessions-header]");
    expect(header?.querySelector("h1")?.textContent).toBe("Session Browser");
    expect(header?.textContent).not.toContain("Filter sessions by time");
    expect(header?.className).toContain("max-w-[1480px]");
    expect(screen.getByRole("button", { name: /Export all \(1\)/i })).not.toBeNull();

    const toolbar = document.querySelector("[data-sessions-toolbar]");
    expect(toolbar?.className).toContain("max-w-[1480px]");
    expect(toolbar?.className).toContain("px-[var(--page-pad)]");
  });

  it("collapses the sidebar on narrow windows without overwriting the saved preference", () => {
    localStorage.setItem(SIDEBAR_COLLAPSE_KEY, "1");
    const { result } = renderHook(() => useResponsiveSidebar());

    expect(result.current.narrow).toBe(true);
    expect(result.current.collapsed).toBe(true);

    act(() => result.current.toggle());
    expect(result.current.collapsed).toBe(false);
    expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("1");

    act(() => setViewportWidth(1440));
    expect(result.current.narrow).toBe(false);
    expect(result.current.collapsed).toBe(true);

    act(() => result.current.toggle());
    expect(result.current.collapsed).toBe(false);
    expect(localStorage.getItem(SIDEBAR_COLLAPSE_KEY)).toBe("0");
  });

  it("keeps secondary filters together and counts the selected options", async () => {
    const user = userEvent.setup();
    renderToolbar();

    const rows = document.querySelectorAll("[data-toolbar-row]");
    expect(rows).toHaveLength(2);
    expect(document.querySelectorAll("input[type=search]")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: /More filters/i }));
    expect(await screen.findByText("File format")).not.toBeNull();
    expect(screen.getByText(/Search scope:/)).not.toBeNull();
    expect(screen.getByText(/Choose ordering:/)).not.toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "JSONL" }));
    await user.click(screen.getByRole("button", { name: "Full-text" }));
    await user.keyboard("{Escape}");
    const more = screen.getByRole("button", { name: /More filters.*JSONL.*Full-text/ });
    expect(more.textContent).toBe("2");
    expect(more.className).toContain("bg-brand-soft");
  });

  it.each([1024, 1440, 1600])("uses named icon-only filter triggers at %ipx", (width) => {
    setViewportWidth(width);
    state.sessions.facets = {
      total: 1, local: 1, remote: 0, recovered: 0, agents: {}, projects: [],
      accounts: [{ name: "alice@example.com", count: 1 }],
    };
    renderToolbar();

    for (const name of [
      /Agents.*All Agents/, /Account.*All accounts/, /Device.*All devices/, /Project.*All projects/,
      /Time field.*Activity/, /Time range.*All time/, /Advanced/, /More filters/, /Columns/,
    ]) {
      const trigger = screen.getByRole("button", { name });
      expect(trigger.querySelectorAll("svg")).toHaveLength(1);
      expect(trigger.hasAttribute("title")).toBe(false);
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(trigger.textContent).toBe("");
      expect(trigger.className).not.toContain("bg-brand-soft");
    }
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    expect(screen.getByRole("searchbox")).not.toBeNull();
    for (const name of ["Table", "Cards", "By file", "Digests", t("tipRefreshList")]) {
      expect(screen.getByRole("button", { name })).not.toBeNull();
    }
  });

  it("shows the current time field and preset in Chinese and applies each independently", async () => {
    const user = userEvent.setup();
    setLanguage("zh");
    renderToolbar();

    const field = screen.getByRole("button", { name: /时间依据/ });
    await user.hover(field);
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("时间依据 · 按活动时间");
    await user.click(field);
    await user.click(screen.getByRole("button", { name: "创建时间" }));
    expect(field.textContent).toBe("1");
    const range = screen.getByRole("button", { name: /时间范围/ });
    expect(range.textContent).toBe("");
    await user.click(range);
    await user.click(screen.getByRole("button", { name: "本周" }));
    expect(range.textContent).toBe("1");
    expect(state.sessions.filters).toMatchObject({ timeField: "created", timePreset: "this_week" });
    await user.keyboard("{Escape}");
    await user.hover(range);
    expect((await screen.findByRole("tooltip")).textContent).toContain("时间范围 · 本周");
  });

  it("keeps agent names in the hover hint while the badge tracks selection and removal", async () => {
    const user = userEvent.setup();
    renderToolbar();
    const agents = screen.getByRole("button", { name: /Agents/ });
    await user.click(agents);
    await user.click(screen.getByRole("checkbox", { name: "Codex" }));
    await user.click(screen.getByRole("checkbox", { name: "Claude Code" }));
    expect(agents.textContent).toBe("2");
    expect(agents.className).toContain("bg-brand-soft");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(agents));
    await user.hover(agents);
    expect((await screen.findByRole("tooltip")).textContent).toContain("Agents (multi-select) · Codex, Claude Code");
    await user.click(screen.getByRole("button", { name: t("filterClearAll") }));
    expect(agents.textContent).toBe("");
    expect(agents.className).not.toContain("bg-brand-soft");
  });

  it("counts quality switches and only complete advanced conditions", async () => {
    const user = userEvent.setup();
    renderToolbar();
    const trigger = screen.getByRole("button", { name: "Advanced" });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: /Add condition/ }));
    expect(trigger.textContent).toBe("");
    await user.type(screen.getByPlaceholderText(t("conditionValuePlaceholder")), "needle");
    expect(trigger.textContent).toBe("1");
    await user.click(screen.getByRole("switch", { name: t("filterHideSingle") }));
    expect(trigger.textContent).toBe("2");
    await user.keyboard("{Escape}");
    expect(state.sessions.advancedOpen).toBe(false);
    expect(trigger.getAttribute("aria-label")).toContain("needle");
  });

  it("explains column settings in both table and card views", async () => {
    const user = userEvent.setup();
    const table = renderToolbar("table");
    const tableSlot = table.container.querySelector("[data-columns-control]");
    expect(tableSlot?.getAttribute("data-view-mode")).toBe("table");
    const columns = screen.getByRole("button", { name: "Columns" });
    expect(columns.hasAttribute("disabled")).toBe(false);
    await user.hover(columns);
    expect((await screen.findByRole("tooltip")).textContent).toContain(t("tipColumns"));
    cleanup();

    const cards = renderToolbar("card");
    const cardSlot = cards.container.querySelector("[data-columns-control]");
    expect(cardSlot?.getAttribute("data-view-mode")).toBe("card");
    const disabled = screen.getByRole("button", { name: /^Columns$/i });
    expect(disabled.hasAttribute("disabled")).toBe(true);

    const hoverTarget = cardSlot?.querySelector("span.inline-flex");
    expect(hoverTarget).not.toBeNull();
    await user.hover(hoverTarget!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Column settings apply to table view only.",
    );
  });

  it("uses a tall scrollable column list with an overflow hint", async () => {
    const user = userEvent.setup();
    renderToolbar("table");

    await user.click(screen.getByRole("button", { name: /^Columns$/i }));
    const list = document.querySelector<HTMLElement>("[data-column-list]");
    expect(list).not.toBeNull();
    expect(list?.className).toContain("max-h-[min(60vh,520px)]");
    expect(document.querySelector("[data-column-scroll-hint]")).toBeNull();

    Object.defineProperty(list!, "clientHeight", { configurable: true, value: 180 });
    Object.defineProperty(list!, "scrollHeight", { configurable: true, value: 620 });
    fireEvent(window, new Event("resize"));

    await waitFor(() =>
      expect(document.querySelector("[data-column-scroll-hint]")).not.toBeNull(),
    );
    expect(screen.getByText("Scroll for more columns")).not.toBeNull();
    expect(document.querySelector("[data-column-scroll-fade]")).not.toBeNull();
  });

  it("offers every toggleable column, saves toggles and restores visibility and widths", async () => {
    const user = userEvent.setup();
    const prefs = defaultTablePrefs();
    prefs.widths.project = 230;
    saveTablePrefs(prefs);
    state.sessions.list = [session({ account: "alice@example.com" })];
    state.sessions.total = 1;
    render(
      <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
        <SessionsPage />
      </TooltipProvider>,
    );

    const columns = screen.getByRole("button", { name: "Columns" });
    await user.click(columns);
    const choices = screen.getByRole("dialog").querySelectorAll('[role="checkbox"]');
    expect(Array.from(choices, (choice) => choice.getAttribute("aria-label"))).toEqual(
      TABLE_COLUMNS.filter((column) => !column.fixed).map((column) => t(column.labelKey)),
    );
    expect(Array.from(choices).every((choice) => !choice.hasAttribute("disabled"))).toBe(true);

    const actions = screen.getByRole("checkbox", { name: "Actions" });
    await user.click(actions);
    expect(screen.queryByRole("columnheader", { name: "Actions" })).toBeNull();
    expect(readTablePrefs().hidden).toContain("actions");
    expect(columns.textContent).toBe("1");
    await user.click(actions);
    expect(screen.getByRole("columnheader", { name: "Actions" })).not.toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Account" }));
    const account = screen.getByRole("columnheader", { name: "Account" }) as HTMLTableCellElement;
    const cell = screen.getByText("alice@example.com").closest("td");
    expect(cell?.cellIndex).toBe(account.cellIndex);
    expect(cell?.querySelector(".account-pill")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
    expect(screen.queryByText("alice@example.com")).toBeNull();
    expect(readTablePrefs()).toEqual(defaultTablePrefs());
    expect(columns.textContent).toBe("");
  });

  it("constrains the advanced builder and keeps only the table header sticky", () => {
    state.sessions.advancedOpen = true;
    state.sessions.list = [session()];
    state.sessions.total = 1;
    renderToolbar("table");
    const advanced = screen.getByRole("dialog", { name: "Advanced" }).querySelector("section");
    expect(advanced?.className).toContain("max-w-[1120px]");
    expect(advanced?.className).toContain("mx-auto");
    cleanup();

    const table = render(
      createElement(
        TooltipProvider,
        TOOLTIP_PROVIDER_PROPS,
        createElement(SessionTableView, {
          sessions: [session()],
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

    const head = table.container.querySelector("thead")!;
    expect([...head.classList]).toEqual(expect.arrayContaining(["sticky", "top-0", "z-20", "bg-surface-2"]));
    for (const cell of table.container.querySelectorAll<HTMLElement>("th, td")) {
      expect(cell.style.left).toBe("");
      expect(cell.className).not.toMatch(/\bsticky\b|\bborder-r\b|\bshadow-/);
    }
    expect(table.container.querySelector("[data-sticky-column]")).toBeNull();
  });
});
