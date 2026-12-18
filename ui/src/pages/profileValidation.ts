export interface ProfileValidationResult {
  ok: boolean;
  error?: string;
  warnings: string[];
}

const ARRAY_KEYS = ['skills', 'prompts', 'mcp', 'repos', 'plugins'] as const;

/** Mirrors backend sanitizeProfileName so the UI can predict the exact snapshot filename. */
export function sanitizeProfileNameClient(raw: string): string | null {
  const name = String(raw || '').trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '');
  if (!name || name.length > 64 || name.includes('..') || /[/\\]/.test(name) || /[\x00-\x1f]/.test(name)) return null;
  return /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(name) ? name : null;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/** Immediate structural + version compatibility check before hitting the server. */
export function validateProfileJsonClient(data: unknown, currentVersion = ''): ProfileValidationResult {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '档案格式错误：根节点必须是 JSON 对象', warnings: [] };
  }
  const record = data as Record<string, unknown>;
  if (!ARRAY_KEYS.some((key) => record[key] !== undefined)) {
    return { ok: false, error: '不是有效的 aimux 档案：缺少 skills / prompts / mcp / repos / plugins 字段', warnings: [] };
  }
  for (const key of ARRAY_KEYS) {
    if (record[key] !== undefined && !Array.isArray(record[key])) {
      return { ok: false, error: `档案格式错误：字段 "${key}" 必须是数组`, warnings: [] };
    }
  }
  if (record.config !== undefined && (!record.config || typeof record.config !== 'object' || Array.isArray(record.config))) {
    return { ok: false, error: '档案格式错误：字段 "config" 必须是对象', warnings: [] };
  }
  for (const key of ['skills', 'prompts', 'mcp', 'plugins'] as const) {
    for (const item of (record[key] as unknown[]) || []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, error: `档案格式错误："${key}" 中存在非对象条目`, warnings: [] };
      }
      if (key !== 'plugins' && (typeof (item as { name?: unknown }).name !== 'string' || !(item as { name: string }).name.trim())) {
        return { ok: false, error: `档案格式错误："${key}" 中存在缺少 name 的条目`, warnings: [] };
      }
    }
  }
  for (const url of (record.repos as unknown[]) || []) {
    if (typeof url !== 'string' || !url.trim()) {
      return { ok: false, error: '档案格式错误："repos" 中存在非法仓库地址', warnings: [] };
    }
  }
  for (const s of (record.skills as Array<{ name: string; files?: unknown }>) || []) {
    if (!s.files || typeof s.files !== 'object' || Array.isArray(s.files)) {
      return { ok: false, error: `档案格式错误：技能 "${s.name}" 的 files 必须是对象`, warnings: [] };
    }
  }

  const warnings: string[] = [];
  if (record.aimux === undefined) {
    warnings.push('档案未标注导出版本（缺少 aimux 字段），请确认来自受信任的 aimux 导出');
  } else if (typeof record.aimux !== 'string') {
    warnings.push('档案缺少有效的 aimux 版本号');
  } else if (currentVersion) {
    const [aMajor, aMinor] = record.aimux.split('.').map((n) => Number(n) || 0);
    const [bMajor, bMinor] = currentVersion.split('.').map((n) => Number(n) || 0);
    if (aMajor !== bMajor || (aMajor === 0 && aMinor !== bMinor)) {
      warnings.push(`档案导出于 aimux ${record.aimux}，当前客户端为 v${currentVersion}，版本跨度较大，请核对预览中的变更项`);
    } else if (compareSemver(record.aimux, currentVersion) > 0) {
      warnings.push(`档案导出于较新的 aimux ${record.aimux}（当前 v${currentVersion}），部分新字段可能不会被识别`);
    }
  }
  if (record.config && Object.keys(record.config as object).length) {
    warnings.push('档案包含源机器的本机偏好（config），导入时不会覆盖当前客户端偏好');
  }
  return { ok: true, warnings };
}
