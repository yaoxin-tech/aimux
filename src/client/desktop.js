/**
 * Desktop mode: serve the dashboard on loopback and open it in an app-mode
 * browser window (Edge/Chrome `--app=`) — a standalone desktop window with no
 * address bar or tabs and its own taskbar entry, without bundling a runtime.
 *
 * On Windows, launching msedge.exe while Edge is already running hands the
 * window off to the existing browser process and the launcher exits at once.
 * We therefore keep the server alive via a lightweight page heartbeat and shut
 * down once the app window stops heartbeating.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { which } from './hosts/detect.js';

const WIN_CANDIDATES = [
  ['Edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
  ['Edge', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'],
  ['Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['Chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
];
const MAC_CANDIDATES = [
  ['Edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  ['Chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
];
const LINUX_BINS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];

export function findAppBrowser(env = process.env) {
  if (process.platform === 'win32') {
    for (const [name, p] of WIN_CANDIDATES) {
      if (fs.existsSync(p)) return { name, bin: p };
    }
  } else if (process.platform === 'darwin') {
    for (const [name, p] of MAC_CANDIDATES) {
      if (fs.existsSync(p)) return { name, bin: p };
    }
  } else {
    for (const b of LINUX_BINS) {
      const found = which(b, env);
      if (found) return { name: path.basename(found), bin: found };
    }
  }
  return null;
}

export function desktopAppUrl(url) {
  const parsed = new URL(url);
  parsed.searchParams.set('aimux_desktop', '1');
  return parsed.toString();
}

export function openAppWindow(browser, url) {
  return spawn(browser.bin, [`--app=${desktopAppUrl(url)}`, '--new-window'], { stdio: 'ignore' });
}

/**
 * Check whether an aimux dashboard is already serving on `port`. Reusing a
 * healthy instance avoids EADDRINUSE falling back to a random ephemeral port
 * while Edge restores/focuses an older `--app=http://127.0.0.1:<port>` window.
 * Returns `{ url, version }` when healthy, or `null`.
 */
export async function probeExistingDashboard(port, { timeoutMs = 900 } = {}) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const base = `http://127.0.0.1:${port}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetch(`${base}/api/health`, { signal: controller.signal, cache: 'no-store' });
    if (res.status === 404) {
      // Older aimux server without /api/health.
      res = await fetch(`${base}/api/dashboard/overview`, { signal: controller.signal, cache: 'no-store' });
    }
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return body?.ok === true ? { url: base, version: body.version || null } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tracks the app-mode window lifetime via /api/desktop/heartbeat.
 * Exits when the window stops heartbeating (or never connects within grace).
 */
export function createDesktopSession({
  idleMs = 10000,
  startupGraceMs = 25000,
  pollMs = 1000,
  now = () => Date.now(),
} = {}) {
  const startedAt = now();
  let lastSeen = 0;
  let closed = false;

  const isExpired = () => {
    if (closed) return true;
    if (lastSeen > 0) return now() - lastSeen > idleMs;
    return now() - startedAt > startupGraceMs;
  };

  return {
    touch() {
      lastSeen = now();
    },
    isExpired,
    close() {
      closed = true;
    },
    waitForClose(child) {
      return new Promise((resolve) => {
        const finish = (reason) => {
          if (closed) return;
          closed = true;
          clearInterval(timer);
          resolve(reason);
        };
        const timer = setInterval(() => {
          if (isExpired()) finish('window-closed');
        }, pollMs);
        timer.unref?.();
        // If the browser process never opened a window (e.g. exited with an
        // error before any heartbeat), don't wait the full startup grace.
        child?.once?.('exit', (code) => {
          if (code && lastSeen === 0) finish(`browser-exit-${code}`);
        });
      });
    },
  };
}
