import { describe, expect, it, vi } from 'vitest';
import { useTasks } from './tasks';

describe('tasks store', () => {
  it('tracks running tasks, settles success and error, and supports retry metadata', async () => {
    const tasks = useTasks();
    tasks.clearFinished();

    let release!: (value: string) => void;
    const pending = new Promise<string>((resolve) => { release = resolve; });
    const retry = vi.fn();
    const runPromise = tasks.run('安装 alpha → claude-code/user', () => pending, {
      kind: 'install',
      success: (value) => `完成：${value}`,
      retry,
    });

    expect(tasks.active.value).toHaveLength(1);
    expect(tasks.active.value[0].label).toBe('安装 alpha → claude-code/user');
    expect(tasks.active.value[0].retry).toBe(retry);

    release('ok');
    await runPromise;
    expect(tasks.active.value).toHaveLength(0);
    expect(tasks.recent.value[0].status).toBe('success');
    expect(tasks.recent.value[0].detail).toBe('完成：ok');

    await expect(tasks.run('失败任务', async () => { throw new Error('写入被拒绝'); })).rejects.toThrow('写入被拒绝');
    expect(tasks.recent.value[0].status).toBe('error');
    expect(tasks.recent.value[0].detail).toBe('写入被拒绝');

    tasks.clearFinished();
    expect(tasks.items).toHaveLength(0);
  });
});
