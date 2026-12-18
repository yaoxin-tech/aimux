import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import AppButton from './AppButton.vue';

describe('AppButton', () => {
  it('disables interaction while loading', () => {
    const wrapper = mount(AppButton, {
      props: { loading: true, variant: 'primary' },
      slots: { default: '保存' },
    });

    expect(wrapper.text()).toContain('保存');
    expect(wrapper.attributes('disabled')).toBeDefined();
    expect(wrapper.attributes('aria-busy')).toBe('true');
  });
});
