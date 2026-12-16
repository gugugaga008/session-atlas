import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock3,
  Copy,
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
  Wifi,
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
  type ChosenDirectory,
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
import { compactPath } from "@/lib/pathDisplay";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";
import { inviteShortCode } from "@/qr";
import { pushToast, state } from "@/state";
import type { LanPeer } from "@/types";

function joinTargetDirectory(): string {
  return state.joinDirectory || state.data?.archive_suggested_root || state.data?.archive_root || "";
}

function zh(): boolean {
  return language() === "zh";
}

function formatCountdown(expiresAt: string, now: number): { text: string; expired: boolean } {
  const remain = Date.parse(expiresAt) - now;
  if (remain <= 0) return { text: t("inviteExpired"), expired: true };
  const minutes = Math.floor(remain / 60000);
  const seconds = Math.floor((remain % 60000) / 1000);
  return {
    text: t("inviteValid", { time: `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` }),
    expired: false,
  };
}

function PeerStatusBadge({ peer }: { peer: LanPeer }) {
  const online = peer.connected;
  const complete = peer.completion >= 99.999;
  const variant = !online ? "secondary" : complete ? "success" : "warning";
  const label = !online
    ? t("peerOffline")
    : complete
      ? t("peerOnline")
      : t("peerSyncing", { n: Math.round(peer.completion) });
  return (
    <Badge variant={variant} className="gap-1.5">
      <span
        className={cn(
          "size-1.5 rounded-full",
          !online ? "bg-muted-foreground" : complete ? "bg-success" : "bg-warning",
        )}
      />
      {label}
    </Badge>
  );
}

export function DevicesPage() {
  const app = useAppState();
  const data = app.data;
  const lan = data?.lan;
  const peers = useMemo(() => lan?.peers ?? [], [lan?.peers]);
  const invite = app.invite;
  const running = lan?.running === true;

  const [now, setNow] = useState(() => Date.now());
  const [label, setLabel] = useState(() => data?.device_label || data?.device_id || "");
  const [labelDirty, setLabelDirty] = useState(false);
  const [savingLabel, setSavingLabel] = useState(false);

  const [pickedDir, setPickedDir] = useState<ChosenDirectory | null>(null);
  const [dirBusy, setDirBusy] = useState(false);
  const [pickingDir, setPickingDir] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [openingArchive, setOpeningArchive] = useState(false);

  const [removeTarget, setRemoveTarget] = useState<LanPeer | null>(null);
  const [removing, setRemoving] = useState(false);
  const [diagPeer, setDiagPeer] = useState<LanPeer | null>(null);

  const [generating, setGenerating] = useState(false);
  const [qrZoomOpen, setQrZoomOpen] = useState(false);

  const [joinLink, setJoinLink] = useState(() => state.joinLink);
  const [joinDirectory, setJoinDirectory] = useState(() => joinTargetDirectory());
  const [joinChosen, setJoinChosen] = useState(() => state.joinDirectoryChosen);
  const [choosingJoinDir, setChoosingJoinDir] = useState(false);
  const [joining, setJoining] = useState(false);
  const [pairingStage, setPairingStage] = useState(false);

  useEffect(() => {
    if (labelDirty) return;
    setLabel(data?.device_label || data?.device_id || "");
  }, [data?.device_label, data?.device_id, labelDirty]);

  useEffect(() => {
    if (!joinChosen) setJoinDirectory(joinTargetDirectory());
  }, [data?.archive_root, data?.archive_suggested_root, joinChosen]);

  useEffect(() => {
    if (!invite) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [invite]);

  useEffect(() => {
    if (!invite) setQrZoomOpen(false);
  }, [invite]);

  const countdown = invite ? formatCountdown(invite.expires_at, now) : null;
  const inviteExpired = countdown?.expired === true;
  const shortCode = invite ? inviteShortCode(invite.link) : "";
  const joinCode = joinLink.trim() ? inviteShortCode(joinLink.trim()) : "";

  async function saveLabel() {
    const trimmed = label.trim();
    if (!trimmed || savingLabel) return;
    setSavingLabel(true);
    const ok = await renameDevice(trimmed);
    setSavingLabel(false);
    if (ok) {
      setLabelDirty(false);
      pushToast(t("nameSaved"), "success");
    }
  }

  async function pickArchiveDirectory() {
    if (pickingDir || dirBusy) return;
    setPickingDir(true);
    const picked = await chooseDirectoryDetailed();
    setPickingDir(false);
    if (picked) setPickedDir(picked);
  }

  async function confirmArchiveDirectory() {
    if (!pickedDir || dirBusy) return;
    setDirBusy(true);
    const ok = await setDirectory(pickedDir.path);
    setDirBusy(false);
    if (ok) {
      setPickedDir(null);
      pushToast(t("changeDirNotice"), "success");
    }
  }

  async function applyMigration() {
    const suggested = data?.archive_suggested_root;
    if (!suggested || migrating) return;
    setMigrating(true);
    const ok = await setDirectory(suggested);
    setMigrating(false);
    if (ok) pushToast(t("dirMigrationDone"), "success");
  }

  async function openArchiveFolder() {
    if (openingArchive) return;
    setOpeningArchive(true);
    await openArchive();
    setOpeningArchive(false);
  }

  async function confirmRemovePeer() {
    if (!removeTarget || removing) return;
    setRemoving(true);
    const ok = await removePeer(removeTarget.id);
    setRemoving(false);
    if (ok) {
      setRemoveTarget(null);
      pushToast(t("removeDeviceDone"), "success");
    }
  }

  async function generateInvite() {
    if (!running || generating) return;
    setGenerating(true);
    await perform("invite");
    setGenerating(false);
  }

  async function copyInviteLink() {
    if (!invite) return;
    const ok = await copyText(invite.link);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  async function copyInviteCode() {
    if (!invite) return;
    const ok = await copyText(shortCode);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  async function chooseJoinDirectory() {
    if (choosingJoinDir) return;
    setChoosingJoinDir(true);
    const picked = await chooseDirectoryDetailed();
    setChoosingJoinDir(false);
    if (!picked) return;
    setJoinDirectory(picked.path);
    setJoinChosen(true);
    state.joinDirectory = picked.path;
    state.joinDirectoryChosen = true;
    if (picked.normalized) pushToast(t("dirNormalizedHint"));
  }

  async function submitJoin() {
    const link = joinLink.trim();
    if (!link) {
      pushToast(t("joinNeedLink"), "warning");
      return;
    }
    const directory = joinDirectory || joinTargetDirectory();
    if (!directory) {
      pushToast(t("joinNeedDir"), "warning");
      return;
    }
    if (joining) return;
    setJoining(true);
    setPairingStage(true);
    const ok = await joinBackup(link, directory);
    setJoining(false);
    setPairingStage(false);
    if (ok) {
      setJoinLink("");
      state.joinLink = "";
      pushToast(t("joinDone"), "success");
    }
  }

  if (!data) {
    return (
      <Page>
        <PageHeader title={t("navDevices")} description={t("identitySub")} />
        <EmptyState icon={<MonitorSmartphone className="size-4" strokeWidth={1.75} />} title={t("noData")} />
      </Page>
    );
  }

  const deviceId = lan?.device_id || data.device_id;
  const shortId = deviceId ? `${deviceId.slice(0, 8)}…${deviceId.slice(-4)}` : "—";

  return (
    <Page>
      <PageHeader
        title={t("navDevices")}
        description={t("identitySub")}
        actions={
          <>
            <Badge variant={running ? "success" : "secondary"} className="h-7 gap-1.5 px-2.5">
              <Wifi className="size-3.5" strokeWidth={1.75} />
              {running ? t("lanReady") : t("lanStopped")}
            </Badge>
            <Hint label={t("tipOpenArchive")}>
              <Button variant="outline" onClick={() => void openArchiveFolder()} disabled={openingArchive}>
                {openingArchive ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
                {t("openDir")}
              </Button>
            </Hint>
          </>
        }
      />

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{t("identityTitle")}</CardTitle>
            <CardDescription>{t("identitySub")}</CardDescription>
          </div>
          <Badge variant={running ? "success" : "secondary"}>
            {running ? `Syncthing ${t("peerOnline")}` : t("lanStopped")}
          </Badge>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-2 rounded-[var(--radius)] border border-border bg-surface-2 p-3">
            <Label htmlFor="device-label-input">{t("deviceLabelField")}</Label>
            <div className="flex items-center gap-2">
              <Hint label={t("tipDeviceNameInput")} focusable={false} side="bottom">
                <Input
                  id="device-label-input"
                  value={label}
                  onChange={(event) => {
                    setLabel(event.target.value);
                    setLabelDirty(true);
                    state.deviceLabelInput = event.target.value;
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void saveLabel();
                  }}
                  placeholder={t("deviceLabelField")}
                />
              </Hint>
              <Hint label={t("tipSaveName")}>
                <Button
                  id="device-label-save"
                  variant="default"
                  onClick={() => void saveLabel()}
                  disabled={savingLabel || !label.trim()}
                >
                  {savingLabel ? <Spinner /> : <Save strokeWidth={1.75} />}
                  {savingLabel ? t("saving") : t("saveName")}
                </Button>
              </Hint>
            </div>
            <div className="flex items-center gap-2 text-[length:var(--text-small)] text-muted-foreground">
              <span>{t("deviceIdField")}</span>
              <Hint label={deviceId || t("tipDeviceChip")}>
                <code
                  id="device-id-chip"
                  className="rounded-[5px] border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                >
                  {shortId}
                </code>
              </Hint>
            </div>
          </div>

          <div className="space-y-2 rounded-[var(--radius)] border border-border bg-surface-2 p-3">
            <Label>{t("archiveField")}</Label>
            <div className="flex items-center gap-2">
              <Hint label={data.archive_root || t("noData")} side="bottom">
                <code
                  id="archive-root-code"
                  className="min-w-0 flex-1 truncate rounded-[5px] border border-border bg-surface px-2 py-1.5 font-mono text-[11.5px] text-foreground"
                >
                  {compactPath(data.archive_root)}
                </code>
              </Hint>
              <Hint label={t("tipChangeDir")}>
                <Button variant="outline" onClick={() => void pickArchiveDirectory()} disabled={pickingDir || dirBusy}>
                  {pickingDir ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
                  {t("changeDir")}
                </Button>
              </Hint>
            </div>
            <p className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">{t("archiveHint")}</p>

            {data.archive_needs_subdir && data.archive_suggested_root ? (
              <Alert variant="warning" className="mt-2">
                <AlertTriangle strokeWidth={1.75} />
                <AlertTitle>{t("dirMigrationTitle")}</AlertTitle>
                <AlertDescription className="space-y-2">
                  <span>{t("dirMigrationHint", { path: data.archive_suggested_root })}</span>
                  <Hint label={t("tipDirMigration")}>
                    <Button
                      variant="brand"
                      size="sm"
                      onClick={() => void applyMigration()}
                      disabled={migrating}
                    >
                      {migrating ? <Spinner /> : <ShieldCheck strokeWidth={1.75} />}
                      {migrating
                        ? t("dirMigrationBusy")
                        : t("dirMigrationApply", { path: data.archive_suggested_root })}
                    </Button>
                  </Hint>
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <section className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-muted-foreground" strokeWidth={1.75} />
          <h2 className="text-[13px] font-semibold tracking-tight">{t("peersTitle")}</h2>
          <Badge variant="secondary">{peers.length}</Badge>
        </div>
        {peers.length === 0 ? (
          <EmptyState icon={<MonitorSmartphone className="size-4" strokeWidth={1.75} />} title={t("noPeers")} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {peers.map((peer) => {
              const pct = Math.max(Math.min(peer.completion, 100), peer.connected ? 2 : 0);
              return (
                <Card key={peer.id} className="overflow-hidden">
                  <CardHeader className="pb-2">
                    <div className="min-w-0">
                      <CardTitle className="truncate">{peer.name || peer.id}</CardTitle>
                      <CardDescription className="truncate font-mono text-[11px]">
                        {peer.address || peer.id}
                      </CardDescription>
                    </div>
                    <PeerStatusBadge peer={peer} />
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex items-center justify-between text-[length:var(--text-small)] text-muted-foreground">
                      <span>{t("peerSources", { n: peer.folders })}</span>
                      <span>{t("peerReceived", { bytes: formatBytes(peer.in_bytes) })}</span>
                    </div>
                    <Progress value={pct} />
                    <div className="flex items-center justify-between gap-2">
                      <Button variant="ghost" size="xs" onClick={() => setDiagPeer(peer)}>
                        <KeyRound strokeWidth={1.75} />
                        {t("peerDiag")}
                      </Button>
                      <Hint label={t("tipRemoveDevice")}>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="text-destructive hover:bg-destructive-soft hover:text-destructive"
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
                {countdown ? countdown.text : "—"}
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
                  disabled={!running || generating}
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
              <Hint label={t("tipCopyLink")}>
                <Button id="copy-invite-link" variant="outline" onClick={() => void copyInviteLink()} disabled={!invite}>
                  <Copy strokeWidth={1.75} />
                  {t("copyLink")}
                </Button>
              </Hint>
              <Hint label={t("tipCopyShortCode")}>
                <Button id="copy-invite-code" variant="outline" onClick={() => void copyInviteCode()} disabled={!invite}>
                  <Copy strokeWidth={1.75} />
                  {t("copyShortCode")}
                </Button>
              </Hint>
            </div>

            <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface-2 p-3 sm:flex-row">
              <div className="flex shrink-0 flex-col items-center gap-1.5">
                {invite ? (
                  <>
                    <Hint label={t("tipQrZoom")}>
                      <button
                        type="button"
                        id="invite-qr-holder"
                        aria-label={t("inviteQrLabel")}
                        onClick={() => setQrZoomOpen(true)}
                        onDoubleClick={() => setQrZoomOpen(true)}
                        className="group flex size-[148px] items-center justify-center rounded-[7px] border border-border bg-white p-2 outline-none transition-shadow hover:shadow-[var(--shadow-popover)] focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <QrCodeView text={invite.link} label={t("inviteQrLabel")} className="size-full" />
                      </button>
                    </Hint>
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <span>{t("qrZoomHint")}</span>
                      <Hint label={t("tipQrZoom")}>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="h-5 px-1.5"
                          onClick={() => setQrZoomOpen(true)}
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
                      {zh()
                        ? "生成配对链接后显示二维码"
                        : "Generate a pairing link to show the QR code"}
                    </span>
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {t("shortCodeLabel")}
                  </div>
                  <code id="invite-short-code" className="font-mono text-[17px] font-semibold tracking-wider text-brand-foreground">
                    {invite ? shortCode : "--- ---"}
                  </code>
                </div>
                <Hint label={invite?.link || t("inviteSub")} focusable={false} side="bottom">
                  <Input
                    id="invite-link-input"
                    readOnly
                    value={invite?.link ?? ""}
                    placeholder={t("inviteSub")}
                    className="font-mono text-[11px]"
                  />
                </Hint>
                <p className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                  {t("shortCodeHint")}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className={cn(pairingStage && "is-pairing")}>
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

              <div className="space-y-1.5">
                <Label>{t("joinDirField")}</Label>
                <div className="flex items-center gap-2">
                  <Hint label={joinDirectory || t("tipJoinDir")} side="bottom">
                    <code
                      id="join-dir-code"
                      className="min-w-0 flex-1 truncate rounded-[5px] border border-border bg-surface-2 px-2 py-1.5 font-mono text-[11.5px]"
                    >
                      {joinDirectory ? compactPath(joinDirectory) : "—"}
                    </code>
                  </Hint>
                  <Hint label={t("tipJoinDir")}>
                    <Button variant="outline" size="sm" onClick={() => void chooseJoinDirectory()} disabled={choosingJoinDir}>
                      {choosingJoinDir ? <Spinner /> : <FolderOpen strokeWidth={1.75} />}
                      {t("chooseDir")}
                    </Button>
                  </Hint>
                </div>
              </div>

              <div id="join-hint" className="flex items-start gap-1.5 text-[length:var(--text-small)] text-muted-foreground">
                {joinCode ? (
                  <>
                    <Check className="mt-0.5 size-3.5 shrink-0 text-brand-foreground" strokeWidth={1.75} />
                    <span>{t("joinCodeMatch", { code: joinCode })}</span>
                  </>
                ) : (
                  <>
                    <Link2 className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{t("archiveHint")}</span>
                  </>
                )}
              </div>
              <p id="join-isolation-hint" className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
                {t("joinIsolationHint")}
              </p>

              <div className="flex items-center gap-2">
                <Hint label={t("tipJoinButton")}>
                  <Button id="join-button" type="submit" variant="default" disabled={joining}>
                    {joining ? <Spinner /> : <Unplug strokeWidth={1.75} />}
                    {joining ? t("joining") : t("joinButton")}
                  </Button>
                </Hint>
                {pairingStage ? (
                  <span className="text-[length:var(--text-small)] text-muted-foreground">{t("pairingStage")}</span>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Dialog open={pickedDir !== null} onOpenChange={(open) => (!open && !dirBusy ? setPickedDir(null) : undefined)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("dirConfirmTitle")}</DialogTitle>
            <DialogDescription>{t("archiveHint")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {pickedDir?.normalized ? (
              <Alert variant="info">
                <AlertTitle>{t("dirWillNormalize")}</AlertTitle>
                <AlertDescription>
                  <code className="break-all font-mono text-[11.5px]">{pickedDir.path}</code>
                </AlertDescription>
              </Alert>
            ) : null}
            <div className="space-y-1">
              <div className="text-[length:var(--text-small)] text-muted-foreground">{t("dirConfirmText")}</div>
              <code className="block break-all rounded-[6px] border border-border bg-surface-2 px-2.5 py-2 font-mono text-[11.5px]">
                {pickedDir?.path}
              </code>
            </div>
            <p className="text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
              {pickedDir?.normalized ? t("dirNormalizedHint") : t("archiveHint")}
            </p>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPickedDir(null)} disabled={dirBusy}>
              {t("cancel")}
            </Button>
            <Hint label={t("tipChangeDir")}>
              <Button variant="default" onClick={() => void confirmArchiveDirectory()} disabled={dirBusy}>
                {dirBusy ? <Spinner /> : <Check strokeWidth={1.75} />}
                {t("changeDir")}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removeTarget !== null} onOpenChange={(open) => (!open && !removing ? setRemoveTarget(null) : undefined)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>
              {removeTarget ? t("removeDeviceConfirm", { name: removeTarget.name || removeTarget.id }) : ""}
            </DialogTitle>
            <DialogDescription>{t("removeDeviceHint")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveTarget(null)} disabled={removing}>
              {t("cancel")}
            </Button>
            <Hint label={t("tipRemoveDevice")}>
              <Button variant="destructive" onClick={() => void confirmRemovePeer()} disabled={removing}>
                {removing ? <Spinner /> : <Trash2 strokeWidth={1.75} />}
                {t("confirm")}
              </Button>
            </Hint>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={diagPeer !== null} onOpenChange={(open) => (!open ? setDiagPeer(null) : undefined)}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("peerDiag")}</DialogTitle>
            <DialogDescription>{diagPeer?.name || diagPeer?.id}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2 text-[length:var(--text-small)]">
            {diagPeer ? (
              <>
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("peerDiag")}</span>
                  <PeerStatusBadge peer={diagPeer} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("deviceIdField")}</span>
                  <code className="truncate font-mono text-[11.5px]">{diagPeer.address || "-"}</code>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-[6px] bg-surface-2 px-2.5 py-2">
                  <span className="text-muted-foreground">{t("kpiSyncing", { n: Math.round(diagPeer.completion) })}</span>
                  <span>{t("peerSources", { n: diagPeer.folders })}</span>
                </div>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiagPeer(null)}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {invite ? (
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
              <div className="flex flex-col items-center gap-1">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t("qrModalCodeLabel")}
                </span>
                <code className="font-mono text-[18px] font-semibold tracking-wider text-brand-foreground">
                  {shortCode}
                </code>
              </div>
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
