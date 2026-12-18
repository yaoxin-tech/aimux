import { describe, expect, it } from 'vitest';
import {
  generateSkillMarkdown,
  parseSkillMarkdown,
  readFrontmatterName,
  slugifySkillId,
  syncFrontmatterName,
  validateSkillId,
} from './skillContent';

describe('skillContent', () => {
  it('validates kebab-case skill ids', () => {
    expect(validateSkillId('pdf-tools')).toBe('');
    expect(validateSkillId('a1')).toBe('');
    expect(validateSkillId('PDF-Tools')).not.toBe('');
    expect(validateSkillId('-pdf')).not.toBe('');
    expect(validateSkillId('pdf--tools')).not.toBe('');
    expect(validateSkillId('pdf tools')).not.toBe('');
    expect(validateSkillId('')).not.toBe('');
  });

  it('slugifies ascii titles and leaves CJK-only titles empty', () => {
    expect(slugifySkillId('PDF Tools!')).toBe('pdf-tools');
    expect(slugifySkillId('  My__Cool Skill ')).toBe('my-cool-skill');
    expect(slugifySkillId('PDF 工具集')).toBe('pdf');
    expect(slugifySkillId('工具集')).toBe('');
  });

  it('round-trips generated markdown through parseSkillMarkdown as pure', () => {
    const form = {
      title: 'PDF 工具',
      description: '处理 PDF 文档',
      when: '合并 PDF\n拆分 PDF',
      steps: '读取文件\n写出结果',
      notes: '不覆盖原文件',
      example: '输入 a.pdf',
    };
    const md = generateSkillMarkdown('pdf-tools', form);
    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.pure).toBe(true);
    expect(parsed.frontmatterName).toBe('pdf-tools');
    expect(parsed.form).toEqual(form);
  });

  it('flags custom sections as non-pure without dropping standard fields', () => {
    const md = `${generateSkillMarkdown('pdf-tools', { title: 'PDF', description: 'd', when: 'w', steps: 's', notes: 'n', example: 'e' })}\n## 自定义小节\n手写内容\n`;
    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.pure).toBe(false);
    expect(parsed.extraSections).toEqual(['自定义小节']);
    expect(parsed.form.steps).toBe('s');
  });

  it('rejects malformed frontmatter instead of returning empty fields', () => {
    expect(parseSkillMarkdown('---\nname: pdf-tools\ndescription: 未闭合\n# 标题').ok).toBe(false);
    expect(parseSkillMarkdown('---\nname: "pdf-tools\ndescription: x\n---\n# 标题').ok).toBe(false);
    expect(parseSkillMarkdown('---\nname pdf-tools\n---\n# 标题').ok).toBe(false);
    expect(parseSkillMarkdown('---\nname:\tPDF\n---\n# 标题').ok).toBe(false);
    expect(parseSkillMarkdown('   ').ok).toBe(false);
  });

  it('parses quoted descriptions and syncs frontmatter name', () => {
    const md = '---\nname: old-name\ndescription: "带: 冒号的描述"\n---\n\n# 标题\n';
    const parsed = parseSkillMarkdown(md);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.form.description).toBe('带: 冒号的描述');
    const synced = syncFrontmatterName(md, 'new-name');
    expect(synced).toContain('name: new-name');
    expect(readFrontmatterName(synced)).toEqual({ hasFrontmatter: true, name: 'new-name' });
    expect(syncFrontmatterName('# 无头正文', 'abc')).toBe('---\nname: abc\n---\n\n# 无头正文');
  });
});
