import { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Download,
  FileText,
  Pencil,
  RotateCw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { SelectField } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import {
  aiChat,
  aiEstimateContext,
  aiGenerateHandoff,
  aiGenerateTitle,
  aiGetSummary,
  aiSummarize,
} from "@/aiApi";
import type {
  AIChatMessage,
  AIEstimateResult,
  AIHandoffResult,
  AISummaryResult,
  SessionContextLabel,
} from "@/aiTypes";
import { language, t } from "@/i18n";
import { copyText, numberFormat } from "@/lib/format";
import { renderMarkdown } from "@/markdown";
import { keyOf, keyString, pushToast } from "@/state";
import type { SessionKey, SessionSummary } from "@/types";
import { cn } from "@/lib/utils";

function zh(): boolean {
  return language() === "zh";
}

export function downloadMarkdown(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function MarkdownBlock({ content }: { content: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    hostRef.current?.replaceChildren(renderMarkdown(content));
  }, [content]);
  return <div ref={hostRef} className="ai-markdown min-h-0" />;
}

function EstimateStrip({
  keys,
  scenario,
  compact,
  onCompactChange,
  revision,
}: {
  keys: SessionKey[];
  scenario: "summary" | "handoff" | "chat";
  compact: boolean;
  onCompactChange: (compact: boolean) => void;
  revision: number;
}) {
  const [estimate, setEstimate] = useState<AIEstimateResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const sequence = useRef(0);
  const keysId = useMemo(() => keys.map(keyString).join("|"), [keys]);
  const keysRef = useRef(keys);
  keysRef.current = keys;

  useEffect(() => {
    const seq = ++sequence.current;
    const activeKeys = keysRef.current;
    if (!activeKeys.length) {
      setEstimate(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void aiEstimateContext(activeKeys, compact, scenario).then((next) => {
      if (seq !== sequence.current) return;
      setLoading(false);
      setEstimate(next);
    });
  }, [keysId, compact, scenario, revision]);

  const hitTotal = (estimate?.redacted_hits ?? []).reduce((sum, hit) => sum + hit.count, 0);

  return (
    <div className="rounded-[var(--radius)] border border-border bg-surface-2 text-[11.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2">
        <div className="flex min-w-0 items-center gap-2 text-muted-foreground">
          {loading ? <Spinner /> : <Sparkles className="size-3.5 shrink-0 text-brand" strokeWidth={1.75} />}
          {loading ? (
            <span>{zh() ? "正在预估上下文与脱敏…" : "Estimating tokens & redaction…"}</span>
          ) : !keys.length ? (
            <span>{zh() ? "未选择会话" : "No sessions selected"}</span>
          ) : estimate ? (
            <>
              <span className="truncate">
                {zh()
                  ? `${estimate.session_count} 条会话 · ${estimate.turn_count} 条上下文消息（含工具结果） · 约 ${numberFormat.format(estimate.estimated_tokens)} tokens`
                  : `${estimate.session_count} sessions · ${estimate.turn_count} context messages (incl. tool results) · ~${numberFormat.format(estimate.estimated_tokens)} tokens`}
              </span>
              <Badge variant={hitTotal > 0 ? "success" : "secondary"}>
                {hitTotal > 0
                  ? zh()
                    ? `已脱敏 ${hitTotal} 处`
                    : `Redacted ${hitTotal}`
                  : zh()
                    ? "未发现敏感凭据"
                    : "No secrets detected"}
              </Badge>
            </>
          ) : (
            <span>{zh() ? "无法预估上下文" : "Estimation unavailable"}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Hint label={zh() ? "精简省流模式，减少发送给 AI 的上下文" : "Compact mode sends less context to AI"}>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
              <Checkbox checked={compact} onCheckedChange={(checked) => onCompactChange(checked === true)} />
              <span>{zh() ? "精简模式" : "Compact"}</span>
            </label>
          </Hint>
          <Hint label={zh() ? "查看经过脱敏处理的上下文预览" : "Preview the redacted context that will be sent"}>
            <Button
              size="xs"
              variant="ghost"
              disabled={!estimate}
              onClick={() => setPreviewOpen((open) => !open)}
              aria-expanded={previewOpen}
            >
              <FileText strokeWidth={1.75} />
              <span>{zh() ? "脱敏预览" : "Redacted preview"}</span>
            </Button>
          </Hint>
        </div>
      </div>
      {previewOpen && estimate ? (
        <pre className="max-h-40 overflow-auto border-t border-border bg-surface px-2.5 py-2 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
          {estimate.preview_text}
        </pre>
      ) : null}
    </div>
  );
}

function Segmented({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-[var(--radius)] border border-border bg-surface-2 p-0.5">
      {options.map((option) => (
        <Hint key={option.id} label={option.label}>
          <button
            type="button"
            disabled={disabled}
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={cn(
              "h-[22px] rounded-[4px] px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
              value === option.id
                ? "bg-surface text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        </Hint>
      ))}
    </div>
  );
}

export function SummaryDialog({
  open,
  onOpenChange,
  keys,
  titleHint,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  keys: SessionKey[];
  titleHint: string;
  onSaved?: () => void;
}) {
  const isBatch = keys.length > 1;
  const [compact, setCompact] = useState(true);
  const [template, setTemplate] = useState(isBatch ? "daily" : "structured");
  const [content, setContent] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [revision, setRevision] = useState(0);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const keysId = useMemo(() => keys.map(keyString).join("|"), [keys]);

  useEffect(() => {
    if (!open) return;
    setCompact(true);
    setTemplate(keys.length > 1 ? "daily" : "structured");
    setContent("");
    setEditing(false);
    setEditError("");
    setConfirmDiscard(false);
    setSaving(false);
    setBusy(false);
    setRevision((value) => value + 1);
    const activeKeys = keysRef.current;
    if (activeKeys.length === 1) {
      let active = true;
      void aiGetSummary(activeKeys[0]).then((saved: AISummaryResult | null) => {
        // Generation can finish before this initial read.
        if (active && saved?.content) setContent((current) => current || saved.content);
      });
      return () => {
        active = false;
      };
    }
  }, [open, keysId]);

  const templates = isBatch
    ? [
        { id: "daily", label: zh() ? "日报 / 周报复盘" : "Daily / Weekly" },
        { id: "topic", label: zh() ? "跨天专题脉络" : "Topic Arc" },
        { id: "compare", label: zh() ? "多方案对比" : "Comparison" },
      ]
    : [
        { id: "structured", label: zh() ? "结构化总结" : "Structured" },
        { id: "quick3", label: zh() ? "三句话速览" : "3-Sentence" },
        { id: "debug", label: zh() ? "排错复盘" : "Debug" },
      ];

  async function generate(): Promise<void> {
    if (!keys.length || busy || editing) return;
    setBusy(true);
    const result = await aiSummarize(keys, { template, compact });
    setBusy(false);
    if (!result) return;
    setContent(result.content);
    setEditing(false);
    if (!isBatch && result.saved) {
      pushToast(zh() ? "总结已保存到此会话" : "Summary saved to this session", "success");
      onSaved?.();
    }
  }

  async function saveEdits(): Promise<void> {
    if (saving || !draft.trim()) return;
    setEditError("");
    if (isBatch) {
      try {
        downloadMarkdown(`batch-summary-${Date.now()}.md`, draft);
      } catch {
        setEditError(zh() ? "无法导出修改稿，请重试。" : "Could not export the draft. Try again.");
        return;
      }
      setContent(draft);
      pushToast(zh() ? "已开始下载批量总结修改稿" : "Batch summary draft download started");
    } else {
      setSaving(true);
      const result = await aiSummarize(keys, { template, manualOverride: draft }).catch(() => null);
      setSaving(false);
      if (!result?.saved) {
        setEditError(zh() ? "未能保存到此会话，请重试。" : "Could not save to this session. Try again.");
        return;
      }
      setContent(result.content);
      pushToast(zh() ? "已保存修改后的总结" : "Edited summary saved", "success");
      onSaved?.();
    }
    setEditing(false);
  }

  function requestClose() {
    if (busy || saving) return;
    if (editing && draft !== content) setConfirmDiscard(true);
    else onOpenChange(false);
  }

  async function copyContent(): Promise<void> {
    if (!content) return;
    const ok = await copyText(content);
    pushToast(ok ? t("copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && requestClose()}>
      <DialogContent size="xl" closeLabel={t("cancel")} showClose={!busy && !saving}>
        <DialogHeader>
          <DialogTitle>
            {isBatch
              ? zh()
                ? `批量 AI 总结（${keys.length} 条会话）`
                : `Batch AI Summary (${keys.length} sessions)`
              : zh()
                ? "单条对话 AI 总结"
                : "AI Session Summary"}
          </DialogTitle>
          <DialogDescription>{titleHint}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <EstimateStrip keys={keys} scenario="summary" compact={compact} onCompactChange={setCompact} revision={revision} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented options={templates} value={template} onChange={setTemplate} disabled={busy || editing} />
            <Hint label={zh() ? "按当前模板生成总结" : "Generate a summary with this template"}>
              <Button variant="brand" size="sm" disabled={busy || editing || !keys.length} onClick={() => void generate()}>
                {busy ? <Spinner /> : <Sparkles strokeWidth={1.75} />}
                <span>{busy ? (zh() ? "生成中…" : "Generating…") : zh() ? "生成总结" : "Generate"}</span>
              </Button>
            </Hint>
          </div>
          {editing ? (
            <div className="space-y-2">
              <Textarea
                autoFocus
                value={draft}
                disabled={saving}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setEditError("");
                }}
                className="min-h-[280px] font-mono text-[12px]"
                aria-label={zh() ? "编辑总结" : "Edit summary"}
                aria-invalid={!draft.trim()}
              />
              {editError || !draft.trim() ? (
                <Alert variant="destructive">
                  <AlertDescription>{editError || (zh() ? "请填写总结内容。" : "Enter a summary.")}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : content ? (
            <div className="min-h-[260px] rounded-[var(--radius)] border border-border bg-surface px-3 py-2.5">
              <MarkdownBlock content={content} />
            </div>
          ) : (
            <div className="flex min-h-[220px] items-center justify-center rounded-[var(--radius)] border border-dashed border-border text-[12px] text-muted-foreground">
              {zh()
                ? "选择视角模板并点击「生成总结」即可输出结构化复盘。"
                : "Pick a perspective template and click Generate."}
            </div>
          )}
        </DialogBody>
        {editing ? (
          <DialogFooter>
            {isBatch ? (
              <span className="mr-auto text-[length:var(--text-small)] text-muted-foreground">
                {zh() ? "批量总结导出为一份文件，保留各会话原有总结。" : "Export one file and keep each session’s own summary."}
              </span>
            ) : null}
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setEditing(false)}>
              {zh() ? "放弃修改" : "Discard edits"}
            </Button>
            <Button size="sm" variant="default" disabled={saving || !draft.trim()} onClick={() => void saveEdits()}>
              {saving ? <Spinner /> : isBatch ? <Download strokeWidth={1.75} /> : null}
              {isBatch ? (zh() ? "导出修改稿 .md" : "Export draft .md") : zh() ? "保存到此会话" : "Save to this session"}
            </Button>
          </DialogFooter>
        ) : (
          <DialogFooter>
            <Button
              size="sm"
              variant="outline"
              disabled={!content || busy}
              onClick={() => {
                setDraft(content);
                setEditError("");
                setEditing(true);
              }}
            >
              <Pencil strokeWidth={1.75} />
              <span>{zh() ? "编辑" : "Edit"}</span>
            </Button>
            <Hint label={zh() ? "复制 Markdown" : "Copy Markdown"}>
              <Button size="sm" variant="outline" disabled={!content} onClick={() => void copyContent()}>
                <Copy strokeWidth={1.75} />
                <span>{zh() ? "复制" : "Copy"}</span>
              </Button>
            </Hint>
            <Button
              size="sm"
              variant="outline"
              disabled={!content}
              onClick={() => downloadMarkdown(`summary-${Date.now()}.md`, content)}
            >
              <Download strokeWidth={1.75} />
              <span>{zh() ? "导出 .md" : "Export .md"}</span>
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={requestClose}>
              {zh() ? "关闭" : "Close"}
            </Button>
          </DialogFooter>
        )}
        <Dialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
          <DialogContent size="sm" showClose={false}>
            <DialogHeader>
              <DialogTitle>{zh() ? "放弃修改并关闭？" : "Discard edits and close?"}</DialogTitle>
              <DialogDescription>
                {zh() ? "关闭后将丢失当前修改。" : "Closing will lose your changes."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button size="sm" onClick={() => setConfirmDiscard(false)}>{zh() ? "继续编辑" : "Keep editing"}</Button>
              <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
                {zh() ? "放弃并关闭" : "Discard and close"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

export function HandoffDialog({
  open,
  onOpenChange,
  keys,
  titleHint,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  keys: SessionKey[];
  titleHint: string;
}) {
  const [compact, setCompact] = useState(true);
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const keysId = useMemo(() => keys.map(keyString).join("|"), [keys]);

  useEffect(() => {
    if (!open) return;
    setCompact(true);
    setContent("");
    setBusy(false);
    setRevision((value) => value + 1);
  }, [open, keysId]);

  async function generate(): Promise<void> {
    if (busy || !keys.length) return;
    setBusy(true);
    const result: AIHandoffResult | null = await aiGenerateHandoff(keys, { compact });
    setBusy(false);
    if (result?.content) setContent(result.content);
  }

  async function copyPrompt(): Promise<void> {
    if (!content.trim()) return;
    const ok = await copyText(content);
    pushToast(ok ? (zh() ? "接力上下文已复制" : "Handoff copied") : t("copyFailed"), ok ? "success" : "warning");
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent size="xl" closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>
            {zh() ? "跨设备「接力上下文」Prompt 生成" : "Cross-Device Context Handoff Prompt"}
          </DialogTitle>
          <DialogDescription>{titleHint}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <EstimateStrip keys={keys} scenario="handoff" compact={compact} onCompactChange={setCompact} revision={revision} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="max-w-2xl text-[11.5px] leading-relaxed text-muted-foreground">
              {zh()
                ? "仅陈述客观事实：历史背景 · 已执行改动 · 已确认现象 · 截至结束时的当前状态（不含建议与措施）"
                : "Objective facts only: Background · Changes Made · Confirmed Findings · Current State (no suggestions)"}
            </p>
            <Hint label={zh() ? "生成可粘贴到新会话的接力上下文" : "Generate a handoff prompt for a new session"}>
              <Button variant="brand" size="sm" disabled={busy || !keys.length} onClick={() => void generate()}>
                {busy ? <Spinner /> : <Sparkles strokeWidth={1.75} />}
                <span>{busy ? (zh() ? "生成中…" : "Generating…") : zh() ? "生成接力上下文" : "Generate Handoff"}</span>
              </Button>
            </Hint>
          </div>
          <Hint label={zh() ? "可编辑的接力上下文" : "Editable handoff context"} focusable={false}>
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={16}
              placeholder={
                zh()
                  ? "点击「生成接力上下文」整理历史对话中的客观事实与当前状态，可直接编辑微调后粘贴给新 Agent…"
                  : "Click Generate to summarize objective facts and current state from prior sessions…"
              }
              className="min-h-[360px] font-mono text-[12px]"
              aria-label={zh() ? "接力上下文" : "Handoff context"}
            />
          </Hint>
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "一键复制 Prompt" : "Copy this prompt"}>
            <Button variant="brand" size="sm" disabled={!content.trim()} onClick={() => void copyPrompt()}>
              <Copy strokeWidth={1.75} />
              <span>{zh() ? "一键复制 Prompt" : "Copy Prompt"}</span>
            </Button>
          </Hint>
          <Hint label={zh() ? "关闭接力上下文对话框" : "Close the handoff dialog"}>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              {zh() ? "关闭" : "Close"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const CITATION_RE =
  /\[(?:会话|Session)\s+([A-Z]|S\d+)\s*[·•,，-]\s*(?:(?:第\s*)?(\d+)\s*轮|(?:消息|Message)\s*#?\s*(\d+))\]/gi;

function ChatReply({
  reply,
  labels,
  onJump,
}: {
  reply: string;
  labels: SessionContextLabel[];
  onJump: (key: SessionKey, turnIndex: number) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const jumpRef = useRef(onJump);
  jumpRef.current = onJump;
  const labelsRef = useRef(labels);
  labelsRef.current = labels;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const markdown = renderMarkdown(reply);
    const labelMap = new Map<string, SessionContextLabel>();
    for (const label of labelsRef.current) labelMap.set(label.label.toUpperCase(), label);
    const walker = document.createTreeWalker(markdown, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
    for (const node of textNodes) {
      const raw = node.nodeValue ?? "";
      CITATION_RE.lastIndex = 0;
      if (!CITATION_RE.test(raw)) continue;
      CITATION_RE.lastIndex = 0;
      const fragment = document.createDocumentFragment();
      let last = 0;
      let match: RegExpExecArray | null;
      while ((match = CITATION_RE.exec(raw)) !== null) {
        if (match.index > last) fragment.append(document.createTextNode(raw.slice(last, match.index)));
        const matched = labelMap.get(match[1].toUpperCase());
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "ai-cite-pill";
        const messageNumber = Math.max(1, Number(match[2] ?? match[3]) || 1);
        pill.textContent = zh()
          ? `[会话 ${match[1]} · 消息 #${messageNumber}]`
          : `[Session ${match[1]} · Message #${messageNumber}]`;
        if (matched) {
          pill.addEventListener("click", () => jumpRef.current(matched.key, messageNumber - 1));
        } else {
          pill.disabled = true;
        }
        fragment.append(pill);
        last = match.index + match[0].length;
      }
      if (last < raw.length) fragment.append(document.createTextNode(raw.slice(last)));
      node.replaceWith(fragment);
    }
    host.replaceChildren(markdown);
  }, [reply]);

  return <div ref={hostRef} className="ai-chat-reply" />;
}

export function ChatDialog({
  open,
  onOpenChange,
  initialSessions,
  allCandidates,
  onJumpToSessionTurn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSessions: SessionSummary[];
  allCandidates: SessionSummary[];
  onJumpToSessionTurn: (key: SessionKey, turnIndex: number) => void;
}) {
  const [mounted, setMounted] = useState<SessionSummary[]>([]);
  const [compact, setCompact] = useState(true);
  const [messages, setMessages] = useState<AIChatMessage[]>([]);
  const [failedText, setFailedText] = useState("");
  const [labels, setLabels] = useState<SessionContextLabel[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const threadRef = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const initialRef = useRef(initialSessions);
  initialRef.current = initialSessions;
  const initialId = useMemo(() => initialSessions.map(keyString).join("|"), [initialSessions]);

  useEffect(() => {
    if (!open) return;
    setMounted([...initialRef.current]);
    request.current++;
    setFailedText("");
    setCompact(true);
    setMessages([]);
    setLabels([]);
    setDraft("");
    setBusy(false);
    setRevision((value) => value + 1);
  }, [open, initialId]);

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [messages, busy, failedText]);

  const mountedKeys = useMemo(() => mounted.map(keyOf), [mounted]);
  const existing = useMemo(() => new Set(mounted.map(keyString)), [mounted]);
  const addOptions = useMemo(
    () =>
      allCandidates
        .filter((candidate) => !existing.has(keyString(candidate)))
        .slice(0, 60)
        .map((candidate) => ({
          value: keyString(candidate),
          label: (candidate.ai_title || candidate.title || candidate.relative_path).slice(0, 42),
        })),
    [allCandidates, existing],
  );

  const quickPrompts = zh()
    ? ["列出所有未完成 TODO", "提取所有命令行与配置", "汇总我们最终定下的方案", "梳理所有报错与根因"]
    : ["List all pending TODOs", "Extract all CLI commands & configs", "Summarize final decisions", "List all errors & root causes"];

  const chatMarkdown = useMemo(
    () => messages.map((message) => `## ${message.role === "user" ? "User" : "AI"}\n\n${message.content}`).join("\n\n"),
    [messages],
  );

  async function send(textOverride?: string): Promise<void> {
    const text = (textOverride ?? draft).trim();
    if (!text || busy) return;
    if (!mounted.length) {
      pushToast(zh() ? "请先挂载至少一条会话" : "Mount at least one session first", "warning");
      return;
    }
    const seq = ++request.current;
    const fromInput = textOverride === undefined || (textOverride === failedText && draft === failedText);
    if (fromInput) setDraft("");
    setFailedText("");
    const nextMessages: AIChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setBusy(true);
    const result = await aiChat(mountedKeys, nextMessages, compact).catch(() => null);
    if (seq !== request.current) return;
    setBusy(false);
    if (!result?.reply.trim()) {
      setMessages(messages);
      setFailedText(textOverride ?? draft);
      if (fromInput) setDraft((current) => current || draft);
      return;
    }
    if (result.labels?.length) setLabels(result.labels);
    setMessages([...nextMessages, { role: "assistant", content: result.reply }]);
  }

  async function copyAll(): Promise<void> {
    if (!chatMarkdown) return;
    const ok = await copyText(chatMarkdown);
    pushToast(
      ok ? (zh() ? "已复制全部问答" : "Copied Q&A") : t("copyFailed"),
      ok ? "success" : "warning",
    );
  }

  function addCandidate(value: string): void {
    if (!value) return;
    const found = allCandidates.find((candidate) => keyString(candidate) === value);
    if (!found) return;
    setMounted((current) => [...current, found]);
    setRevision((current) => current + 1);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent size="xl" closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{zh() ? "多会话临时 AI 问答工作台" : "Temporary Multi-Session AI Chat"}</DialogTitle>
          <DialogDescription>
            {zh()
              ? "临时工作台不做持久化，关闭即销毁；可随时复制或导出本次问答"
              : "Ephemeral workspace (no history persisted); copy or export anytime"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-col gap-3 overflow-hidden">
          <div className="flex flex-wrap items-start gap-1.5 rounded-[var(--radius)] border border-border bg-surface-2 p-2">
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {mounted.length ? (
                mounted.map((session, index) => {
                  const tag = index < 26 ? String.fromCharCode(65 + index) : `S${index + 1}`;
                  return (
                    <Badge key={`${keyString(session)}-${index}`} variant="brand" className="max-w-[260px] gap-1 pr-1">
                      <span className="truncate">
                        {zh() ? "会话" : "S"} {tag}: {session.ai_title || session.title || session.relative_path}
                      </span>
                      <Hint label={zh() ? "移除该会话上下文" : "Remove session context"}>
                        <button
                          type="button"
                          className="inline-flex size-4 items-center justify-center rounded-[3px] outline-none hover:bg-brand/20 focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={zh() ? "移除该会话上下文" : "Remove session context"}
                          onClick={() => {
                            setMounted((current) => current.filter((_, itemIndex) => itemIndex !== index));
                            setRevision((current) => current + 1);
                          }}
                        >
                          <X className="size-3" strokeWidth={1.75} />
                        </button>
                      </Hint>
                    </Badge>
                  );
                })
              ) : (
                <span className="px-1 py-1 text-[11px] text-muted-foreground">
                  {zh() ? "尚未挂载会话" : "No sessions mounted"}
                </span>
              )}
            </div>
            <Hint label={zh() ? "向当前问答上下文追加会话" : "Add another session to this chat context"}>
              <div className="w-[210px] shrink-0">
                <SelectField
                  value=""
                  onValueChange={addCandidate}
                  placeholder={zh() ? "+ 追加会话上下文…" : "+ Add session…"}
                  options={addOptions}
                  ariaLabel={zh() ? "追加会话上下文" : "Add session context"}
                  className="h-[26px] text-[11px]"
                />
              </div>
            </Hint>
          </div>

          <EstimateStrip
            keys={mountedKeys}
            scenario="chat"
            compact={compact}
            onCompactChange={setCompact}
            revision={revision}
          />

          <div
            ref={threadRef}
            className="min-h-[220px] flex-1 space-y-2.5 overflow-y-auto rounded-[var(--radius)] border border-border bg-surface p-3"
          >
            {!messages.length && !failedText ? (
              <div className="flex h-full min-h-[190px] items-center justify-center text-center text-[12px] text-muted-foreground">
                {zh()
                  ? "直接提问或点击下方快捷追问；AI 回答将附带可点击的 [会话 A · 消息 #N] 来源锚点。"
                  : "Ask a question or click a quick prompt below; replies include clickable [Session A · Message #N] anchors."}
              </div>
            ) : (
              messages.map((message, index) => (
                <div
                  key={`${message.role}-${index}`}
                  className={cn(
                    "rounded-[var(--radius)] border px-2.5 py-2 text-[12px]",
                    message.role === "user"
                      ? "ml-10 border-brand/30 bg-brand-soft/55"
                      : "mr-4 border-border bg-surface-2",
                  )}
                >
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {message.role === "user" ? "User" : "AI"}
                  </div>
                  {message.role === "assistant" ? (
                    <ChatReply
                      reply={message.content}
                      labels={labels}
                      onJump={(key, turnIndex) => {
                        onOpenChange(false);
                        onJumpToSessionTurn(key, turnIndex);
                      }}
                    />
                  ) : (
                    <div className="whitespace-pre-wrap leading-relaxed">{message.content}</div>
                  )}
                </div>
              ))
            )}
            {failedText ? (
              <Alert variant="destructive" className="items-center">
                <AlertDescription>
                  <div className="font-medium">{zh() ? "发送失败" : "Message failed"}</div>
                  <div className="whitespace-pre-wrap break-words">{failedText}</div>
                </AlertDescription>
                <Button size="sm" disabled={!mounted.length} onClick={() => void send(failedText)}>
                  <RotateCw strokeWidth={1.75} />
                  {t("retry")}
                </Button>
              </Alert>
            ) : null}
            {busy ? (
              <div className="flex items-center gap-2 px-1 py-2 text-[11.5px] text-muted-foreground">
                <Spinner label={zh() ? "思考中…" : "Thinking…"} />
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap gap-1">
            {quickPrompts.map((prompt) => (
              <Button
                key={prompt}
                size="xs"
                variant="outline"
                disabled={busy || !mounted.length}
                onClick={() => void send(prompt)}
              >
                {prompt}
              </Button>
            ))}
          </div>

          <div className="flex items-end gap-2">
            <Hint
              label={zh() ? "输入关于所选会话的问题" : "Ask a question about the selected sessions"}
              focusable={false}
            >
              <Textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                placeholder={zh() ? "输入问题（Enter 发送，Shift+Enter 换行）…" : "Ask about the mounted sessions…"}
                className="min-h-[54px] resize-none"
                aria-label={zh() ? "输入问题" : "Ask a question"}
              />
            </Hint>
            <Hint label={zh() ? "发送问题" : "Send question"}>
              <Button variant="brand" size="sm" disabled={busy || !draft.trim()} onClick={() => void send()}>
                {busy ? <Spinner /> : <Send strokeWidth={1.75} />}
                <span>{zh() ? "发送" : "Send"}</span>
              </Button>
            </Hint>
          </div>
        </DialogBody>
        <DialogFooter>
          <Hint label={zh() ? "复制全部问答" : "Copy all Q&A"}>
            <Button size="sm" variant="outline" disabled={!messages.length} onClick={() => void copyAll()}>
              <Copy strokeWidth={1.75} />
              <span>{zh() ? "复制问答" : "Copy Q&A"}</span>
            </Button>
          </Hint>
          <Hint label={zh() ? "导出 Markdown" : "Export Markdown"}>
            <Button
              size="sm"
              variant="outline"
              disabled={!messages.length}
              onClick={() => downloadMarkdown(`ai-chat-${Date.now()}.md`, chatMarkdown)}
            >
              <Download strokeWidth={1.75} />
              <span>{zh() ? "导出 .md" : "Export .md"}</span>
            </Button>
          </Hint>
          <Hint label={zh() ? "关闭对话并清除临时上下文" : "Close and discard the temporary conversation context"}>
            <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
              {zh() ? "关闭并销毁" : "Close"}
            </Button>
          </Hint>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export async function triggerGenerateTitles(
  keys: SessionKey[],
  force = false,
  onDone?: () => void,
): Promise<void> {
  if (!keys.length) return;
  pushToast(
    zh()
      ? `正在为 ${keys.length} 条会话生成 AI 短标题…`
      : `Generating AI titles for ${keys.length} session(s)…`,
    "neutral",
  );
  const results = await aiGenerateTitle(keys, { force });
  if (!results) return;
  const generated = results.filter((result) => !result.skipped && result.title).length;
  const skipped = results.filter((result) => result.skipped).length;
  pushToast(
    zh()
      ? `AI 短标题完成：成功 ${generated} 条${skipped > 0 ? `，按门槛跳过 ${skipped} 条` : ""}`
      : `AI titles done: ${generated} generated${skipped > 0 ? `, ${skipped} skipped` : ""}`,
    generated > 0 ? "success" : "warning",
  );
  onDone?.();
}
