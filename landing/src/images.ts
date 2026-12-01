// Product photos live on the store's VTEX image servers; the CSP in vite.config.ts allows exactly these hosts.
export const IMAGE_HOST_SUFFIXES = ['.vteximg.com.br', '.vtexassets.com'];
const THUMBNAIL_SIZE = 240; // 2× the 120 px thumbnail

/** A resized copy from VTEX ("/arquivos/ids/123/" → "/arquivos/ids/123-240-240/"), or null if the URL is not allowed. */
export function thumbnailUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (!IMAGE_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))) return null;
  url.pathname = url.pathname.replace(/\/arquivos\/ids\/(\d+)\//, `/arquivos/ids/$1-${THUMBNAIL_SIZE}-${THUMBNAIL_SIZE}/`);
  return url.toString();
}
