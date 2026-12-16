// Ctrl+K / Cmd+K global command palette with keyboard navigation.
import { attachTooltip, el } from "./dom";
import { openNews } from "./views/intro";
import { t } from "./i18n";
import { perform } from "./api";
import { switchView } from "./views/nav";
import { focusAgentSessions } from "./views/sessions";
import { AGENT_IDS, agentBrandIcon, agentDisplayName } from "./agents";

export interface Command {
  label: () => string;
  hint: string;
  run: () => void;
  /** Official Agent mark rendered ahead of the label when present. */
  agent?: string;
}

let modal: HTMLDivElement | null = null;
let activeIndex = 0;
let filtered: Command[] = [];

export function buildCommands(toggleTheme: () => void, toggleLanguage: () => void, generateInvite: () => void): Command[] {
  return [
    { label: () => t("cmdNavOverview"), hint: "Overview", run: () => switchView("overview") },
    { label: () => t("cmdNavSources"), hint: "Sources", run: () => switchView("sources") },
    { label: () => t("cmdNavSessions"), hint: "Sessions", run: () => switchView("sessions") },
    { label: () => t("cmdNavDevices"), hint: "Devices", run: () => switchView("devices") },
    { label: () => t("cmdNavSettings"), hint: "Settings", run: () => switchView("settings") },
    { label: () => t("whatsNew"), hint: "What's New", run: () => openNews() },
    { label: () => t("cmdCollect"), hint: "Collect", run: () => void perform("collect") },
    { label: () => t("cmdDiscover"), hint: "Discover", run: () => void perform("discover") },
    { label: () => t("cmdTheme"), hint: "Theme", run: toggleTheme },
    { label: () => t("cmdLang"), hint: "Language", run: toggleLanguage },
    { label: () => t("cmdInvite"), hint: "Invite", run: generateInvite },
    ...AGENT_IDS.map((agent) => ({
      label: () => t("cmdAgentSessions", { name: agentDisplayName(agent) }),
      hint: agentDisplayName(agent),
      agent,
      run: () => focusAgentSessions(agent),
    })),
  ];
}

function renderList(query: string): void {
  if (!modal) return;
  const list = modal.querySelector<HTMLDivElement>(".cmd-list");
  if (!list) return;
  const q = query.trim().toLowerCase();
  filtered = commandsRef.filter(
    (cmd) => cmd.label().toLowerCase().includes(q) || cmd.hint.toLowerCase().includes(q),
  );
  activeIndex = 0;
  list.replaceChildren();
  if (!filtered.length) {
    list.append(el("div", "cmd-empty", t("cmdNoMatch")));
    return;
  }
  filtered.forEach((cmd, index) => {
    const item = el("button", `cmd-item${index === activeIndex ? " is-active" : ""}`);
    item.type = "button";
    attachTooltip(item, cmd.label);
    if (cmd.agent) item.append(agentBrandIcon(cmd.agent, 16));
    item.append(el("span", "", cmd.label()), el("span", "cmd-item-hint", cmd.hint));
    item.addEventListener("click", () => {
      close();
      cmd.run();
    });
    item.addEventListener("mousemove", () => {
      if (activeIndex !== index) {
        activeIndex = index;
        updateActive(list);
      }
    });
    list.append(item);
  });
}

function updateActive(list: HTMLElement): void {
  const items = list.querySelectorAll(".cmd-item");
  items.forEach((item, index) => item.classList.toggle("is-active", index === activeIndex));
  const active = items[activeIndex];
  if (active instanceof HTMLElement) active.scrollIntoView({ block: "nearest" });
}

let commandsRef: Command[] = [];

export function initPalette(commands: Command[]): void {
  commandsRef = commands;
  window.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      open();
    } else if (event.key === "Escape" && modal) {
      close();
    }
  });
}

function open(): void {
  if (modal) {
    close();
    return;
  }
  modal = el("div", "modal-backdrop");
  const card = el("div", "modal-card");
  const input = el("input", "cmd-input");
  input.type = "text";
  input.placeholder = t("cmdPlaceholder");
  attachTooltip(input, input.placeholder);
  const list = el("div", "cmd-list");
  card.append(input, list);
  modal.append(card);
  modal.addEventListener("mousedown", (event) => {
    if (event.target === modal) close();
  });
  input.addEventListener("input", () => renderList(input.value));
  input.addEventListener("keydown", (event) => {
    if (!filtered.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      activeIndex = Math.min(activeIndex + 1, filtered.length - 1);
      updateActive(list);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      activeIndex = Math.max(activeIndex - 1, 0);
      updateActive(list);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const cmd = filtered[activeIndex];
      close();
      cmd.run();
    }
  });
  document.getElementById("modal-root")?.append(modal);
  renderList("");
  input.focus();
}

function close(): void {
  modal?.remove();
  modal = null;
}
