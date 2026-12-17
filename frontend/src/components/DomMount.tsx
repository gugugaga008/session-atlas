import { useLayoutEffect, useRef } from "react";

/** Mounts a pre-built, DOM-safe element produced by the high-performance renderer. */
export function DomMount({
  element,
  className,
}: {
  element: HTMLElement | null;
  className?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const target = host.current;
    if (!target) return;
    target.replaceChildren(element ?? document.createDocumentFragment());
  }, [element]);
  return <div ref={host} className={className} />;
}
