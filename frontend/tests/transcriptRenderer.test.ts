// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { state } from "../src/state";
import { renderMarkdown } from "../src/markdown";
import { setLanguage } from "../src/i18n";
import { icon } from "../src/dom";
import type { PreviewTurn, SessionPreview } from "../src/types";
import {
  appendPreviewPage, materializePreview, renderFilesTouched, renderHtmlViewPane,
  previewMetaBadges, renderMetadataPane, renderPromptTOC, renderTranscriptPane,
  revealTurnAncestors, toggleAllBlocks,
} from "../src/views/sessions/transcriptRenderer";

export function session(agent: string, turns: PreviewTurn[], extra: Partial<SessionPreview> = {}): SessionPreview {
  return {
    agent, device_id: "local", device_label: "Local", source_id: agent,
    relative_path: "fixture.jsonl", path: "fixture.jsonl", size: 100, mtime_ns: 0,
    local: true, format: "jsonl", truncated: false,
    turns: turns.map((turn, turn_index) => ({ turn_index, ...turn })), ...extra,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  state.prefs.preview_expand_system_prompt = false;
  setLanguage("en");
});

describe("Lightweight DOM icons", () => {
  it("builds all transcript SVG glyphs through the SVG DOM API", () => {
    const names = [
      "activity",
      "archive",
      "bot",
      "book",
      "clock",
      "file",
      "message",
      "search",
      "shield",
      "user",
      "wrench",
      "zap",
    ] as const;
    for (const name of names) {
      const svg = icon(name, 14);
      expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg.getAttribute("class")).toBe("ui-icon");
      expect(svg.getAttribute("width")).toBe("14");
      expect(svg.getAttribute("stroke-width")).toBe("1.75");
      expect(svg.childElementCount).toBeGreaterThan(0);
      for (const child of Array.from(svg.children)) {
        expect(child.namespaceURI).toBe("http://www.w3.org/2000/svg");
      }
    }
  });
});

describe("Preview metadata and message counts", () => {
  it("keeps technical identifiers, paths, strategy and raw excerpts in a collapsed disclosure", () => {
    setLanguage("en");
    const preview = session("codex", [{ role: "user", text: "Inspect metadata" }], {
      device_id: "device-secret-id",
      device_label: "Peer laptop",
      source_id: "source-secret-id",
      relative_path: "deep/relative/session.jsonl",
      path: "/private/physical/session.jsonl",
      local: false,
      recovered: false,
      raw_excerpt: "UNIQUE_RAW_EXCERPT",
      thinking_level: "high",
      cwd: "E:/workspace/session-atlas",
    });
    const root = renderMetadataPane(preview);
    const summaryTable = root.querySelector<HTMLTableElement>(".card > .meta-table")!;
    const summaryText = summaryTable.textContent ?? "";
    expect(summaryText).toContain("Peer laptop");
    expect(summaryText).toContain("Remote sync copy (receive-only)");
    expect(summaryText).not.toContain("receiveonly");
    expect(summaryText).not.toContain("device-secret-id");
    expect(summaryText).not.toContain("source-secret-id");
    expect(summaryText).not.toContain("deep/relative/session.jsonl");
    expect(summaryText).not.toContain("/private/physical/session.jsonl");
    expect(summaryText).not.toContain("Metadata index with on-demand preview");
    expect(summaryText).not.toContain("UNIQUE_RAW_EXCERPT");

    const advanced = root.querySelector<HTMLDetailsElement>("details.meta-advanced")!;
    expect(advanced.open).toBe(false);
    expect(advanced.querySelector("summary")?.textContent).toBe("Advanced technical details");
    const advancedText = advanced.textContent ?? "";
    expect(advancedText).toContain("Session");
    expect(advancedText).toContain("device-secret-id / source-secret-id");
    expect(advancedText).toContain("Source ID");
    expect(advancedText).toContain("source-secret-id");
    expect(advancedText).toContain("Relative path");
    expect(advancedText).toContain("deep/relative/session.jsonl");
    expect(advancedText).toContain("File path");
    expect(advancedText).toContain("/private/physical/session.jsonl");
    expect(advancedText).toContain("Metadata index with on-demand preview");
    expect(advancedText).toContain("UNIQUE_RAW_EXCERPT");
  });

  it("localizes source labels and sync semantics in Chinese", () => {
    setLanguage("zh");
    const local = renderMetadataPane(
      session("codex", [], {
        source_id: "hidden-source",
        relative_path: "brain/demo/session.jsonl",
        local: true,
        recovered: false,
      }),
    );
    expect(local.querySelector(".meta-table")?.textContent).toContain("本机 · Local");
    expect(local.querySelector(".meta-advanced summary")?.textContent).toBe("高级技术信息");
    expect(local.querySelector(".meta-advanced")?.textContent).toContain("来源标识");
    expect(local.querySelector(".meta-advanced")?.textContent).not.toContain("Source ID");
    expect(local.querySelector(".meta-advanced")?.textContent).toContain("相对路径");
    expect(local.querySelector(".meta-advanced")?.textContent).toContain("元数据索引，按需加载预览");

    const recovered = renderMetadataPane(
      session("codex", [], { local: true, recovered: true }),
    );
    expect(recovered.querySelector(".meta-table")?.textContent).toContain("历史迁移副本");

    const remote = renderMetadataPane(
      session("codex", [], { local: false, recovered: false, device_label: "Studio PC" }),
    );
    expect(remote.querySelector(".meta-table")?.textContent).toContain("远端同步副本（仅接收）");
  });

  it("renders preview badge subtitles as messages rather than turns", () => {
    setLanguage("en");
    const { sub } = previewMetaBadges(
      session("codex", [{ role: "user", text: "One" }, { role: "assistant", text: "Two" }], {
        total_turns: 4,
      }),
    );
    expect(sub).toContain("4 messages");
    expect(sub.join(" ")).not.toContain("turns");
  });
});

describe("HTML session preview", () => {
  it.each(["antigravity", "pi", "codex"])("folds the entire %s exchange, retaining final markdown and every turn anchor", (agent) => {
    const preview = session(agent, [
      { role: "user", text: "<USER_REQUEST>Fix the preview</USER_REQUEST>\n<ADDITIONAL_METADATA>private metadata</ADDITIONAL_METADATA>" },
      { role: "assistant", text: "I will inspect it", thinking: "hidden reasoning" },
      { role: "assistant", text: "Reading files", tools: [{ name: "read", category: "read", input: '{"path":"frontend/src/markdown.ts"}', output: "file contents" }] },
      { role: "text", text: "Created At: 2026-01-01\nCompleted At: 2026-01-01\nCommand output:\nraw result" },
      { role: "note", text: "diagnostic detail" },
      { role: "tool", text: "standalone tool result", tool_name: "edit", category: "edit", tool_input: '{"path":"frontend/src/markdown.ts","oldText":"a","newText":"b"}', tool_output: "done" },
      { role: "assistant", text: "**Fixed**\nReady to use.", thinking: "final reasoning" },
      { role: "user", text: "<USER_INPUT>Thanks</USER_INPUT>\n<USER_SETTINGS_CHANGE>internal settings</USER_SETTINGS_CHANGE>" },
      { role: "assistant", text: "You're welcome." },
    ], { system_prompt: "hidden system instructions" });
    const root = renderHtmlViewPane(preview);
    expect(root.querySelector(".system-prompt-block")).toBeNull();
    expect(root.querySelectorAll(".chat-msg-user")).toHaveLength(2);
    expect(root.querySelectorAll(".chat-text")).toHaveLength(2);
    expect(root.querySelector(".chat-text strong")?.textContent).toBe("Fixed");
    expect(root.querySelector(".chat-avatar svg")).not.toBeNull();
    expect(root.querySelector(".chat-bubble-user")?.textContent).toBe("Fix the preview");
    expect(root.querySelectorAll(".chat-bubble-user")[1].textContent).toBe("Thanks");
    const group = root.querySelector<HTMLDetailsElement>("details.exec-group")!;
    expect(group.open).toBe(false);
    expect(group.querySelector(".tool-block")).toBeNull();
    expect(root.textContent).not.toContain("I will inspect it");
    for (let i = 0; i < preview.turns.length; i++) expect(root.querySelector(`[data-turn-index="${i}"]`)).not.toBeNull();
    const anchor = root.querySelector<HTMLElement>('[data-turn-index="5"]')!;
    revealTurnAncestors(anchor);
    expect(group.open).toBe(true);
    expect(anchor.textContent).toContain("standalone tool result");
    expect(anchor.querySelector(".tool-block")).not.toBeNull();
    expect(group.textContent).toContain("I will inspect it");
    expect(group.textContent).toContain("diagnostic detail");
    expect(group.textContent).toContain("raw result");
    expect(group.querySelector(".tool-block .tool-output")).toBeNull();
    materializePreview(root);
    expect(group.querySelector(".tool-block .tool-output")?.textContent).toBe("file contents");
    expect(group.querySelector(".thinking-body")?.textContent).toBe("hidden reasoning");
    const indices = [...new Set(Array.from(root.querySelectorAll<HTMLElement>("[data-turn-index]"), (node) => Number(node.dataset.turnIndex)))].sort((a, b) => a - b);
    expect(indices).toEqual(preview.turns.map((turn) => turn.turn_index));
    toggleAllBlocks(root, true);
    expect(root.textContent).not.toContain("hidden system instructions");
    expect(Array.from(root.querySelectorAll<HTMLDetailsElement>("details")).every((node) => node.open)).toBe(true);
    toggleAllBlocks(root, false);
    expect(Array.from(root.querySelectorAll<HTMLDetailsElement>("details")).every((node) => !node.open)).toBe(true);
  });

  it.each(["antigravity", "pi", "codex"])("cleans only complete structural prompt envelopes for %s in chat and TOC", (agent) => {
    const envelopes = [
      "<USER_REQUEST>Read file</USER_REQUEST>",
      "  <USER_INPUT>Read file</USER_INPUT>  ",
      "<USER_REQUEST>Read file</USER_REQUEST>\n<ADDITIONAL_METADATA>private</ADDITIONAL_METADATA>",
      "<ADDITIONAL_METADATA>before</ADDITIONAL_METADATA>\n<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>\n<USER_INPUT>Read file</USER_INPUT>\n<USER_SETTINGS_CHANGE>after</USER_SETTINGS_CHANGE>\n<ADDITIONAL_METADATA>private</ADDITIONAL_METADATA>",
    ];
    for (const text of envelopes) {
      const preview = session(agent, [{ role: "user", text }]);
      expect(renderHtmlViewPane(preview).querySelector(".chat-bubble-user")?.textContent).toBe("Read file");
      for (const prompt_toc of [undefined, [{ turn_index: 0, text: "cached label" }]]) {
        expect(renderPromptTOC({ ...preview, prompt_toc }, () => {}).root.querySelector(".preview-toc-text")?.textContent).toBe("Read file");
      }
      // A paginated TOC may refer to a turn that is not loaded yet.
      expect(renderPromptTOC({ ...preview, turns: [], prompt_toc: [{ turn_index: 0, text }] }, () => {}).root.querySelector(".preview-toc-text")?.textContent).toBe("Read file");
    }
  });

  it.each(["antigravity", "pi", "codex"])("preserves literal and incomplete prompt tags for %s in chat and TOC", (agent) => {
    const messages = [
      "Explain <USER_REQUEST>hello</USER_REQUEST> and its syntax",
      "Explain <USER_INPUT>hello</USER_INPUT> and its syntax",
      "<USER_REQUEST>hello</USER_REQUEST> and its syntax",
      "<USER_REQUEST>hello",
      "<USER_INPUT>hello</USER_REQUEST>",
      "Literal <ADDITIONAL_METADATA>hello</ADDITIONAL_METADATA>",
      "Thanks\n<USER_SETTINGS_CHANGE>settings</USER_SETTINGS_CHANGE>",
      "```xml\n<USER_REQUEST>hello</USER_REQUEST>\n```",
    ];
    for (const text of messages) {
      const preview = session(agent, [{ role: "user", text }]);
      const bubble = renderHtmlViewPane(preview).querySelector(".chat-bubble-user")!;
      if (text.startsWith("```")) expect(bubble.querySelector("code")?.textContent).toBe("<USER_REQUEST>hello</USER_REQUEST>");
      else expect(bubble.textContent).toBe(renderMarkdown(text).textContent);
      const label = text.replace(/\s+/g, " ");
      const expected = label.length > 60 ? label.slice(0, 60) + "…" : label;
      for (const prompt_toc of [undefined, [{ turn_index: 0, text: "cached label" }]]) {
        expect(renderPromptTOC({ ...preview, prompt_toc }, () => {}).root.querySelector(".preview-toc-text")?.textContent).toBe(expected);
      }
      expect(renderPromptTOC({ ...preview, turns: [], prompt_toc: [{ turn_index: 0, text }] }, () => {}).root.querySelector(".preview-toc-text")?.textContent).toBe(expected);
    }
  });

  it.each([
    "Created At: today\nCompleted At: later\nCommand output: result", "Completed At: now", "Command output: result",
    "Showing lines 1-200", "SYSTEM_MESSAGE: internal", "<SYSTEM_MESSAGE>internal</SYSTEM_MESSAGE>",
    "MEMORY[session] internal", "<user_rules>internal</user_rules>", "user_rules: internal",
  ])("folds raw assistant/text output: %s", (text) => {
    for (const role of ["assistant", "text"]) {
      const root = renderHtmlViewPane(session("antigravity", [{ role: "user", text: "Run it" }, { role, text }]));
      expect(root.querySelector(".chat-text")).toBeNull();
      expect(root.querySelector("details.exec-group")).not.toBeNull();
      materializePreview(root);
      expect(root.querySelector(".exec-body")?.textContent).toContain(text);
    }
  });

  it.each([
    "The Created At: field is a timestamp.",
    "The command succeeded.\n\nCommand output:\nAll tests passed.",
    "Result:\nCreated At: today\nCompleted At: later",
    "The preview contains:\nShowing lines 1-200",
    "The prompt contains:\nSYSTEM_MESSAGE: example\nMEMORY[session] example\nuser_rules: example",
    "```text\nCreated At: today\nCompleted At: later\nCommand output: example\n```",
    "~~~text\nShowing lines 1-200\nSYSTEM_MESSAGE: example\nMEMORY[session] example\n<user_rules>example</user_rules>\n~~~",
    "Example:\n\n```text\nCommand output: example\n```\n\nAll tests passed.",
  ])("keeps prose and fenced execution markers as a final answer: %s", (text) => {
    for (const role of ["assistant", "text"]) {
      const root = renderHtmlViewPane(session("codex", [{ role: "user", text: "Explain" }, { role, text }]));
      expect(root.querySelector(".chat-text")?.textContent).toBe(renderMarkdown(text).textContent);
      expect(root.querySelector("details.exec-group")).toBeNull();
    }
  });

  it.each(["note", "system"])("uses the %s role to keep diagnostics after the final answer in execution", (role) => {
    const text = "SYSTEM_MESSAGE: internal";
    const root = renderHtmlViewPane(session("codex", [
      { role: "assistant", text: "All tests passed." },
      { role, text },
    ]));
    expect(root.querySelector(".chat-text")?.textContent).toBe("All tests passed.");
    expect(root.querySelector("details.exec-group")).not.toBeNull();
    materializePreview(root);
    expect(root.querySelector(".exec-body")?.textContent).toContain(text);
  });

  it("recognizes execution markers after leading whitespace", () => {
    const root = renderHtmlViewPane(session("codex", [{ role: "assistant", text: "\n  Command output: result" }]));
    expect(root.querySelector(".chat-text")).toBeNull();
    materializePreview(root);
    expect(root.querySelector(".exec-body pre")?.textContent).toContain("Command output: result");
  });

  it("keeps an incomplete exchange folded across pages and preserves first-page metadata", () => {
    const first = session("pi", [{ role: "user", text: "Fix it" }, { role: "assistant", text: "Looking now" }], { total_turns: 4, has_more: true, raw_excerpt: "original", offset_turn: 0 });
    expect(renderHtmlViewPane(first).querySelector(".chat-text")).toBeNull();
    const page = session("pi", [{ role: "tool", text: "result", turn_index: 2 }, { role: "assistant", text: "Fixed", turn_index: 3 }], { offset_turn: 2, has_more: false, total_turns: 4 });
    const merged = appendPreviewPage(first, page);
    expect(merged.raw_excerpt).toBe("original");
    expect(merged.offset_turn).toBe(0);
    expect(merged.turns).toHaveLength(4);
    const root = renderHtmlViewPane(merged);
    expect(root.querySelector(".chat-text")?.textContent).toBe("Fixed");
    materializePreview(root);
    expect(root.querySelector(".exec-body")?.textContent).toContain("Looking now");
  });

  it("does not promote narration followed by a tool call to a final response", () => {
    const root = renderHtmlViewPane(session("pi", [{ role: "user", text: "Fix it" }, { role: "assistant", text: "I'll check" }, { role: "tool", text: "result" }]));
    expect(root.querySelector(".chat-text")).toBeNull();
    expect(root.querySelectorAll("details.exec-group")).toHaveLength(1);
  });

  it("points to Metadata when a hidden system prompt is the only content", () => {
    setLanguage("en");
    const root = renderHtmlViewPane(session("codex", [], { system_prompt: "hidden instructions" }));
    expect(root.querySelector(".system-prompt-block")).toBeNull();
    expect(root.querySelector(".preview-empty")?.textContent).toContain("Metadata");
  });

  it.each([renderTranscriptPane, renderMetadataPane])("defers the system prompt by default in %s", (render) => {
    setLanguage("en");
    const root = render(session("codex", [], { system_prompt: "**system**" }));
    const system = root.querySelector<HTMLDetailsElement>(".system-prompt-block")!;
    expect(system.querySelector("summary")?.textContent).toContain("System prompt");
    expect(system.closest(".meta-advanced")).toBeNull();
    expect(system.open).toBe(false);
    expect(system.querySelector("strong")).toBeNull();
    materializePreview(root);
    expect(system.querySelector("strong")?.textContent).toBe("system");
    expect(system.open).toBe(false);
  });

  it.each([renderHtmlViewPane, renderTranscriptPane, renderMetadataPane])("opens and immediately hydrates the system prompt when preferred in %s", (render) => {
    state.prefs.preview_expand_system_prompt = true;
    const root = render(session("codex", [], { system_prompt: "**system**" }));
    const system = root.querySelector<HTMLDetailsElement>(".system-prompt-block")!;
    expect(system.open).toBe(true);
    expect(system.querySelector("strong")?.textContent).toBe("system");
    materializePreview(root);
    system.dispatchEvent(new Event("toggle"));
    expect(system.querySelectorAll("strong")).toHaveLength(1);
    expect(system.open).toBe(true);
  });

  it("omits blank prompts even when automatic expansion is enabled", () => {
    state.prefs.preview_expand_system_prompt = true;
    const preview = session("codex", [], { system_prompt: "  \n  " });
    for (const render of [renderHtmlViewPane, renderTranscriptPane, renderMetadataPane]) {
      expect(render(preview).querySelector(".system-prompt-block")).toBeNull();
    }
  });

  it("constructs collapsed content on a native details toggle", () => {
    const root = renderHtmlViewPane(session("pi", [{ role: "assistant", text: "progress", thinking: "reason" }], { has_more: true }));
    const group = root.querySelector<HTMLDetailsElement>(".exec-group")!;
    group.open = true;
    group.dispatchEvent(new Event("toggle"));
    expect(group.textContent).toContain("progress");
    expect(group.querySelector(".thinking-block")).not.toBeNull();
  });

  it("keeps TOC and Files Touched callbacks tied to source turn indices", () => {
    const preview = session("pi", [{ role: "user", text: "<USER_REQUEST>Read file</USER_REQUEST>" }, { role: "tool", text: "", tool_name: "read", category: "read", tool_input: '{"path":"a.ts"}' }]);
    let target = -1;
    const toc = renderPromptTOC(preview, (index) => { target = index; });
    expect(toc.root.textContent).toContain("Read file");
    expect(toc.root.textContent).not.toContain("USER_REQUEST");
    toc.root.querySelector<HTMLButtonElement>(".preview-toc-item")!.click();
    expect(target).toBe(0);
    renderFilesTouched(preview, (index) => { target = index; }).querySelector<HTMLButtonElement>(".preview-file-row")!.click();
    expect(target).toBe(1);
  });

  it("keeps an 845-turn Antigravity exchange small until expansion", () => {
    const turns: PreviewTurn[] = [{ role: "user", text: "Investigate" }];
    for (let i = 1; i < 844; i++) turns.push({ role: "assistant", text: `Checking ${i}`, thinking: "reason ".repeat(300), tools: [{ name: "read", input: '{"path":"a.ts"}', output: "output\n".repeat(300) }] });
    turns.push({ role: "assistant", text: "**Complete**" });
    const started = performance.now();
    const root = renderHtmlViewPane(session("antigravity", turns));
    const elapsed = performance.now() - started;
    expect(root.querySelectorAll(".chat-text")).toHaveLength(1);
    expect(root.querySelectorAll("details.exec-group")).toHaveLength(1);
    expect(root.querySelectorAll(".tool-block, .thinking-block")).toHaveLength(0);
    expect(root.querySelectorAll("*").length).toBeLessThan(1100);
    expect(new Set(Array.from(root.querySelectorAll<HTMLElement>("[data-turn-index]"), (node) => node.dataset.turnIndex)).size).toBe(845);
    expect(elapsed).toBeLessThan(500);
    console.info(`845-turn Antigravity initial DOM: ${root.querySelectorAll("*").length} elements, ${elapsed.toFixed(0)} ms`);
  });
});

it("renders line breaks, local table/code containers, and literal untrusted HTML", () => {
  const root = renderMarkdown('First line\nSecond line\n\n| Name | Value |\n| -- | -- |\n| long | value |\n\n```ts\nconst x = 1;\n```\n\n<img src=x onerror=alert(1)>');
  expect(root.querySelector(".md-p br")).not.toBeNull();
  expect(root.querySelector(".md-table-scroll > table")).not.toBeNull();
  expect(root.querySelector(".md-code > pre > code")?.textContent).toBe("const x = 1;");
  expect(root.querySelector("img")).toBeNull();
  expect(root.textContent).toContain("<img src=x onerror=alert(1)>");
});
