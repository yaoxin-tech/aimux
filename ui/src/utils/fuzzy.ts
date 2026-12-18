/**
 * Zero-dependency fuzzy + pinyin-initial matcher shared by Ctrl+K and Alt+Space.
 * Supports:
 *  - exact / substring matches (highest score)
 *  - ordered subsequence matches ("mkd" -> "markdown")
 *  - pinyin initials & aliases for Chinese UI labels ("rz" -> 运行日志, "gzrz" -> 工作日志)
 */

const CHAR_INITIALS = (
  '总z 览l 工g 作z 日r 志z 插c 件j 市s 场c 已y 安a 装z 接j 入r 矩j 阵z 桥q 宿s 主z ' +
  '技j 能n 库k 提t 示s 词c 运y 行x 设s 置z 档d 案a 刷s 新x 前q 往w 打d 开k 关g 闭b ' +
  '切q 换h 浅q 色s 深s 跟g 随s 系x 统t 题t 密m 度d 内n 容r 宽k 动d 效x 减j 少s ' +
  '收s 起q 展z 侧c 边b 栏l 导d 航h 快k 捷j 命m 令l 面m 板b 仓c 添t 加j 创c 建j ' +
  '启q 用y 禁j 卸x 载z 升s 级j 回h 滚g 删s 除c 修x 复f 待d 办b 错c 误w 诊z 断d ' +
  '帮b 助z 更g 检j 查c 当d 页y 数s 据j 选x 择z 配p 文w 件j 夹j 本b 地d 远y 程c ' +
  '官g 方f 社s 区q 全q 部b 过g 滤l 搜s 索s 执z 完w 成c 确q 认r 取q 消x 保b 存c ' +
  '出c 迁q 移y 备b 份f 恢h 白b 名m 单d 自z 停t 尾w 详x 情q 抽c 屉t 浮f 层c ' +
  '预y 批p 量l 唤h 窗c 口k 隐y 藏c 托t 盘p 独d 立l 模m 式s 紧j 凑c 舒s 适s ' +
  '流l 体t 亮l 暗a 黑h 高g 对d 比b 字z 等d 局j 部b 健j 康k 状z 态t 变b 化h'
).split(' ').reduce<Record<string, string>>((acc, pair) => {
  if (pair.length >= 2) acc[pair.slice(0, -1)] = pair.slice(-1);
  return acc;
}, {});

export interface FuzzyTarget {
  label: string;
  keywords?: string;
  aliases?: string[];
}

function charInitial(ch: string): string {
  if (/[a-z0-9]/i.test(ch)) return ch.toLowerCase();
  return CHAR_INITIALS[ch] || '';
}

export function pinyinInitials(text: string): string {
  let out = '';
  for (const ch of text) out += charInitial(ch);
  return out;
}

function subsequenceScore(query: string, target: string): number {
  if (!query || !target) return 0;
  let ti = 0;
  let streak = 0;
  let score = 0;
  for (let qi = 0; qi < query.length; qi += 1) {
    const found = target.indexOf(query[qi], ti);
    if (found < 0) return 0;
    streak = found === ti ? streak + 1 : 1;
    score += 4 + Math.min(streak, 4) * 2 - Math.min(found - ti, 6);
    ti = found + 1;
  }
  return score;
}

/** Returns a positive relevance score, or 0 when the query does not match. */
export function fuzzyScore(rawQuery: string, target: FuzzyTarget): number {
  const q = rawQuery.trim().toLowerCase().replace(/\s+/g, '');
  if (!q) return 1;
  const label = target.label.toLowerCase();
  const compactLabel = label.replace(/\s+/g, '');
  const haystack = `${label} ${target.keywords || ''}`.toLowerCase();
  const initials = pinyinInitials(target.label);
  const aliases = (target.aliases || []).map((a) => a.toLowerCase());

  if (compactLabel === q) return 120;
  if (compactLabel.startsWith(q)) return 96 - Math.min(compactLabel.length - q.length, 20);
  if (compactLabel.includes(q)) return 82 - Math.min(compactLabel.indexOf(q), 12);
  if (initials === q) return 88;
  if (initials.startsWith(q) && q.length >= 2) return 74 - Math.min(initials.length - q.length, 12);
  if (aliases.some((a) => a === q)) return 92;
  if (aliases.some((a) => a.startsWith(q))) return 78;
  if (haystack.includes(q)) return 62 - Math.min(haystack.indexOf(q), 20);
  if (q.length >= 2 && initials.includes(q)) return 48;

  const subLabel = subsequenceScore(q, compactLabel);
  const subAlias = Math.max(0, ...aliases.map((a) => subsequenceScore(q, a)));
  const best = Math.max(subLabel ? subLabel + 20 : 0, subAlias ? subAlias + 12 : 0);
  return best >= 18 ? best : 0;
}

export function rankByFuzzy<T extends FuzzyTarget>(query: string, items: T[]): T[] {
  const q = query.trim();
  if (!q) return items;
  return items
    .map((item, index) => ({ item, index, score: fuzzyScore(q, item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.item);
}
