import {
  BookOpen,
  FolderOpen,
  Globe,
  LayoutGrid,
  MessageSquareText,
  MonitorSmartphone,
  Moon,
  RefreshCw,
  ScanSearch,
  Settings,
  Sun,
} from "lucide-react";
import { AGENT_IDS, agentDisplayName } from "@/agents";
import { AgentBrandMark } from "@/components/brand";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { useAppState } from "@/lib/store";
import { setView } from "@/lib/navigation";
import type { ViewId } from "@/types";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenNews: () => void;
  onCollect: () => void;
  onDiscover: () => void;
  onInvite: () => void;
  onToggleTheme: () => void;
  onToggleLanguage: () => void;
  onFocusAgent: (agent: string) => void;
}

const VIEW_COMMANDS: { view: ViewId; icon: typeof LayoutGrid; labelKey: string; hint: string }[] = [
  { view: "overview", icon: LayoutGrid, labelKey: "navOverview", hint: "Overview" },
  { view: "sources", icon: FolderOpen, labelKey: "navSources", hint: "Sources" },
  { view: "sessions", icon: MessageSquareText, labelKey: "navSessions", hint: "Sessions" },
  { view: "cards", icon: BookOpen, labelKey: "navCards", hint: "Cards" },
  { view: "devices", icon: MonitorSmartphone, labelKey: "navDevices", hint: "Devices" },
  { view: "settings", icon: Settings, labelKey: "navSettings", hint: "Settings" },
];

export function CommandPalette({
  open,
  onOpenChange,
  onOpenNews,
  onCollect,
  onDiscover,
  onInvite,
  onToggleTheme,
  onToggleLanguage,
  onFocusAgent,
}: CommandPaletteProps) {
  useAppState();
  const menuLabel = document.documentElement.lang === "en" ? "Go to" : "切换到";

  function run(action: () => void) {
    onOpenChange(false);
    window.setTimeout(action, 0);
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder={t("cmdPlaceholder")} />
      <CommandList>
        <CommandEmpty>{t("cmdNoMatch")}</CommandEmpty>
        <CommandGroup heading={menuLabel}>
          {VIEW_COMMANDS.map((item) => {
            const Icon = item.icon;
            return (
              <Hint key={item.view} label={`${menuLabel}: ${t(item.labelKey)}`} side="right">
                <CommandItem value={`${t(item.labelKey)} ${item.hint}`} onSelect={() => run(() => setView(item.view))}>
                  <Icon strokeWidth={1.75} />
                  <span>{t(item.labelKey)}</span>
                  <CommandShortcut>{item.hint}</CommandShortcut>
                </CommandItem>
              </Hint>
            );
          })}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={languageHeading()}>
          <Hint label={t("cmdCollect")} side="right">
            <CommandItem value={`${t("cmdCollect")} scan collect`} onSelect={() => run(onCollect)}>
              <ScanSearch strokeWidth={1.75} />
              <span>{t("cmdCollect")}</span>
            </CommandItem>
          </Hint>
          <Hint label={t("cmdDiscover")} side="right">
            <CommandItem value={`${t("cmdDiscover")} discover`} onSelect={() => run(onDiscover)}>
              <RefreshCw strokeWidth={1.75} />
              <span>{t("cmdDiscover")}</span>
            </CommandItem>
          </Hint>
          <Hint label={t("whatsNew")} side="right">
            <CommandItem value={`${t("whatsNew")} news release`} onSelect={() => run(onOpenNews)}>
              <BookOpen strokeWidth={1.75} />
              <span>{t("whatsNew")}</span>
            </CommandItem>
          </Hint>
          <Hint label={t("cmdTheme")} side="right">
            <CommandItem value={`${t("cmdTheme")} theme dark light`} onSelect={() => run(onToggleTheme)}>
              {document.documentElement.classList.contains("dark") ? (
                <Sun strokeWidth={1.75} />
              ) : (
                <Moon strokeWidth={1.75} />
              )}
              <span>{t("cmdTheme")}</span>
            </CommandItem>
          </Hint>
          <Hint label={t("cmdLang")} side="right">
            <CommandItem value={`${t("cmdLang")} language 中文 english`} onSelect={() => run(onToggleLanguage)}>
              <Globe strokeWidth={1.75} />
              <span>{t("cmdLang")}</span>
            </CommandItem>
          </Hint>
          <Hint label={t("cmdInvite")} side="right">
            <CommandItem value={`${t("cmdInvite")} invite pair link`} onSelect={() => run(onInvite)}>
              <MonitorSmartphone strokeWidth={1.75} />
              <span>{t("cmdInvite")}</span>
            </CommandItem>
          </Hint>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading={document.documentElement.lang === "en" ? "Agents" : "Agent"}>
          {AGENT_IDS.map((agent) => {
            const label = t("cmdAgentSessions", { name: agentDisplayName(agent) });
            return (
              <Hint key={agent} label={agentDisplayName(agent)} side="right">
                <CommandItem value={`${agentDisplayName(agent)} ${label}`} onSelect={() => run(() => onFocusAgent(agent))}>
                  <AgentBrandMark agent={agent} size={20} />
                  <span>{label}</span>
                  <CommandShortcut>{agentDisplayName(agent)}</CommandShortcut>
                </CommandItem>
              </Hint>
            );
          })}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

function languageHeading(): string {
  return document.documentElement.lang === "en" ? "Actions" : "快捷操作";
}
