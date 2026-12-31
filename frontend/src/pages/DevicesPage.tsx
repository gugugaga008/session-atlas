import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  KeyRound,
  Link2,
  MonitorSmartphone,
  QrCode,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  Unplug,
  Users,
  ZoomIn,
} from "lucide-react";
import {
  chooseDirectoryDetailed,
  joinBackup,
  openArchive,
  perform,
  removePeer,
  renameDevice,
  setDirectory,
} from "@/api";
import { QrCodeView } from "@/components/brand";
import { Page, PageHeader } from "@/components/page";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
import { copyText, formatBytes } from "@/lib/format";
import { useCodeExpiry } from "@/lib/qr";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import { inviteShortCode } from "@/qr";
import { notifyState, pushToast, state } from "@/state";
import type { LanPeer, LanStatus } from "@/types";

function zh(): boolean {
  return language() === "zh";
}

export function MaskedValue({ id, value, label, copyLabel, disabled, validNow, format }: {
  id: string;
  value: string;
  label: string;
  copyLabel: string;
  disabled?: boolean;
  validNow?: () => boolean;
  format?: "device" | "pin";
}) {
  const [revealed, setRevealed] = useState(false);
  const [copying, setCopying] = useState(false);
  const visible = revealed && !disabled;
  const toggleLabel = t(visible ? "hideValue" : "revealValue", { label });
  let formatted = value;
  if (format === "device") formatted = value.replace(/([A-Za-z0-9]{7})(?=[A-Za-z0-9])/g, "$1-");
  if (format === "pin") formatted = value.replace(/^(...)(...)$/, "$1 $2");

  async function copy() {
    if (copying || (validNow && !validNow())) return;
    setCopying(true);
    const ok = await copyText(value);
    setCopying(false);
    pushToast(t(ok ? "copied" : "copyFailed"), ok ? "success" : "warning");
  }

  return (
    <div className="flex min-w-0 items-center gap-1 text-[length:var(--text-small)]">
      <span className="text-muted-foreground">{label}</span>
      <code id={id} className={cn(
        "min-w-0 flex-1 select-all rounded-[5px] bg-surface-2 px-2 py-1 font-mono tracking-wide",
        format === "device" ? "[overflow-wrap:anywhere]" : "break-all",
      )}>
        {!value ? "—" : visible ? formatted : "•••••••"}
      </code>
      <Hint label={toggleLabel}>
        <Button variant="ghost" size="iconSm" aria-label={toggleLabel} disabled={!value || disabled}
          onClick={() => { if (!validNow || validNow()) setRevealed(!revealed); }}>
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </Hint>
      <Hint label={copyLabel}>
        <Button variant="ghost" size="iconSm" aria-label={copyLabel} disabled={!value || disabled || copying} onClick={copy}>
          {copying ? <Spinner /> : <Copy />}
        </Button>
      </Hint>
    </div>
  );
}

function setArchiveChange(change: typeof state.archiveChange) {
  state.archiveChange = change;
  notifyState();
}

function directoryLocked() {
  return state.archiveChange !== null || state.pending.has("set_directory");
}

function syncWritePending() {
  return ["collect", "invite", "join_backup", "remove_peer"].some((operation) => state.pending.has(operation));
}

/** Both pages share the same pending target and lock, even across navigation. */
export function ArchiveRootControls() {
  const { data, archiveChange, pending } = useAppState();
  const [opening, setOpening] = useState(false);
  const target = archiveChange?.stage === "choosing" ? null : archiveChange;
  const busy = target?.stage === "migrating" || pending.has("set_directory");
  const locked = directoryLocked() || syncWritePending();
  const suggested = data?.archive_needs_subdir && data.archive_suggested_root;

  async function choose() {
    if (directoryLocked() || syncWritePending()) return;
    setArchiveChange({ stage: "choosing" });
    try {
      const picked = await chooseDirectoryDetailed();
      setArchiveChange(picked ? { ...picked, stage: "confirming", suggested: false } : null);
    } catch {
      setArchiveChange(null);
      pushToast(t("dirFailed"), "error");
    }
  }

  async function confirm() {
    if (!target || state.archiveChange !== target || busy || syncWritePending()) return;
    setArchiveChange({ ...target, stage: "migrating" });
    const ok = await setDirectory(target.path).catch(() => false);
    setArchiveChange(ok ? null : { ...target, stage: "failed" });
    if (ok) pushToast(t(target.suggested ? "dirMigrationDone" : "changeDirNotice"), "success");
  }

  async function open() {
    setOpening(true);
    await openArchive();
    setOpening(false);
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <code id="archive-root-code" dir="ltr" className="min-w-32 flex-1 whitespace-pre-wrap break-all rounded-[5px] bg-surface-2 px-2 py-1.5 font-mono text-[11.5px]">
          {data?.archive_root || "—"}
        </code>
        <Hint label={t("tipChangeDir")}>
          <Button size="sm" onClick={choose} disabled={locked || opening}>
            {archiveChange?.stage === "choosing" || busy ? <Spinner /> : <FolderOpen />}
            {archiveChange?.stage === "choosing" ? t("dirChoosing") : busy ? t("dirMigrationBusy") : t("changeDir")}
          </Button>
        </Hint>
        <Hint label={t("tipOpenArchive")}>
          <Button variant="ghost" size="sm" onClick={open} disabled={opening || directoryLocked() || !data?.archive_root}>
            {opening ? <Spinner /> : <FolderOpen />}
            {t("openDir")}
          </Button>
        </Hint>
      </div>
      {suggested && (
        <Alert variant="warning" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
          <AlertTriangle className="row-span-2 size-4" strokeWidth={1.75} />
          <AlertTitle>{t("dirMigrationTitle")}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{t("dirMigrationHint", { path: suggested })}</p>
            <Hint label={t("tipDirMigration")}>
              <Button size="sm" disabled={locked || opening} onClick={() => {
                if (directoryLocked() || syncWritePending()) return;
                setArchiveChange({ stage: "confirming", path: suggested, normalized: false, suggested: true });
              }}>
                <ShieldCheck />{t("dirMigrationApply")}
              </Button>
            </Hint>
          </AlertDescription>
        </Alert>
      )}
      <Dialog open={!!target} onOpenChange={(open) => { if (!open && !busy) setArchiveChange(null); }}>
        <DialogContent size="sm" showClose={!busy} closeLabel={t("exportClose")}>
          <DialogHeader>
            <DialogTitle>{t("dirConfirmTitle")}</DialogTitle>
            <DialogDescription>{t(target?.suggested ? "tipDirMigration" : "changeDirConfirm")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 text-[length:var(--text-small)]">
            <p>{t(target?.normalized ? "dirWillNormalize" : "dirConfirmText")}</p>
            <code dir="ltr" className="block whitespace-pre-wrap break-all rounded-[6px] bg-surface-2 p-2 font-mono">{target?.path}</code>
            {target?.stage === "failed" && <p role="alert" className="text-destructive">{t("dirFailed")}</p>}
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setArchiveChange(null)} disabled={busy}>{t("cancel")}</Button>
            <Button variant="default" onClick={confirm} disabled={busy || syncWritePending()}>
              {busy ? <Spinner /> : <Check />}
              {busy ? t("dirMigrationBusy") : t(target?.suggested ? "dirMigrationApply" : "changeDir")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function peerName(peer: LanPeer) {
  return peer.name && peer.name !== peer.id ? peer.name : t("peerUnnamed");
}

function peerHealth(peer: LanPeer, error: boolean) {
  if (error) return "error";
  if (!peer.connected) return "offline";
  return peer.completion >= 99.999 ? "success" : "syncing";
}

function syncHealth(lan: LanStatus | undefined, scanning: boolean) {
  if (lan?.error || lan?.state === "error") return "error";
  if (scanning || lan?.state === "scanning") return "scanning";
  if (!lan?.running) return "stopped";
  if (lan.state === "syncing") return "syncing";
  const caughtUp = lan.state === "idle" && lan.completion >= 99.999 && lan.peers.some((peer) => peer.connected);
  if (lan.state === "success" || caughtUp) return "success";
  return "idle";
}

const statuses = {
  idle: { icon: Clock3, label: "syncIdle", variant: "secondary" },
  scanning: { icon: RefreshCw, label: "collecting", variant: "info" },
  syncing: { icon: RefreshCw, label: "syncActive", variant: "brand" },
  success: { icon: Check, label: "syncComplete", variant: "success" },
  error: { icon: AlertTriangle, label: "syncError", variant: "destructive" },
  offline: { icon: Unplug, label: "peerOffline", variant: "secondary" },
  stopped: { icon: Unplug, label: "lanStopped", variant: "secondary" },
} as const;

type Health = keyof typeof statuses;

function StatusBadge({ health, progress }: { health: Health; progress?: number }) {
  const { icon: Icon, label, variant } = statuses[health];
  const active = health === "scanning" || health === "syncing";
  return (
    <Badge variant={variant} data-sync-state={health} className="h-6 gap-1.5 px-2 tabular-nums motion-safe:transition-colors motion-safe:duration-200">
      <Icon className={cn(active && "motion-safe:animate-spin motion-safe:[animation-duration:2s]")} strokeWidth={1.75} />
      {health === "syncing" && progress !== undefined ? t("peerSyncing", { n: Math.floor(progress) }) : t(label)}
    </Badge>
  );
}

function SyncTopology({ peers, error, name }: { peers: LanPeer[]; error: boolean; name: string }) {
  const motion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const [reduced, setReduced] = useState(motion.matches);
  useEffect(() => {
    const update = () => setReduced(motion.matches);
    motion.addEventListener("change", update);
    return () => motion.removeEventListener("change", update);
  }, [motion]);

  const height = peers.length * 30;
  return (
    <div className="flex items-center justify-center gap-2 rounded-[var(--radius-lg)] border border-border bg-surface px-3 py-2 text-[length:var(--text-small)]">
      <MonitorSmartphone className="size-4 shrink-0 text-brand" />
      <span className="max-w-[25%] truncate font-medium">{name || t("identityTitle")}</span>
      <svg role="img" aria-label={t("syncTopology")} viewBox={`0 0 160 ${height}`} height={height} className="w-1/3 max-w-52" preserveAspectRatio="none">
        {peers.map((peer, index) => {
          const health = peerHealth(peer, error);
          const y = 15 + index * 30;
          const active = health === "syncing";
          const color = error ? "var(--destructive)" : peer.connected ? "var(--brand)" : "var(--muted-foreground)";
          return (
            <g key={peer.id} data-connection={health}>
              <path d={`M 5 ${height / 2} C 80 ${height / 2}, 80 ${y}, 155 ${y}`}
                fill="none" stroke={color} strokeWidth="1.5" opacity={active ? 0.88 : 0.5}
                strokeDasharray={active ? "5 7" : health === "success" ? undefined : "2 4"}>
                {active && !reduced && <animate attributeName="stroke-dashoffset" from="12" to="0" dur="1.6s" repeatCount="indefinite" />}
              </path>
              <circle cx="155" cy={y} r="3" fill={color} />
            </g>
          );
        })}
        <circle cx="5" cy={height / 2} r="3" fill="var(--brand)" />
      </svg>
      <ul className="min-w-0 max-w-[45%]">
        {peers.map((peer) => {
          const { icon: Icon, label } = statuses[peerHealth(peer, error)];
          return (
            <li key={peer.id} className="flex h-[30px] items-center gap-1.5">
              <Icon className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{peerName(peer)}</span>
              <span className="shrink-0 text-muted-foreground">{t(label)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PeerHistory({ peer, error, lastScan }: { peer: LanPeer; error: boolean; lastScan?: string }) {
  const health = peerHealth(peer, error);
  const [expanded, setExpanded] = useState(false);
  const [events, setEvents] = useState<{ at: number; label: string }[]>([]);
  const previous = useRef<{ health: Health; lastScan?: string } | null>(null);
  const id = useId();

  // LAN snapshots have a local scan timestamp but no peer log. Record transitions only as observed.
  useEffect(() => {
    const last = previous.current;
    previous.current = { health, lastScan };
    const additions: typeof events = [];
    if (last?.health !== health) additions.push({ at: Date.now(), label: statuses[health].label });
    if (lastScan && lastScan !== last?.lastScan && Date.parse(lastScan) > 0) {
      additions.push({ at: Date.parse(lastScan), label: "scanFinished" });
    }
    if (additions.length) setEvents((current) => [...additions, ...current].sort((a, b) => b.at - a.at).slice(0, 3));
  }, [health, lastScan]);

  const title = t("peerHistory", { name: peerName(peer) });
  return (
    <div>
      <Hint label={title}>
        <button type="button" aria-expanded={expanded} aria-controls={id} aria-label={title}
          className="flex items-center gap-1 rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setExpanded(!expanded)}>
          <StatusBadge health={health} progress={peer.completion} />
          <ChevronDown className={cn("size-3.5 text-muted-foreground motion-safe:transition-transform", expanded && "rotate-180")} />
        </button>
      </Hint>
      <div id={id} aria-hidden={!expanded} className={cn("grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200", expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="overflow-hidden">
          <ol aria-label={title} className="ml-2 mt-2 space-y-1.5 border-l border-border pl-3 text-[length:var(--text-small)]">
            {events.map(({ at, label }, index) => (
              <li key={`${at}-${index}`} className="relative flex flex-wrap justify-between gap-x-2">
                <span className="absolute -left-[15px] top-1.5 size-[5px] rounded-full bg-brand" />
                {t(label)}
                <time dateTime={new Date(at).toISOString()} className="tabular-nums text-muted-foreground">
                  {new Date(at).toLocaleString(language(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                </time>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}

export function DevicesPage() {
  const app = useAppState();
  const data = app.data;
  const lan = data?.lan;
  const peers = useMemo(() => lan?.peers ?? [], [lan?.peers]);
  const invite = app.invite;
  const running = lan?.running === true;

  const health = syncHealth(lan, app.pending.has("collect"));
  const error = health === "error";
  const locked = directoryLocked();
  const deviceLabel = data?.device_label ?? "";
  const name = deviceLabel === data?.device_id || deviceLabel === lan?.device_id ? "" : deviceLabel;
  const [label, setLabel] = useState(name);
  const [labelDirty, setLabelDirty] = useState(false);
  const [savingLabel, setSavingLabel] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<LanPeer | null>(null);
  const [removing, setRemoving] = useState(false);
  const [diagId, setDiagId] = useState<string | null>(null);
  const diagPeer = peers.find((peer) => peer.id === diagId);

  const [generating, setGenerating] = useState(false);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);

  const [joinLink, setJoinLink] = useState(() => state.joinLink);
  const [joining, setJoining] = useState(false);
  useEffect(() => {
    if (!labelDirty) setLabel(name);
  }, [name, labelDirty]);

  const { expired, time, validNow } = useCodeExpiry(invite?.expires_at);
  const inviteExpired = !!invite && expired;
  useEffect(() => setQrZoomOpen(false), [invite?.link, expired]);

  const shortCode = invite ? inviteShortCode(invite.link) : "";
  const joinCode = joinLink.trim() ? inviteShortCode(joinLink.trim()) : "";

  async function saveLabel() {
    const trimmed = label.trim();
    if (!trimmed || savingLabel || directoryLocked()) return;
    setSavingLabel(true);
    const ok = await renameDevice(trimmed);
    setSavingLabel(false);
    if (ok) {
      setLabelDirty(false);
      pushToast(t("nameSaved"), "success");
    }
  }

  async function confirmRemovePeer() {
    if (!removeTarget || removing || directoryLocked()) return;
    setRemoving(true);
    const ok = await removePeer(removeTarget.id);
    setRemoving(false);
    if (ok) {
      setRemoveTarget(null);
      pushToast(t("removeDeviceDone"), "success");
    }
  }

  async function generateInvite() {
    if (!running || generating || directoryLocked()) return;
    setGenerating(true);
    await perform("invite");
    setGenerating(false);
  }

  async function submitJoin() {
    const link = joinLink.trim();
    if (!link) {
      pushToast(t("joinNeedLink"), "warning");
      return;
    }
    const directory = state.data?.archive_root;
    if (!directory) {
      pushToast(t("joinNeedDir"), "warning");
      return;
    }
    if (joining || directoryLocked()) return;
    setJoining(true);
    const ok = await joinBackup(link, directory);
    setJoining(false);
    if (ok) {
      setJoinLink("");
      state.joinLink = "";
      pushToast(t("joinDone"), "success");
    }
  }

  if (!data) {
    return (
      <Page>
        <PageHeader title={t("navDevices")} />
        <EmptyState icon={<MonitorSmartphone className="size-4" strokeWidth={1.75} />} title={t("noData")} />
      </Page>
    );
  }

  const deviceId = lan?.device_id || data.device_id;

  return (
    <Page>
      <PageHeader title={t("navDevices")} actions={
        <div role="status" aria-live="polite" aria-atomic="true">
          <StatusBadge health={health} progress={lan?.completion} />
        </div>
      } />

      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("identityTitle")}</CardTitle>
              <CardDescription>{t("identitySub")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="device-label-input">{t("deviceLabelField")}</Label>
            <div className="flex items-center gap-2">
              <Hint label={t("tipDeviceNameInput")} focusable={false} side="bottom">
                <Input
                  id="device-label-input"
                  maxLength={64}
                  value={label}
                  onChange={(event) => {
                    setLabel(event.target.value);
                    setLabelDirty(true);
                    state.deviceLabelInput = event.target.value;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) void saveLabel();
                  }}
                  placeholder={t("deviceLabelField")}
                />
              </Hint>
              <Hint label={t("tipSaveName")}>
                <Button
                  id="device-label-save"
                  variant="default"
                  onClick={() => void saveLabel()}
                  disabled={locked || savingLabel || !label.trim()}
                >
                  {savingLabel ? <Spinner /> : <Save strokeWidth={1.75} />}
                  {savingLabel ? t("saving") : t("saveName")}
                </Button>
              </Hint>
            </div>
            <MaskedValue key={deviceId} format="device" value={deviceId} id="device-id-chip" label={t("deviceIdField")} copyLabel={t("copyDeviceId")} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>{t("archiveField")}</CardTitle>
              <CardDescription>{t("archiveHint")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent><ArchiveRootControls /></CardContent>
        </Card>
      </div>

      <section className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-muted-foreground" strokeWidth={1.75} />
          <h2 className="text-[13px] font-semibold tracking-tight">{t("peersTitle")}</h2>
          <Badge variant="secondary">{peers.length}</Badge>
        </div>
        {peers.length === 0 ? (
          <EmptyState icon={<MonitorSmartphone className="size-4" strokeWidth={1.75} />} title={t("noPeers")} />
        ) : (
          <>
            <SyncTopology peers={peers} name={name} error={error} />
            <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))]">
              {peers.map((peer) => {
                const pct = Math.max(0, Math.min(peer.completion, 100));
                return (
                  <Card key={peer.id} className="overflow-hidden">
                    <CardHeader className="pb-2">
                      <div className="min-w-0">
                        <CardTitle className="truncate">{peerName(peer)}</CardTitle>
                        <CardDescription className="truncate font-mono text-[11px]">
                          {peer.address || "—"}
                        </CardDescription>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex items-center justify-between text-[length:var(--text-small)] text-muted-foreground">
                        <span>{t("peerSources", { n: peer.folders })}</span>
                        <span>{t("peerReceived", { bytes: formatBytes(peer.in_bytes) })}</span>
                      </div>
                      <Progress value={pct} aria-label={peerName(peer)} />
                      <PeerHistory peer={peer} error={error} lastScan={lan?.last_scan_at} />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button variant="ghost" size="xs" onClick={() => setDiagId(peer.id)}>
                          <KeyRound strokeWidth={1.75} />
                          {t("peerDiag")}
                        </Button>
                        <Hint label={t("tipRemoveDevice")}>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-destructive hover:bg-destructive-soft hover:text-destructive"
                            disabled={locked}
                            onClick={() => setRemoveTarget(peer)}
                          >
                            <Trash2 strokeWidth={1.75} />
                            {t("removeDevice")}
                          </Button>
                        </Hint>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className={cn(generating && "is-pairing")}>
          <CardHeader>
            <div>
              <CardTitle>{t("inviteTitle")}</CardTitle>
              <CardDescription>{t("inviteSub")}</CardDescription>
            </div>
            <Hint label={t("tipGenerateInvite")}>
              <Badge variant={inviteExpired ? "warning" : "info"} id="invite-countdown" className="gap-1.5">
                <Clock3 strokeWidth={1.75} />
                {!invite ? "—" : expired ? t("inviteExpired") : t("inviteValid", { time })}
              </Badge>
            </Hint>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Hint label={t("tipGenerateInvite")}>
                <Button
                  id="generate-invite-button"
                  variant="brand"
                  className="whitespace-nowrap"
                  onClick={() => void generateInvite()}
                  disabled={!running || generating || locked}
                >
                  {generating ? <Spinner /> : <RefreshCw strokeWidth={1.75} />}
                  {generating
                    ? t("generatingInvite")
                    : invite
                      ? t("regenerateInvite")
                      : zh()
                        ? "生成配对链接"
                        : "Generate pairing link"}
                </Button>
              </Hint>
            </div>

            <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface-2 p-3 sm:flex-row">
              <div className="flex shrink-0 flex-col items-center gap-1.5">
                {invite && !expired ? (
                  <>
                    <Hint label={t("tipQrZoom")}>
                      <button
                        type="button"
                        id="invite-qr-holder"
                        aria-label={t("inviteQrLabel")}
                        onClick={() => { if (validNow()) setQrZoomOpen(true); }}
                        className="group flex size-[148px] items-center justify-center rounded-[7px] border border-border bg-white p-2 outline-none transition-shadow hover:shadow-[var(--shadow-popover)] focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <QrCodeView text={invite.link} label={t("inviteQrLabel")} className="size-full" />
                      </button>
                    </Hint>
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Hint label={t("tipQrZoom")}>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-5 px-1.5"
                          onClick={() => { if (validNow()) setQrZoomOpen(true); }}
                        >
                          <ZoomIn strokeWidth={1.75} />
                          {t("qrZoomAction")}
                        </Button>
                      </Hint>
                    </div>
                  </>
                ) : (
                  <div
                    className="flex size-[148px] flex-col items-center justify-center gap-2 rounded-[7px] border border-dashed border-border bg-surface p-3 text-center text-[11px] leading-relaxed text-muted-foreground"
                    data-invite-qr-empty=""
                  >
                    <QrCode className="size-8 opacity-45" strokeWidth={1.75} />
                    <span>
                      {inviteExpired ? t("inviteExpired") : zh()
                        ? "生成配对链接后显示二维码"
                        : "Generate a pairing link to show the QR code"}
                    </span>
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <MaskedValue key={shortCode} id="invite-short-code" value={shortCode} label={t("shortCodeLabel")}
                  copyLabel={t("copyShortCode")} disabled={inviteExpired} validNow={validNow} />
                <MaskedValue key={invite?.link} id="invite-link-input" value={invite?.link ?? ""} label={t("joinLinkField")}
                  copyLabel={t("copyLink")} disabled={inviteExpired} validNow={validNow} />
                <p className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                  {t("shortCodeHint")}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className={cn(joining && "is-pairing")}>
          <CardHeader>
            <div>
              <CardTitle>{t("joinTitle")}</CardTitle>
              <CardDescription>{t("joinSub")}</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <form
              id="join-form"
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitJoin();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="join-link-input">{t("joinLinkField")}</Label>
                <Hint label={t("tipJoinLink")} focusable={false} side="bottom">
                  <Input
                    id="join-link-input"
                    type="password"
                    autoComplete="off"
                    disabled={joining}
                    value={joinLink}
                    onChange={(event) => {
                      setJoinLink(event.target.value);
                      state.joinLink = event.target.value;
                    }}
                    placeholder={t("joinLinkPlaceholder")}
                    className="font-mono text-[11.5px]"
                  />
                </Hint>
              </div>

              {joinCode ? (
                <MaskedValue key={joinCode} id="join-hint" value={joinCode} label={t("peerCode")} copyLabel={t("copyShortCode")} />
              ) : (
                <div className="flex items-start gap-1.5 text-[length:var(--text-small)] text-muted-foreground">
                  <Link2 className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{t("joinIsolationHint")}</span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <Hint label={t("tipJoinButton")}>
                  <Button id="join-button" type="submit" variant="default" disabled={joining || locked}>
                    {joining ? <Spinner /> : <Unplug strokeWidth={1.75} />}
                    {joining ? t("joining") : t("joinButton")}
                  </Button>
                </Hint>
                {joining ? (
                  <span className="text-[length:var(--text-small)] text-muted-foreground">{t("pairingStage")}</span>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog open={removeTarget !== null} onOpenChange={(open) => (!open && !removing ? setRemoveTarget(null) : undefined)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>
              {removeTarget ? t("removeDeviceConfirm", { name: peerName(removeTarget) }) : ""}
            </DialogTitle>
            <DialogDescription>{t("removeDeviceHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveTarget(null)} disabled={removing}>
              {t("cancel")}
            </Button>
            <Hint label={t("tipRemoveDevice")}>
              <Button variant="destructive" onClick={() => void confirmRemovePeer()} disabled={removing || locked}>
                {removing ? <Spinner /> : <Trash2 strokeWidth={1.75} />}
                {t("confirm")}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!diagPeer} onOpenChange={(open) => (!open ? setDiagId(null) : undefined)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("peerDiag")}</DialogTitle>
            <DialogDescription>{diagPeer && peerName(diagPeer)}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 text-[length:var(--text-small)]">
            {diagPeer ? (
              <>
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("peerDiag")}</span>
                  <StatusBadge health={peerHealth(diagPeer, error)} progress={diagPeer.completion} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("peerAddress")}</span>
                  <code className="truncate font-mono text-[11.5px]">{diagPeer.address || "-"}</code>
                </div>
                <MaskedValue key={diagPeer.id} format="device" id="peer-id" value={diagPeer.id} label={t("deviceIdField")} copyLabel={t("copyDeviceId")} />
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("kpiSyncing", { n: Math.round(diagPeer.completion) })}</span>
                  <span>{t("peerSources", { n: diagPeer.folders })}</span>
                </div>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiagId(null)}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {invite && !expired ? (
        <Dialog open={qrZoomOpen} onOpenChange={setQrZoomOpen}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>{t("qrModalTitle")}</DialogTitle>
              <DialogDescription>
                {zh() ? "用另一台设备扫码配对" : "Scan with another device to pair"}
              </DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col items-center gap-3">
              <div className="flex size-[min(72vw,360px)] items-center justify-center rounded-[8px] border border-border bg-white p-3">
                <QrCodeView text={invite.link} moduleSize={6} label={t("inviteQrLabel")} className="size-full" />
              </div>
              <MaskedValue id="zoom-code" value={shortCode} label={t("qrModalCodeLabel")} copyLabel={t("copyShortCode")} validNow={validNow} />
              <p className="text-center text-[length:var(--text-small)] text-muted-foreground">{t("shortCodeHint")}</p>
            </DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setQrZoomOpen(false)}>
                {t("confirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Page>
  );
}
