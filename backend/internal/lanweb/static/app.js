(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };
  const clear = (node) => {
    while (node.firstChild) node.removeChild(node.firstChild);
  };

  let sessionsOffset = 0;
  let sessionsTotal = 0;
  let activeReader = null;
  let searchTimer = null;

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("aa_lanweb_theme", theme); } catch (_) {}
  }
  const savedTheme = (() => {
    try { return localStorage.getItem("aa_lanweb_theme"); } catch (_) { return null; }
  })();
  applyTheme(savedTheme || (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"));

  $("btn-theme").addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "light" ? "dark" : "light");
  });

  function fmtTime(ms, mtimeNs) {
    const val = ms && ms > 0 ? ms : (mtimeNs ? Math.floor(mtimeNs / 1e6) : 0);
    if (!val) return "";
    const d = new Date(val);
    return d.toLocaleString();
  }

  async function apiGet(path) {
    const res = await fetch(path, { credentials: "same-origin" });
    if (res.status === 401) {
      showLogin();
      throw new Error("未登录");
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
    return data;
  }

  function showLogin(msg) {
    $("app-view").hidden = true;
    $("login-view").hidden = false;
    const err = $("login-error");
    if (msg) {
      err.textContent = msg;
      err.hidden = false;
    } else {
      err.hidden = true;
    }
    $("pin-input").focus();
  }

  function showApp() {
    $("login-view").hidden = true;
    $("app-view").hidden = false;
  }

  async function doLogin(payload) {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "登录失败");
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = $("pin-input").value.trim();
    if (!pin) return;
    try {
      await doLogin({ pin });
      $("pin-input").value = "";
      await bootApp();
    } catch (err) {
      showLogin(err.message);
    }
  });

  $("btn-logout").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    showLogin();
  });

  // Tab switching
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.getAttribute("data-tab");
      ["sessions", "files", "cards", "digests"].forEach((name) => {
        $("tab-" + name).hidden = name !== target;
      });
      if (target === "cards") loadCards();
      if (target === "digests") loadDigests();
    });
  });

  async function loadOverviewFacets() {
    const data = await apiGet("/api/overview");
    if (data.device_label) {
      $("device-title").textContent = data.device_label + " · SessionAtlas";
    }
    const agentSel = $("sessions-agent");
    const projSel = $("sessions-project");
    clear(agentSel);
    agentSel.appendChild(el("option", "", "全部 Agent"));
    agentSel.firstChild.value = "";
    const agents = (data.facets && data.facets.agents) || {};
    Object.keys(agents).sort().forEach((a) => {
      const opt = el("option", "", a + " (" + agents[a] + ")");
      opt.value = a;
      agentSel.appendChild(opt);
    });
    clear(projSel);
    projSel.appendChild(el("option", "", "全部项目"));
    projSel.firstChild.value = "";
    const projs = (data.facets && data.facets.projects) || [];
    projs.slice(0, 80).forEach((p) => {
      const opt = el("option", "", p.name + " (" + p.count + ")");
      opt.value = p.name;
      projSel.appendChild(opt);
    });
  }

  async function loadSessions(append) {
    if (!append) sessionsOffset = 0;
    const params = new URLSearchParams();
    const q = $("sessions-q").value.trim();
    if (q) params.set("q", q);
    if ($("sessions-agent").value) params.set("agent", $("sessions-agent").value);
    if ($("sessions-project").value) params.set("project", $("sessions-project").value);
    if ($("sessions-days").value && $("sessions-days").value !== "0") params.set("since_days", $("sessions-days").value);
    params.set("limit", "40");
    params.set("offset", String(sessionsOffset));

    const data = await apiGet("/api/sessions?" + params.toString());
    sessionsTotal = data.total || 0;
    $("sessions-count").textContent = "共 " + sessionsTotal + " 条会话（只读）";

    const list = $("sessions-list");
    if (!append) clear(list);
    (data.sessions || []).forEach((s) => {
      const card = el("div", "item-card");
      card.appendChild(el("div", "item-title", s.ai_title || s.title || s.relative_path));
      const meta = el("div", "item-meta");
      meta.appendChild(el("span", "badge badge-accent", s.agent));
      if (s.project) meta.appendChild(el("span", "badge", s.project));
      meta.appendChild(el("span", "badge", s.device_label || s.device_id));
      meta.appendChild(el("span", "", (s.turns || 0) + " 轮"));
      const ts = fmtTime(s.last_activity_ms, s.mtime_ns);
      if (ts) meta.appendChild(el("span", "", ts));
      card.appendChild(meta);

      if (s.ai_summary_brief) {
        card.appendChild(el("div", "item-brief", s.ai_summary_brief));
      }
      if (s.snippets && s.snippets.length > 0) {
        const box = el("div", "snippet-box");
        const first = s.snippets[0];
        if (first.parts && first.parts.length > 0) {
          first.parts.forEach((p) => {
            box.appendChild(p.match ? el("span", "snippet-mark", p.text) : document.createTextNode(p.text));
          });
        } else {
          box.textContent = first.text || "";
        }
        card.appendChild(box);
      }
      card.addEventListener("click", () => {
        openReader(s.device_id, s.source_id, s.relative_path, s.first_match_turn || 0);
      });
      list.appendChild(card);
    });
    sessionsOffset += (data.sessions || []).length;
    $("sessions-more").hidden = sessionsOffset >= sessionsTotal;
  }

  const triggerSessionSearch = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadSessions(false), 260);
  };
  $("sessions-q").addEventListener("input", triggerSessionSearch);
  $("sessions-agent").addEventListener("change", () => loadSessions(false));
  $("sessions-project").addEventListener("change", () => loadSessions(false));
  $("sessions-days").addEventListener("change", () => loadSessions(false));
  $("sessions-more").addEventListener("click", () => loadSessions(true));

  // File-centric reverse search
  async function loadFiles() {
    const q = $("files-q").value.trim();
    const action = $("files-action").value;
    const params = new URLSearchParams({ q, action, limit: "80" });
    const data = await apiGet("/api/files?" + params.toString());
    $("files-count").textContent = "命中 " + (data.total || 0) + " 条关联记录";
    const list = $("files-list");
    clear(list);
    if (!data.matches || data.matches.length === 0) {
      list.appendChild(el("p", "muted", "未找到匹配的文件改动记录。"));
      return;
    }
    data.matches.forEach((m) => {
      const card = el("div", "item-card");
      card.appendChild(el("div", "item-title", m.file_path));
      const meta = el("div", "item-meta");
      meta.appendChild(el("span", "badge badge-accent", m.agent));
      if (m.project) meta.appendChild(el("span", "badge", m.project));
      if (m.edits) meta.appendChild(el("span", "badge", "编辑 " + m.edits));
      if (m.writes) meta.appendChild(el("span", "badge", "写入 " + m.writes));
      if (m.reads) meta.appendChild(el("span", "badge", "读取 " + m.reads));
      meta.appendChild(el("span", "", "第 " + (m.first_turn + 1) + " 轮起"));
      card.appendChild(meta);
      card.appendChild(el("div", "item-brief", m.ai_title || m.title || m.relative_path));
      card.addEventListener("click", () => {
        openReader(m.device_id, m.source_id, m.relative_path, m.first_turn || 0);
      });
      list.appendChild(card);
    });
  }
  $("files-search-btn").addEventListener("click", loadFiles);
  $("files-q").addEventListener("keydown", (e) => { if (e.key === "Enter") loadFiles(); });
  $("files-action").addEventListener("change", loadFiles);

  // Experience cards
  async function loadCards() {
    const params = new URLSearchParams();
    if ($("cards-q").value.trim()) params.set("q", $("cards-q").value.trim());
    if ($("cards-cat").value) params.set("category", $("cards-cat").value);
    const data = await apiGet("/api/cards?" + params.toString());
    const list = $("cards-list");
    clear(list);
    const cards = data.cards || [];
    if (cards.length === 0) {
      list.appendChild(el("p", "muted", "暂无已采纳的经验卡片。"));
      return;
    }
    cards.forEach((c) => {
      const card = el("div", "item-card");
      card.appendChild(el("div", "item-title", (c.pinned ? "★ " : "") + c.title));
      const meta = el("div", "item-meta");
      meta.appendChild(el("span", "badge badge-accent", c.category || "other"));
      if (c.updated_at) meta.appendChild(el("span", "", c.updated_at.slice(0, 10)));
      card.appendChild(meta);
      card.appendChild(el("div", "item-brief", c.content));
      list.appendChild(card);
    });
  }
  $("cards-q").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(loadCards, 250); });
  $("cards-cat").addEventListener("change", loadCards);

  // Digests
  async function loadDigests() {
    const kind = $("digests-kind").value;
    const data = await apiGet("/api/digests?kind=" + encodeURIComponent(kind));
    const list = $("digests-list");
    clear(list);
    const items = data.digests || [];
    if (items.length === 0) {
      list.appendChild(el("p", "muted", "暂无已生成的日报或周报。"));
      return;
    }
    items.forEach((d) => {
      const card = el("div", "item-card");
      card.appendChild(el("div", "item-title", d.title || d.period_key));
      const meta = el("div", "item-meta");
      meta.appendChild(el("span", "badge badge-accent", d.kind === "weekly" ? "周报" : "日报"));
      meta.appendChild(el("span", "badge", (d.session_count || 0) + " 条会话"));
      if (d.projects && d.projects.length) meta.appendChild(el("span", "", d.projects.join(" / ")));
      card.appendChild(meta);
      card.appendChild(el("div", "item-brief", d.content));
      list.appendChild(card);
    });
  }
  $("digests-kind").addEventListener("change", loadDigests);

  // Session Reader Drawer
  function renderTurns(turns, targetTurn) {
    const body = $("reader-body");
    turns.forEach((t) => {
      const card = el("div", "turn-card" + (t.role === "user" ? " turn-user" : "") + (t.turn_index === targetTurn ? " turn-highlight" : ""));
      card.setAttribute("data-turn", String(t.turn_index));
      const head = el("div", "turn-head");
      head.appendChild(el("span", "", (t.role === "user" ? "提问" : t.role) + " · #" + (t.turn_index + 1)));
      if (t.time) head.appendChild(el("span", "", t.time));
      card.appendChild(head);

      if (t.thinking) {
        const det = el("details", "turn-details");
        det.appendChild(el("summary", "", "推理思考"));
        det.appendChild(el("pre", "turn-pre", t.thinking));
        card.appendChild(det);
      }
      if (t.text) {
        card.appendChild(el("p", "turn-text", t.text));
      }
      const tools = t.tools || (t.tool_name ? [{ name: t.tool_name, input: t.tool_input, output: t.tool_output }] : []);
      tools.forEach((tl) => {
        const det = el("details", "turn-details");
        det.appendChild(el("summary", "", "工具: " + tl.name));
        if (tl.input) det.appendChild(el("pre", "turn-pre", tl.input));
        if (tl.output) det.appendChild(el("pre", "turn-pre", tl.output));
        card.appendChild(det);
      });
      body.appendChild(card);
    });
  }

  async function openReader(deviceID, sourceID, relPath, targetTurn) {
    const offset = targetTurn > 10 ? Math.max(0, targetTurn - 5) : 0;
    activeReader = { deviceID, sourceID, relPath, nextOffset: offset };
    $("reader-modal").hidden = false;
    $("reader-title").textContent = "加载中…";
    $("reader-meta").textContent = "";
    $("reader-summary").hidden = true;
    $("reader-toc-wrap").hidden = true;
    clear($("reader-body"));
    $("reader-more").hidden = true;

    const params = new URLSearchParams({
      device_id: deviceID,
      source_id: sourceID,
      relative_path: relPath,
      offset_turn: String(offset),
      limit: "80",
    });
    const data = await apiGet("/api/session?" + params.toString());
    const p = data.preview;
    $("reader-title").textContent = p.ai_title || p.title || p.relative_path;
    $("reader-meta").textContent = [p.agent, p.device_label, (p.total_turns || 0) + " 轮", p.model].filter(Boolean).join(" · ");

    if (data.summary && data.summary.content) {
      $("reader-summary").textContent = "AI 总结：\n" + data.summary.content;
      $("reader-summary").hidden = false;
    }
    if (p.prompt_toc && p.prompt_toc.length > 0) {
      const tocWrap = $("reader-toc-wrap");
      clear(tocWrap);
      p.prompt_toc.slice(0, 30).forEach((item) => {
        const chip = el("button", "toc-chip", "#" + (item.turn_index + 1) + " " + item.text);
        chip.type = "button";
        chip.addEventListener("click", () => {
          const target = $("reader-body").querySelector('[data-turn="' + item.turn_index + '"]');
          if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        tocWrap.appendChild(chip);
      });
      tocWrap.hidden = false;
    }
    renderTurns(p.turns || [], targetTurn);
    activeReader.nextOffset = p.offset_turn + (p.turns ? p.turns.length : 0);
    $("reader-more").hidden = !p.has_more;

    if (targetTurn > 0) {
      const hit = $("reader-body").querySelector('[data-turn="' + targetTurn + '"]');
      if (hit) hit.scrollIntoView({ block: "center" });
    }
  }

  $("reader-more").addEventListener("click", async () => {
    if (!activeReader) return;
    const params = new URLSearchParams({
      device_id: activeReader.deviceID,
      source_id: activeReader.sourceID,
      relative_path: activeReader.relPath,
      offset_turn: String(activeReader.nextOffset),
      limit: "80",
    });
    const data = await apiGet("/api/session?" + params.toString());
    const p = data.preview;
    renderTurns(p.turns || [], -1);
    activeReader.nextOffset = p.offset_turn + (p.turns ? p.turns.length : 0);
    $("reader-more").hidden = !p.has_more;
  });

  $("reader-close").addEventListener("click", () => {
    $("reader-modal").hidden = true;
    activeReader = null;
  });
  $("reader-modal").addEventListener("click", (e) => {
    if (e.target === $("reader-modal")) {
      $("reader-modal").hidden = true;
      activeReader = null;
    }
  });

  async function bootApp() {
    showApp();
    await loadOverviewFacets();
    await loadSessions(false);
  }

  async function init() {
    // Support one-time QR auto-login via ?code=...
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get("code");
    if (code) {
      try {
        await doLogin({ code });
        window.history.replaceState({}, "", "/");
      } catch (err) {
        window.history.replaceState({}, "", "/");
        showLogin(err.message);
        return;
      }
    }
    try {
      const res = await fetch("/api/auth/status", { credentials: "same-origin" });
      const status = await res.json();
      if (status.device_label) {
        $("login-subtitle").textContent = status.device_label + " · 局域网只读视图";
      }
      if (status.authenticated) {
        await bootApp();
      } else {
        showLogin();
      }
    } catch (_) {
      showLogin("无法连接服务");
    }
  }

  init();
})();
