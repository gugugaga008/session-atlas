// Independent "Preference & Experience Cards" view: cross-session extraction,
// draft review inbox with duplicate detection & merge, active card library
// with category/keyword filtering, pinning, archiving, and one-click copy as
// Prompt / Markdown / JSON. Strictly extract-only: NEVER writes external files.
import { badge, button, copyText, el, emptyState, setButtonBusy } from "../dom";
import { language } from "../i18n";
import {
  aiCardsDelete,
  aiCardsExportRules,
  aiCardsExtract,
  aiCardsList,
  aiCardsMerge,
  aiCardsUpsert,
} from "../aiApi";
import { chooseExportDirectory } from "../api";
import type { ExperienceCard } from "../aiTypes";
import { keyOf, pushToast, state } from "../state";
import { registerView } from "./nav";
import { openPreviewDrawer } from "./sessions/previewDrawer";

let cards: ExperienceCard[] = [];
let loading = false;
let activeTab: "draft" | "active" | "archived" = "draft";
let categoryFilter = "all";
let query = "";
const selectedIds = new Set<string>();

function zh(): boolean {
  return language() === "zh";
}

const CATEGORIES: { id: string; zh: string; en: string }[] = [
  { id: "all", zh: "全部分类", en: "All" },
  { id: "style", zh: "回复风格", en: "Style" },
  { id: "coding", zh: "编码规范", en: "Coding" },
  { id: "workflow", zh: "工作流习惯", en: "Workflow" },
  { id: "pitfall", zh: "技术避坑", en: "Pitfalls" },
  { id: "other", zh: "其他", en: "Other" },
];

function categoryLabel(id: string): string {
  const found = CATEGORIES.find((c) => c.id === id);
  return found ? (zh() ? found.zh : found.en) : id;
}

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function reloadCards(): Promise<void> {
  loading = true;
  renderView();
  const list = await aiCardsList({ status: "all" });
  loading = false;
  if (list) {
    cards = list;
    updateCardsBadge();
  }
  renderView();
}

function updateCardsBadge(): void {
  const badgeEl = document.getElementById("badge-cards");
  if (!badgeEl) return;
  const draftCount = cards.filter((c) => c.status === "draft").length;
  const activeCount = cards.filter((c) => c.status === "active").length;
  badgeEl.textContent = draftCount > 0 ? `${draftCount}/${activeCount}` : String(activeCount);
}

function visibleCards(): ExperienceCard[] {
  const needle = query.trim().toLowerCase();
  return cards.filter((c) => {
    if (c.status !== activeTab) return false;
    if (categoryFilter !== "all" && c.category !== categoryFilter) return false;
    if (needle) {
      const hay = `${c.title} ${c.content} ${(c.tags ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function exportTargetCards(): ExperienceCard[] {
  const active = cards.filter((c) => c.status === "active");
  if (selectedIds.size > 0) {
    const picked = active.filter((c) => selectedIds.has(c.id));
    if (picked.length) return picked;
  }
  return active;
}

function openRuleExportModal(): void {
  const target = exportTargetCards();
  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const cardEl = el("div", "modal-card wide");
  const body = el("div", "modal-body");

  body.append(
    el("div", "modal-title", zh() ? "导出为 Agent 规则模板" : "Export as Agent Rule Template"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? `将 ${target.length} 条已采纳经验卡片渲染为标准规则文件（仅预览/复制或保存到你手动指定的目录，绝不自动改写外部仓库）`
        : `Render ${target.length} active card(s) into an agent rule file (preview/copy or save to a chosen folder; never auto-edits repos)`,
    ),
  );

  const topRow = el("div");
  topRow.style.cssText = "display:flex;gap:8px;align-items:center;margin:12px 0;flex-wrap:wrap";
  const fmtSel = el("select", "select");
  fmtSel.style.width = "240px";
  fmtSel.append(
    new Option("CLAUDE.md (Claude Code)", "claude_md"),
    new Option("AGENTS.md (Codex / Universal)", "agents_md"),
    new Option("session-atlas.mdc (Cursor Rules)", "cursor_mdc"),
  );
  const fileLabel = el("span", "card-subtitle", "");
  topRow.append(fmtSel, fileLabel);

  const previewPre = el("pre", "modal-code", zh() ? "正在生成预览…" : "Rendering preview…");
  previewPre.style.cssText = "max-height:48vh;overflow-y:auto;white-space:pre-wrap;margin:0";

  let currentContent = "";
  const refreshPreview = async (): Promise<void> => {
    const res = await aiCardsExportRules({
      format: fmtSel.value as "claude_md" | "agents_md" | "cursor_mdc",
      card_ids: target.map((c) => c.id),
    });
    if (res) {
      currentContent = res.content;
      fileLabel.textContent = `${res.filename} · ${res.card_count} ${zh() ? "条卡片" : "cards"}`;
      previewPre.textContent = res.content;
    }
  };
  fmtSel.addEventListener("change", () => void refreshPreview());
  body.append(topRow, previewPre);

  const actions = el("div", "modal-actions");
  const copyBtn = button(
    zh() ? "一键复制" : "Copy",
    async () => {
      if (!currentContent) return;
      const ok = await copyText(currentContent);
      pushToast(ok ? (zh() ? "已复制规则模板" : "Rule template copied") : "Copy failed", ok ? "success" : "warning");
    },
    { primary: true, small: true, icon: "copy" },
  );
  const saveBtn = button(
    zh() ? "保存到目录…" : "Save to Folder…",
    async () => {
      const dir = await chooseExportDirectory();
      if (!dir) return;
      setButtonBusy(saveBtn, true, zh() ? "写入中…" : "Saving…");
      const res = await aiCardsExportRules({
        format: fmtSel.value as "claude_md" | "agents_md" | "cursor_mdc",
        card_ids: target.map((c) => c.id),
        out_dir: dir,
      });
      setButtonBusy(saveBtn, false);
      if (res?.written_path) {
        pushToast(zh() ? `已保存至 ${res.written_path}` : `Saved to ${res.written_path}`, "success");
      }
    },
    { small: true, icon: "download" },
  );
  actions.append(
    button(zh() ? "关闭" : "Close", () => backdrop.remove(), { small: true, ghost: true }),
    saveBtn,
    copyBtn,
  );
  cardEl.append(body, actions);
  backdrop.append(cardEl);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  root.append(backdrop);
  void refreshPreview();
}

function openCardEditorModal(initial?: ExperienceCard): void {
  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const cardEl = el("div", "modal-card");
  const body = el("div", "modal-body");
  body.append(
    el("div", "modal-title", initial ? (zh() ? "编辑经验卡片" : "Edit Card") : zh() ? "新建经验卡片" : "New Experience Card"),
  );

  const titleIn = el("input", "input");
  titleIn.placeholder = zh() ? "简短标题（如：前端零 innerHTML 规范）" : "Short title";
  titleIn.value = initial?.title ?? "";

  const catSel = el("select", "select");
  for (const c of CATEGORIES.filter((x) => x.id !== "all")) {
    catSel.append(new Option(zh() ? c.zh : c.en, c.id));
  }
  catSel.value = initial?.category ?? "coding";

  const contentTa = el("textarea", "input ai-edit-area");
  contentTa.rows = 6;
  contentTa.placeholder = zh() ? "填写可复用的偏好、工程约定或避坑规则…" : "Reusable preference, convention, or pitfall…";
  contentTa.value = initial?.content ?? "";

  const tagsIn = el("input", "input");
  tagsIn.placeholder = zh() ? "标签（逗号分隔，可选）" : "Tags (comma-separated, optional)";
  tagsIn.value = (initial?.tags ?? []).join(", ");

  const form = el("div", "cards-form");
  form.append(titleIn, catSel, contentTa, tagsIn);
  body.append(form);

  const actions = el("div", "modal-actions");
  actions.append(
    button(zh() ? "取消" : "Cancel", () => backdrop.remove(), { small: true, ghost: true }),
    button(
      initial?.status === "draft" ? (zh() ? "保存并采纳" : "Save & Approve") : zh() ? "保存" : "Save",
      async () => {
        const next: ExperienceCard = {
          id: initial?.id ?? "",
          title: titleIn.value.trim(),
          content: contentTa.value.trim(),
          category: catSel.value,
          tags: tagsIn.value
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean),
          status: "active",
          pinned: initial?.pinned ?? false,
          source_keys: initial?.source_keys ?? [],
          created_at: initial?.created_at ?? "",
          updated_at: "",
        };
        if (!next.title && !next.content) {
          pushToast(zh() ? "请填写标题或内容" : "Title or content is required", "warning");
          return;
        }
        const updated = await aiCardsUpsert(next);
        if (updated) {
          cards = updated;
          updateCardsBadge();
          backdrop.remove();
          pushToast(zh() ? "经验卡片已保存" : "Card saved", "success");
          renderView();
        }
      },
      { primary: true, small: true },
    ),
  );
  cardEl.append(body, actions);
  backdrop.append(cardEl);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  root.append(backdrop);
}

function renderCardItem(card: ExperienceCard): HTMLElement {
  const item = el("article", `exp-card${card.pinned ? " is-pinned" : ""}`);
  const top = el("div", "exp-card-top");
  const left = el("div", "exp-card-left");

  if (card.status === "active") {
    const chk = el("input", "row-check");
    chk.type = "checkbox";
    chk.checked = selectedIds.has(card.id);
    chk.addEventListener("change", () => {
      if (chk.checked) selectedIds.add(card.id);
      else selectedIds.delete(card.id);
    });
    left.append(chk);
  }
  left.append(badge("indigo", categoryLabel(card.category)));
  if (card.pinned) left.append(badge("green", zh() ? "置顶" : "Pinned"));
  left.append(el("span", "exp-card-title", card.title || card.content.slice(0, 36)));

  const right = el("div", "exp-card-actions");
  if (card.status === "draft") {
    right.append(
      button(
        zh() ? "采纳" : "Approve",
        async () => {
          const updated = await aiCardsUpsert({ ...card, status: "active", duplicate_of: "" });
          if (updated) {
            cards = updated;
            updateCardsBadge();
            pushToast(zh() ? "已采纳至正式卡片库" : "Approved to active library", "success");
            renderView();
          }
        },
        { primary: true, small: true },
      ),
      button(zh() ? "编辑后采纳" : "Edit & Approve", () => openCardEditorModal(card), { small: true }),
      button(
        zh() ? "忽略" : "Dismiss",
        async () => {
          const updated = await aiCardsDelete(card.id);
          if (updated) {
            cards = updated;
            updateCardsBadge();
            renderView();
          }
        },
        { small: true, ghost: true, danger: true },
      ),
    );
  } else {
    right.append(
      button(
        card.pinned ? (zh() ? "取消置顶" : "Unpin") : zh() ? "置顶" : "Pin",
        async () => {
          const updated = await aiCardsUpsert({ ...card, pinned: !card.pinned });
          if (updated) {
            cards = updated;
            renderView();
          }
        },
        { small: true, ghost: true },
      ),
      button(zh() ? "编辑" : "Edit", () => openCardEditorModal(card), { small: true, ghost: true }),
      button(
        card.status === "archived" ? (zh() ? "恢复" : "Restore") : zh() ? "归档" : "Archive",
        async () => {
          const updated = await aiCardsUpsert({
            ...card,
            status: card.status === "archived" ? "active" : "archived",
          });
          if (updated) {
            cards = updated;
            updateCardsBadge();
            renderView();
          }
        },
        { small: true, ghost: true },
      ),
      button(
        zh() ? "删除" : "Delete",
        async () => {
          const updated = await aiCardsDelete(card.id);
          if (updated) {
            cards = updated;
            updateCardsBadge();
            renderView();
          }
        },
        { small: true, ghost: true, danger: true },
      ),
    );
  }
  top.append(left, right);
  item.append(top);

  if (card.duplicate_of && card.status === "draft") {
    const dupTarget = cards.find((c) => c.id === card.duplicate_of);
    const dupBar = el("div", "exp-dup-banner");
    dupBar.append(
      el(
        "span",
        "",
        zh()
          ? `可能与已有卡片重复：「${dupTarget?.title ?? card.duplicate_of}」`
          : `Possible duplicate of: "${dupTarget?.title ?? card.duplicate_of}"`,
      ),
      button(
        zh() ? "一键合并到已有卡片" : "Merge into Existing",
        async () => {
          const updated = await aiCardsMerge(card.duplicate_of!, card.id);
          if (updated) {
            cards = updated;
            updateCardsBadge();
            pushToast(zh() ? "已合并去重" : "Merged card", "success");
            renderView();
          }
        },
        { small: true },
      ),
    );
    item.append(dupBar);
  }

  item.append(el("div", "exp-card-body", card.content));

  const foot = el("div", "exp-card-foot");
  for (const tag of card.tags ?? []) {
    foot.append(el("span", "format-chip", `#${tag}`));
  }
  if (card.source_keys?.length) {
    for (const sk of card.source_keys.slice(0, 3)) {
      const link = el("button", "mini-copy-btn", `${zh() ? "来源" : "Source"}: ${sk.relative_path.split("/").pop()}`);
      link.type = "button";
      link.addEventListener("click", () => {
        openPreviewDrawer({ key: sk, keys: [sk], total: 1 });
      });
      foot.append(link);
    }
  }
  if (foot.childElementCount > 0) item.append(foot);
  return item;
}

function renderView(): void {
  const container = document.getElementById("view-cards");
  if (!container) return;
  container.replaceChildren();

  const header = el("div", "card-header");
  const headText = el("div");
  headText.append(
    el("div", "page-title", zh() ? "偏好与经验卡片" : "Preference & Experience Cards"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "跨会话持续提炼个人偏好、编码规范与避坑经验；只提取与整理供自由复制，绝不自动修改外部项目文件"
        : "Distill reusable preferences, conventions & pitfalls across sessions; extract-only, never modifies external project files",
    ),
  );
  const headBtns = el("div", "ai-head-btns");

  const scanBtn = button(
    zh() ? "扫描近期对话提取" : "Extract from Recent",
    async () => {
      const recent = state.sessions.list.slice(0, 5).map(keyOf);
      if (!recent.length) {
        pushToast(zh() ? "暂无可扫描的已索引会话，请先打开「会话索引浏览」加载列表" : "No indexed sessions loaded yet", "warning");
        return;
      }
      setButtonBusy(scanBtn, true, zh() ? "提炼中…" : "Extracting…");
      const created = await aiCardsExtract(recent, true);
      setButtonBusy(scanBtn, false);
      if (created) {
        activeTab = "draft";
        pushToast(
          zh() ? `已提取 ${created.length} 条待审核草稿` : `Extracted ${created.length} draft card(s)`,
          "success",
        );
        await reloadCards();
      }
    },
    { primary: true, small: true, icon: "refresh" },
  );
  const newBtn = button(zh() ? "+ 新建卡片" : "+ New Card", () => openCardEditorModal(), { small: true });
  const copyPromptBtn = button(
    zh() ? "复制为 Prompt" : "Copy as Prompt",
    async () => {
      const target = exportTargetCards();
      if (!target.length) return;
      const text = target.map((c, i) => `${i + 1}. [${categoryLabel(c.category)}] ${c.title}: ${c.content}`).join("\n");
      const ok = await copyText(text);
      pushToast(ok ? (zh() ? `已复制 ${target.length} 条卡片为 Prompt` : `Copied ${target.length} card(s)`) : "Copy failed", ok ? "success" : "warning");
    },
    { small: true, icon: "copy" },
  );
  const copyMdBtn = button(
    zh() ? "复制 Markdown" : "Copy Markdown",
    async () => {
      const target = exportTargetCards();
      if (!target.length) return;
      const md = target.map((c) => `- **${c.title}** (${categoryLabel(c.category)}): ${c.content}`).join("\n");
      const ok = await copyText(md);
      pushToast(ok ? (zh() ? "已复制为 Markdown 列表" : "Copied as Markdown") : "Copy failed", ok ? "success" : "warning");
    },
    { small: true },
  );
  const exportRulesBtn = button(
    zh() ? "导出规则模板" : "Export Rule Template",
    () => openRuleExportModal(),
    { small: true, icon: "download" },
  );
  const exportJsonBtn = button(
    zh() ? "导出 JSON" : "Export JSON",
    () => {
      const target = exportTargetCards();
      if (!target.length) return;
      downloadJson(`experience-cards-${Date.now()}.json`, target);
    },
    { small: true, icon: "download" },
  );
  headBtns.append(scanBtn, newBtn, exportRulesBtn, copyPromptBtn, copyMdBtn, exportJsonBtn);
  header.append(headText, headBtns);
  container.append(header);

  // Tabs + filters
  const draftCount = cards.filter((c) => c.status === "draft").length;
  const activeCount = cards.filter((c) => c.status === "active").length;
  const archCount = cards.filter((c) => c.status === "archived").length;

  const toolbar = el("div", "cards-toolbar");
  const tabs = el("div", "seg-group");
  const tabDefs: { id: "draft" | "active" | "archived"; label: string }[] = [
    { id: "draft", label: zh() ? `待审核草稿箱 (${draftCount})` : `Draft Inbox (${draftCount})` },
    { id: "active", label: zh() ? `正式卡片库 (${activeCount})` : `Active Library (${activeCount})` },
    { id: "archived", label: zh() ? `已归档 (${archCount})` : `Archived (${archCount})` },
  ];
  for (const def of tabDefs) {
    const b = el("button", `seg-btn${activeTab === def.id ? " is-active" : ""}`, def.label);
    b.type = "button";
    b.addEventListener("click", () => {
      activeTab = def.id;
      renderView();
    });
    tabs.append(b);
  }

  const catPills = el("div", "seg-group");
  for (const cat of CATEGORIES) {
    const b = el("button", `seg-btn${categoryFilter === cat.id ? " is-active" : ""}`, zh() ? cat.zh : cat.en);
    b.type = "button";
    b.addEventListener("click", () => {
      categoryFilter = cat.id;
      renderView();
    });
    catPills.append(b);
  }

  const searchIn = el("input", "input");
  searchIn.type = "search";
  searchIn.style.width = "210px";
  searchIn.placeholder = zh() ? "搜索标题、内容或标签…" : "Search cards…";
  searchIn.value = query;
  searchIn.addEventListener("input", () => {
    query = searchIn.value;
    renderView();
  });

  toolbar.append(tabs, catPills, searchIn);
  container.append(toolbar);

  const list = visibleCards();
  if (loading && !cards.length) {
    container.append(el("div", "ai-result-empty", zh() ? "正在加载经验卡片…" : "Loading cards…"));
    return;
  }
  if (!list.length) {
    container.append(
      emptyState(
        activeTab === "draft"
          ? zh()
            ? "待审核草稿箱为空"
            : "Draft inbox is empty"
          : zh()
            ? "暂无匹配的经验卡片"
            : "No matching experience cards",
        zh()
          ? "点击右上角「扫描近期对话提取」，或在会话列表勾选多条对话后点击「提取经验」"
          : "Click 'Extract from Recent' above, or select sessions in the Session Browser and click 'Extract Cards'",
      ),
    );
    return;
  }
  const grid = el("div", "exp-card-list");
  for (const c of list) grid.append(renderCardItem(c));
  container.append(grid);
}

let initialized = false;

export function registerCards(): void {
  registerView("cards", () => {
    if (!initialized) {
      initialized = true;
      void reloadCards();
      return;
    }
    renderView();
  });
}

export function resetCardsCache(): void {
  renderView();
}
