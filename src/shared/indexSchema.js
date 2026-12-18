/**
 * 仓库 index.json 契约校验 —— 生产侧（publisher/build.js 产出前自检）与消费侧
 * （repos.js 刷新时把关）共用同一份规则：生产者写出的索引永远能被消费者接受。
 *
 * 条目结构：{ id, name?, version, description?, url, sha256?, minClient?,
 *            notes?: string[], tags?: string[], featured?: boolean,
 *            channels?: { <渠道>: { version, url, sha256?, minClient?, notes? } } }
 * featured 是市场策展标记（维护者手改 index.json），构建只保留不生产。
 */
import { validateTags } from './manifest.js';

export function validateIndex(index) {
  const problems = [];
  if (!index || typeof index !== 'object') return ['index is not an object'];
  if (!Array.isArray(index.plugins)) return ["index missing 'plugins' array"];
  const checkNotes = (owner, notes) => {
    if (notes === undefined) return;
    if (!Array.isArray(notes) || notes.some((n) => typeof n !== 'string' || !n.trim())) {
      problems.push(`${owner}: notes must be an array of non-empty strings`);
    } else if (notes.length > 20) {
      problems.push(`${owner}: notes too long (max 20 条)`);
    }
  };
  index.plugins.forEach((p, i) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(p?.id || '')) problems.push(`plugins[${i}]: id must be kebab-case`);
    if (!p?.version) problems.push(`plugins[${i}] (${p?.id || '?'}): version missing`);
    if (!p?.url) problems.push(`plugins[${i}] (${p?.id || '?'}): url missing`);
    if (p?.minClient !== undefined && !/^\d+\.\d+(\.\d+)?$/.test(String(p.minClient))) {
      problems.push(`plugins[${i}] (${p?.id || '?'}): minClient must be a semver like "0.6.0"`);
    }
    checkNotes(`plugins[${i}] (${p?.id || '?'})`, p?.notes);
    problems.push(...validateTags(`plugins[${i}] (${p?.id || '?'})`, p?.tags));
    if (p?.featured !== undefined && typeof p.featured !== 'boolean') {
      problems.push(`plugins[${i}] (${p?.id || '?'}): featured must be a boolean`);
    }
    // 灰度渠道（可选）：channels.<渠道> 是该渠道用户看到的版本（如 beta）
    if (p?.channels !== undefined) {
      if (!p.channels || typeof p.channels !== 'object' || Array.isArray(p.channels)) {
        problems.push(`plugins[${i}] (${p?.id || '?'}): channels must be an object`);
      } else {
        for (const [ch, e] of Object.entries(p.channels)) {
          if (!/^\d+\.\d+(\.\d+)?(-[\w.]+)?$/.test(String(e?.version || ''))) {
            problems.push(`plugins[${i}] (${p?.id || '?'}): channels.${ch}.version must be semver like "1.3.0-beta.1"`);
          }
          if (!e?.url) problems.push(`plugins[${i}] (${p?.id || '?'}): channels.${ch}.url missing`);
          if (e?.minClient !== undefined && !/^\d+\.\d+(\.\d+)?$/.test(String(e.minClient))) {
            problems.push(`plugins[${i}] (${p?.id || '?'}): channels.${ch}.minClient must be a semver like "0.6.0"`);
          }
          checkNotes(`plugins[${i}] (${p?.id || '?'}).channels.${ch}`, e?.notes);
        }
      }
    }
  });
  return problems.slice(0, 10);
}
