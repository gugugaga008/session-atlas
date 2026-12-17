// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Input } from "../src/components/ui/input";
import { Switch } from "../src/components/ui/switch";
import {
  Hint,
  TOOLTIP_PROVIDER_PROPS,
  TooltipProvider,
} from "../src/components/ui/tooltip";
import { SettingsCard } from "../src/components/settings/settings-search";
import { ExportModal, type ExportScope } from "../src/components/sessions/ExportModal";
import { setLanguage } from "../src/i18n";
import { applyPreferences, defaultPreferences } from "../src/state";

const tauriMocks = vi.hoisted(() => ({
  setTheme: vi.fn(async () => undefined),
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: tauriMocks.invoke,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ setTheme: tauriMocks.setTheme }),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/api")>(),
  defaultExportDir: vi.fn(async () => null),
}));

function tooltip(node: React.ReactElement) {
  return createElement(TooltipProvider, TOOLTIP_PROVIDER_PROPS, node);
}

beforeEach(() => {
  tauriMocks.setTheme.mockClear();
  tauriMocks.invoke.mockClear();
  setLanguage("en");
});

describe("Batch 1 regressions", () => {
  it("keeps a checked Switch brand-colored when wrapped by Hint", () => {
    const onDirect = vi.fn();
    const onWrapped = vi.fn();
    render(
      tooltip(
        createElement(
          "div",
          null,
          createElement(
            Hint,
            { label: "Enabled feature" },
            createElement(Switch, {
              checked: true,
              onCheckedChange: onDirect,
              "aria-label": "Direct switch",
            }),
          ),
          createElement(
            Hint,
            { label: "Wrapped feature" },
            createElement(
              "span",
              { className: "inline-flex" },
              createElement(Switch, {
                checked: true,
                onCheckedChange: onWrapped,
                "aria-label": "Span-wrapped switch",
              }),
            ),
          ),
        ),
      ),
    );

    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(2);
    for (const control of switches) {
      expect(control.getAttribute("aria-checked")).toBe("true");
      expect(control.className).toContain("aria-checked:bg-brand");
    }

    fireEvent.click(switches[0]);
    expect(onDirect).toHaveBeenCalledWith(false);
    fireEvent.click(switches[1]);
    expect(onWrapped).toHaveBeenCalledWith(false);
  });

  it("does not open a Tooltip when a hover-only guarded input receives focus", async () => {
    render(
      tooltip(
        createElement(
          Hint,
          { label: "Search help", focusable: false },
          createElement(Input, { "aria-label": "Search" }),
        ),
      ),
    );

    const input = screen.getByRole("textbox", { name: "Search" });
    input.focus();
    expect(document.activeElement).toBe(input);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    const user = userEvent.setup();
    await user.hover(input);
    await waitFor(() => expect(screen.getByRole("tooltip").textContent).toBe("Search help"));
    await user.unhover(input);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("keeps granularity choices multi-line and fully contained", () => {
    const key = { device_id: "local", source_id: "codex", relative_path: "session.jsonl" };
    const scope: ExportScope = {
      total: 1,
      selectAllMatching: false,
      keys: [key],
      excludedKeys: [],
      filter: null,
      filterSummary: "",
      hasZstd: false,
    };
    render(
      tooltip(
        createElement(ExportModal, {
          open: true,
          onOpenChange: vi.fn(),
          scope,
        }),
      ),
    );

    const full = screen.getByRole("button", { name: /Full archive/ });
    expect(full.getAttribute("aria-pressed")).toBe("true");
    expect(full.className).toContain("h-auto");
    const detail = screen.getByText("Includes thinking and tool input/output, matching the preview");
    expect(detail.className).toContain("whitespace-normal");
    expect(screen.getByRole("button", { name: /Compact review/ }).className).toContain("h-auto");
  });

  it("syncs light and dark preferences to the native window theme", () => {
    applyPreferences({ ...defaultPreferences(), theme: "dark", language: "en" });
    expect(tauriMocks.setTheme).toHaveBeenLastCalledWith("dark");

    applyPreferences({ ...defaultPreferences(), theme: "light", language: "en" });
    expect(tauriMocks.setTheme).toHaveBeenLastCalledWith("light");
  });

  it("gives settings cards enough scroll margin below the sticky search bar", () => {
    render(
      createElement(
        SettingsCard,
        {
          id: "sec-test",
          title: "Test section",
          desc: "Description",
          children: createElement("div", null, "Body"),
        },
      ),
    );

    const section = document.getElementById("sec-test");
    expect(section?.hasAttribute("data-settings-section")).toBe(true);
    expect(section?.className).toContain("scroll-mt-[72px]");
  });
});
