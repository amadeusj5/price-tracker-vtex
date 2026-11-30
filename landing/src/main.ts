import './styles.css';
import { createApp } from './app';
import { mountHistoryWidget } from './widget';

async function start(): Promise<void> {
  let fetchImpl: typeof fetch = window.fetch.bind(window);
  if (import.meta.env.MODE === 'mock') {
    const { mockFetch } = await import('./dev/mock-fetch');
    fetchImpl = mockFetch;
  }

  const repoLink = document.getElementById('repo-link') as HTMLAnchorElement | null;
  if (repoLink !== null && __REPO_URL__ !== '') {
    repoLink.href = __REPO_URL__;
    repoLink.hidden = false;
  }

  createApp({
    doc: document,
    win: window,
    fetchImpl,
    apiBaseUrl: __API_BASE_URL__,
    mountWidget: mountHistoryWidget,
  });
}

void start();
