// Resolved by vite.config.ts: packages/widget/src/index.ts, or the dev stub while the widget is missing.
declare module 'ptni:widget' {
  import type { MountWidget } from '../../packages/widget/src/types';
  export const mountWidget: MountWidget;
}
