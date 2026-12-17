import { createContext, useContext, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const SettingsSearchContext = createContext("");
export const SettingsShowAllContext = createContext(false);

export function matchesSettingsQuery(
  query: string,
  ...values: Array<string | undefined | false | null>
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) =>
    typeof value === "string" ? value.toLowerCase().includes(needle) : false,
  );
}

export function useSettingsSearch() {
  const query = useContext(SettingsSearchContext);
  const showAll = useContext(SettingsShowAllContext);
  return {
    query,
    showAll,
    visible: (...values: Array<string | undefined | false | null>) =>
      !query.trim() || showAll || matchesSettingsQuery(query, ...values),
  };
}

export function SettingsRow({
  title,
  desc,
  keywords,
  children,
  className,
  controlClassName,
}: {
  title: string;
  desc?: string;
  keywords?: string;
  children: ReactNode;
  className?: string;
  controlClassName?: string;
}) {
  const { visible } = useSettingsSearch();
  if (!visible(title, desc, keywords)) return null;
  return (
    <div
      data-settings-row=""
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border/70 px-3 py-2.5 first:border-t-0",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[length:var(--text-ui)] font-medium text-foreground">{title}</div>
        {desc ? (
          <div className="mt-0.5 text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
            {desc}
          </div>
        ) : null}
      </div>
      <div className={cn("flex shrink-0 flex-wrap items-center gap-2", controlClassName)}>{children}</div>
    </div>
  );
}

export function SettingsCard({
  id,
  title,
  desc,
  keywords,
  showAll: showAllOverride,
  action,
  children,
  className,
}: {
  id: string;
  title: string;
  desc?: string;
  keywords?: string;
  showAll?: boolean;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const { query } = useSettingsSearch();
  const showAll = showAllOverride ?? matchesSettingsQuery(query, title, desc, keywords);
  return (
    <section
      id={id}
      data-settings-section=""
      className={cn(
        "scroll-mt-[72px] overflow-hidden rounded-[var(--radius-lg)] border border-border bg-card text-card-foreground shadow-[0_1px_2px_rgba(24,24,27,0.03)]",
        className,
      )}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 px-[var(--card-pad)] pb-3 pt-[var(--card-pad)]">
        <div className="min-w-0">
          <h2 className="text-[length:var(--text-ui)] font-semibold tracking-tight">{title}</h2>
          {desc ? (
            <p className="mt-0.5 max-w-3xl text-[length:var(--text-small)] leading-relaxed text-muted-foreground">
              {desc}
            </p>
          ) : null}
        </div>
        {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      </header>
      <SettingsShowAllContext.Provider value={showAll}>
        <div className="border-t border-border">{children}</div>
      </SettingsShowAllContext.Provider>
    </section>
  );
}
