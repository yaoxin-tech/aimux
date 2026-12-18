import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { dashboardApi } from '@/api/dashboard';
import { useToast } from '@/composables/useToast';
import { extractRepoUrl } from '@/composables/useRepoInput';
import { useTasks } from '@/stores/tasks';

export interface DroppedPayload {
  kind: 'zip' | 'files' | 'path' | 'url';
  label: string;
  run: () => Promise<void>;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取失败：${file.name}`));
    reader.onload = () => {
      const text = String(reader.result || '');
      resolve(text.slice(text.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

interface FsEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (cb: (entries: FsEntry[]) => void, err?: (e: unknown) => void) => void };
}

async function readEntryFiles(entry: FsEntry): Promise<Array<{ path: string; file: File }>> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    return [{ path: entry.fullPath.replace(/^\/+/, ''), file }];
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const out: Array<{ path: string; file: File }> = [];
    // readEntries returns batches of up to 100 entries until empty.
    for (;;) {
      const batch = await new Promise<FsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) out.push(...await readEntryFiles(child));
    }
    return out;
  }
  return [];
}

/** Full-window drag & drop for plugin ZIPs, folders, and repository URLs. */
export function useDragInstall(onRepoUrl: (url: string) => void) {
  const toast = useToast();
  const tasks = useTasks();
  const state = reactive({ active: false, label: '', busy: false });
  const counter = ref(0);
  let pending: DroppedPayload | null = null;

  function describeTransfer(dt: DataTransfer | null): DroppedPayload | null {
    if (!dt) return null;
    const urlText = dt.getData('text/uri-list') || dt.getData('text/plain');
    const repo = urlText ? extractRepoUrl(urlText) : null;
    if (repo && !dt.files.length) {
      return {
        kind: 'url',
        label: `添加插件仓库：${repo.label}`,
        run: async () => { onRepoUrl(repo.raw); },
      };
    }
    const items = Array.from(dt.items || []);
    const entries = items
      .map((item) => (typeof item.webkitGetAsEntry === 'function' ? (item.webkitGetAsEntry() as unknown as FsEntry | null) : null))
      .filter((entry): entry is FsEntry => Boolean(entry));

    const files = Array.from(dt.files || []);
    if (!entries.length && !files.length) return null;

    const zipFile = files.find((f) => /\.zip$/i.test(f.name));
    if (entries.length === 1 && entries[0].isDirectory) {
      const dir = entries[0];
      return {
        kind: 'path',
        label: `导入插件文件夹：${dir.name}`,
        run: async () => {
          const collected = await readEntryFiles(dir);
          const payload = await Promise.all(collected.map(async ({ path, file }) => ({ path, b64: await fileToBase64(file) })));
          const res = await dashboardApi.pluginImportFiles(payload);
          if (!res.ok) throw new Error(res.error || '导入失败');
        },
      };
    }
    if (zipFile) {
      return {
        kind: 'zip',
        label: `导入 ZIP 插件包：${zipFile.name}`,
        run: async () => {
          const res = await dashboardApi.pluginImportZip(await fileToBase64(zipFile));
          if (!res.ok) throw new Error(res.error || '导入失败');
        },
      };
    }
    if (files.length) {
      return {
        kind: 'files',
        label: `导入 ${files.length} 个插件文件`,
        run: async () => {
          const payload = await Promise.all(files.map(async (file) => ({
            path: file.webkitRelativePath || file.name,
            b64: await fileToBase64(file),
          })));
          const res = await dashboardApi.pluginImportFiles(payload);
          if (!res.ok) throw new Error(res.error || '导入失败');
        },
      };
    }
    return null;
  }

  function onDragEnter(event: DragEvent) {
    if (!event.dataTransfer) return;
    const types = Array.from(event.dataTransfer.types || []);
    if (!types.includes('Files') && !types.includes('text/uri-list') && !types.includes('text/plain')) return;
    event.preventDefault();
    counter.value += 1;
    const found = describeTransfer(event.dataTransfer);
    pending = found;
    state.label = found?.label || '松开以添加仓库地址或导入插件 ZIP / 文件夹';
    state.active = true;
  }

  function onDragOver(event: DragEvent) {
    if (!state.active) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event: DragEvent) {
    if (!state.active) return;
    event.preventDefault();
    counter.value = Math.max(0, counter.value - 1);
    if (counter.value === 0) {
      state.active = false;
      pending = null;
    }
  }

  async function onDrop(event: DragEvent) {
    if (!state.active) return;
    event.preventDefault();
    counter.value = 0;
    const payload = pending || describeTransfer(event.dataTransfer);
    pending = null;
    if (!payload || state.busy) {
      state.active = false;
      return;
    }
    // Keep the overlay mounted while busy so large folder/ZIP encoding shows progress.
    state.active = true;
    state.busy = true;
    state.label = `正在读取并导入：${payload.label}`;
    try {
      await tasks.run(payload.label, payload.run, {
        kind: 'import',
        success: () => '已完成，可在插件库中查看',
      });
      state.active = false;
      toast.success('导入成功', payload.label, {
        action: { label: '前往插件库', run: () => onRepoUrl('') },
      });
    } catch (err) {
      state.active = false;
      toast.error('导入未完成', err instanceof Error ? err.message : '请检查文件格式');
    } finally {
      state.busy = false;
    }
  }

  onMounted(() => {
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('dragenter', onDragEnter);
    window.removeEventListener('dragover', onDragOver);
    window.removeEventListener('dragleave', onDragLeave);
    window.removeEventListener('drop', onDrop);
  });

  return { dragState: state };
}
