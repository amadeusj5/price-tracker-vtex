export interface UrlWatchOptions {
  intervalMs?: number;
  debounceMs?: number;
  readHref?: () => string;
}

/**
 * Content scripts run in an isolated world, so wrapping history.pushState would not see the page's own
 * navigations. Polling location.href is cheap and catches every SPA change; the debounce collapses bursts
 * (e.g. a redirect right after a click) into one call with the final URL.
 */
export function watchUrl(onChange: (href: string) => void, options: UrlWatchOptions = {}): () => void {
  // With the 300 ms debounce, 250 ms keeps a variant switch under 1 s.
  const intervalMs = options.intervalMs ?? 250;
  const debounceMs = options.debounceMs ?? 300;
  const readHref = options.readHref ?? (() => location.href);

  let lastSeen = readHref();
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  onChange(lastSeen);

  const poll = setInterval(() => {
    const href = readHref();
    if (href === lastSeen) return;
    lastSeen = href;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => onChange(lastSeen), debounceMs);
  }, intervalMs);

  return () => {
    clearInterval(poll);
    clearTimeout(debounceTimer);
  };
}
