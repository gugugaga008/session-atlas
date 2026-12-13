// Devices & LAN backup view: identity, peers, invite QR, join workflow.
import { badge, button, copyText, el, formatBytes, icon, setButtonBusy, attachTooltip } from "../dom";
import { t } from "../i18n";
import {
  chooseDirectoryDetailed,
  joinBackup,
  openArchive,
  perform,
  removePeer,
  renameDevice,
  setDirectory,
} from "../api";
import { pushToast, state } from "../state";
import { registerView } from "./nav";
import { buildQrSvg, inviteShortCode } from "../qr";

let signature = "";

/** Directory a join will use, already pointing at the dedicated subfolder. */
function joinTargetDirectory(): string {
  return state.joinDirectory || state.data?.archive_suggested_root || state.data?.archive_root || "";
}
let confirmModal: HTMLDivElement | null = null;
let dirModal: HTMLDivElement | null = null;
let qrModal: HTMLDivElement | null = null;

function closeModal(modal: HTMLDivElement | null): void {
  modal?.remove();
  if (modal === confirmModal) confirmModal = null;
  if (modal === dirModal) dirModal = null;
  if (modal === qrModal) qrModal = null;
}

function renderIdentity(container: HTMLElement): HTMLElement {
  const card = el("div", "card");
  card.style.marginBottom = "16px";
  const header = el("div", "card-header");
  const headText = el("div");
  headText.append(el("div", "card-title", t("identityTitle")), el("div", "card-subtitle", t("identitySub")));
  const running = state.data?.lan?.running === true;
  header.append(headText, badge(running ? "green" : "neutral", running ? "Syncthing " + t("peerOnline") : t("lanStopped")));
  card.append(header);

  const grid = el("div", "identity-grid");
  const nameBox = el("div", "identity-box");
  nameBox.append(el("div", "identity-label", t("deviceLabelField")));
  const nameRow = el("div", "identity-row");
  const nameInput = el("input", "input");
  nameInput.type = "text";
  nameInput.id = "device-label-input";
  nameInput.value = state.deviceLabelInput || state.data?.device_label || state.data?.device_id || "";
  nameInput.style.flex = "1";
  nameInput.addEventListener("input", () => {
    state.deviceLabelInput = nameInput.value;
  });
  attachTooltip(nameInput, () => t("tipDeviceNameInput"));
  const saveBtn = button(t("saveName"), () => {
    const label = nameInput.value.trim();
    if (!label) return;
    setButtonBusy(saveBtn, true, t("saving"));
    void renameDevice(label).then((ok) => {
      setButtonBusy(saveBtn, false);
      if (ok) pushToast(t("nameSaved"), "success");
    });
  }, { primary: true, tooltip: t("tipSaveName") });
  nameRow.append(nameInput, saveBtn);
  nameBox.append(nameRow);
  const idHint = el("div", "identity-hint");
  idHint.append(el("span", "", `${t("deviceIdField")}：`));
  const idCode = el("code", "", state.data?.lan?.device_id || state.data?.device_id || "");
  idHint.append(idCode);
  attachTooltip(idCode, () => t("tipDeviceChip"));
  nameBox.append(idHint);

  const dirBox = el("div", "identity-box");
  dirBox.append(el("div", "identity-label", t("archiveField")));
  const dirRow = el("div", "identity-row");
  const dirCode = el("code", "", state.data?.archive_root ?? "");
  dirCode.style.cssText = "flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  const changeBtn = button(t("changeDir"), () => {
    void pickDirectory();
  }, { tooltip: t("tipChangeDir") });
  const openBtn = button(t("openDir"), () => void openArchive(), { small: true, tooltip: t("tipOpenArchive") });
  attachTooltip(dirCode, () => state.data?.archive_root ?? t("noData"));
  dirRow.append(dirCode, changeBtn, openBtn);
  dirBox.append(dirRow);
  const dirHint = el("div", "identity-hint", t("archiveHint"));
  dirBox.append(dirHint);

  // Guided, non-destructive migration for a historic flat archive_root that
  // already holds real latest/recovered backups.
  if (state.data?.archive_needs_subdir && state.data.archive_suggested_root) {
    const suggested = state.data.archive_suggested_root;
    const note = el("div", "dir-migration");
    const title = el("div", "dir-migration-title");
    title.append(icon("alert", 12), el("span", "", t("dirMigrationTitle")));
    note.append(title, el("div", "identity-hint", t("dirMigrationHint", { path: suggested })));
    const applyBtn = button(t("dirMigrationApply", { path: suggested }), () => {
      setButtonBusy(applyBtn, true, t("dirMigrationBusy"));
      void setDirectory(suggested).then((ok) => {
        setButtonBusy(applyBtn, false);
        if (ok) pushToast(t("dirMigrationDone"), "success");
      });
    }, { primary: true, small: true, tooltip: t("tipDirMigration") });
    note.append(applyBtn);
    dirBox.append(note);
  }

  grid.append(nameBox, dirBox);
  card.append(grid);
  container.append(card);
  return card;
}

/**
 * Picks a directory, previews the final normalized path in a confirmation
 * modal, and applies it. The dedicated SessionAtlasArchive subfolder keeps
 * peer backups from scattering; dirs already named or holding latest//recovered/
 * stay untouched.
 */
async function pickDirectory(): Promise<void> {
  const picked = await chooseDirectoryDetailed();
  if (!picked) return;
  const modal = el("div", "modal-backdrop");
  dirModal = modal;
  const card = el("div", "modal-card");
  const body = el("div", "modal-body");
  body.append(el("div", "modal-title", t("dirConfirmTitle")));
  if (picked.normalized) {
    const note = el("div", "dir-note");
    note.append(el("div", "dir-note-title", t("dirWillNormalize")));
    note.append(el("code", "dir-note-path", picked.path));
    body.append(note);
  }
  const row = el("div", "dir-confirm-row");
  row.append(el("span", "", t("dirConfirmText")));
  const code = el("code", "", picked.path);
  row.append(code);
  body.append(row);
  const hint = el("div", "identity-hint", picked.normalized ? t("dirNormalizedHint") : t("archiveHint"));
  body.append(hint);
  const actions = el("div", "modal-actions");
  const changeBtn = button(t("changeDir"), () => {
    setButtonBusy(changeBtn, true);
    void setDirectory(picked.path).then(() => {
      setButtonBusy(changeBtn, false);
      closeModal(modal);
      pushToast(t("changeDirNotice"), "success");
    });
  }, { primary: true, tooltip: t("tipChangeDir") });
  actions.append(
    button(t("cancel"), () => closeModal(modal)),
    changeBtn,
  );
  card.append(body, actions);
  modal.append(card);
  modal.addEventListener("mousedown", (event) => {
    if (event.target === modal) closeModal(modal);
  });
  document.getElementById("modal-root")?.append(modal);
}

function renderPeers(container: HTMLElement): void {
  const peers = state.data?.lan?.peers ?? [];
  const grid = el("div", "peer-grid");
  if (!peers.length) {
    const empty = el("div", "card");
    empty.append(el("p", "card-subtitle", t("noPeers")));
    empty.style.marginBottom = "16px";
    container.append(empty);
    return;
  }
  for (const peer of peers) {
    const card = el("div", "peer-card");
    const top = el("div", "peer-card-top");
    const left = el("div");
    left.style.minWidth = "0";
    const name = el("div", "peer-name", peer.name || peer.id);
    const sub = el("div", "peer-sub");
    const subCode = el("code", "", peer.address || peer.id);
    sub.append(subCode);
    left.append(name, sub);
    const statusKind = !peer.connected ? "neutral" : peer.completion < 99.999 ? "warn" : "green";
    const statusText = !peer.connected
      ? t("peerOffline")
      : peer.completion < 99.999
        ? t("peerSyncing", { n: Math.round(peer.completion) })
        : t("peerOnline");
    top.append(left, badge(statusKind, statusText));
    card.append(top);

    const meta = el("div");
    const metaRow = el("div", "peer-meta-row");
    metaRow.append(
      el("span", "", t("peerSources", { n: peer.folders })),
      el("span", "", t("peerReceived", { bytes: formatBytes(peer.in_bytes) })),
    );
    const track = el("div", "progress-track");
    const fill = el("div", "progress-fill");
    fill.style.width = `${Math.max(Math.min(peer.completion, 100), peer.connected ? 2 : 0)}%`;
    track.append(fill);
    meta.append(metaRow, track);
    card.append(meta);

    const diag = el("details", "collapsible-block");
    diag.style.marginTop = "0";
    const summary = el("summary", "", t("peerDiag"));
    const content = el("div", "collapsible-content");
    content.textContent = `${peer.connected ? t("peerOnline") : t("peerOffline")} · ${peer.address || "-"} · ${t("kpiSyncing", { n: Math.round(peer.completion) })}`;
    diag.append(summary, content);
    card.append(diag);

    const actions = el("div", "peer-actions");
    actions.append(
      button(t("removeDevice"), () => openRemoveConfirm(peer.id, peer.name || peer.id), { small: true, danger: true, tooltip: t("tipRemoveDevice") }),
    );
    card.append(actions);
    grid.append(card);
  }
  container.append(grid);
}

function openRemoveConfirm(deviceId: string, name: string): void {
  if (confirmModal) return;
  confirmModal = el("div", "modal-backdrop");
  const card = el("div", "modal-card");
  const body = el("div", "modal-body");
  body.append(el("div", "modal-title", t("removeDeviceConfirm", { name })));
  body.append(el("div", "modal-text", t("removeDeviceHint")));
  const actions = el("div", "modal-actions");
  actions.append(
    button(t("cancel"), () => {
      closeModal(confirmModal);
    }),
  );
  const confirmBtn = button(t("confirm"), () => {
    // Process feedback while the peer unbind round-trip runs.
    setButtonBusy(confirmBtn, true);
    void removePeer(deviceId).then((ok) => {
      setButtonBusy(confirmBtn, false);
      closeModal(confirmModal);
      if (ok) pushToast(t("removeDeviceDone"), "success");
    });
  }, { primary: true, danger: true, tooltip: t("tipRemoveDevice") });
  actions.append(confirmBtn);
  card.append(body, actions);
  confirmModal.append(card);
  confirmModal.addEventListener("mousedown", (event) => {
    if (event.target === confirmModal) closeModal(confirmModal);
  });
  document.getElementById("modal-root")?.append(confirmModal);
}

/** Double-click-to-zoom QR modal with a high-resolution re-render. */
function openQrZoom(link: string): void {
  if (qrModal) return;
  qrModal = el("div", "modal-backdrop");
  const card = el("div", "modal-card qr-modal");
  const body = el("div", "modal-body");
  const title = el("div", "modal-title", t("qrModalTitle"));
  const holder = el("div", "qr-zoom-holder");
  holder.append(buildQrSvg(link, 6));
  const codeBox = el("div", "qr-modal-code");
  codeBox.append(el("span", "qr-modal-code-label", t("qrModalCodeLabel")));
  codeBox.append(el("code", "", inviteShortCode(link)));
  const hint = el("div", "identity-hint", t("shortCodeHint"));
  body.append(title, holder, codeBox, hint);
  const actions = el("div", "modal-actions");
  actions.append(button(t("cancel"), () => closeModal(qrModal), { primary: true }));
  card.append(body, actions);
  qrModal.append(card);
  qrModal.addEventListener("mousedown", (event) => {
    if (event.target === qrModal) closeModal(qrModal);
  });
  const escHandler = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && qrModal) {
      closeModal(qrModal);
      window.removeEventListener("keydown", escHandler);
    }
  };
  window.addEventListener("keydown", escHandler);
  document.getElementById("modal-root")?.append(qrModal);
}

function renderInvite(container: HTMLElement): void {
  const wrap = el("div", "equal-col");

  const inviteCard = el("div", "card pairing-card");
  const inviteHeader = el("div", "card-header");
  const inviteHead = el("div");
  inviteHead.append(el("div", "card-title", t("inviteTitle")), el("div", "card-subtitle", t("inviteSub")));
  const countdown = badge("indigo", "");
  countdown.id = "invite-countdown";
  inviteHeader.append(inviteHead, countdown);
  inviteCard.append(inviteHeader);

  const inviteActions = el("div");
  inviteActions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
  const generateBtn = button(t("regenerateInvite"), () => {
    if (state.data?.lan?.running !== true) return;
    setButtonBusy(generateBtn, true, t("generatingInvite"));
    inviteCard.classList.add("is-pairing");
    void perform("invite").then(() => {
      setButtonBusy(generateBtn, false);
      inviteCard.classList.remove("is-pairing");
    });
  }, { primary: true, disabled: state.data?.lan?.running !== true, tooltip: t("tipGenerateInvite") });
  const copyLinkBtn = button(t("copyLink"), async () => {
    const link = state.invite?.link;
    if (!link) return;
    const ok = await copyText(link);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }, { disabled: !state.invite, tooltip: t("tipCopyLink") });
  const copyCodeBtn = button(t("copyShortCode"), async () => {
    const link = state.invite?.link;
    if (!link) return;
    const ok = await copyText(inviteShortCode(link));
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }, { disabled: !state.invite, tooltip: t("tipCopyShortCode") });
  inviteActions.append(generateBtn, copyLinkBtn, copyCodeBtn);
  inviteCard.append(inviteActions);

  // The QR white frame must stay completely unobstructed: the zoom hint lives
  // in its own caption row directly BELOW the frame, never as an overlay.
  const qrBox = el("div", "qr-box");
  const qrStack = el("div", "qr-stack");
  const qrHolder = el("div", "qr-holder-frame");
  qrHolder.id = "invite-qr-holder";
  qrHolder.setAttribute("aria-label", t("inviteQrLabel"));
  const openZoom = (): void => {
    const link = state.invite?.link;
    if (link) openQrZoom(link);
  };
  // Single click or double click opens the enlarged modal for scanning.
  qrHolder.addEventListener("click", openZoom);
  qrHolder.addEventListener("dblclick", openZoom);
  const qrCaption = el("div", "qr-caption");
  qrCaption.append(el("span", "qr-caption-text", t("qrZoomHint")));
  const zoomBtn = button(t("qrZoomAction"), openZoom, { small: true, ghost: true, icon: "zoom", tooltip: t("tipQrZoom") });
  qrCaption.append(zoomBtn);
  qrStack.append(qrHolder, qrCaption);
  const qrInfo = el("div");
  qrInfo.style.cssText = "min-width:0;flex:1";
  const codeLine = el("div", "");
  codeLine.style.cssText = "font-size:12px;font-weight:600";
  const codeValue = el("code", "", state.invite ? inviteShortCode(state.invite.link) : "-");
  codeValue.style.cssText = "font-size:14px;color:var(--accent-text)";
  codeLine.append(codeValue);
  codeLine.id = "invite-short-code";
  const linkInput = el("input", "input");
  linkInput.type = "text";
  linkInput.readOnly = true;
  linkInput.id = "invite-link-input";
  linkInput.value = state.invite?.link ?? "";
  linkInput.style.cssText = "width:100%;margin-top:8px;font-family:var(--font-mono);font-size:11px";
  attachTooltip(linkInput, () => state.invite?.link ?? t("inviteSub"));
  const qrHint = el("div", "identity-hint", t("shortCodeHint"));
  qrInfo.append(codeLine, linkInput, qrHint);
  qrBox.append(qrStack, qrInfo);
  inviteCard.append(qrBox);
  wrap.append(inviteCard);

  const joinCard = el("div", "card pairing-card");
  const joinHeader = el("div", "card-header");
  const joinHead = el("div");
  joinHead.append(el("div", "card-title", t("joinTitle")), el("div", "card-subtitle", t("joinSub")));
  joinHeader.append(joinHead);
  joinCard.append(joinHeader);

  const joinForm = el("form");
  joinForm.id = "join-form";
  joinForm.style.cssText = "display:flex;flex-direction:column;gap:10px";
  joinForm.addEventListener("submit", (event) => event.preventDefault());
  const linkLabel = el("label", "");
  linkLabel.style.cssText = "display:block;font-size:11.5px;color:var(--text-secondary)";
  linkLabel.textContent = t("joinLinkField");
  const joinInput = el("input", "input");
  joinInput.type = "text";
  joinInput.id = "join-link-input";
  joinInput.placeholder = t("joinLinkPlaceholder");
  joinInput.value = state.joinLink;
  joinInput.style.width = "100%";
  attachTooltip(joinInput, () => t("tipJoinLink"));
  joinInput.addEventListener("input", () => {
    state.joinLink = joinInput.value;
    updateJoinHint();
  });
  const dirLabel = el("label", "");
  dirLabel.style.cssText = "display:block;font-size:11.5px;color:var(--text-secondary)";
  dirLabel.textContent = t("joinDirField");
  const dirRow = el("div", "identity-row");
  dirRow.style.marginTop = "5px";
  const dirCode = el("code", "", joinTargetDirectory());
  dirCode.id = "join-dir-code";
  dirCode.style.cssText = "flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  attachTooltip(dirCode, () => t("tipJoinDir"));
  dirRow.append(
    dirCode,
    button(t("chooseDir"), async () => {
      const picked = await chooseDirectoryDetailed();
      if (!picked) return;
      state.joinDirectory = picked.path;
      state.joinDirectoryChosen = true;
      if (picked.normalized) {
        pushToast(t("dirNormalizedHint"));
      }
      render();
    }, { small: true, tooltip: t("tipJoinDir") }),
  );
  const joinHint = el("div", "identity-hint");
  joinHint.id = "join-hint";
  const isolationHint = el("div", "identity-hint join-isolation");
  isolationHint.id = "join-isolation-hint";
  isolationHint.textContent = t("joinIsolationHint");
  const joinBtn = button(t("joinButton"), () => {
    const link = state.joinLink.trim();
    if (!link) {
      pushToast(t("joinNeedLink"), "warning");
      return;
    }
    const directory = joinTargetDirectory();
    if (!directory) {
      pushToast(t("joinNeedDir"), "warning");
      return;
    }
    setButtonBusy(joinBtn, true, t("joining"));
    joinCard.classList.add("is-pairing");
    stageHint.textContent = t("pairingStage");
    void joinBackup(link, directory).then((ok) => {
      setButtonBusy(joinBtn, false);
      joinCard.classList.remove("is-pairing");
      stageHint.textContent = "";
      if (ok) {
        pushToast(t("joinDone"), "success");
        state.joinLink = "";
      }
    });
  }, { primary: true, tooltip: t("tipJoinButton") });
  joinBtn.id = "join-button";
  const stageHint = el("div", "pairing-stage-hint");
  joinForm.append(linkLabel, joinInput, dirLabel, dirRow, joinHint, isolationHint, joinBtn, stageHint);
  joinCard.append(joinForm);
  wrap.append(joinCard);
  container.append(wrap);
  updateJoinHint();
}

function updateJoinHint(): void {
  const hint = document.getElementById("join-hint");
  if (!hint) return;
  const link = state.joinLink.trim();
  hint.replaceChildren();
  if (link) {
    const code = inviteShortCode(link);
    hint.append(el("span", "", t("joinCodeMatch", { code })));
    return;
  }
  hint.append(el("span", "", t("archiveHint")));
}

function render(): void {
  const container = document.getElementById("view-devices");
  if (!container) return;
  const data = state.data;
  const next = JSON.stringify([data?.lan?.peers, data?.device_id, data?.device_label, data?.archive_root, data?.archive_needs_subdir, data?.archive_suggested_root, state.invite?.link, state.joinDirectory, data?.lan?.running]);
  if (next === signature && container.childElementCount > 0) return;
  signature = next;
  // Preserve the user's in-progress edits and focus across re-renders.
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const activeId = active?.id ?? "";
  const activeSelection = active instanceof HTMLInputElement ? active.selectionStart : null;
  const joinInputBefore = document.getElementById("join-link-input") as HTMLInputElement | null;
  const joinValue = joinInputBefore ? joinInputBefore.value : state.joinLink;
  container.replaceChildren();
  state.joinLink = joinValue;
  if (!data) {
    container.append(el("div", "card", t("noData")));
    return;
  }
  renderIdentity(container);
  renderPeers(container);
  renderInvite(container);
  const qrHolder = document.getElementById("invite-qr-holder");
  if (qrHolder && state.invite) {
    qrHolder.replaceChildren(buildQrSvg(state.invite.link));
  }
  if (activeId) {
    const restored = document.getElementById(activeId);
    if (restored instanceof HTMLInputElement || restored instanceof HTMLTextAreaElement) {
      restored.focus();
      if (activeSelection !== null) restored.setSelectionRange(activeSelection, activeSelection);
    }
  }
}

export function registerDevices(): void {
  registerView("devices", render);
}

export function tickInviteCountdown(): void {
  const countdown = document.getElementById("invite-countdown");
  if (!countdown) return;
  const invite = state.invite;
  if (!invite) {
    countdown.textContent = "";
    return;
  }
  const remain = Date.parse(invite.expires_at) - Date.now();
  if (remain <= 0) {
    countdown.textContent = t("inviteExpired");
    return;
  }
  const minutes = Math.floor(remain / 60000);
  const seconds = Math.floor((remain % 60000) / 1000);
  countdown.textContent = t("inviteValid", { time: `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` });
}

export function resetDevicesCache(): void {
  signature = "";
  closeModal(dirModal);
  closeModal(qrModal);
}
