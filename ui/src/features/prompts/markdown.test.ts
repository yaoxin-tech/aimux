import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders headings, lists, inline styles, and fenced code blocks', () => {
    const html = renderMarkdown('# 标题\n\n- **加粗** 与 `code`\n- 第二项\n\n1. 第一步\n2. 第二步\n\n```js\nconst a = 1 < 2;\n```');
    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<strong>加粗</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<pre><code class="language-js">const a = 1 &lt; 2;</code></pre>');
  });

  it('escapes raw HTML and blocks javascript: links', () => {
    const html = renderMarkdown('<script>alert(1)</script> [点我](javascript:alert(1)) [安全](https://example.com)');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="https://example.com"');
  });

  it('handles empty input', () => {
    expect(renderMarkdown('  ')).toContain('暂无内容');
  });
});
