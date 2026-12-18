export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '—';
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function sameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Compact log timestamp: 今天 14:03:22 / 昨天 18:40:01 / 12/18 09:12:00. */
export function formatFriendlyTime(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '—';
  const hms = `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  if (sameCalendarDay(date, now)) return `今天 ${hms}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameCalendarDay(date, yesterday)) return `昨天 ${hms}`;
  if (date.getFullYear() === now.getFullYear()) return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${hms}`;
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())} ${hms}`;
}

/** Full unambiguous local timestamp for tooltips. */
export function formatFullDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value || '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** Keep the head and tail of a long path/identifier readable in narrow columns. */
export function middleEllipsis(value: string, max = 42): string {
  if (!value || value.length <= max) return value || '';
  if (/[\\/]/.test(value)) {
    const sep = value.includes('\\') ? '\\' : '/';
    const segments = value.split(/[\\/]+/).filter(Boolean);
    const rootMatch = value.match(/^([a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+[\\/]|\/)/);
    const root = rootMatch ? rootMatch[1] : '';
    const body = root ? value.slice(root.length).split(/[\\/]+/).filter(Boolean) : segments;
    for (let tailCount = Math.min(2, body.length); tailCount >= 1; tailCount--) {
      const tail = body.slice(body.length - tailCount).join(sep);
      const headBudget = max - root.length - tail.length - 2;
      if (headBudget < 2) continue;
      const headBody = body.slice(0, body.length - tailCount).join(sep);
      const head = headBody.length <= headBudget
        ? headBody
        : headBody.slice(0, Math.max(1, headBudget - 1));
      const joined = `${root}${head}${head ? sep : ''}…${sep}${tail}`;
      if (joined.length <= max + 4) return joined;
    }
    const lastSegment = body[body.length - 1];
    const room = max - root.length - 2;
    if (room >= 6 && lastSegment.length > room) {
      const headLen = Math.ceil((room - 1) * 0.5);
      return `${root}${lastSegment.slice(0, headLen)}…${lastSegment.slice(lastSegment.length - (room - 1 - headLen))}`;
    }
  }
  const keep = max - 1;
  const head = Math.ceil(keep * 0.45);
  const tail = keep - head;
  return `${value.slice(0, head)}…${value.slice(value.length - tail)}`;
}

export function logLevelLabel(level: string): string {
  return ({ info: '信息', warn: '警告', error: '错误', debug: '调试' } as Record<string, string>)[level] || level;
}

/** Compact standalone stat-tile figure: 1,284 / 12.9K (proportional figures). */
export function formatCompactNumber(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (n < 10_000) return Math.round(n).toLocaleString('en-US');
  if (n < 1_000_000) return `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
