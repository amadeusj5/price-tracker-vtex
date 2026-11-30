// Every history fixture, typed against the contract. Shared ones live in /fixtures/history (repo root);
// only the cases missing there are added here (doc 03 A.4).
import type { ApiErrorResponse, HistoryResponse } from '../src/types';
import sinsaNoVariants from '../../../fixtures/history/sinsa-no-variants.json';
import simanTwoVariants from '../../../fixtures/history/siman-2-variants.json';
import statsNull from '../../../fixtures/history/stats-null.json';
import shortHistory from '../../../fixtures/history/short-history.json';
import withGaps from '../../../fixtures/history/with-gaps.json';
import notTrackedYet from '../../../fixtures/history/error-not-tracked-yet.json';
import listPriceJump from './list-price-jump.json';
import singlePoint from './single-point.json';

export const HISTORY_FIXTURES = {
  'sinsa-no-variants': sinsaNoVariants,
  'siman-2-variants': simanTwoVariants,
  'stats-null': statsNull,
  'short-history': shortHistory,
  'with-gaps': withGaps,
  'list-price-jump': listPriceJump,
  'single-point': singlePoint,
} satisfies Record<string, HistoryResponse>;

export type FixtureName = keyof typeof HISTORY_FIXTURES;

export const NOT_TRACKED_YET = notTrackedYet as ApiErrorResponse;
