import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import AppDialog from './AppDialog.vue';

describe('AppDialog', () => {
  beforeEach(() => {
    document.body.style.overflow = '';
  });

  it('emits close on Escape and overlay click when idle', async () => {
    const wrapper = mount(AppDialog, {
      props: { modelValue: true, title: '测试弹窗' },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();
    expect(document.body.style.overflow).toBe('hidden');

    await wrapper.find('.dialog-overlay').trigger('mousedown');
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]]);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wrapper.emitted('update:modelValue')).toHaveLength(2);

    await wrapper.setProps({ modelValue: false });
    expect(document.body.style.overflow).toBe('');
  });

  it('blocks Escape, overlay click, and close button while busy', async () => {
    const wrapper = mount(AppDialog, {
      props: { modelValue: true, title: '安装中', busy: true },
      global: { stubs: { teleport: true } },
    });
    await flushPromises();

    await wrapper.find('.dialog-overlay').trigger('mousedown');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wrapper.find('header button').trigger('click');

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    expect((wrapper.find('header button').element as HTMLButtonElement).disabled).toBe(true);
  });
});
