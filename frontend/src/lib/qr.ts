import { useEffect, useState } from "react";

/** Use the server deadline, including the final partial second and wake from sleep. */
export function useCodeExpiry(expiresAt?: string) {
  const deadline = Date.parse(expiresAt ?? "");
  const [, refresh] = useState(0);
  const remaining = deadline - Date.now();
  const expired = !(remaining > 0);
  useEffect(() => {
    if (expired) return;
    const tick = () => refresh((n) => n + 1);
    const timer = window.setTimeout(tick, Math.min(remaining, 1000));
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [expired, remaining]);

  const seconds = expired ? 0 : Math.ceil(remaining / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
  return { expired, time, validNow: () => deadline > Date.now() };
}
