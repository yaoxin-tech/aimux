import { dashboardApi } from '@/api/dashboard';
import { desktopInvoke, isTauriDesktop, type DesktopInfo } from '@/platform/desktop';
import { copyText } from '@/utils/format';

/** Mask local OS usernames before sharing diagnostics externally. */
export function redactUserPaths(input: string): string {
  return input
    .replace(/([a-zA-Z]:\\Users\\)[^\\/\r\n]+/gi, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^/\s]+/g, '$1<user>');
}

export async function buildDiagnosticsReport(): Promise<string> {
  const [overview, settings, errorLogs, desktop] = await Promise.all([
    dashboardApi.overview().catch(() => null),
    dashboardApi.settings().catch(() => null),
    dashboardApi.logs('error', 20).catch(() => null),
    isTauriDesktop() ? desktopInvoke<DesktopInfo>('get_desktop_info') : Promise.resolve(null),
  ]);

  const lines: string[] = [
    '# aimux 诊断信息',
    `- 生成时间：${new Date().toISOString()}`,
    `- 客户端版本：${settings?.meta.version || desktop?.version || 'unknown'}`,
    `- 运行形态：${desktop ? `Tauri 桌面壳 (${desktop.platform})` : '浏览器 / CLI 管理端'}`,
    `- User-Agent：${typeof navigator !== 'undefined' ? navigator.userAgent : 'n/a'}`,
  ];
  if (settings) {
    lines.push(
      `- 本地服务：http://${settings.dashboard.host}:${settings.meta.port}（配置端口 ${settings.dashboard.configuredPort}）`,
      `- 数据目录：${redactUserPaths(settings.meta.home)}`,
      `- 项目目录：${redactUserPaths(settings.meta.projectDir)}`,
      `- 更新通道：${settings.updates.installMethod === 'desktop' ? 'Windows 桌面安装版（GitHub Releases / 安装包更新）' : `${settings.updates.channel}（最新 ${settings.updates.latest || '未知'}）`}`,
    );
  }
  if (overview) {
    lines.push(
      `- 插件统计：已安装 ${overview.counts.installedPlugins}/${overview.counts.plugins}，安装记录 ${overview.counts.installedRecords}，Skills ${overview.counts.skills}，MCP ${overview.counts.mcp}，提示词 ${overview.counts.prompts}`,
      `- 待处理事项：${overview.attention.length}`,
      '- 宿主检测：',
      ...overview.hosts.map((h) => `  - ${h.id}: ${h.notDetected ? '未检测到' : '已检测到'}${h.virtual ? '（协议接入）' : ''}${h.running ? '（运行中）' : ''}`),
    );
  }
  if (errorLogs?.logs.length) {
    lines.push('- 最近错误日志（最多 20 条）：');
    for (const row of errorLogs.logs) {
      lines.push(`  - [${row.ts}] ${row.src}: ${redactUserPaths(row.msg)}`);
    }
  } else {
    lines.push('- 最近错误日志：无');
  }
  lines.push('- 说明：已安装插件由宿主独立触发，管理端关闭不影响运行。');
  return lines.join('\n');
}

export async function copyDiagnostics(): Promise<boolean> {
  const report = await buildDiagnosticsReport();
  return copyText(report);
}
