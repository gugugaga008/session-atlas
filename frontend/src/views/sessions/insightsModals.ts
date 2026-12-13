// Session dialogs for file lookup and daily or weekly digests.
// Strictly DOM-safe (zero innerHTML).
import { attachTooltip, badge, button, copyText, el, emptyState, setButtonBusy } from "../../dom";
import { language, t } from "../../i18n";
import {
  aiDigestsDelete,
  aiDigestsGenerate,
  aiDigestsList,
  findSessionsByFile,
} from "../../aiApi";
import type { DigestItem, FileSearchMatch } from "../../aiTypes";
import { pushToast } from "../../state";
import type { SessionKey } from "../../types";

function zh(): boolean {
  return language() === "zh";
}

function fmtDate(ms?: number, mtimeNs?: number): string {
  const val = ms && ms > 0 ? ms : mtimeNs ? Math.floor(mtimeNs / 1e6) : 0;
  if (!val) return "";
  return new Date(val).toLocaleString();
}

export function openFileSearchModal(
  onJump: (key: SessionKey, turnIndex: number) => void,
): void {
  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const card = el("div", "modal-card wide");
  const body = el("div", "modal-body");

  body.append(
    el("div", "modal-title", zh() ? "按文件反查会话" : "Find Sessions by File"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "输入文件名或路径片段（如 daemon.go 或 internal/service/daemon.go），定位所有读取、编辑或写入过该文件的历史会话"
        : "Enter a filename or path fragment to find all sessions that read, edited, or wrote it",
    ),
  );

  const controls = el("div");
  controls.style.cssText = "display:flex;gap:8px;margin:12px 0;flex-wrap:wrap;align-items:center";

  const queryIn = el("input", "input");
  queryIn.type = "search";
  queryIn.style.cssText = "flex:1;min-width:220px";
  queryIn.placeholder = zh() ? "输入文件名或路径片段…" : "Filename or path fragment…";

  const actionSel = el("select", "select");
  actionSel.style.width = "160px";
  actionSel.append(
    new Option(zh() ? "全部操作" : "All actions", "all"),
    new Option(zh() ? "仅修改（编辑/写入）" : "Modified (Edit/Write)", "modified"),
    new Option(zh() ? "仅编辑" : "Edits only", "edit"),
    new Option(zh() ? "仅写入" : "Writes only", "write"),
    new Option(zh() ? "仅读取" : "Reads only", "read"),
  );

  const metaLine = el("div", "card-subtitle");
  metaLine.style.marginBottom = "8px";
  const listWrap = el("div");
  listWrap.style.cssText = "display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow-y:auto";

  const renderMatches = (matches: FileSearchMatch[], total: number): void => {
    listWrap.replaceChildren();
    metaLine.textContent = zh() ? `命中 ${total} 条文件记录` : `${total} matching file record(s)`;
    if (!matches.length) {
      listWrap.append(
        emptyState(
          zh() ? "未找到匹配的文件记录" : "No matching files found",
          zh() ? "试试输入更短的文件名，或切换为「全部操作」" : "Try a shorter filename or switch to All actions",
        ),
      );
      return;
    }
    for (const m of matches) {
      const row = el("div", "card");
      row.style.cssText = "padding:10px 12px;cursor:pointer;margin:0";
      const top = el("div");
      top.style.cssText = "display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap";
      const pathEl = el("div", "exp-card-title", m.file_path);
      pathEl.style.cssText = "font-family:var(--mono, monospace);font-size:12px;word-break:break-all";
      const badges = el("div");
      badges.style.cssText = "display:flex;gap:5px;flex-wrap:wrap";
      badges.append(badge("indigo", m.agent));
      if (m.edits) badges.append(badge("green", `${zh() ? "编辑" : "Edit"} ${m.edits}`));
      if (m.writes) badges.append(badge("warn", `${zh() ? "写入" : "Write"} ${m.writes}`));
      if (m.reads) badges.append(badge("neutral", `${zh() ? "读取" : "Read"} ${m.reads}`));
      top.append(pathEl, badges);

      const sub = el("div", "card-subtitle");
      sub.style.marginTop = "4px";
      const label = m.ai_title || m.title || m.relative_path;
      if (m.ai_title && m.title && m.ai_title.trim() !== m.title.trim()) {
        attachTooltip(sub, () => `${t("originalTitlePrefix")}${m.title}`);
      }
      sub.textContent = [
        label,
        m.project,
        m.device_label || m.device_id,
        zh() ? `第 ${m.first_turn + 1} 轮起` : `From turn #${m.first_turn + 1}`,
        fmtDate(m.last_activity_ms, m.mtime_ns),
      ]
        .filter(Boolean)
        .join(" · ");

      row.append(top, sub);
      row.addEventListener("click", () => {
        backdrop.remove();
        onJump(
          { device_id: m.device_id, source_id: m.source_id, relative_path: m.relative_path },
          m.first_turn || 0,
        );
      });
      listWrap.append(row);
    }
  };

  const runSearch = async (): Promise<void> => {
    setButtonBusy(searchBtn, true, zh() ? "查询中…" : "Searching…");
    const res = await findSessionsByFile({
      q: queryIn.value.trim(),
      action: actionSel.value,
      limit: 100,
    });
    setButtonBusy(searchBtn, false);
    if (res) renderMatches(res.matches ?? [], res.total ?? 0);
  };

  const searchBtn = button(zh() ? "反查会话" : "Search", () => void runSearch(), {
    primary: true,
    small: true,
  });
  queryIn.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void runSearch();
  });
  actionSel.addEventListener("change", () => void runSearch());

  controls.append(queryIn, actionSel, searchBtn);
  body.append(controls, metaLine, listWrap);

  const actions = el("div", "modal-actions");
  actions.append(button(zh() ? "关闭" : "Close", () => backdrop.remove(), { small: true, ghost: true }));
  card.append(body, actions);
  backdrop.append(card);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  root.append(backdrop);
  queryIn.focus();
  void runSearch();
}

export function openDigestsModal(): void {
  const root = document.getElementById("modal-root") ?? document.body;
  const backdrop = el("div", "modal-backdrop");
  const card = el("div", "modal-card wide");
  const body = el("div", "modal-body");

  body.append(
    el("div", "modal-title", zh() ? "日报与周报工作流" : "Daily & Weekly Digests"),
    el(
      "div",
      "card-subtitle",
      zh()
        ? "按时间窗口自动聚合有效会话（过滤短噪音）并按项目生成复盘；产物保存在 ai-meta/digests/ 并随 Syncthing 同步，可在局域网只读 Web 中随时阅读"
        : "Aggregate qualifying sessions by project into daily/weekly digests stored under ai-meta/digests/ and synced across devices",
    ),
  );

  const genRow = el("div");
  genRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;margin:12px 0";

  let digests: DigestItem[] = [];
  let selectedId = "";
  let kindFilter = "all";

  const split = el("div");
  split.style.cssText = "display:grid;grid-template-columns:240px 1fr;gap:12px;min-height:360px;max-height:56vh";

  const leftCol = el("div");
  leftCol.style.cssText = "display:flex;flex-direction:column;gap:6px;overflow-y:auto;border-right:1px solid var(--border);padding-right:10px";

  const rightCol = el("div");
  rightCol.style.cssText = "display:flex;flex-direction:column;gap:8px;overflow-y:auto;min-width:0";

  const renderContent = (): void => {
    leftCol.replaceChildren();
    rightCol.replaceChildren();
    const filtered = digests.filter((d) => kindFilter === "all" || d.kind === kindFilter);
    if (!filtered.length) {
      leftCol.append(el("div", "card-subtitle", zh() ? "暂无历史复盘" : "No digests yet"));
      rightCol.append(
        emptyState(
          zh() ? "点击上方按钮一键生成日报或周报" : "Generate your first digest above",
          zh()
            ? "也可以在「设置 → AI 策略」中开启定时自动生成"
            : "You can also enable scheduled auto-generation in Settings -> AI Policy",
        ),
      );
      return;
    }
    if (!filtered.some((d) => d.id === selectedId)) {
      selectedId = filtered[0].id;
    }
    for (const d of filtered) {
      const item = el("button", `nav-item${d.id === selectedId ? " is-active" : ""}`);
      item.type = "button";
      item.style.cssText = "text-align:left;justify-content:space-between;width:100%";
      item.append(
        el("span", "", d.period_key),
        badge(d.kind === "weekly" ? "indigo" : "green", d.kind === "weekly" ? (zh() ? "周报" : "W") : zh() ? "日报" : "D"),
      );
      item.addEventListener("click", () => {
        selectedId = d.id;
        renderContent();
      });
      leftCol.append(item);
    }

    const active = filtered.find((d) => d.id === selectedId);
    if (!active) return;

    const head = el("div");
    head.style.cssText = "display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap";
    const headLeft = el("div");
    headLeft.append(
      el("div", "exp-card-title", active.title),
      el(
        "div",
        "card-subtitle",
        [
          `${active.session_count} ${zh() ? "条会话" : "sessions"}`,
          ...(active.projects ?? []),
        ].join(" · "),
      ),
    );
    const headRight = el("div");
    headRight.style.cssText = "display:flex;gap:6px";
    headRight.append(
      button(
        zh() ? "复制 Markdown" : "Copy Markdown",
        async () => {
          const ok = await copyText(`# ${active.title}\n\n${active.content}`);
          pushToast(ok ? (zh() ? "已复制复盘内容" : "Copied digest") : "Copy failed", ok ? "success" : "warning");
        },
        { small: true, icon: "copy" },
      ),
      button(
        zh() ? "删除" : "Delete",
        async () => {
          const updated = await aiDigestsDelete(active.id);
          if (updated) {
            digests = updated;
            selectedId = "";
            renderContent();
          }
        },
        { small: true, ghost: true, danger: true },
      ),
    );
    head.append(headLeft, headRight);

    const pre = el("pre", "modal-code", active.content);
    pre.style.cssText = "white-space:pre-wrap;word-break:break-word;margin:0;flex:1;min-height:240px";
    rightCol.append(head, pre);
  };

  const triggerGen = async (
    btn: HTMLButtonElement,
    kind: "daily" | "weekly",
    preset: "today" | "yesterday" | "this_week" | "last_week",
  ): Promise<void> => {
    setButtonBusy(btn, true, zh() ? "生成中…" : "Generating…");
    const res = await aiDigestsGenerate({ kind, preset });
    setButtonBusy(btn, false);
    if (res?.list) {
      digests = res.list;
      if (res.digest) selectedId = res.digest.id;
      pushToast(zh() ? "复盘已生成并保存" : "Digest generated and saved", "success");
      renderContent();
    }
  };

  const bToday = button(zh() ? "生成今日日报" : "Today's Daily", () => void triggerGen(bToday, "daily", "today"), {
    primary: true,
    small: true,
  });
  const bYesterday = button(zh() ? "生成昨日日报" : "Yesterday's Daily", () => void triggerGen(bYesterday, "daily", "yesterday"), {
    small: true,
  });
  const bThisWeek = button(zh() ? "生成本周周报" : "This Week", () => void triggerGen(bThisWeek, "weekly", "this_week"), {
    small: true,
  });
  const bLastWeek = button(zh() ? "生成上周周报" : "Last Week", () => void triggerGen(bLastWeek, "weekly", "last_week"), {
    small: true,
  });
  const filterSel = el("select", "select");
  filterSel.style.width = "120px";
  filterSel.append(
    new Option(zh() ? "全部" : "All", "all"),
    new Option(zh() ? "仅日报" : "Daily", "daily"),
    new Option(zh() ? "仅周报" : "Weekly", "weekly"),
  );
  filterSel.addEventListener("change", () => {
    kindFilter = filterSel.value;
    renderContent();
  });

  genRow.append(bToday, bYesterday, bThisWeek, bLastWeek, filterSel);
  split.append(leftCol, rightCol);
  body.append(genRow, split);

  const actions = el("div", "modal-actions");
  actions.append(button(zh() ? "关闭" : "Close", () => backdrop.remove(), { small: true, ghost: true }));
  card.append(body, actions);
  backdrop.append(card);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) backdrop.remove();
  });
  root.append(backdrop);

  void aiDigestsList("all").then((items) => {
    if (items) digests = items;
    renderContent();
  });
}
