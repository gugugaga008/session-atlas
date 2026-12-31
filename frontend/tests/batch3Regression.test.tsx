// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardsPage } from "../src/pages/CardsPage";
import { DevicesPage } from "../src/pages/DevicesPage";
import { OverviewPage } from "../src/pages/OverviewPage";
import { SessionsPage } from "../src/pages/SessionsPage";
import { SettingsPage } from "../src/pages/SettingsPage";
import { SourcesPage } from "../src/pages/SourcesPage";
import { Sidebar } from "../src/components/layout/Sidebar";
import { DigestsDialog } from "../src/components/sessions/InsightsModals";
import { SessionCardView } from "../src/components/sessions/SessionCardView";
import { SessionTableView } from "../src/components/sessions/SessionTableView";
import { SessionsToolbar } from "../src/components/sessions/SessionsToolbar";
import { SnippetLine } from "../src/components/sessions/sessionAtoms";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "../src/components/ui/tooltip";
import { setLanguage } from "../src/i18n";
import { formatSizeKiB } from "../src/dom";
import { formatLogLine } from "../src/lib/logDisplay";
import { defaultTablePrefs } from "../src/lib/sessionTable";
import { projectLabel, projectTooltip } from "../src/lib/sessionDisplay";
import { refreshSessionsData } from "../src/lib/sessionData";
import {
  defaultPreferences,
  defaultSessionFilters,
  newSelection,
  state,
} from "../src/state";
import type { ArchiveData, SessionFacets, SessionSummary } from "../src/types";

const apiMocks = vi.hoisted(() => ({
  fetchSessionCatalog: vi.fn(async () => null),
  fetchSessions: vi.fn(),
  fetchTemplates: vi.fn(async () => undefined),
  getAutostart: vi.fn(async () => null),
  perform: vi.fn(async () => null),
  readLogs: vi.fn(async () => undefined),
  setSourceEnabled: vi.fn(async () => true),
}));

const aiMocks = vi.hoisted(() => ({
  aiCardsDelete: vi.fn(async () => null),
  aiCardsExportRules: vi.fn(async () => null),
  aiCardsExtract: vi.fn(async () => null),
  aiCardsMerge: vi.fn(async () => null),
  aiCardsUpsert: vi.fn(async () => null),
  aiConfigGet: vi.fn(async () => null),
  aiConfigSave: vi.fn(async () => null),
  aiDigestsDelete: vi.fn(async () => null),
  aiDigestsGenerate: vi.fn(async () => null),
  aiDigestsList: vi.fn(async () => []),
  aiProviderTest: vi.fn(async () => null),
  lanWebCreateQRToken: vi.fn(async () => null),
  lanWebRotatePin: vi.fn(async () => null),
  lanWebStatus: vi.fn(async () => null),
  mcpInfo: vi.fn(async () => null),
  metaVersionsClean: vi.fn(async () => null),
  metaVersionsList: vi.fn(async () => null),
  metaVersionsRestore: vi.fn(async () => null),
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
  message: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  ...apiMocks,
}));

vi.mock("../src/aiApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/aiApi")>(),
  ...aiMocks,
}));

vi.mock("sonner", () => ({
  toast: toastMocks,
}));

function renderTooltip(node: ReactElement, delayDuration = 0) {
  return render(
    createElement(
      TooltipProvider,
      { ...TOOLTIP_PROVIDER_PROPS, delayDuration },
      node,
    ),
  );
}

function preferences() {
  return { ...defaultPreferences(), language: "en" };
}

function facets(total: number): SessionFacets {
  return {
    total,
    local: total,
    remote: 0,
    recovered: 0,
    agents: { codex: total },
    projects: [],
    accounts: [],
  };
}

function baseArchive(overrides: Partial<ArchiveData> = {}): ArchiveData {
  return {
    archive_root: "E:\\idea\\session-atlas\\_tmp\\qa-sandbox\\archive",
    device_id: "11111111-aaaa-bbbb-cccc-222222222222",
    device_label: "QA workstation",
    preferences: preferences(),
    sources: [],
    index: {
      updated_at: "2026-12-16T13:33:19Z",
      local_files: 12,
      remote_files: 6,
      bytes: 4096,
      local_bytes: 3072,
      remote_bytes: 1024,
      recovered_bytes: 0,
      errors: [],
      sources: [],
    },
    lan: {
      running: true,
      device_id: "11111111-aaaa-bbbb-cccc-222222222222",
      peers: [],
      state: "running",
      completion: 100,
    },
    logs: { lines: [] },
    template: { content: "" },
    ...overrides,
  };
}

function session(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    device_id: "local",
    device_label: "QA workstation",
    local: true,
    source_id: "codex",
    agent: "codex",
    relative_path: "sessions/example.jsonl",
    path: "E:\\sessions\\example.jsonl",
    size: 4096,
    mtime_ns: 1_700_000_000_000_000_000,
    title: "Investigate counts",
    project: "session-atlas",
    turns: 3,
    ...overrides,
  };
}

function renderToolbar() {
  return renderTooltip(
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
  );
}

function renderTable(sessions: SessionSummary[]) {
  return renderTooltip(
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
  );
}

function renderCards(sessions: SessionSummary[]) {
  return renderTooltip(
    createElement(SessionCardView, {
      sessions,
      onOpen: vi.fn(),
      onToggleRow: vi.fn(),
      onExportOne: vi.fn(),
      onLocate: vi.fn(),
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  setLanguage("en");
  state.data = null;
  state.prefs = preferences();
  state.pending = new Set();
  state.view = "overview";
  state.invite = null;
  state.sourceFilter = "all";
  state.sourceQuery = "";
  state.sessions.filters = defaultSessionFilters();
  state.sessions.facets = null;
  state.sessions.list = [];
  state.sessions.catalogTotal = 0;
  state.sessions.catalogLoaded = false;
  state.sessions.total = 0;
  state.sessions.loaded = 0;
  state.sessions.selection = newSelection();
  state.cards = { items: [], loaded: true, loading: false };
  state.settings = {
    logLevel: "all",
    logs: [],
    template: "",
    updateInfo: null,
    checkingUpdate: false,
    autostart: null,
    diagnostics: "",
  };
  for (const mock of Object.values(apiMocks)) mock.mockClear();
  for (const mock of Object.values(aiMocks)) mock.mockClear();
  for (const mock of Object.values(toastMocks)) mock.mockClear();
  apiMocks.getAutostart.mockResolvedValue(null);
  apiMocks.fetchSessionCatalog.mockResolvedValue(null);
  apiMocks.fetchTemplates.mockResolvedValue(undefined);
  apiMocks.readLogs.mockResolvedValue(undefined);
  apiMocks.setSourceEnabled.mockResolvedValue(true);
  aiMocks.aiConfigGet.mockResolvedValue(null);
  aiMocks.aiDigestsList.mockResolvedValue([]);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe("Batch 3 regression coverage", () => {
  it("keeps the browsable session catalog total across filtered and auxiliary queries", async () => {
    apiMocks.fetchSessions.mockResolvedValueOnce({
      total: 3,
      offset: 0,
      limit: 100,
      sessions: [session()],
      facets: facets(15),
    });
    await refreshSessionsData();
    expect(state.sessions.catalogTotal).toBe(15);
    expect(state.sessions.catalogLoaded).toBe(true);

    state.sessions.filters.query = "needle";
    apiMocks.fetchSessions.mockResolvedValueOnce({
      total: 1,
      offset: 0,
      limit: 100,
      sessions: [session()],
      facets: facets(1),
    });
    await refreshSessionsData();
    expect(state.sessions.total).toBe(1);
    expect(state.sessions.catalogTotal).toBe(15);

    state.sessions.filters.query = "";
    state.sessions.filters.includeAux = true;
    apiMocks.fetchSessions.mockResolvedValueOnce({
      total: 18,
      offset: 0,
      limit: 100,
      sessions: [session()],
      facets: facets(18),
    });
    await refreshSessionsData();
    expect(state.sessions.total).toBe(18);
    expect(state.sessions.catalogTotal).toBe(15);
  });

  it("loads the unfiltered catalog separately when the first list query is narrowed", async () => {
    state.sessions.filters.query = "needle";
    state.sessions.filters.includeAux = true;
    apiMocks.fetchSessionCatalog.mockResolvedValueOnce(facets(15));
    apiMocks.fetchSessions.mockResolvedValueOnce({
      total: 2,
      offset: 0,
      limit: 100,
      sessions: [session()],
      facets: facets(2),
    });

    await refreshSessionsData();
    await waitFor(() => expect(state.sessions.catalogLoaded).toBe(true));
    expect(state.sessions.catalogTotal).toBe(15);
    expect(state.sessions.facets?.total).toBe(2);
  });

  it("explains browsable sessions versus indexed files in badges and tooltips", async () => {
    const user = userEvent.setup();
    state.sessions.total = 13;
    state.sessions.catalogTotal = 15;
    state.sessions.catalogLoaded = true;
    state.sessions.facets = facets(15);
    state.data = baseArchive();
    renderToolbar();

    const badge = document.querySelector<HTMLElement>("[data-session-count-badge]");
    expect(badge?.textContent).toBe("13 / 15");
    await user.hover(badge!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("13 / 15");
    expect(tooltip.textContent).toContain("browsable sessions");
    expect(tooltip.textContent).toContain("18 indexed files (including auxiliary files");
    cleanup();

    renderTooltip(
      createElement(Sidebar, {
        onOpenNews: vi.fn(),
        onOpenCommand: vi.fn(),
      }),
    );
    const sessionsButton = screen.getByRole("button", { name: /Session Browser/ });
    expect(sessionsButton.textContent).toContain("15");
    await user.hover(sessionsButton);
    const sidebarTooltip = await screen.findByRole("tooltip");
    expect(sidebarTooltip.textContent).toContain("15 browsable sessions (excluding auxiliary files)");
    expect(sidebarTooltip.textContent).toContain("18 indexed files (including auxiliary files)");
    cleanup();

    renderTooltip(createElement(OverviewPage));
    const scope = document.querySelector("[data-count-scope]");
    expect(scope?.textContent).toContain("15 browsable sessions");
    expect(scope?.textContent).toContain("18 indexed files (including auxiliary files)");
    expect(screen.getAllByText("Incl. auxiliary files")).toHaveLength(2);
  });

  it("shows matched, browsable and indexed-file totals in the session footer", () => {
    state.sessions.list = [session()];
    state.sessions.total = 13;
    state.sessions.loaded = 13;
    state.sessions.catalogTotal = 15;
    state.sessions.catalogLoaded = true;
    state.data = baseArchive();
    renderTooltip(createElement(SessionsPage));

    const summary = document.querySelector("[data-session-count-summary]");
    expect(summary?.textContent).toContain("Matched 13 / 15 browsable sessions");
    expect(summary?.textContent).toContain("18 indexed files (including auxiliary files)");
    expect(screen.getByText(/All 13 sessions/)).not.toBeNull();
  });

  it("uses indexed files as the denominator when auxiliary files are included", async () => {
    const user = userEvent.setup();
    state.sessions.filters.includeAux = true;
    state.sessions.total = 17;
    state.sessions.catalogTotal = 15;
    state.sessions.catalogLoaded = true;
    state.sessions.facets = facets(15);
    state.data = baseArchive();
    renderToolbar();

    const badge = document.querySelector<HTMLElement>("[data-session-count-badge]");
    expect(badge?.textContent).toBe("17 / 18");
    await user.hover(badge!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("17 / 18 indexed files");
    expect(tooltip.textContent).toContain("15 browsable sessions");
  });

  it("gives empty card tabs distinct guidance and reports empty JSON exports", async () => {
    const user = userEvent.setup();
    renderTooltip(createElement(CardsPage));

    const extractButtons = screen.getAllByRole("button", { name: "Extract cards" });
    expect(extractButtons[0].className).toContain("whitespace-nowrap");
    expect(screen.getByText("Draft inbox is empty")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Session Browser" })).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "JSON" }));
    expect(toastMocks.warning).toHaveBeenCalledWith("No active cards to export");

    await user.click(screen.getByRole("tab", { name: /Active Library/ }));
    expect(screen.getByText("Active library is empty")).not.toBeNull();
    expect(screen.queryByText(/Generate drafts from the latest 5 sessions/)).toBeNull();
    expect(screen.getByRole("button", { name: "Open Draft Inbox" })).not.toBeNull();
    expect(screen.getAllByRole("button", { name: "New Card" }).length).toBeGreaterThanOrEqual(2);

    await user.type(screen.getByRole("textbox", { name: "Search experience cards" }), "missing");
    expect(screen.getByText("No cards match the current filter")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("Active library is empty")).not.toBeNull();
  });

  it("points digest empty states to the real AI sync section", async () => {
    renderTooltip(createElement(DigestsDialog, { open: true, onOpenChange: vi.fn() }));
    expect(
      await screen.findByText(
        "Enable scheduled generation in Settings → AI Sync → Scheduled Daily & Weekly Digests",
      ),
    ).not.toBeNull();
    expect(screen.queryByText(/AI Policy/)).toBeNull();
  });

  it("shows a mixed parent switch when only some agent sources are enabled", async () => {
    state.data = baseArchive({
      sources: [
        {
          id: "dsh-main",
          agent: "deepseek-harness",
          path: "E:\\sources\\dsh\\sessions",
          required: true,
          enabled: true,
          exists: true,
          files: 4,
          bytes: 4096,
        },
        {
          id: "dsh-attachments",
          agent: "deepseek-harness",
          path: "E:\\sources\\dsh\\attachments",
          required: false,
          enabled: false,
          exists: true,
          files: 2,
          bytes: 1024,
        },
        {
          id: "dsh-logs",
          agent: "deepseek-harness",
          path: "E:\\sources\\dsh\\logs",
          required: false,
          enabled: true,
          exists: true,
          files: 1,
          bytes: 512,
        },
      ],
    });
    renderTooltip(createElement(SourcesPage));

    expect(screen.getByText("Partially on 2/3")).not.toBeNull();
    const parentSwitch = screen.getByRole("switch", {
      name: /DSH partially on 2\/3, click to enable all/,
    });
    expect(parentSwitch.getAttribute("data-mixed")).toBe("true");
    expect(parentSwitch.getAttribute("aria-checked")).toBe("false");
    expect(parentSwitch.className).toContain("bg-brand/50");

    fireEvent.click(parentSwitch);
    await waitFor(() =>
      expect(apiMocks.setSourceEnabled).toHaveBeenCalledWith(
        null,
        "deepseek-harness",
        true,
      ),
    );
  });

  it("renders empty source directories as neutral instead of ready", () => {
    state.data = baseArchive({
      sources: [
        {
          id: "claude-attachments",
          agent: "claude",
          path: "E:\\sources\\claude\\attachments",
          required: false,
          enabled: true,
          exists: true,
          files: 0,
          bytes: 0,
        },
      ],
    });
    renderTooltip(createElement(SourcesPage));

    expect(screen.getByText("Empty directories")).not.toBeNull();
    expect(screen.getByText("Empty · 0 B")).not.toBeNull();
    expect(screen.queryByText("All ready")).toBeNull();
  });

  it("formats structured logs with one local timestamp and keeps raw UTC in details", async () => {
    const raw = "2026-12-16T13:33:19Z [INFO] SessionAtlas: Sync started";
    const formatted = formatLogLine({ level: "INFO", text: raw });
    expect(formatted.structured).toBe(true);
    expect(formatted.level).toBe("INFO");
    expect(formatted.message).toBe("Sync started");
    expect(formatted.utcTimestamp).toBe("2026-12-16T13:33:19Z");
    expect(formatted.localTime).not.toBe("2026-12-16T13:33:19Z");
    expect(formatted.localTime).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    const syncthing = "2026-12-16 21:33:19.123 WRN watcher: folder unavailable";
    const syncthingFormatted = formatLogLine({ level: "UNKNOWN", text: syncthing });
    expect(syncthingFormatted.structured).toBe(true);
    expect(syncthingFormatted.level).toBe("WARN");
    expect(syncthingFormatted.localTime).toBe("2026-12-16 21:33:19");
    expect(syncthingFormatted.message).toBe("watcher: folder unavailable");
    expect(syncthingFormatted.utcTimestamp).toBe("");

    const plain = formatLogLine({ level: "WARN", text: "Syncthing warning: slow" });
    expect(plain.structured).toBe(false);
    expect(plain.message).toBe("Syncthing warning: slow");

    state.data = baseArchive({
      logs: { lines: [{ level: "INFO", text: raw }] },
    });
    renderTooltip(createElement(SettingsPage));
    const row = await waitFor(() => {
      const node = document.querySelector<HTMLElement>("[data-log-raw]");
      expect(node).not.toBeNull();
      return node!;
    });
    expect(row.getAttribute("data-log-raw")).toBe(raw);
    expect(row.getAttribute("data-log-utc")).toBe("2026-12-16T13:33:19Z");
    expect(row.textContent?.match(/\[INFO\]/g)).toHaveLength(1);
    expect(row.textContent).toContain(formatted.localTime);
    expect(row.textContent).not.toContain("SessionAtlas:");
  });

  it("replaces repeated storage settings copy with complementary descriptions", async () => {
    state.data = baseArchive();
    renderTooltip(createElement(SettingsPage));
    await waitFor(() => expect(document.getElementById("sec-storage")).not.toBeNull());

    const storageCard = document.getElementById("sec-storage")!;
    const storageDescription = storageCard.querySelector("header p")?.textContent ?? "";
    const archiveDescription =
      storageCard.querySelector("[data-settings-row] .text-muted-foreground")?.textContent ?? "";
    const systemCard = document.getElementById("sec-system")!;
    const systemTitle = systemCard.querySelector("h2")?.textContent ?? "";
    const systemDescription = systemCard.querySelector("header p")?.textContent ?? "";

    expect(storageDescription).not.toBe("");
    expect(archiveDescription).not.toBe("");
    expect(storageDescription).not.toBe(archiveDescription);
    expect(systemDescription).not.toBe(systemTitle);
    expect(systemDescription).not.toBe("");
  });

  it.each([
    [0, "0 KiB"],
    [1, "< 0.1 KiB"],
    [102, "< 0.1 KiB"],
    [103, "0.1 KiB"],
    [49_562, "48.4 KiB"],
    [512 * 1024, "512.0 KiB"],
    [1000 * 1024, "1,000 KiB"],
    [1_887_436, "1,843 KiB"],
    [1024 * 1024 * 1024, "1,048,576 KiB"],
  ] as const)("formats %i session bytes as %s", (bytes, expected) => {
    expect(formatSizeKiB(bytes)).toBe(expected);
  });

  it("uses KiB in both views and shows exact bytes on hover in the table", async () => {
    const user = userEvent.setup();
    const sessions = [session({ size: 1_887_436 })];
    renderTable(sessions);
    const size = screen.getByText("1,843 KiB");
    expect(size.closest("td")?.classList.contains("text-right")).toBe(true);
    expect(size.classList.contains("font-mono")).toBe(true);
    expect(screen.getByText("This device")).not.toBeNull();
    await user.hover(size);
    expect((await screen.findByRole("tooltip")).textContent).toBe("1,887,436 B");
    cleanup();

    setLanguage("zh");
    renderCards(sessions);
    expect(screen.getByText("1,843 KiB")).not.toBeNull();
    expect(screen.getByText("本机")).not.toBeNull();
  });

  it("uses only real project or workspace names for Antigravity sessions", () => {
    const source = session({ agent: "antigravity", project: "", ai_title: "Weekly report" });
    const uuid = "11111111-2222-3333-4444-555555555555";
    expect(projectLabel(source)).toBe("-");
    expect(projectLabel({ ...source, project: uuid, cwd: "C:\\antigravity\\brain" })).toBe("-");
    expect(projectLabel({ ...source, project: "brain/task.md", cwd: uuid })).toBe("-");
    expect(projectLabel({ ...source, project: uuid, cwd: "C:\\work\\reports\\" })).toBe("reports");
    expect(projectLabel({ ...source, project: "Atlas", cwd: "/work/reports" })).toBe("Atlas");
  });

  it("hides technical Antigravity paths from labels while retaining them in tooltips", async () => {
    const user = userEvent.setup();
    const antigravity = session({
      agent: "antigravity",
      source_id: "antigravity-brain",
      title: "周报折线图改造",
      project: "11111111-2222-3333-4444-555555555555\\.system_generated\\logs\\transcript.jsonl",
      cwd: "",
      relative_path:
        "11111111-2222-3333-4444-555555555555/.system_generated/logs/transcript.jsonl",
      path: "E:\\sources\\antigravity\\11111111-2222-3333-4444-555555555555\\.system_generated\\logs\\transcript.jsonl",
    });

    expect(projectLabel(antigravity)).toBe("-");
    expect(projectTooltip(antigravity)).toContain(antigravity.path);

    const table = renderTable([antigravity]);
    expect(screen.getAllByText(antigravity.title)).toHaveLength(1);
    expect(table.container.textContent).not.toContain(".system_generated");
    expect(table.container.textContent).not.toContain("11111111-2222-3333-4444-555555555555");
    await user.hover(screen.getByText("-"));
    const tableTooltip = await screen.findByRole("tooltip");
    expect(tableTooltip.textContent).toContain(antigravity.path);
    expect(tableTooltip.textContent).toContain(antigravity.relative_path);
    cleanup();

    const cards = renderCards([antigravity]);
    expect(cards.container.textContent).not.toContain(".system_generated");
    expect(cards.container.textContent).not.toContain("11111111-2222-3333-4444-555555555555");
    await user.hover(screen.getByText("-", { selector: "span.truncate" }));
    const cardTooltip = await screen.findByRole("tooltip");
    expect(cardTooltip.textContent).toContain(antigravity.path);
  });

  it("explains that conversation turns exclude tool calls and results", async () => {
    const user = userEvent.setup();
    renderTable([session()]);

    await user.hover(screen.getByRole("button", { name: "Conversation turns" }));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain(
      "Counts user and assistant messages, excluding tool calls and results",
    );
  });

  it("labels search snippets with the post-index message number", () => {
    render(
      <SnippetLine
        snippet={{
          turn_index: 600,
          role: "tool",
          text: "matched output",
        }}
      />,
    );
    expect(screen.getByText("Message #601")).not.toBeNull();
  });

  it("explains empty QR state and uses a dedicated enlarged-QR subtitle", async () => {
    const user = userEvent.setup();
    state.data = baseArchive();
    renderTooltip(createElement(DevicesPage));
    expect(screen.getByText("Generate a pairing link to show the QR code")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Generate pairing link" })).not.toBeNull();
    expect(document.querySelector("#invite-qr-holder")).toBeNull();
    cleanup();

    state.invite = {
      link: "https://pair.invalid/session-atlas?token=abc123",
      expires_at: new Date(Date.now() + 120_000).toISOString(),
    };
    renderTooltip(createElement(DevicesPage));
    expect(document.querySelector("#invite-qr-holder")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Enlarge" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Scan with another device to pair")).not.toBeNull();
    expect(within(dialog).queryByText(/Double-click the QR/)).toBeNull();
  });
});
