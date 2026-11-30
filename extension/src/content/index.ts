import type { HistoryRequest, HistoryResult } from '../messages';
import { PageController } from './controller';
import { watchUrl } from './navigation';

function requestHistory(request: HistoryRequest): Promise<HistoryResult> {
  return chrome.runtime.sendMessage<HistoryRequest, HistoryResult>(request).then(
    (result) => result ?? { status: 'error', error: 'empty response' },
  );
}

const controller = new PageController(document, requestHistory);
watchUrl((href) => controller.handleUrl(href));
