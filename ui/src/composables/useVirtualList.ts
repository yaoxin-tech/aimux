import { computed, type Ref } from 'vue';

export interface VirtualListOptions<T> {
  items: Ref<T[]>;
  scrollTop: Ref<number>;
  viewportHeight: Ref<number>;
  rowHeight: number;
  overscan?: number;
  enabled: Ref<boolean>;
}

export interface VirtualWindow<T> {
  index: number;
  item: T;
}

/** Fixed-row-height windowing with spacer offsets; falls back to full list when disabled. */
export function useVirtualList<T>(options: VirtualListOptions<T>) {
  const overscan = options.overscan ?? 10;

  const range = computed(() => {
    const total = options.items.value.length;
    if (!options.enabled.value || total === 0) {
      return { start: 0, end: total, topPadding: 0, bottomPadding: 0 };
    }
    const height = Math.max(options.viewportHeight.value, options.rowHeight * 4);
    const first = Math.max(0, Math.floor(options.scrollTop.value / options.rowHeight) - overscan);
    const last = Math.min(total, Math.ceil((options.scrollTop.value + height) / options.rowHeight) + overscan);
    return {
      start: first,
      end: Math.max(first, last),
      topPadding: first * options.rowHeight,
      bottomPadding: Math.max(0, (total - Math.max(first, last)) * options.rowHeight),
    };
  });

  const virtualRows = computed<VirtualWindow<T>[]>(() => {
    const { start, end } = range.value;
    const out: VirtualWindow<T>[] = [];
    for (let index = start; index < end; index += 1) {
      out.push({ index, item: options.items.value[index] });
    }
    return out;
  });

  function ensureVisible(index: number, scroller: HTMLElement | null) {
    if (!scroller || index < 0) return;
    if (!options.enabled.value) {
      scroller.querySelectorAll<HTMLElement>('[data-log-index]')[index]?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const rowTop = index * options.rowHeight;
    const rowBottom = rowTop + options.rowHeight;
    const viewTop = scroller.scrollTop;
    const viewBottom = viewTop + scroller.clientHeight;
    if (rowTop < viewTop) scroller.scrollTop = rowTop;
    else if (rowBottom > viewBottom) scroller.scrollTop = Math.max(0, rowBottom - scroller.clientHeight);
  }

  return {
    range,
    virtualRows,
    topPadding: computed(() => range.value.topPadding),
    bottomPadding: computed(() => range.value.bottomPadding),
    ensureVisible,
  };
}
