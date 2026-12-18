import { describe, expect, it } from 'vitest';
import { ref } from 'vue';
import { useVirtualList } from './useVirtualList';

describe('useVirtualList', () => {
  it('windows items with overscan and computes exact spacer heights', () => {
    const items = ref(Array.from({ length: 500 }, (_, i) => `row-${i}`));
    const scrollTop = ref(3400); // 100 * 34
    const viewportHeight = ref(340); // 10 rows
    const enabled = ref(true);
    const { virtualRows, topPadding, bottomPadding } = useVirtualList({
      items, scrollTop, viewportHeight, rowHeight: 34, overscan: 5, enabled,
    });

    expect(virtualRows.value[0]?.index).toBe(95);
    expect(virtualRows.value[virtualRows.value.length - 1]?.index).toBe(114);
    expect(virtualRows.value).toHaveLength(20);
    expect(topPadding.value).toBe(95 * 34);
    expect(bottomPadding.value).toBe((500 - 115) * 34);
  });

  it('renders all items when disabled and clamps near the end of the list', () => {
    const items = ref(Array.from({ length: 200 }, (_, i) => i));
    const scrollTop = ref(200 * 34);
    const viewportHeight = ref(340);
    const enabled = ref(false);
    const list = useVirtualList({ items, scrollTop, viewportHeight, rowHeight: 34, overscan: 5, enabled });
    expect(list.virtualRows.value).toHaveLength(200);
    expect(list.topPadding.value).toBe(0);

    enabled.value = true;
    expect(list.virtualRows.value[list.virtualRows.value.length - 1]?.index).toBe(199);
    expect(list.bottomPadding.value).toBe(0);
  });
});
