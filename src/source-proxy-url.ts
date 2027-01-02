/** Normalize a source proxy URL. Mirrors LitePan's flexible proxy handling: HTTP(S) and SOCKS5. */
export function normalizeSourceProxyUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : "http://" + value);
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "socks5:" && url.protocol !== "socks:") return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch { return null; }
}
