/**
 * Diff rule: keep change hunks, fold long unchanged context,
 * collapse excluded/generated files to a one-line summary.
 */

function filePathOf(headerLine) {
  const m = headerLine.match(/^diff --git a\/(.+?) b\//);
  if (m) return m[1];
  const m2 = headerLine.match(/^[+-]{3} [ab]\/(.+)$/);
  return m2 ? m2[1] : '';
}

function foldHunk(hunkLines, ctx) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length === 0) return;
    if (run.length <= ctx * 2 + 1) {
      out.push(...run);
    } else {
      out.push(...run.slice(0, ctx));
      out.push(` … [${run.length - ctx * 2} unchanged lines folded]`);
      out.push(...run.slice(run.length - ctx));
    }
    run = [];
  };
  for (const line of hunkLines) {
    if (line.startsWith(' ') || line === '') run.push(line);
    else { flush(); out.push(line); }
  }
  flush();
  return out;
}

export function applyDiffRule(text, options = {}) {
  const opts = { contextLines: 3, excludePatterns: [], ...options };
  const excludes = opts.excludePatterns
    .map((p) => { try { return new RegExp(p); } catch { return null; } })
    .filter(Boolean);

  const lines = text.split('\n');
  const out = [];
  let i = 0;
  let foldedFiles = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('diff --git ')) {
      const block = [line];
      i++;
      while (i < lines.length && !lines[i].startsWith('diff --git ')) { block.push(lines[i]); i++; }
      const path = filePathOf(line);
      if (path && excludes.some((re) => re.test(path))) {
        foldedFiles++;
        out.push(`### ${path}: change omitted (${block.length} lines, generated/excluded file)`);
        continue;
      }
      const kept = [];
      let j = 0;
      while (j < block.length && !block[j].startsWith('@@ ')) {
        const h = block[j];
        if (/^(index|old mode|new mode|similarity|rename)/.test(h)) { j++; continue; }
        if (/^(Binary files|GIT binary patch)/.test(h)) {
          kept.push(`${h} [binary content omitted]`);
          j++;
          while (j < block.length && /^[A-Za-z0-9+/=]+$/.test(block[j])) j++;
          continue;
        }
        kept.push(h); j++;
      }
      let hunk = [];
      for (; j < block.length; j++) {
        if (block[j].startsWith('@@ ')) {
          if (hunk.length) kept.push(...foldHunk(hunk, opts.contextLines));
          hunk = [block[j]];
        } else {
          hunk.push(block[j]);
        }
      }
      if (hunk.length) kept.push(...foldHunk(hunk, opts.contextLines));
      out.push(...kept);
      continue;
    }
    out.push(line);
    i++;
  }

  if (foldedFiles > 0) {
    out.push(`[aimux] ${foldedFiles} generated/excluded file(s) collapsed to summaries`);
  }
  return out.join('\n');
}
