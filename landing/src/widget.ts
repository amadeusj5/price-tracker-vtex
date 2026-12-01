// Thin adapter so the app depends on the widget's types, not on its file layout.
import { mountWidget } from 'ptni:widget';
import type { MountWidget } from '../../packages/widget/src/types';

export const mountHistoryWidget: MountWidget = (opts) =>
  mountWidget({ locale: 'es-NI', timeZone: 'America/Managua', ...opts });
