import { AppShell } from "@/components/layout/AppShell";
import { Toaster } from "@/components/ui/sonner";
import { TOOLTIP_PROVIDER_PROPS, TooltipProvider } from "@/components/ui/tooltip";

export default function App() {
  // Keep one warm-delay timer across the shell, drawers and portalled controls.
  return (
    <TooltipProvider {...TOOLTIP_PROVIDER_PROPS}>
      <AppShell />
      <Toaster />
    </TooltipProvider>
  );
}
