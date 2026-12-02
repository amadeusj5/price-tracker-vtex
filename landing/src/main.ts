import './styles.css';
import { createApp } from './app';
import { STORES } from './stores.generated';
import { mountHistoryWidget } from './widget';

function showLink(id: string, href: string): void {
  const link = document.getElementById(id) as HTMLAnchorElement | null;
  if (link === null) return;
  link.href = href;
  link.hidden = false;
}

async function start(): Promise<void> {
  const fetchImpl: typeof fetch = window.fetch.bind(window);

  if (__REPO_URL__ !== '') showLink('repo-link', __REPO_URL__);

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
