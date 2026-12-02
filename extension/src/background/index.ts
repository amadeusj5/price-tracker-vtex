import type { HistoryRequest, HistoryResult } from '../messages';
import { getHistory, sessionCache } from './history';

const cache = sessionCache();

function isHistoryRequest(message: unknown): message is HistoryRequest {
  const candidate = message as Partial<HistoryRequest> | null;
  return candidate?.type === 'history' && typeof candidate.url === 'string' && typeof candidate.storeKey === 'string';
}

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse: (result: HistoryResult) => void) => {
  if (!isHistoryRequest(message)) return false;
  const pending = getHistory(message, { apiBaseUrl: __API_BASE_URL__, cache, fetch: (...args) => fetch(...args) });
  pending.then(sendResponse, (error: unknown) => sendResponse({ status: 'error', error: String(error) }));
  return true;
});
