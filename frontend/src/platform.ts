// Platform detection for shortcut glyphs and native file-manager wording.
// WebView user agents on macOS always contain "Mac", while Windows/Linux keep
// their existing Ctrl / Explorer strings.
export function isMacOS(): boolean {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform || "";
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  return /Mac/i.test(platform) || /Mac OS X/i.test(ua);
}

/** Modifier shown before a shortcut key, e.g. "⌘" or "Ctrl+". */
export function modKeyLabel(): string {
  return isMacOS() ? "⌘" : "Ctrl+";
}
