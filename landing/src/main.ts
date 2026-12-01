import './styles.css';
import { createApp } from './app';
import { mountHistoryWidget } from './widget';

function showLink(id: string, href: string): void {
  const link = document.getElementById(id) as HTMLAnchorElement | null;
  if (link === null) return;
  link.href = href;
  link.hidden = false;
}

async function start(): Promise<void> {
  let fetchImpl: typeof fetch = window.fetch.bind(window);
  if (import.meta.env.MODE === 'mock') {
    const { mockFetch } = await import('./dev/mock-fetch');
    fetchImpl = mockFetch;
  }

  if (__REPO_URL__ !== '') {
    showLink('repo-link', __REPO_URL__);
    showLink('extension-guide-link', `${__REPO_URL__}/blob/main/docs/extension.md`);
  }

  createApp({
    doc: document,
    win: window,
    fetchImpl,
    apiBaseUrl: __API_BASE_URL__,
    mountWidget: mountHistoryWidget,
    exampleUrl: __EXAMPLE_URL__,
  });
}

void start();
