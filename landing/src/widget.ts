// Thin adapter so the app depends on the contract (00 §11), not on the widget's file layout.
import { mountWidget } from 'ptni:widget';
import type { MountWidget } from '../../packages/widget/src/types';

export const mountHistoryWidget: MountWidget = (opts) =>
  mountWidget({ locale: 'es-NI', timeZone: 'America/Managua', ...opts });
