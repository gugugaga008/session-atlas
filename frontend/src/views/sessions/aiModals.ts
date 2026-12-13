// M4 AI interactive modals: Single/Batch Summary, Cross-Device Context Handoff,
// Temporary Multi-Session AI Chat (zero persistence, clickable citation anchors),
// and Short Title generation. Pure DOM construction only (zero innerHTML).
import { badge, button, copyText, el, icon, numberFormat, setButtonBusy } from "../../dom";
import { language } from "../../i18n";
import { renderMarkdown } from "../../markdown";
import {
  aiChat,
  aiEstimateContext,
  aiGenerateHandoff,
  aiGenerateTitle,
  aiGetSummary,
  aiSummarize,
} from "../../aiApi";
import type { AIChatMessage, SessionContextLabel } from "../../aiTypes";
import { keyOf, keyString, pushToast } from "../../state";
import type { SessionKey, SessionSummary } from "../../types";

function zh(): boolean {
  return language() === "zh";
}

function downloadMarkdown(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function createModalShell(title: string, subtitle: string, wide = true): {
  backdrop: HTMLElement;
  body: HTMLElement;
  actions: HTMLElement;
  close: () => void;
} {
  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const card = el("div", `modal-card${wide ? " ai-modal-wide" : ""}`);
  const header = el("div", "ai-modal-head");
  const headText = el("div");
  headText.append(el("div", "modal-title", title), el("div", "ai-modal-sub", subtitle));
  const closeBtn = el("button", "icon-btn");
  closeBtn.type = "button";
  closeBtn.append(icon("x", 15));
  const close = (): void => backdrop.remove();
  closeBtn.addEventListener("click", close);
  header.append(headText, closeBtn);

  const body = el("div", "modal-body ai-modal-body");
  const actions = el("div", "modal-actions");
  card.append(header, body, actions);
  backdrop.append(card);
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) close();
  });
  root.append(backdrop);
  return { backdrop, body, actions, close };
}

/** Reusable Token estimate + Compact/Full toggle + Pre-send redaction preview bar. */
function buildEstimateStrip(
  getKeys: () => SessionKey[],
  scenario: string,
  onCompactChange: (compact: boolean) => void,
): { host: HTMLElement; refresh: () => void; isCompact: () => boolean } {
  let compact = true;
  let previewOpen = false;

  const host = el("div", "ai-estimate-strip");
  const bar = el("div", "ai-estimate-bar");
  const statsEl = el("span", "ai-estimate-stats", zh() ? "正在预估上下文与脱敏…" : "Estimating tokens & redaction…");
  const controls = el("div", "ai-estimate-controls");

  const compactLbl = el("label", "ai-inline-check");
  const compactChk = el("input");
  compactChk.type = "checkbox";
  compactChk.checked = true;
  compactChk.addEventListener("change", () => {
    compact = compactChk.checked;
    onCompactChange(compact);
    refresh();
  });
  compactLbl.append(compactChk, el("span", "", zh() ? "精简省流模式" : "Compact mode"));

  const previewBtn = button(
    zh() ? "预览脱敏后内容" : "Preview Redacted",
    () => {
      previewOpen = !previewOpen;
      previewBox.hidden = !previewOpen;
    },
    { small: true, ghost: true },
  );
  controls.append(compactLbl, previewBtn);
  bar.append(statsEl, controls);

  const previewBox = el("pre", "ai-redacted-preview");
  previewBox.hidden = true;
  host.append(bar, previewBox);

  const refresh = (): void => {
    const keys = getKeys();
    if (!keys.length) {
      statsEl.textContent = zh() ? "未选择会话" : "No sessions selected";
      previewBox.textContent = "";
      return;
    }
    statsEl.textContent = zh() ? "预估中…" : "Estimating…";
    void aiEstimateContext(keys, compact, scenario).then((est) => {
      if (!est) {
        statsEl.textContent = zh() ? "无法预估上下文" : "Estimation unavailable";
        return;
      }
      const hitTotal = (est.redacted_hits ?? []).reduce((sum, h) => sum + h.count, 0);
      statsEl.replaceChildren();
      statsEl.append(
        el(
          "span",
          "",
          zh()
            ? `${est.session_count} 条会话 · ${est.turn_count} 轮 · 约 ${numberFormat.format(est.estimated_tokens)} tokens (${numberFormat.format(est.estimated_chars)} 字)`
            : `${est.session_count} sessions · ${est.turn_count} turns · ~${numberFormat.format(est.estimated_tokens)} tokens`,
        ),
        badge(
          hitTotal > 0 ? "green" : "neutral",
          hitTotal > 0
            ? zh()
              ? `已脱敏 ${hitTotal} 处`
              : `Redacted ${hitTotal}`
            : zh()
              ? "未发现敏感凭据"
              : "No secrets detected",
        ),
      );
      previewBox.textContent = est.preview_text;
    });
  };

  refresh();
  return { host, refresh, isCompact: () => compact };
}

/* ------------------------------------------------------------------ */
/* 1. Single & Batch AI Summary Modal                                  */
/* ------------------------------------------------------------------ */

export function openAISummaryModal(
  keys: SessionKey[],
  titleHint: string,
  onSaved?: () => void,
): void {
  if (!keys.length) return;
  const isBatch = keys.length > 1;
  const { body, actions, close } = createModalShell(
    isBatch
      ? zh()
        ? `批量 AI 总结 (${keys.length} 条会话)`
        : `Batch AI Summary (${keys.length} sessions)`
      : zh()
        ? "单条对话 AI 总结"
        : "AI Session Summary",
    titleHint,
  );

  let compact = true;
  let template = isBatch ? "daily" : "structured";
  let currentContent = "";
  let editing = false;

  const est = buildEstimateStrip(() => keys, "summary", (c) => {
    compact = c;
  });
  body.append(est.host);

  const tplRow = el("div", "ai-tpl-row");
  const tplDefs = isBatch
    ? [
        { id: "daily", label: zh() ? "日报 / 周报复盘" : "Daily / Weekly Report" },
        { id: "topic", label: zh() ? "跨天专题脉络" : "Cross-day Topic Arc" },
        { id: "compare", label: zh() ? "多方案 / Agent 对比" : "Approach Comparison" },
      ]
    : [
        { id: "structured", label: zh() ? "结构化完整总结" : "Structured Full" },
        { id: "quick3", label: zh() ? "3 句话速览" : "3-Sentence Brief" },
        { id: "debug", label: zh() ? "排错复盘" : "Debug Postmortem" },
      ];
  const tplBtns: HTMLButtonElement[] = [];
  for (const def of tplDefs) {
    const b = el("button", `seg-btn${def.id === template ? " is-active" : ""}`, def.label);
    b.type = "button";
    b.addEventListener("click", () => {
      template = def.id;
      tplBtns.forEach((btn) => btn.classList.toggle("is-active", btn === b));
    });
    tplBtns.push(b);
    tplRow.append(b);
  }
  const genBtn = button(
    zh() ? "生成总结" : "Generate",
    async () => {
      setButtonBusy(genBtn, true, zh() ? "生成中…" : "Generating…");
      const res = await aiSummarize(keys, { template, compact });
      setButtonBusy(genBtn, false);
      if (!res) return;
      currentContent = res.content;
      editing = false;
      renderResult();
      if (res.saved) {
        pushToast(zh() ? "总结已保存到 ai-meta/summaries/" : "Summary saved to ai-meta/summaries/", "success");
        onSaved?.();
      }
    },
    { primary: true, small: true },
  );
  tplRow.append(genBtn);
  body.append(tplRow);

  const resultHost = el("div", "ai-result-host");
  body.append(resultHost);

  const renderResult = (): void => {
    resultHost.replaceChildren();
    if (!currentContent) {
      resultHost.append(
        el(
          "div",
          "ai-result-empty",
          zh() ? "选择视角模板并点击「生成总结」即可输出结构化复盘。" : "Pick a perspective template and click Generate.",
        ),
      );
      return;
    }
    if (editing) {
      const ta = el("textarea", "input ai-edit-area");
      ta.value = currentContent;
      ta.rows = 14;
      const saveEditBtn = button(
        zh() ? "保存修改" : "Save Edits",
        async () => {
          currentContent = ta.value;
          editing = false;
          if (!isBatch) {
            await aiSummarize(keys, { template, manualOverride: currentContent });
            pushToast(zh() ? "已保存修改后的总结" : "Edited summary saved", "success");
            onSaved?.();
          }
          renderResult();
        },
        { primary: true, small: true },
      );
      const cancelEditBtn = button(
        zh() ? "取消" : "Cancel",
        () => {
          editing = false;
          renderResult();
        },
        { small: true },
      );
      const bar = el("div", "ai-save-bar");
      bar.append(cancelEditBtn, saveEditBtn);
      resultHost.append(ta, bar);
      return;
    }
    const md = el("div", "ai-md-card");
    md.append(renderMarkdown(currentContent));
    resultHost.append(md);
  };

  renderResult();

  // Load previously saved single-session summary if present.
  if (!isBatch) {
    void aiGetSummary(keys[0]).then((saved) => {
      if (saved?.content) {
        currentContent = saved.content;
        renderResult();
      }
    });
  }

  actions.append(
    button(
      zh() ? "编辑" : "Edit",
      () => {
        if (!currentContent) return;
        editing = !editing;
        renderResult();
      },
      { small: true },
    ),
    button(
      zh() ? "复制 Markdown" : "Copy Markdown",
      async () => {
        if (!currentContent) return;
        const ok = await copyText(currentContent);
        pushToast(ok ? (zh() ? "已复制" : "Copied") : zh() ? "复制失败" : "Copy failed", ok ? "success" : "warning");
      },
      { small: true, icon: "copy" },
    ),
    button(
      zh() ? "导出 .md" : "Export .md",
      () => {
        if (!currentContent) return;
        downloadMarkdown(`summary-${Date.now()}.md`, currentContent);
      },
      { small: true, icon: "download" },
    ),
    button(zh() ? "关闭" : "Close", close, { small: true, ghost: true }),
  );
}

/* ------------------------------------------------------------------ */
/* 2. Cross-Device Context Handoff Modal                               */
/* ------------------------------------------------------------------ */

export function openAIHandoffModal(keys: SessionKey[], titleHint: string): void {
  if (!keys.length) return;
  const { body, actions, close } = createModalShell(
    zh() ? "跨设备「接力上下文」Prompt 生成" : "Cross-Device Context Handoff Prompt",
    titleHint,
  );
  let compact = true;
  const est = buildEstimateStrip(() => keys, "handoff", (c) => {
    compact = c;
  });
  body.append(est.host);

  const ta = el("textarea", "input ai-edit-area");
  ta.rows = 15;
  ta.placeholder = zh()
    ? "点击「生成接力上下文」整理历史对话中的客观事实与当前状态（不附加建议与措施），可直接编辑微调后粘贴给新 Agent…"
    : "Click Generate to summarize objective facts and current state from prior sessions (no suggestions or action plans)…";

  const genBtn = button(
    zh() ? "生成接力上下文" : "Generate Handoff",
    async () => {
      setButtonBusy(genBtn, true, zh() ? "生成中…" : "Generating…");
      const res = await aiGenerateHandoff(keys, { compact });
      setButtonBusy(genBtn, false);
      if (res?.content) {
        ta.value = res.content;
      }
    },
    { primary: true, small: true },
  );
  const topBar = el("div", "ai-tpl-row");
  topBar.append(
    el(
      "span",
      "ai-modal-sub",
      zh()
        ? "仅陈述客观事实：历史背景 · 已执行改动 · 已确认现象 · 截至结束时的当前状态（不含建议与措施）"
        : "Objective facts only: Background · Changes Made · Confirmed Findings · Current State (no suggestions)",
    ),
    genBtn,
  );
  body.append(topBar, ta);

  actions.append(
    button(
      zh() ? "一键复制 Prompt" : "Copy Prompt",
      async () => {
        if (!ta.value.trim()) return;
        const ok = await copyText(ta.value);
        pushToast(ok ? (zh() ? "接力上下文已复制" : "Handoff copied") : zh() ? "复制失败" : "Copy failed", ok ? "success" : "warning");
      },
      { primary: true, small: true, icon: "copy" },
    ),
    button(zh() ? "关闭" : "Close", close, { small: true, ghost: true }),
  );
}

/* ------------------------------------------------------------------ */
/* 3. Temporary Multi-Session AI Chat (Zero Persistence + Citations)   */
/* ------------------------------------------------------------------ */

const CITATION_RE = /\[(?:会话|Session)\s+([A-Z]|S\d+)\s*[·•,，-]\s*(?:第\s*)?(\d+)\s*轮?\]/gi;

function renderChatReplyWithCitations(
  reply: string,
  labels: SessionContextLabel[],
  onJump: (key: SessionKey, turnIndex: number) => void,
): HTMLElement {
  const wrap = el("div", "ai-chat-reply");
  const labelMap = new Map<string, SessionContextLabel>();
  for (const item of labels) labelMap.set(item.label.toUpperCase(), item);

  // Render Markdown first, then enhance text nodes containing [会话 A · 第 N 轮]
  // into clickable pure-DOM citation pills (zero innerHTML!).
  const md = renderMarkdown(reply);
  const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

  for (const node of textNodes) {
    const raw = node.nodeValue ?? "";
    CITATION_RE.lastIndex = 0;
    if (!CITATION_RE.test(raw)) continue;
    CITATION_RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = CITATION_RE.exec(raw)) !== null) {
      if (m.index > last) frag.append(document.createTextNode(raw.slice(last, m.index)));
      const tag = m[1].toUpperCase();
      const turnNum = Math.max(1, Number(m[2]) || 1);
      const matched = labelMap.get(tag);
      const pill = el("button", "ai-cite-pill", m[0]);
      pill.type = "button";
      if (matched) {
        pill.addEventListener("click", () => onJump(matched.key, turnNum - 1));
      } else {
        pill.disabled = true;
      }
      frag.append(pill);
      last = m.index + m[0].length;
    }
    if (last < raw.length) frag.append(document.createTextNode(raw.slice(last)));
    node.replaceWith(frag);
  }
  wrap.append(md);
  return wrap;
}

export function openAIChatModal(
  initialSessions: SessionSummary[],
  allCandidates: SessionSummary[],
  onJumpToSessionTurn: (key: SessionKey, turnIndex: number) => void,
): void {
  let mounted: SessionSummary[] = [...initialSessions];
  let compact = true;
  const messages: AIChatMessage[] = [];
  let latestLabels: SessionContextLabel[] = [];
  let busy = false;

  const { body, actions, close } = createModalShell(
    zh() ? "多会话临时 AI 问答工作台" : "Temporary Multi-Session AI Chat",
    zh() ? "临时工作台不做持久化，关闭即销毁；可随时复制或导出本次问答" : "Ephemeral workspace (no history persisted); copy or export anytime",
  );

  // Dynamic context chips bar
  const ctxBar = el("div", "ai-chat-ctx-bar");
  const chipsHost = el("div", "ai-chat-chips");
  const addSel = el("select", "select");
  addSel.style.width = "190px";
  const renderCtxBar = (): void => {
    chipsHost.replaceChildren();
    mounted.forEach((sess, idx) => {
      const tag = idx < 26 ? String.fromCharCode(65 + idx) : `S${idx + 1}`;
      const chip = el("span", "active-chip");
      chip.append(el("span", "chip-text", `${zh() ? "会话" : "S"} ${tag}: ${sess.ai_title || sess.title || sess.relative_path}`));
      const rm = el("button", "chip-remove", "×");
      rm.type = "button";
      rm.addEventListener("click", () => {
        mounted.splice(idx, 1);
        renderCtxBar();
        est.refresh();
      });
      chip.append(rm);
      chipsHost.append(chip);
    });
    addSel.replaceChildren(new Option(zh() ? "+ 追加会话上下文…" : "+ Add session…", ""));
    const existingIds = new Set(mounted.map((s) => keyString(s)));
    for (const cand of allCandidates.slice(0, 60)) {
      if (existingIds.has(keyString(cand))) continue;
      addSel.append(new Option((cand.ai_title || cand.title || cand.relative_path).slice(0, 42), keyString(cand)));
    }
  };
  addSel.addEventListener("change", () => {
    const id = addSel.value;
    if (!id) return;
    const found = allCandidates.find((c) => keyString(c) === id);
    if (found) {
      mounted.push(found);
      renderCtxBar();
      est.refresh();
    }
    addSel.value = "";
  });
  ctxBar.append(chipsHost, addSel);
  body.append(ctxBar);

  const est = buildEstimateStrip(
    () => mounted.map(keyOf),
    "chat",
    (c) => {
      compact = c;
    },
  );
  body.append(est.host);
  renderCtxBar();

  // Message thread
  const thread = el("div", "ai-chat-thread");
  const renderThread = (): void => {
    thread.replaceChildren();
    if (!messages.length) {
      thread.append(
        el(
          "div",
          "ai-result-empty",
          zh()
            ? "直接提问或点击下方快捷追问；AI 回答将附带可点击的 [会话 A · 第 N 轮] 来源锚点。"
            : "Ask a question or click a quick prompt below; replies include clickable citation anchors.",
        ),
      );
      return;
    }
    for (const msg of messages) {
      const bubble = el("div", `ai-chat-msg is-${msg.role}`);
      bubble.append(el("div", "ai-chat-role", msg.role === "user" ? "User" : "AI"));
      if (msg.role === "assistant") {
        bubble.append(
          renderChatReplyWithCitations(msg.content, latestLabels, (key, turnIdx) => {
            close();
            onJumpToSessionTurn(key, turnIdx);
          }),
        );
      } else {
        bubble.append(el("div", "ai-chat-text", msg.content));
      }
      thread.append(bubble);
    }
    thread.scrollTop = thread.scrollHeight;
  };
  renderThread();
  body.append(thread);

  // Quick follow-ups
  const quickRow = el("div", "ai-quick-row");
  const quickPrompts = zh()
    ? ["列出所有未完成 TODO", "提取所有命令行与配置", "汇总我们最终定下的方案", "梳理所有报错与根因"]
    : ["List all pending TODOs", "Extract all CLI commands & configs", "Summarize final decisions", "List all errors & root causes"];
  for (const qp of quickPrompts) {
    const b = el("button", "mini-copy-btn", qp);
    b.type = "button";
    b.addEventListener("click", () => {
      input.value = qp;
      void send();
    });
    quickRow.append(b);
  }
  body.append(quickRow);

  // Composer
  const composer = el("div", "ai-chat-composer");
  const input = el("textarea", "input ai-chat-input");
  input.rows = 2;
  input.placeholder = zh() ? "输入问题（Enter 发送，Shift+Enter 换行）…" : "Ask about the mounted sessions…";
  const sendBtn = button(zh() ? "发送" : "Send", () => void send(), { primary: true, small: true });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  });
  composer.append(input, sendBtn);
  body.append(composer);

  const send = async (): Promise<void> => {
    const text = input.value.trim();
    if (!text || busy) return;
    if (!mounted.length) {
      pushToast(zh() ? "请先挂载至少一条会话" : "Mount at least one session first", "warning");
      return;
    }
    input.value = "";
    messages.push({ role: "user", content: text });
    renderThread();
    busy = true;
    setButtonBusy(sendBtn, true, zh() ? "思考中…" : "Thinking…");
    const res = await aiChat(mounted.map(keyOf), messages, compact);
    busy = false;
    setButtonBusy(sendBtn, false);
    if (res) {
      latestLabels = res.labels ?? latestLabels;
      messages.push({ role: "assistant", content: res.reply });
      renderThread();
    }
  };

  const buildChatMarkdown = (): string => {
    return messages.map((m) => `## ${m.role === "user" ? "User" : "AI"}\n\n${m.content}`).join("\n\n");
  };

  actions.append(
    button(
      zh() ? "复制全部问答" : "Copy Q&A",
      async () => {
        if (!messages.length) return;
        const ok = await copyText(buildChatMarkdown());
        pushToast(ok ? (zh() ? "已复制全部问答" : "Copied Q&A") : zh() ? "复制失败" : "Copy failed", ok ? "success" : "warning");
      },
      { small: true, icon: "copy" },
    ),
    button(
      zh() ? "导出 Markdown" : "Export .md",
      () => {
        if (!messages.length) return;
        downloadMarkdown(`ai-chat-${Date.now()}.md`, buildChatMarkdown());
      },
      { small: true, icon: "download" },
    ),
    button(zh() ? "关闭并销毁" : "Close", close, { small: true, ghost: true }),
  );
}

/* ------------------------------------------------------------------ */
/* 4. Short Title Generation Helper                                    */
/* ------------------------------------------------------------------ */

export async function triggerGenerateTitles(
  keys: SessionKey[],
  force = false,
  onDone?: () => void,
): Promise<void> {
  if (!keys.length) return;
  pushToast(zh() ? `正在为 ${keys.length} 条会话生成 AI 短标题…` : `Generating AI titles for ${keys.length} session(s)…`, "neutral");
  const results = await aiGenerateTitle(keys, { force });
  if (!results) return;
  const generated = results.filter((r) => !r.skipped && r.title).length;
  const skipped = results.filter((r) => r.skipped).length;
  pushToast(
    zh()
      ? `AI 短标题完成：成功 ${generated} 条${skipped > 0 ? `，按门槛跳过 ${skipped} 条` : ""}`
      : `AI titles done: ${generated} generated${skipped > 0 ? `, ${skipped} skipped` : ""}`,
    generated > 0 ? "success" : "warning",
  );
  onDone?.();
}
