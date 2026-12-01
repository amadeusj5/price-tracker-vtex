import type { HistoryStats } from './types';
import { formatAbsPct, formatSignedPct, type Formatters } from './format';

const LIST_PRICE_CHANGE_THRESHOLD = 0.05;
const SHORT_HISTORY_DAYS = 30;

function historyLength(days: number): string {
  if (days < 1) return 'Historial de menos de 1 día';
  if (days === 1) return 'Historial de 1 día';
  return `Historial de ${days} días`;
}

/** Neutral facts (docs/widget.md). Each chip only appears when its value is present. */
export function buildChips(stats: HistoryStats | null, fmt: Formatters): string[] {
  if (!stats) return [];
  const chips: string[] = [];

  if (stats.pct_vs_median_90d !== null && stats.median_price_90d !== null) {
    chips.push(
      `${formatSignedPct(stats.pct_vs_median_90d)} vs. su mediana de 90 días (${fmt.money(stats.median_price_90d)})`,
    );
  }

  if (stats.pct_vs_min_all !== null) {
    if (stats.pct_vs_min_all === 0) {
      chips.push('En su mínimo histórico');
    } else if (stats.min_price_all !== null) {
      chips.push(`${formatAbsPct(stats.pct_vs_min_all)} sobre su mínimo histórico (${fmt.money(stats.min_price_all)})`);
    }
  }

  const listChange = stats.list_price_change_30d;
  if (listChange !== null && Math.abs(listChange) >= LIST_PRICE_CHANGE_THRESHOLD) {
    const direction = listChange > 0 ? 'subió' : 'bajó';
    chips.push(`El precio sin descuento ${direction} ${formatAbsPct(listChange)} en los últimos 30 días`);
  }

  if (stats.history_days < SHORT_HISTORY_DAYS) {
    chips.push(`${historyLength(stats.history_days)}: las comparaciones serán más útiles con más datos`);
  }

  return chips;
}
