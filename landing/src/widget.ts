// Thin adapter so the app depends on the widget's types, not on its file layout.
import type { MountWidget, WidgetHandle, WidgetOptions } from '../../packages/widget/src/types';

type WidgetModule = typeof import('ptni:widget');

// The widget and its chart are most of the bundle, so they load on the first search, not with the page.
let widgetModule: Promise<WidgetModule> | null = null;

export function preloadWidget(): Promise<WidgetModule> {
  if (widgetModule === null) {
    widgetModule = import('ptni:widget').catch((error: unknown) => {
      widgetModule = null;
      throw error;
    });
  }
  return widgetModule;
}

// Locale and timezone come from each response's store.
export const mountHistoryWidget: MountWidget = (opts) => {
  let mounted: WidgetHandle | null = null;
  let destroyed = false;
  const pendingUpdates: Partial<WidgetOptions>[] = [];

  preloadWidget().then(
    ({ mountWidget }) => {
      if (destroyed) return;
      const handle = mountWidget(opts);
      for (const change of pendingUpdates) handle.update(change);
      mounted = handle;
      pendingUpdates.length = 0;
    },
    () => {
      // A failed chunk leaves the host empty; the next search tries the import again.
    },
  );

  return {
    update(change) {
      if (mounted === null) pendingUpdates.push(change);
      else mounted.update(change);
    },
    destroy() {
      destroyed = true;
      mounted?.destroy();
      mounted = null;
    },
  };
};
