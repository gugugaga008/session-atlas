import { Hammer } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { language } from "@/i18n";

export function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="flex h-full items-center justify-center p-[var(--page-pad)]">
      <EmptyState
        title={title}
        hint={language() === "zh" ? "该视图正在迁移到 React + Mira 工作台。" : "This view is being migrated to the React + Mira workbench."}
        icon={<Hammer className="size-4" strokeWidth={1.75} />}
      />
    </div>
  );
}
