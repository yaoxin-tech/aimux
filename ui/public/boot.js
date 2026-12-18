/* aimux desktop boot & recovery screen (CSP-safe external script, zero deps). */
(function () {
  'use strict';

  try {
    var cachedTheme = window.localStorage.getItem('aimux-ui-theme');
    if (cachedTheme === 'light' || cachedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', cachedTheme);
    }
  } catch (_) { /* storage may be disabled */ }

  var internals = window.__TAURI_INTERNALS__;
  var startingView = document.getElementById('view-starting');
  var failedView = document.getElementById('view-failed');
  var elapsedEl = document.getElementById('elapsed');
  var errorTextEl = document.getElementById('error-text');
  var failReasonEl = document.getElementById('fail-reason');
  var retryBtn = document.getElementById('btn-retry');
  var copyBtn = document.getElementById('btn-copy');

  var logsDir = '';
  var currentError = '';
  var navigated = false;
  var retrying = false;
  var timer = null;

  function invoke(cmd, args) {
    if (!internals || typeof internals.invoke !== 'function') return Promise.resolve(null);
    try {
      return Promise.resolve(internals.invoke(cmd, args)).catch(function (err) {
        if (cmd === 'restart_dashboard') {
          failReasonEl.textContent = '重启失败：' + (err && err.message ? err.message : String(err || '桌面壳无响应'));
        }
        return null;
      });
    } catch (err) {
      if (cmd === 'restart_dashboard') {
        failReasonEl.textContent = '重启失败：' + String(err);
      }
      return Promise.resolve(null);
    }
  }

  function applyTheme(theme) {
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.setAttribute('data-theme', theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  function scheduleNext(phase) {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(poll, phase === 'failed' ? 1800 : 350);
  }

  function applyState(state) {
    if (!state || navigated) return;
    applyTheme(state.theme);
    document.documentElement.setAttribute('data-maximized', state.maximized ? 'true' : 'false');
    if (typeof state.logsDir === 'string') logsDir = state.logsDir;

    if (state.phase === 'ready' && typeof state.url === 'string' && state.url) {
      navigated = true;
      if (timer) window.clearTimeout(timer);
      window.location.replace(state.url);
      return;
    }

    if (state.phase === 'failed') {
      startingView.hidden = true;
      failedView.hidden = false;
      var message = typeof state.message === 'string' && state.message.trim()
        ? state.message.trim()
        : '本地管理服务未能启动';
      var detail = typeof state.detail === 'string' ? state.detail.trim() : '';
      currentError = detail ? message + '\n\n' + detail : message;
      errorTextEl.textContent = currentError;
      var firstLine = message.split('\n').filter(function (l) { return l.trim(); })[0] || message;
      failReasonEl.textContent = firstLine.length > 120 ? firstLine.slice(0, 117) + '…' : firstLine;
      if (!retrying) setRetrying(false);
      scheduleNext('failed');
      return;
    }

    startingView.hidden = false;
    failedView.hidden = true;
    var elapsedMs = typeof state.elapsedMs === 'number' ? state.elapsedMs : 0;
    if (elapsedMs >= 4000) {
      elapsedEl.textContent = '已等待 ' + Math.floor(elapsedMs / 1000) + ' 秒，首次启动或系统繁忙时可能稍慢…';
    } else {
      elapsedEl.textContent = '';
    }
    scheduleNext('starting');
  }

  function poll() {
    invoke('get_boot_state').then(function (state) {
      if (state) {
        applyState(state);
      } else {
        // Outside Tauri (e.g. plain browser preview): keep the branded screen
        // usable and re-check periodically instead of throwing.
        scheduleNext('starting');
      }
    });
  }

  function setRetrying(busy) {
    retrying = busy;
    retryBtn.disabled = busy;
    retryBtn.querySelector('span').textContent = busy ? '正在重新启动…' : '重新启动服务';
  }

  function controlWindow(action) {
    void invoke('window_control', { action: action }).then(function () {
      if (action !== 'close') void poll();
    });
  }

  document.getElementById('btn-min').addEventListener('click', function () { controlWindow('minimize'); });
  document.getElementById('btn-max').addEventListener('click', function () { controlWindow('toggle-maximize'); });
  document.getElementById('btn-close').addEventListener('click', function () { controlWindow('close'); });

  document.getElementById('titlebar').addEventListener('dblclick', function (event) {
    if (event.target.closest && event.target.closest('button')) return;
    controlWindow('toggle-maximize');
  });

  retryBtn.addEventListener('click', function () {
    if (retrying) return;
    setRetrying(true);
    failReasonEl.textContent = '';
    elapsedEl.textContent = '正在重新拉起本地管理服务…';
    invoke('restart_dashboard').then(function (result) {
      retrying = false;
      if (result === null && !internals) {
        failReasonEl.textContent = '当前环境不支持原生重启，请从系统托盘重试或重新打开客户端。';
      }
      scheduleNext('starting');
    });
  });

  document.getElementById('btn-logs').addEventListener('click', function () {
    if (logsDir) void invoke('open_local_path', { path: logsDir });
  });

  copyBtn.addEventListener('click', function () {
    var text = currentError || failReasonEl.textContent || '';
    function done(ok) {
      copyBtn.textContent = ok ? '已复制' : '复制失败';
      window.setTimeout(function () { copyBtn.textContent = '复制错误详情'; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  });

  function fallbackCopy(text, done) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      done(ok);
    } catch (_) {
      done(false);
    }
  }

  document.getElementById('btn-quit').addEventListener('click', function () {
    void invoke('quit_app');
  });

  window.addEventListener('aimux:boot-state', function (event) {
    if (event.detail) applyState(event.detail);
  });
  window.addEventListener('aimux:window-state', function (event) {
    if (event.detail && typeof event.detail.maximized === 'boolean') {
      var maxed = event.detail.maximized;
      document.documentElement.setAttribute('data-maximized', maxed ? 'true' : 'false');
      var maxBtn = document.getElementById('btn-max');
      maxBtn.title = maxed ? '还原' : '最大化';
      maxBtn.setAttribute('aria-label', maxed ? '还原窗口' : '最大化窗口');
    }
  });

  poll();
})();
