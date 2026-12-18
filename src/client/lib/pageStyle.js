/**
 * Shared page shell for plugin data panels (/p/<id>): the exact design tokens
 * and base components of the dashboard, so a plugin page rendered in the
 * right-pane iframe (or standalone in a new window) is visually identical to
 * the console. Palette follows the dashboard's three-way theme: the bootstrap
 * script reads localStorage 'aimux-palette' pre-paint and live-syncs via the
 * storage event when the user switches theme in the parent console.
 *
 * Constraint inherited by callers: page bodies are built inside template
 * literals — inline <script> must stay backslash-free by design and use
 * string concat, never ${ interpolation.
 */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Identical to the dashboard's three :root blocks — keep in sync. */
export const PAGE_TOKENS_CSS = `:root {
  --bg: #f4f4f0; --surface: #fdfdfb; --surface-2: #eeeeea; --nav-active: #e7e7e0;
  --border: rgba(23,23,20,.09); --border-strong: rgba(23,23,20,.16);
  --text: #1c1c19; --text-2: #59584f; --text-3: #8f8d80;
  --accent: #2a78d6; --accent-soft: rgba(42,120,214,.1);
  --ok: #1e8e5a; --ok-soft: rgba(30,142,90,.12);
  --warn: #a8720f; --warn-soft: rgba(184,125,26,.12);
  --err: #b3261e; --err-soft: rgba(179,38,30,.1);
  --track: #d8d7cf;
  --shadow: 0 1px 2px rgba(20,20,15,.05), 0 4px 14px rgba(20,20,15,.05);
  color-scheme: light;
}
:root[data-palette="dark"] {
  --bg: #0a0a0c; --surface: #131318; --surface-2: #0d0d11; --nav-active: #1d1d24;
  --border: rgba(255,255,255,.08); --border-strong: rgba(255,255,255,.16);
  --text: #f4f4f5; --text-2: #a1a1aa; --text-3: #6f6f78;
  --accent: #7aa2ff; --accent-soft: rgba(122,162,255,.14);
  --ok: #34d399; --ok-soft: rgba(52,211,153,.13);
  --warn: #fbbf24; --warn-soft: rgba(251,191,36,.12);
  --err: #f87171; --err-soft: rgba(248,113,113,.12);
  --track: #2a2a31;
  --shadow: 0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(0,0,0,.35);
  color-scheme: dark;
}
@media (prefers-color-scheme: dark) {
  :root[data-palette="auto"] {
    --bg: #0a0a0c; --surface: #131318; --surface-2: #0d0d11; --nav-active: #1d1d24;
    --border: rgba(255,255,255,.08); --border-strong: rgba(255,255,255,.16);
    --text: #f4f4f5; --text-2: #a1a1aa; --text-3: #6f6f78;
    --accent: #7aa2ff; --accent-soft: rgba(122,162,255,.14);
    --ok: #34d399; --ok-soft: rgba(52,211,153,.13);
    --warn: #fbbf24; --warn-soft: rgba(251,191,36,.12);
    --err: #f87171; --err-soft: rgba(248,113,113,.12);
    --track: #2a2a31;
    --shadow: 0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(0,0,0,.35);
    color-scheme: dark;
  }
}`;

/** Base components mirroring the dashboard (card/tile/badge/table/subtabs…). */
export const PAGE_BASE_CSS = `* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.mono { font-family: ui-monospace, "Cascadia Mono", Consolas, monospace; font-variant-numeric: tabular-nums; }
.wrap { max-width: 1080px; margin: 0 auto; padding: 22px 24px 40px; }
body.inframe .wrap { max-width: none; padding: 6px 2px 26px; }

.pagehead { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; margin: 2px 0 16px; }
.pagehead h1 { font-size: 19px; font-weight: 650; margin: 0; }
.pagehead .sub { color: var(--text-3); font-size: 12.5px; margin-top: 3px; }
.pagehead .spacer { flex: 1; }
/* In the console's right-pane iframe the parent chrome already shows the page
 * title + URL — hide the page's own title block (keep filters etc.). */
body.inframe .pagehead .ph-title { display: none; }
body.inframe .pagehead { margin: 0 0 12px; }

.card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
.card h2 { font-size: 14px; margin: 0 0 3px; font-weight: 650; }
.card .head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 10px; }
.hint { font-size: 12px; color: var(--text-3); }

.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 14px; }
.tile { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 13px 15px; }
.tile .lbl { font-size: 12px; color: var(--text-2); }
.tile .num { font-size: 25px; font-weight: 650; font-family: ui-monospace, Consolas, monospace; margin-top: 4px; }
.tile.hero .num { font-size: 40px; line-height: 1.1; }
.tile .sub2 { font-size: 11.5px; color: var(--text-3); margin-top: 5px; }
.meter { margin-top: 10px; height: 8px; border-radius: 4px; background: var(--accent-soft); overflow: hidden; }
.meter > div { height: 100%; background: var(--accent); border-radius: 4px; transition: width .3s; }

.badge { display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); color: var(--text-2); white-space: nowrap; }
.badge.ok { color: var(--ok); background: var(--ok-soft); border-color: transparent; }
.badge.warn { color: var(--warn); background: var(--warn-soft); border-color: transparent; }
.badge.err { color: var(--err); background: var(--err-soft); border-color: transparent; }
.badge.acc { color: var(--accent); background: var(--accent-soft); border-color: transparent; }

button { font: inherit; cursor: pointer; color: inherit; border: 1px solid var(--border-strong); background: var(--surface); border-radius: 9px; padding: 6px 13px; font-size: 13px; white-space: nowrap; }
button:hover { border-color: var(--accent); }
button.small { padding: 4px 10px; font-size: 12px; border-radius: 7px; }
.seg { display: inline-flex; gap: 2px; border: 1px solid var(--border); border-radius: 8px; padding: 2px; }
.seg button { border: 0; border-radius: 6px; background: transparent; padding: 4px 12px; font-size: 12.5px; color: var(--text-2); }
.seg button[aria-pressed="true"] { background: var(--accent); color: #fff; }

table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
th { color: var(--text-3); font-weight: 600; white-space: nowrap; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
td.cmd { font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; word-break: break-all; }
.empty { color: var(--text-3); font-size: 13px; padding: 18px 16px; text-align: center; }
.pre-box { background: var(--bg); border: 1px solid var(--border); border-radius: 9px; padding: 10px 12px; font-size: 12px; color: var(--text-2); line-height: 1.7; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, Consolas, monospace; margin: 0; }
.foot-note { color: var(--text-3); font-size: 12px; margin-top: 4px; }

svg { display: block; width: 100%; height: auto; }
.tick { font-size: 11px; fill: var(--text-3); font-variant-numeric: tabular-nums; }
.cap-label { font-size: 11px; fill: var(--text-2); font-variant-numeric: tabular-nums; }
.grid-l { stroke: var(--border); stroke-width: 1; }
.base-l { stroke: var(--border-strong); stroke-width: 1; }
.bar { fill: var(--accent); }
.bar:hover, .bar:focus-visible { opacity: .82; outline: none; }
.hit { fill: transparent; }
.hit:focus-visible { outline: none; }
.cat-label { font-size: 12px; fill: var(--text-2); }
.bar-val { font-size: 12px; fill: var(--text-2); font-variant-numeric: tabular-nums; }
.viz-tip { position: fixed; pointer-events: none; z-index: 10; display: none; background: var(--surface); border: 1px solid var(--border-strong); border-radius: 9px; padding: 8px 10px; font-size: 12px; box-shadow: var(--shadow); max-width: 320px; }
.viz-tip .tv { font-size: 15px; font-weight: 650; color: var(--text); font-variant-numeric: tabular-nums; }
.viz-tip .tl { color: var(--text-2); margin-top: 2px; word-break: break-all; }`;

/** Palette bootstrap: apply pre-paint, then live-sync with the parent console. */
const BOOTSTRAP_SCRIPT = `<script>
try {
  document.documentElement.setAttribute('data-palette', localStorage.getItem('aimux-palette') || 'auto');
} catch (e) { document.documentElement.setAttribute('data-palette', 'auto'); }
if (window.self !== window.top) document.addEventListener('DOMContentLoaded', function () { document.body.classList.add('inframe'); });
window.addEventListener('storage', function (e) {
  if (e.key === 'aimux-palette') document.documentElement.setAttribute('data-palette', e.newValue || 'auto');
});
</script>`;

/** Full HTML document for a plugin data page. */
export function pageShell({ title, css = '', body = '', script = '' }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · aimux</title>
${BOOTSTRAP_SCRIPT}
<style>
${PAGE_TOKENS_CSS}
${PAGE_BASE_CSS}
${css}
</style>
</head>
<body>
${body}
${script}
</body>
</html>`;
}
