import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { useFormDraft } from './useFormDraft';

describe('useFormDraft', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
  });

  it('persists non-default edits after debounce and restores them on next mount', async () => {
    const form = reactive({ name: '', template: 'blank' });
    useFormDraft('demo', form, { name: '', template: 'blank' });

    form.name = 'my-plugin';
    await nextTick();
    expect(sessionStorage.getItem('aimux-draft:demo')).toBeNull();

    await vi.advanceTimersByTimeAsync(200);
    expect(JSON.parse(sessionStorage.getItem('aimux-draft:demo') || '{}')).toEqual({ name: 'my-plugin', template: 'blank' });

    const restoredForm = reactive({ name: '', template: 'blank' });
    const { draftRestored } = useFormDraft('demo', restoredForm, { name: '', template: 'blank' });
    expect(draftRestored.value).toBe(true);
    expect(restoredForm.name).toBe('my-plugin');
  });

  it('does not treat untouched defaults as a draft', async () => {
    const form = reactive({ name: '', template: 'blank', nested: { on: true } });
    useFormDraft('defaults', form, { name: '', template: 'blank', nested: { on: true } });
    form.name = 'x';
    form.name = '';
    await nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(sessionStorage.getItem('aimux-draft:defaults')).toBeNull();
  });

  it('clearDraft cancels pending writes and removes stored draft', async () => {
    const form = reactive({ name: 'abc' });
    const { clearDraft } = useFormDraft('clearable', form, { name: '' });
    form.name = 'abcd';
    await nextTick();
    clearDraft();
    await vi.advanceTimersByTimeAsync(300);
    expect(sessionStorage.getItem('aimux-draft:clearable')).toBeNull();
  });
});
