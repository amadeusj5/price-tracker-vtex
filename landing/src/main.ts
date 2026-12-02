import './styles.css';
import { createApp } from './app';
import { STORES } from './stores.generated';
import { mountHistoryWidget, preloadWidget } from './widget';

function showLink(id: string, href: string): void {
  const link = document.getElementById(id) as HTMLAnchorElement | null;
  if (link === null) return;
  link.href = href;
  link.hidden = false;
}

async function start(): Promise<void> {
  const fetchImpl: typeof fetch = window.fetch.bind(window);

  if (__REPO_URL__ !== '') showLink('repo-link', __REPO_URL__);

  // Fetch the widget while the user is still pasting, so the first search doesn't wait for it.
  document.getElementById('url-input')?.addEventListener('focus', () => void preloadWidget().catch(() => {}), { once: true });

  createApp({
    doc: document,
    win: window,
    fetchImpl,
    apiBaseUrl: __API_BASE_URL__,
    mountWidget: mountHistoryWidget,
    exampleUrls: __EXAMPLE_URLS__,
    placeholders: STORES.map((store) => `https://${store.hosts[0]}/…/p`),
  });
}

void start();
