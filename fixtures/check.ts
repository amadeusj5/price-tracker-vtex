// Type-checks every fixture against the shared contract: `npm run check:fixtures`.
import type { ApiErrorResponse, HistoryResponse } from '../packages/widget/src/types';
import sinsaNoVariants from './history/sinsa-no-variants.json';
import simanTwoVariants from './history/siman-2-variants.json';
import statsNull from './history/stats-null.json';
import shortHistory from './history/short-history.json';
import withGaps from './history/with-gaps.json';
import notTrackedYet from './history/error-not-tracked-yet.json';

const histories: HistoryResponse[] = [sinsaNoVariants, simanTwoVariants, statsNull, shortHistory, withGaps];
const errorCode: ApiErrorResponse['error']['code'] = notTrackedYet.error.code as 'not_tracked_yet';
const errors: ApiErrorResponse[] = [{ error: { code: errorCode, message: notTrackedYet.error.message } }];

export { histories, errors };
