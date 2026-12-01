// Thin adapter so the app depends on the widget's types, not on its file layout.
import { mountWidget } from 'ptni:widget';
import type { MountWidget } from '../../packages/widget/src/types';

// Locale and timezone come from each response's store.
export const mountHistoryWidget: MountWidget = (opts) => mountWidget(opts);
