import { useEffect } from "react";
import { BrandLogo } from "@/components/brand";
import { t } from "@/i18n";
import { useAppState } from "@/lib/store";

export default function PreviewWindowApp() {
  useAppState();
  useEffect(() => {
    document.body.dataset.window = "preview";
  }, []);
  return (
    <div className="flex h-full items-center justify-center bg-canvas p-6">
      <div className="flex items-center gap-3 rounded-[10px] border border-border bg-surface px-4 py-3">
        <BrandLogo size={32} />
        <span className="text-[13px] font-medium">{t("previewWinLoading")}</span>
      </div>
    </div>
  );
}
