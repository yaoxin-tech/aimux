import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import PluginStatusBadge from './PluginStatusBadge.vue';

describe('PluginStatusBadge', () => {
  it('uses explicit product status labels', () => {
    expect(mount(PluginStatusBadge, { props: { state: 'repair' } }).text()).toBe('需修复');
    expect(mount(PluginStatusBadge, { props: { state: 'available' } }).text()).toBe('未安装');
    expect(mount(PluginStatusBadge, { props: { state: 'disabled' } }).text()).toBe('已禁用');
  });
});
