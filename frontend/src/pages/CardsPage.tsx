import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  Copy,
  Download,
  FileJson,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  aiCardsDelete,
  aiCardsExportRules,
  aiCardsExtract,
  aiCardsMerge,
  aiCardsUpsert,
} from "@/aiApi";
import type { CardsRuleExportResult, ExperienceCard } from "@/aiTypes";
import { chooseExportDirectory } from "@/api";
import { Page } from "@/components/page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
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
import { SelectField } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import { language, t } from "@/i18n";
import { applyCardList } from "@/lib/cardsData";
import { copyText } from "@/lib/format";
import { setView } from "@/lib/navigation";
import { openPreviewDrawerRequest } from "@/lib/previewController";
import { sessionKey } from "@/lib/sessionDisplay";
import { loadCardLibrary, pushToast, state } from "@/state";
import { useAppState } from "@/lib/store";
import { cn } from "@/lib/utils";

type CardTab = "draft" | "active" | "archived";

const CATEGORIES = [
  { id: "all", zh: "全部分类", en: "All categories" },
  { id: "style", zh: "回复风格", en: "Style" },
  { id: "coding", zh: "编码规范", en: "Coding" },
  { id: "workflow", zh: "工作流习惯", en: "Workflow" },
  { id: "pitfall", zh: "技术避坑", en: "Pitfalls" },
  { id: "other", zh: "其他", en: "Other" },
] as const;

function zh(): boolean {
  return language() === "zh";
}

function categoryLabel(id: string): string {
  const found = CATEGORIES.find((category) => category.id === id);
  return found ? (zh() ? found.zh : found.en) : id;
}

function categoryVariant(category: string): "brand" | "info" | "success" | "warning" | "secondary" {
  switch (category) {
    case "style":
      return "brand";
    case "coding":
      return "info";
    case "workflow":
      return "success";
    case "pitfall":
      return "warning";
    default:
      return "secondary";
  }
}

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CardEditorDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial?: ExperienceCard;
  onClose: () => void;
  onSaved: (cards: ExperienceCard[]) => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [category, setCategory] = useState(initial?.category ?? "coding");
  const [content, setContent] = useState(initial?.content ?? "");
  const [tags, setTags] = useState((initial?.tags ?? []).join(", "));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle && !trimmedContent) {
      setError(zh() ? "请填写标题或内容" : "Title or content is required");
      return;
    }
    setError("");
    setBusy(true);
    const next: ExperienceCard = {
      id: initial?.id ?? "",
      title: trimmedTitle,
      content: trimmedContent,
      category,
      tags: tags
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      status: initial?.status === "draft" ? "active" : initial?.status ?? "active",
      pinned: initial?.pinned ?? false,
      source_keys: initial?.source_keys ?? [],
      created_at: initial?.created_at ?? "",
      updated_at: "",
    };
    const updated = await aiCardsUpsert(next);
    setBusy(false);
    if (updated) {
      pushToast(zh() ? "经验卡片已保存" : "Card saved", "success");
      onSaved(updated);
      onClose();
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>
            {initial ? (zh() ? "编辑经验卡片" : "Edit Experience Card") : zh() ? "新建经验卡片" : "New Experience Card"}
          </DialogTitle>
          <DialogDescription>
            {zh() ? "记录下次还想沿用的偏好、规范或经验。" : "Save a preference, convention or lesson for future sessions."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="card-title">{zh() ? "标题" : "Title"}</Label>
            <Input
              id="card-title"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setError("");
              }}
              placeholder={zh() ? "例如：前端避免使用 innerHTML" : "e.g. Avoid innerHTML in frontend code"}
              aria-invalid={Boolean(error) && !title.trim() && !content.trim()}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{zh() ? "分类" : "Category"}</Label>
            <Hint label={zh() ? "选择卡片分类" : "Choose a card category"}>
              <SelectField
                value={category}
                onValueChange={setCategory}
                ariaLabel={zh() ? "卡片分类" : "Card category"}
                options={CATEGORIES.filter((item) => item.id !== "all").map((item) => ({
                  value: item.id,
                  label: zh() ? item.zh : item.en,
                }))}
              />
            </Hint>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-content">{zh() ? "内容" : "Content"}</Label>
            <Hint
              label={zh() ? "写明可复用的规则与做法" : "Describe the reusable rule and practice"}
              focusable={false}
              side="top"
            >
              <Textarea
                id="card-content"
                rows={6}
                value={content}
                onChange={(event) => {
                  setContent(event.target.value);
                  setError("");
                }}
                placeholder={zh() ? "填写可复用的偏好、工程约定或避坑规则…" : "Reusable preference, convention or pitfall…"}
                aria-invalid={Boolean(error)}
              />
            </Hint>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="card-tags">{zh() ? "标签（逗号分隔，可选）" : "Tags (comma-separated, optional)"}</Label>
            <Hint label={zh() ? "输入逗号分隔的标签关键词" : "Enter comma-separated tags"} focusable={false}>
              <Input
                id="card-tags"
                value={tags}
                onChange={(event) => setTags(event.target.value)}
                placeholder="frontend, safety, review"
              />
            </Hint>
          </div>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "取消并关闭卡片编辑" : "Cancel and close the card editor"}>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              {zh() ? "取消" : "Cancel"}
            </Button>
          </Hint>
          <Hint
            label={
              initial?.status === "draft"
                ? zh() ? "保存并采纳这张草稿卡片" : "Save and approve this draft card"
                : zh() ? "保存卡片修改" : "Save card changes"
            }
          >
            <Button variant="default" size="sm" onClick={() => void save()} disabled={busy}>
              {busy ? <RefreshCw className="animate-spin" strokeWidth={1.75} /> : <Check strokeWidth={1.75} />}
              {initial?.status === "draft" ? (zh() ? "保存并采纳" : "Save & Approve") : zh() ? "保存" : "Save"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface CardExport {
  cards: ExperienceCard[];
  scope: string;
  format: "rules" | "json";
}

function RuleExportDialog({
  target,
  onClose,
}: {
  target: CardExport;
  onClose: () => void;
}) {
  const { cards, scope } = target;
  const [format, setFormat] = useState<"claude_md" | "agents_md" | "cursor_mdc">("claude_md");
  const [preview, setPreview] = useState<CardsRuleExportResult | null>(null);
  const cardIds = useMemo(() => cards.map((card) => card.id), [cards]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPreview(null);
    void aiCardsExportRules({ format, card_ids: cardIds }).then((result) => {
      if (cancelled) return;
      setLoading(false);
      if (result?.card_count === cardIds.length && result.content) setPreview(result);
    });
    return () => {
      cancelled = true;
    };
  }, [format, cardIds]);

  async function saveToFolder() {
    setSaving(true);
    try {
      const directory = await chooseExportDirectory();
      if (!directory) return;
      const result = await aiCardsExportRules({ format, card_ids: cardIds, out_dir: directory });
      if (result && result.card_count !== cardIds.length) {
        setPreview(null);
        pushToast(zh() ? "导出数量与预览不符，请检查规则文件。" : "Card count changed. Check the exported file.", "warning");
      } else if (result?.written_path) {
        pushToast(zh() ? `已保存至 ${result.written_path}` : `Saved to ${result.written_path}`, "success");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent size="lg" showClose={!saving}>
        <DialogHeader>
          <DialogTitle>{zh() ? "导出为 Agent 规则模板" : "Export as Agent Rule Template"}</DialogTitle>
          <DialogDescription>{scope}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Hint label={zh() ? "选择导出的规则文件格式" : "Choose the exported rule file format"}>
              <SelectField
                value={format}
                disabled={saving}
                onValueChange={(value) => setFormat(value as typeof format)}
                ariaLabel={zh() ? "规则文件格式" : "Rule file format"}
                className="w-64"
                options={[
                  { value: "claude_md", label: "CLAUDE.md (Claude Code)" },
                  { value: "agents_md", label: "AGENTS.md (Codex / Universal)" },
                  { value: "cursor_mdc", label: "session-atlas.mdc (Cursor Rules)" },
                ]}
              />
            </Hint>
            <span className="text-[length:var(--text-small)] text-muted-foreground">
              {preview?.filename}
            </span>
          </div>
          <pre className="max-h-[48vh] min-h-48 overflow-auto whitespace-pre-wrap break-words rounded-[8px] border border-border bg-surface-2 p-3 font-mono text-[11.5px] leading-relaxed">
            {loading ? (zh() ? "正在生成预览…" : "Rendering preview…") : preview?.content}
          </pre>
          {!loading && !preview ? (
            <Alert variant="destructive">
              <AlertDescription>
                {zh() ? "无法预览全部指定卡片，请核对后重试。" : "Could not preview every requested card. Check the selection and try again."}
              </AlertDescription>
            </Alert>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "关闭规则导出对话框" : "Close the rule export dialog"}>
            <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              {zh() ? "关闭" : "Close"}
            </Button>
          </Hint>
          <Hint label={zh() ? "将规则模板保存到本地目录" : "Save the rule template to a local folder"}>
            <Button variant="outline" size="sm" onClick={() => void saveToFolder()} disabled={saving || !preview}>
              {saving ? <RefreshCw className="animate-spin" strokeWidth={1.75} /> : <Download strokeWidth={1.75} />}
              {saving ? (zh() ? "写入中…" : "Saving…") : zh() ? "保存到目录…" : "Save to Folder…"}
            </Button>
          </Hint>
          <Hint label={zh() ? "复制规则模板到剪贴板" : "Copy the rule template to the clipboard"}>
            <Button
              variant="default"
              size="sm"
              disabled={!preview}
              onClick={async () => {
                if (!preview) return;
                const ok = await copyText(preview.content);
                pushToast(ok ? (zh() ? "已复制规则模板" : "Rule template copied") : zh() ? "复制失败" : "Copy failed", ok ? "success" : "warning");
              }}
            >
              <Copy strokeWidth={1.75} />
              {zh() ? "一键复制" : "Copy"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmCardDelete({
  card,
  mode,
  busy,
  onCancel,
  onConfirm,
}: {
  card: ExperienceCard;
  mode: "dismiss" | "delete";
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const title = card.title || card.content.slice(0, 40);
  return (
    <Dialog open onOpenChange={(next) => (!next && !busy ? onCancel() : undefined)}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>
            {mode === "dismiss"
              ? zh() ? "忽略这张草稿？" : "Dismiss this draft?"
              : zh() ? "删除这张经验卡片？" : "Delete this experience card?"}
          </DialogTitle>
          <DialogDescription>
            {mode === "dismiss"
              ? zh() ? `“${title}” 将从待审核草稿箱移除。` : `"${title}" will be removed from the draft inbox.`
              : zh() ? `“${title}” 将被软删除；已同步的其他设备也会隐藏它。` : `"${title}" will be soft-deleted and hidden on synced devices.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Hint label={zh() ? "取消并保留当前卡片" : "Cancel and keep the card"}>
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
              {zh() ? "取消" : "Cancel"}
            </Button>
          </Hint>
          <Hint
            label={
              mode === "dismiss"
                ? zh() ? "忽略这张卡片，之后仍可恢复" : "Dismiss this card; it can still be restored"
                : zh() ? "删除这张卡片，之后仍可恢复" : "Delete this card; it can still be restored"
            }
          >
            <Button variant="destructive" size="sm" onClick={onConfirm} disabled={busy}>
              {busy ? <RefreshCw className="animate-spin" strokeWidth={1.75} /> : <Trash2 strokeWidth={1.75} />}
              {mode === "dismiss" ? (zh() ? "忽略" : "Dismiss") : zh() ? "删除" : "Delete"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CardStack() {
  const sheet = "absolute h-14 w-20 origin-bottom rounded-[var(--radius)] border border-border-strong shadow-sm";
  return (
    <div aria-hidden="true" className="relative mb-2 flex h-16 w-32 items-end justify-center">
      <span className={cn(sheet, "-rotate-6 bg-surface-3 motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/empty:-rotate-[16deg] motion-safe:group-hover/empty:-translate-x-2")} />
      <span className={cn(sheet, "rotate-6 bg-brand-soft motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/empty:rotate-[16deg] motion-safe:group-hover/empty:translate-x-2")} />
      <span className={cn(sheet, "flex flex-col justify-center gap-1 bg-card px-3")}>
        <Sparkles className="mb-0.5 size-4 text-brand" strokeWidth={1.75} />
        <span className="h-1 rounded-full bg-border-strong" />
        <span className="h-1 w-2/3 rounded-full bg-border" />
      </span>
    </div>
  );
}

export function CardsPage() {
  const data = useAppState();
  const [tab, setTab] = useState<CardTab>("draft");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState<string>("");
  const [cardBusy, setCardBusy] = useState<Set<string>>(new Set());
  const [editor, setEditor] = useState<{ initial?: ExperienceCard } | null>(null);
  const [pendingExport, setPendingExport] = useState<CardExport | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ card: ExperienceCard; mode: "dismiss" | "delete" } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    if (!state.cards.loaded && !state.cards.loading) void loadCardLibrary();
  }, []);

  const cards = data.cards.items;
  const emptyLibrary = data.cards.loaded && cards.length === 0;
  const showLibrary = data.cards.loaded && !data.cards.loading;
  const draftCount = cards.filter((card) => card.status === "draft").length;
  const activeCount = cards.filter((card) => card.status === "active").length;
  const archivedCount = cards.filter((card) => card.status === "archived").length;
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return cards.filter((card) => {
      if (card.status !== tab) return false;
      if (category !== "all" && card.category !== category) return false;
      if (needle) {
        const haystack = `${card.title} ${card.content} ${(card.tags ?? []).join(" ")}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [cards, tab, category, query]);

  const filtered = query.trim() !== "" || category !== "all";
  const exportTarget = useMemo(() => {
    if (tab !== "active") return [];
    if (!selectedIds.size) return visible;
    return visible.filter((card) => selectedIds.has(card.id));
  }, [tab, visible, selectedIds]);
  const missingSelection = selectedIds.size > exportTarget.length;
  const scopeLabel = selectedIds.size
    ? zh() ? "已选" : "Selected"
    : filtered ? (zh() ? "筛选结果" : "Filtered") : zh() ? "全部正式卡片" : "All active";
  const scope = zh()
    ? `${scopeLabel} · ${exportTarget.length} 条`
    : `${scopeLabel} · ${exportTarget.length} ${exportTarget.length === 1 ? "card" : "cards"}`;

  // An empty ID list means the entire library to the rule exporter.
  function canExport(): boolean {
    if (tab !== "active" && activeCount) {
      pushToast(zh() ? "请在正式卡片库中选择要导出的卡片" : "Open the Active Library to choose cards to export", "warning");
    } else if (missingSelection) {
      pushToast(zh() ? "部分所选卡片已隐藏或失效，请核对选择" : "Some selected cards are hidden or unavailable. Review your selection.", "warning");
    } else if (!exportTarget.length) {
      pushToast(zh() ? "没有可导出的正式卡片" : "No active cards to export", "warning");
    } else {
      return true;
    }
    return false;
  }

  async function markCardBusy(cardId: string, action: () => Promise<ExperienceCard[] | null>) {
    setCardBusy((previous) => new Set(previous).add(cardId));
    const updated = await action();
    setCardBusy((previous) => {
      const next = new Set(previous);
      next.delete(cardId);
      return next;
    });
    if (updated) applyCardList(updated);
    return updated;
  }

  function selectSessions() {
    setView("sessions");
    pushToast(zh() ? "勾选会话后点击「提取卡片」" : "Select conversations and choose Extract cards.");
  }

  async function extractRecent() {
    const recent = state.sessions.list.slice(0, 5).map(sessionKey);
    if (!recent.length) return selectSessions();
    setBulkBusy("extract");
    const created = await aiCardsExtract(recent, true);
    setBulkBusy("");
    if (created) {
      setTab("draft");
      pushToast(
        zh() ? `已提取 ${created.length} 条待审核草稿` : `Extracted ${created.length} draft card(s)`,
        "success",
      );
      await loadCardLibrary();
    }
  }

  async function copyCards(mode: "prompt" | "markdown") {
    if (!canExport()) return;
    const text =
      mode === "prompt"
        ? exportTarget
            .map((card, index) => `${index + 1}. [${categoryLabel(card.category)}] ${card.title}: ${card.content}`)
            .join("\n")
        : exportTarget
            .map((card) => `- **${card.title}** (${categoryLabel(card.category)}): ${card.content}`)
            .join("\n");
    const ok = await copyText(text);
    pushToast(
      ok
        ? mode === "prompt"
          ? zh() ? `已复制 ${exportTarget.length} 条卡片为 Prompt` : `Copied ${exportTarget.length} card(s)`
          : zh() ? "已复制为 Markdown 列表" : "Copied as Markdown"
        : zh() ? "复制失败" : "Copy failed",
      ok ? "success" : "warning",
    );
  }

  function openExport(format: CardExport["format"]) {
    if (canExport()) setPendingExport({ cards: exportTarget, scope, format });
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    const updated = await aiCardsDelete(deleteTarget.card.id);
    if (updated) {
      applyCardList(updated);
      setDeleteTarget(null);
    } else if (cards.length === 1) {
      // The last deletion can return a successful response with no ai_cards field.
      await loadCardLibrary();
      if (state.cards.loaded && !state.cards.items.length) setDeleteTarget(null);
    }
    setDeleteBusy(false);
  }

  return (
    <Page>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="text-[19px] font-semibold tracking-tight text-foreground">
            {zh() ? "偏好与经验卡片" : "Preference & Experience Cards"}
          </h1>
          <Badge variant="brand" className="h-[18px] text-[10.5px]">Beta</Badge>
        </div>
        {emptyLibrary ? (
          <div className="flex gap-1">
            <Hint label={zh() ? "手动新建卡片" : "Create a card manually"}>
              <Button size="iconSm" variant="ghost" aria-label={zh() ? "新建卡片" : "New Card"} onClick={() => setEditor({})}>
                <Plus strokeWidth={1.75} />
              </Button>
            </Hint>
            <Hint label={zh() ? "下载 JSON 备份" : "Download a JSON backup"}>
              <Button size="iconSm" variant="ghost" aria-label="JSON" onClick={() => openExport("json")}>
                <FileJson strokeWidth={1.75} />
              </Button>
            </Hint>
          </div>
        ) : showLibrary ? (
          <div className="flex flex-wrap items-center gap-2">
            <Hint label={zh() ? "从最近 5 条会话提取经验草稿" : "Extract drafts from the 5 most recent sessions"}>
              <Button
                size="sm"
                variant="default"
                className="whitespace-nowrap"
                onClick={() => void extractRecent()}
                disabled={bulkBusy === "extract"}
              >
                {bulkBusy === "extract" ? (
                  <RefreshCw className="animate-spin" strokeWidth={1.75} />
                ) : (
                  <Sparkles strokeWidth={1.75} />
                )}
                {bulkBusy === "extract" ? (zh() ? "提取中…" : "Extracting…") : zh() ? "提取卡片" : "Extract cards"}
              </Button>
            </Hint>
            <Hint label={zh() ? "手动新建一张经验卡片" : "Create a card manually"}>
              <Button size="sm" className="whitespace-nowrap" onClick={() => setEditor({})}>
                <Plus strokeWidth={1.75} />
                {zh() ? "新建卡片" : "New Card"}
              </Button>
            </Hint>
            {tab === "active" ? (
              <Badge variant={missingSelection ? "warning" : "secondary"} role="status">
                {missingSelection
                  ? zh() ? `已选 ${selectedIds.size} 条，当前可见 ${exportTarget.length} 条` : `${selectedIds.size} selected, ${exportTarget.length} visible`
                  : scope}
              </Badge>
            ) : (
              <Badge variant="secondary">{zh() ? "仅限正式卡片库" : "Active Library only"}</Badge>
            )}
            {selectedIds.size > 0 && tab === "active" ? (
              <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                {zh() ? "清空选择" : "Clear selection"}
              </Button>
            ) : null}
            <Hint label={zh() ? "导出为 CLAUDE.md / AGENTS.md / Cursor 规则" : "Export as CLAUDE.md / AGENTS.md / Cursor rules"}>
              <Button size="sm" onClick={() => openExport("rules")}>
                <Download strokeWidth={1.75} />
                {zh() ? "导出规则模板" : "Export Rule Template"}
              </Button>
            </Hint>
            <Hint label={zh() ? "复制当前卡片的 Prompt 摘要" : "Copy the current cards as a prompt"}>
              <Button size="sm" onClick={() => void copyCards("prompt")}>
                <Copy strokeWidth={1.75} />
                {zh() ? "复制为 Prompt" : "Copy Prompt"}
              </Button>
            </Hint>
            <Hint label={zh() ? "复制 Markdown 列表" : "Copy Markdown list"}>
              <Button size="sm" onClick={() => void copyCards("markdown")}>
                {zh() ? "复制 Markdown" : "Copy Markdown"}
              </Button>
            </Hint>
            <Hint label={zh() ? "下载 JSON 备份" : "Download a JSON backup"}>
              <Button size="sm" onClick={() => openExport("json")}>
                <FileJson strokeWidth={1.75} />
                JSON
              </Button>
            </Hint>
          </div>
        ) : null}
      </header>

      {showLibrary && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Tabs value={tab} onValueChange={(value) => setTab(value as CardTab)}>
              <TabsList>
                <TabsTrigger value="draft">
                  {zh() ? "待审核草稿箱" : "Draft Inbox"} ({draftCount})
                </TabsTrigger>
                <TabsTrigger value="active">
                  {zh() ? "正式卡片库" : "Active Library"} ({activeCount})
                </TabsTrigger>
                <TabsTrigger value="archived">
                  {zh() ? "已归档" : "Archived"} ({archivedCount})
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <Hint label={zh() ? "按分类筛选卡片" : "Filter cards by category"}>
              <SelectField
                value={category}
                onValueChange={setCategory}
                ariaLabel={zh() ? "按分类筛选" : "Filter by category"}
                className="w-36"
                options={CATEGORIES.map((item) => ({ value: item.id, label: zh() ? item.zh : item.en }))}
              />
            </Hint>
          </div>
          <Hint
            label={zh() ? "搜索标题、内容或标签" : "Search title, content or tags"}
            focusable={false}
            side="bottom"
          >
            <div className="relative w-[min(100%,240px)]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={zh() ? "搜索卡片…" : "Search cards…"}
                className="pl-8 pr-8"
                aria-label={zh() ? "搜索经验卡片" : "Search experience cards"}
              />
              {query ? (
                <Hint label={zh() ? "清空搜索" : "Clear search"}>
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-2 top-1/2 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={zh() ? "清空搜索" : "Clear search"}
                  >
                    <X className="size-3" strokeWidth={1.75} />
                  </button>
                </Hint>
              ) : null}
            </div>
          </Hint>
        </div>
      )}

      {data.cards.loading || (!data.cards.loaded && !data.cards.failed) ? (
        <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Card key={index}>
              <div className="space-y-3 p-[var(--card-pad)]">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </Card>
          ))}
        </div>
      ) : !data.cards.loaded ? (
        <EmptyState
          variant="error"
          title={t("cardsLoadError")}
          action={<Button size="sm" onClick={() => void loadCardLibrary()}><RefreshCw />{t("retry")}</Button>}
        />
      ) : visible.length ? (
        <div className="grid gap-3 xl:grid-cols-2 2xl:grid-cols-3">
          {visible.map((card) => {
            const busy = cardBusy.has(card.id);
            const duplicate = card.duplicate_of ? cards.find((item) => item.id === card.duplicate_of) : null;
            return (
              <Card key={card.id} className={cn("flex min-h-[190px] flex-col", card.pinned && "border-brand")}>
                <div className="flex flex-wrap items-start justify-between gap-2 p-[var(--card-pad)] pb-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {card.status === "active" ? (
                      <Hint label={zh() ? "选中后导出与复制仅包含此卡片" : "Include this card in export and copy"}>
                        <span>
                          <Checkbox
                            checked={selectedIds.has(card.id)}
                            onCheckedChange={(checked) =>
                              setSelectedIds((previous) => {
                                const next = new Set(previous);
                                if (checked === true) next.add(card.id);
                                else next.delete(card.id);
                                return next;
                              })
                            }
                            aria-label={zh() ? "选择卡片" : "Select card"}
                          />
                        </span>
                      </Hint>
                    ) : null}
                    <Badge variant={categoryVariant(card.category)}>{categoryLabel(card.category)}</Badge>
                    {card.pinned ? (
                      <Badge variant="success">
                        <Pin strokeWidth={1.75} />
                        {zh() ? "置顶" : "Pinned"}
                      </Badge>
                    ) : null}
                    <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                      {card.title || card.content.slice(0, 36)}
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {card.status === "draft" ? (
                      <>
                        <Hint label={zh() ? "采纳到正式卡片库" : "Approve to active library"}>
                          <Button
                            size="xs"
                            variant="default"
                            disabled={busy}
                            onClick={() =>
                              void markCardBusy(card.id, () =>
                                aiCardsUpsert({ ...card, status: "active", duplicate_of: "" }),
                              ).then((updated) => {
                                if (updated) pushToast(zh() ? "已采纳至正式卡片库" : "Approved to active library", "success");
                              })
                            }
                          >
                            {busy ? <RefreshCw className="animate-spin" strokeWidth={1.75} /> : <Check strokeWidth={1.75} />}
                            {zh() ? "采纳" : "Approve"}
                          </Button>
                        </Hint>
                        <Hint label={zh() ? "编辑后采纳" : "Edit and approve"}>
                          <Button size="xs" variant="ghost" onClick={() => setEditor({ initial: card })}>
                            <Pencil strokeWidth={1.75} />
                            {zh() ? "编辑" : "Edit"}
                          </Button>
                        </Hint>
                        <Hint label={zh() ? "忽略此草稿" : "Dismiss this draft"}>
                          <Button size="xs" variant="ghost" onClick={() => setDeleteTarget({ card, mode: "dismiss" })}>
                            <X strokeWidth={1.75} />
                            {zh() ? "忽略" : "Dismiss"}
                          </Button>
                        </Hint>
                      </>
                    ) : (
                      <Hint label={zh() ? "卡片操作" : "Card actions"}>
                        <span className="inline-flex items-center gap-1">
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void markCardBusy(card.id, () =>
                                aiCardsUpsert({ ...card, pinned: !card.pinned }),
                              )
                            }
                          >
                            <Pin strokeWidth={1.75} />
                            {card.pinned ? (zh() ? "取消置顶" : "Unpin") : zh() ? "置顶" : "Pin"}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => setEditor({ initial: card })}>
                            <Pencil strokeWidth={1.75} />
                            {zh() ? "编辑" : "Edit"}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void markCardBusy(card.id, () =>
                                aiCardsUpsert({
                                  ...card,
                                  status: card.status === "archived" ? "active" : "archived",
                                }),
                              )
                            }
                          >
                            <Archive strokeWidth={1.75} />
                            {card.status === "archived" ? (zh() ? "恢复" : "Restore") : zh() ? "归档" : "Archive"}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={() => setDeleteTarget({ card, mode: "delete" })}>
                            <Trash2 strokeWidth={1.75} />
                            {zh() ? "删除" : "Delete"}
                          </Button>
                        </span>
                      </Hint>
                    )}
                  </div>
                </div>

                {card.duplicate_of && card.status === "draft" ? (
                  <div className="mx-[-1px] flex flex-wrap items-center justify-between gap-2 border-y border-warning bg-warning-soft px-3 py-2 text-[length:var(--text-small)] text-warning">
                    <span>
                      {zh()
                        ? `可能与已有卡片重复：「${duplicate?.title ?? card.duplicate_of}」`
                        : `Possible duplicate of "${duplicate?.title ?? card.duplicate_of}"`}
                    </span>
                    <Hint label={zh() ? "将此卡片并入重复项并保留一条记录" : "Merge this card into the duplicate and keep one entry"}>
                      <Button
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          void markCardBusy(card.id, () => aiCardsMerge(card.duplicate_of!, card.id)).then((updated) => {
                            if (updated) pushToast(zh() ? "已合并去重" : "Merged card", "success");
                          })
                        }
                      >
                        {zh() ? "一键合并" : "Merge"}
                      </Button>
                    </Hint>
                  </div>
                ) : null}

                <div className="flex-1 whitespace-pre-wrap px-[var(--card-pad)] py-2 text-[length:var(--text-small)] leading-relaxed text-secondary-foreground">
                  {card.content}
                </div>
                {(card.tags?.length ?? 0) > 0 || (card.source_keys?.length ?? 0) > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-[var(--card-pad)] py-2">
                    {(card.tags ?? []).map((tag) => (
                      <Badge key={tag} variant="secondary">
                        #{tag}
                      </Badge>
                    ))}
                    {(card.source_keys ?? []).slice(0, 3).map((key, index) => (
                      <Hint key={`${key.relative_path}-${index}`} label={key.relative_path} side="top">
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() =>
                            openPreviewDrawerRequest({
                              key,
                              keys: [key],
                              total: 1,
                            })
                          }
                        >
                          {zh() ? "来源" : "Source"}: {key.relative_path.split("/").pop()}
                        </Button>
                      </Hint>
                    ))}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      ) : (
        filtered ? (
          <EmptyState
            variant="filtered"
            title={zh() ? "当前筛选无匹配卡片" : "No cards match the current filter"}
            hint={zh() ? "请清空搜索关键词，或恢复全部分类。" : "Clear the search text or restore all categories."}
            action={
              <Button
                size="sm"
                variant="outline"
                className="whitespace-nowrap"
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                }}
              >
                {t("clearCardFilters")}
              </Button>
            }
          />
        ) : tab === "draft" ? (
          <EmptyState
            title={zh() ? "待审核草稿箱为空" : "Draft inbox is empty"}
            hint={emptyLibrary ? t("cardsFirstHint") : zh() ? "从会话中提取新草稿，审核后即可加入正式卡片库。" : "Extract drafts from sessions and approve them to add them to your library."}
            illustration={<CardStack />}
            action={
              <div className="mt-2 flex flex-col items-center gap-1.5">
                {emptyLibrary && (
                  <Button variant="default" className="whitespace-nowrap" onClick={selectSessions}>
                    <Sparkles />{zh() ? "提取卡片" : "Extract cards"}
                  </Button>
                )}
                <Button size="sm" variant="link" onClick={() => setView("sessions")}>
                  {zh() ? "会话索引浏览" : "Session Browser"}
                </Button>
              </div>
            }
          />
        ) : tab === "active" ? (
          <EmptyState
            title={zh() ? "正式卡片库为空" : "Active library is empty"}
            hint={
              zh()
                ? "在待审核草稿箱中点击采纳，或编辑后保存并采纳；也可以手动新建卡片。"
                : "Click Approve in the draft inbox or edit and save a draft; you can also create a card manually."
            }
            icon={<Check className="size-4" strokeWidth={1.75} />}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="whitespace-nowrap"
                  onClick={() => setTab("draft")}
                >
                  {zh() ? "查看草稿箱" : "Open Draft Inbox"}
                </Button>
                <Button
                  size="sm"
                  className="whitespace-nowrap"
                  onClick={() => setEditor({})}
                >
                  {zh() ? "新建卡片" : "New Card"}
                </Button>
              </div>
            }
          />
        ) : (
          <EmptyState
            title={zh() ? "暂无已归档卡片" : "No archived cards"}
            hint={zh() ? "归档后的卡片会保留在这里，随时可以恢复。" : "Archived cards remain here and can be restored at any time."}
            icon={<Archive className="size-4" strokeWidth={1.75} />}
            action={
              <Button
                size="sm"
                variant="outline"
                className="whitespace-nowrap"
                onClick={() => setTab("active")}
              >
                {zh() ? "查看正式卡片库" : "Open Active Library"}
              </Button>
            }
          />
        )
      )}

      {editor ? (
        <CardEditorDialog initial={editor.initial} onClose={() => setEditor(null)} onSaved={applyCardList} />
      ) : null}
      {pendingExport?.format === "rules" ? (
        <RuleExportDialog target={pendingExport} onClose={() => setPendingExport(null)} />
      ) : null}
      {pendingExport?.format === "json" ? (
        <Dialog open onOpenChange={(next) => !next && setPendingExport(null)}>
          <DialogContent size="sm">
            <DialogHeader>
              <DialogTitle>{zh() ? "导出卡片为 JSON" : "Export cards as JSON"}</DialogTitle>
              <DialogDescription>{pendingExport.scope}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <ul className="max-h-48 list-inside list-disc overflow-auto text-[length:var(--text-small)]">
                {pendingExport.cards.map((card) => (
                  <li className="truncate" key={card.id}>{card.title || card.content.slice(0, 36)}</li>
                ))}
              </ul>
            </DialogBody>
            <DialogFooter>
              <Button size="sm" variant="ghost" onClick={() => setPendingExport(null)}>
                {zh() ? "取消" : "Cancel"}
              </Button>
              <Button size="sm" variant="default" onClick={() => {
                downloadJson(`experience-cards-${Date.now()}.json`, pendingExport.cards);
                setPendingExport(null);
              }}>
                <Download strokeWidth={1.75} />
                {zh() ? "下载 JSON" : "Download JSON"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {deleteTarget ? (
        <ConfirmCardDelete
          card={deleteTarget.card}
          mode={deleteTarget.mode}
          busy={deleteBusy}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}
    </Page>
  );
}
