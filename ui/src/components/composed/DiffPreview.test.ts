import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import DiffPreview from './DiffPreview.vue';
import type { PreviewFileDiff } from '@/api/types';

const diffs: PreviewFileDiff[] = [
  {
    file: 'C:\\Users\\demo\\.claude\\settings.json',
    action: 'modify',
    desc: 'Claude Code hook PreToolUse',
    added: 2,
    removed: 1,
    lines: [
      { kind: 'ctx', text: '  "hooks": {' },
      { kind: 'del', text: '    "old": []' },
      { kind: 'add', text: '    "PreToolUse": []' },
      { kind: 'add', text: '  }' },
    ],
  },
];

describe('DiffPreview', () => {
  it('summarizes zero-write changes and expands unified diff lines on demand', async () => {
    const wrapper = mount(DiffPreview, { props: { diffs } });
    expect(wrapper.text()).toContain('1 个配置文件变更');
    expect(wrapper.text()).toContain('+2');
    expect(wrapper.text()).toContain('−1');
    expect(wrapper.find('.diff-body').exists()).toBe(false);

    const toggle = wrapper.find('.diff-toggle');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(wrapper.findAll('.diff-line.is-add')).toHaveLength(2);
    expect(wrapper.findAll('.diff-line.is-del')).toHaveLength(1);
  });
});
