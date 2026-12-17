import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Box } from "lucide-react";
import { agentBrandIcon, brandLogoUrl, createSvgFromRaw, providerMarks } from "@/agents";
import { buildQrSvg } from "@/qr";
import { cn } from "@/lib/utils";

export function BrandLogo({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <img
      src={brandLogoUrl}
      alt=""
      width={size}
      height={size}
      draggable={false}
      aria-hidden="true"
      className={cn("brand-logo-img shrink-0 object-contain", className)}
    />
  );
}

export function OfflineSvg({
  raw,
  size = 18,
  className,
}: {
  raw: string;
  size?: number;
  className?: string;
}) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    const svg = createSvgFromRaw(raw, size, "agent-icon-svg");
    target.replaceChildren(svg ?? document.createElement("span"));
  }, [raw, size]);
  return (
    <span
      ref={host}
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    />
  );
}

export function AgentBrandMark({
  agent,
  size = 20,
  className,
}: {
  agent: string;
  size?: number;
  className?: string;
}) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    target.replaceChildren(agentBrandIcon(agent, size));
  }, [agent, size]);
  return (
    <span
      ref={host}
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
    />
  );
}

function dataUrlBytes(value: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/i.exec(value);
  if (!match || value.length > 360000) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return { mime: match[1], bytes };
  } catch {
    return null;
  }
}

export function ProviderMark({
  value,
  size = 18,
  className,
}: {
  value?: string;
  size?: number;
  className?: string;
}) {
  const raw = (value || "builtin:cube").trim();
  const key = raw.replace(/^builtin:/, "");
  const builtin = providerMarks.find((item) => item.id === key);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvasOk, setCanvasOk] = useState(false);
  const bytes = dataUrlBytes(raw);
  const sameOrigin =
    /^https?:/.test(raw) &&
    typeof location !== "undefined" &&
    (() => {
      try {
        return new URL(raw).origin === location.origin;
      } catch {
        return false;
      }
    })();

  useEffect(() => {
    setCanvasOk(false);
    if (!bytes || !canvasRef.current || typeof createImageBitmap !== "function") return;
    let cancelled = false;
    const bitmapPromise = createImageBitmap(new Blob([new Uint8Array(bytes.bytes)], { type: bytes.mime }));
    void bitmapPromise
      .then((bitmap) => {
        if (cancelled) {
          bitmap.close();
          return;
        }
        const canvas = canvasRef.current;
        if (!canvas) {
          bitmap.close();
          return;
        }
        const edge = size * 2;
        canvas.width = edge;
        canvas.height = edge;
        const context = canvas.getContext("2d");
        const scale = edge / Math.max(bitmap.width, bitmap.height);
        const width = bitmap.width * scale;
        const height = bitmap.height * scale;
        context?.clearRect(0, 0, edge, edge);
        context?.drawImage(bitmap, (edge - width) / 2, (edge - height) / 2, width, height);
        bitmap.close();
        setCanvasOk(true);
      })
      .catch(() => {
        if (!cancelled) setCanvasOk(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bytes?.mime, raw, size]);

  if (builtin) return <OfflineSvg raw={builtin.raw} size={size} className={className} />;
  if (bytes) {
    return (
      <span className={cn("inline-flex size-[18px] items-center justify-center", className)}>
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className={cn("size-full object-contain", canvasOk ? "block" : "hidden")}
        />
        {!canvasOk ? <Box className="size-4 text-muted-foreground" strokeWidth={1.75} /> : null}
      </span>
    );
  }
  if (sameOrigin) {
    return (
      <img
        src={raw}
        alt=""
        width={size}
        height={size}
        draggable={false}
        className={cn("object-contain", className)}
      />
    );
  }
  return <Box className={cn("text-muted-foreground", className)} width={size} height={size} strokeWidth={1.75} />;
}

export function QrCodeView({
  text,
  moduleSize = 4,
  className,
  label,
  style,
}: {
  text: string;
  moduleSize?: number;
  className?: string;
  label?: string;
  style?: CSSProperties;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = host.current;
    if (!target) return;
    target.replaceChildren(buildQrSvg(text, moduleSize));
  }, [text, moduleSize]);
  return (
    <div
      ref={host}
      role="img"
      aria-label={label}
      className={cn("flex items-center justify-center [&>svg]:size-full", className)}
      style={style}
    />
  );
}
