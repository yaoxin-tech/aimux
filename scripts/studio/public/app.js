/* aimux Desktop Studio — zero-dependency controller (CSP-safe external module). */
(function () {
  'use strict';

  var token = new URLSearchParams(window.location.search).get('token') || '';
  var overview = null;
  var currentSpec = 'keep';
  var selectedBranch = '';
  var selectedTag = '';
  var lastSeq = 0;
  var lastTaskId = null;
  var lastStatus = 'idle';
  var pendingConfirm = null;
  var logLines = [];
  var lastRunDryRun = false;
  var cloudPollTimer = null;
  var cloudPollCount = 0;
  var cloudLogsRunUrl = '';
  var cloudLogsKey = '';
  var cloudLogsState = '';
  var cloudLogsMode = 'auto';
  var cloudLogsLoading = false;
  var cloudConsoleRunKey = '';
  var cloudConsoleLines = [];
  var cloudLastPayload = null;
  var cloudStepsCollapsed = false;

  var $ = function (id) { return document.getElementById(id); };
  var logView = $('logView');
  var banner = $('banner');

  function api(path, options) {
    var opts = options || {};
    opts.headers = Object.assign({ 'x-aimux-studio-token': token }, opts.headers || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok && !data.error) data.error = 'HTTP ' + res.status;
        return data;
      });
    });
  }

  function setHealth(id, state, text) {
    var el = $(id);
    el.className = 'health-card ' + state;
    el.querySelector('small').textContent = text;
  }

  function bumpVersion(version, spec) {
    var parts = String(version || '0.0.0').split('-')[0].split('.').map(Number);
    if (spec === 'keep') return parts.join('.');
    if (spec === 'major') return (parts[0] + 1) + '.0.0';
    if (spec === 'minor') return parts[0] + '.' + (parts[1] + 1) + '.0';
    return parts[0] + '.' + parts[1] + '.' + ((parts[2] || 0) + 1);
  }

  function updateVersionPreview() {
    if (!overview) return;
    var el = $('versionPreview');
    document.querySelector('.segmented').classList.toggle('disabled', Boolean(selectedTag));
    if (selectedTag) {
      el.textContent = selectedTag + '（已有标签：本地出包将检出该标签并自动切回；云端发布为补推该标签）';
      return;
    }
    if (currentSpec === 'keep') {
      el.textContent = 'v' + overview.version + '（保持当前版本，不修改版本号）';
    } else {
      el.textContent = 'v' + overview.version + ' → v' + bumpVersion(overview.version, currentSpec) + '（内置插件自动同步）';
    }
  }

  function renderSourceOptions(data) {
    var branchSel = $('selectBranch');
    var branches = data.git.branches && data.git.branches.length ? data.git.branches : (data.git.branch ? [data.git.branch] : []);
    var prevBranch = selectedBranch || branchSel.value || data.git.branch;
    branchSel.textContent = '';
    if (!branches.length) {
      var opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '当前分支（待首次提交）';
      branchSel.appendChild(opt);
      selectedBranch = '';
    } else {
      branches.forEach(function (b) {
        var o = document.createElement('option');
        o.value = b;
        o.textContent = b + (b === data.git.branch ? '（当前）' : '');
        branchSel.appendChild(o);
      });
      selectedBranch = branches.indexOf(prevBranch) >= 0 ? prevBranch : (data.git.branch || branches[0]);
      branchSel.value = selectedBranch;
    }
    var activeBranch = selectedBranch || data.git.branch;
    var isNonMain = activeBranch && activeBranch !== 'main' && activeBranch !== 'master';
    $('branchHint').hidden = !isNonMain;
    if (isNonMain) $('branchHint').textContent = '提示：当前选择的是非主分支 ' + activeBranch + '，将按你的选择从该分支发布。';

    var tagSel = $('selectTag');
    var prevTag = selectedTag;
    tagSel.textContent = '';
    var newOpt = document.createElement('option');
    newOpt.value = '';
    newOpt.textContent = '新建标签（按版本自动生成 desktop-v*）';
    tagSel.appendChild(newOpt);
    (data.git.tags || []).forEach(function (t) {
      var o = document.createElement('option');
      o.value = t;
      o.textContent = '已有标签：' + t;
      tagSel.appendChild(o);
    });
    selectedTag = (data.git.tags || []).indexOf(prevTag) >= 0 ? prevTag : '';
    tagSel.value = selectedTag;
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
  }

  function renderOverview(data) {
    overview = data;
    $('versionBadge').textContent = 'v' + data.version;
    setHealth('hcNode', data.node.ok ? 'ok' : 'bad', data.node.version + (data.node.ok ? '' : '（需 >= 18）'));
    setHealth('hcRust', data.rust.ok ? 'ok' : 'warn', data.rust.ok ? data.rust.cargoVersion.replace('cargo ', 'cargo ') : data.rust.error);
    setHealth('hcGit', data.git.ok && data.git.hasCommits ? (data.git.dirtyCount ? 'warn' : 'ok') : 'warn',
      !data.git.ok
        ? '非 Git 仓库（仅支持本地模式）'
        : (!data.git.hasCommits
          ? ('分支 ' + data.git.branch + ' · 待首次提交')
          : ('分支 ' + data.git.branch + (data.git.dirtyCount ? ' · ' + data.git.dirtyCount + ' 项未提交' : ' · 干净'))));
    setHealth('hcRemote', data.git.repo ? 'ok' : 'warn', data.git.repo ? data.git.repo : '未识别 GitHub 仓库（发布前需配置）');
    setHealth('hcBackend', data.dashboardUp ? 'ok' : 'idle', data.dashboardUp ? '运行中 · 健康' : '未运行');
    setHealth('hcVite', data.viteUp ? 'ok' : 'idle', data.viteUp ? '运行中' : '未运行');

    var list = $('artifactList');
    list.textContent = '';
    $('bundleDirText').textContent = data.paths.bundleDir;
    $('bundleDirText').title = data.paths.bundleDir;
    if (!data.installers.length) {
      var empty = document.createElement('li');
      empty.className = 'muted';
      empty.textContent = '暂无产物，点击「开始打包」生成 MSI / EXE';
      list.appendChild(empty);
    } else {
      data.installers.forEach(function (file) {
        var li = document.createElement('li');
        var name = document.createElement('span');
        name.className = 'file-name';
        name.title = file.path;
        name.textContent = file.name + ' (' + formatSize(file.sizeBytes) + ')';
        var openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.textContent = '定位';
        openBtn.addEventListener('click', function () {
          api('/api/open', { method: 'POST', body: { target: 'file', path: file.path } });
        });
        li.appendChild(name);
        li.appendChild(openBtn);
        list.appendChild(li);
      });
    }
    if (!$('inputBaseUrl').value && data.git.repo) {
      $('inputBaseUrl').value = 'https://github.com/' + data.git.repo + '/releases/latest/download';
    }
    if (document.activeElement !== $('inputGithubRepo')) {
      $('inputGithubRepo').value = data.git.repo || '';
    }
    $('btnSaveRemote').textContent = data.git.repo ? '更新' : '保存';
    $('remoteHint').textContent = !data.git.ok
      ? '当前目录尚未 git init，保存时可一并初始化'
      : (data.git.remoteUrl ? '当前：' + data.git.remoteUrl : '未设置 origin，保存后自动写入');
    renderSourceOptions(data);
    updateVersionPreview();
  }

  function refreshOverview() {
    $('btnRefresh').disabled = true;
    return api('/api/overview').then(function (data) {
      if (data.ok) renderOverview(data);
    }).catch(function (err) {
      showBanner('error', '体检失败：' + err.message);
    }).finally(function () {
      $('btnRefresh').disabled = false;
    });
  }

  function showBanner(kind, text) {
    banner.hidden = !text;
    banner.className = 'banner ' + kind;
    banner.textContent = text || '';
  }

  function appendConsoleLines(lines) {
    if (!lines.length) return;
    var nearBottom = logView.scrollHeight - logView.scrollTop - logView.clientHeight < 60;
    lines.forEach(function (line) { logLines.push(line); });
    if (logLines.length > 2000) logLines = logLines.slice(-2000);
    logView.textContent = logLines.join('\n');
    if (nearBottom) logView.scrollTop = logView.scrollHeight;
  }

  function appendLogs(lines) {
    if (!lines.length) return;
    lines.forEach(function (entry) {
      lastSeq = Math.max(lastSeq, entry.seq);
    });
    appendConsoleLines(lines.map(function (entry) { return entry.text; }));
  }

  function resetCloudConsole() {
    cloudConsoleRunKey = '';
    cloudConsoleLines = [];
    cloudLastPayload = null;
  }

  function updateTaskUi(task) {
    var pill = $('taskPill');
    if (!task) {
      pill.className = 'pill idle';
      pill.textContent = '空闲';
      $('btnStop').disabled = true;
      setButtonsDisabled(false);
      return;
    }
    if (task.id !== lastTaskId) {
      lastTaskId = task.id;
      lastSeq = 0;
      logLines = [];
      logView.textContent = '';
      resetCloudConsole();
      showBanner('', '');
    }
    appendLogs(task.logs || []);
    $('taskLabel').textContent = task.label + ' · 开始于 ' + new Date(task.startedAt).toLocaleTimeString();
    var running = task.status === 'running';
    pill.className = 'pill ' + task.status;
    pill.textContent = running ? '运行中' : ({ succeeded: '已完成', failed: '失败', stopped: '已停止' }[task.status] || task.status);
    $('btnStop').disabled = !running;
    setButtonsDisabled(running);

    if (task.status !== lastStatus) {
      if (task.status === 'succeeded') {
        var msg = '任务完成：' + task.label + (task.longRunning ? '（窗口已关闭）' : '');
        if (task.action === 'release' && !lastRunDryRun) {
          msg = '标签已推送，GitHub Actions 正在云端构建（约 5–15 分钟），尚未完成发布。本地制品目录：' + (overview && overview.paths ? overview.paths.bundleDir : '');
          showBanner('info', msg);
          refreshOverview();
          checkCloudStatus(true);
        } else {
          if (!task.longRunning && task.action !== 'dev' && overview && overview.paths && overview.paths.bundleDir) {
            msg += '。本地制品目录：' + overview.paths.bundleDir;
          }
          showBanner('success', msg);
          refreshOverview();
        }
      } else if (task.status === 'failed') {
        showBanner('error', '任务失败（退出码 ' + task.exitCode + '），请查看下方日志定位原因。');
      } else if (task.status === 'stopped') {
        showBanner('info', '任务已由用户停止。');
      }
      lastStatus = task.status;
    }
  }

  function setButtonsDisabled(disabled) {
    document.querySelectorAll('[data-run]').forEach(function (btn) { btn.disabled = disabled; });
  }

  function pollTask() {
    return api('/api/task?since=' + lastSeq).then(function (data) {
      if (data.ok) updateTaskUi(data.task);
    }).catch(function () { /* transient poll failure — retry next tick */ });
  }

  function checkCloudStatus(auto) {
    if (cloudPollTimer) { window.clearTimeout(cloudPollTimer); cloudPollTimer = null; }
    var row = $('cloudStatusRow');
    var text = $('cloudStatusText');
    var link = $('cloudStatusLink');
    if (!overview || !overview.git.repo) {
      row.hidden = true;
      if (!auto) showBanner('error', '请先保存 GitHub 远程仓库');
      return;
    }
    row.hidden = false;
    row.className = 'cloud-status';
    text.textContent = '正在查询 GitHub Actions 构建状态…';
    link.href = 'https://github.com/' + overview.git.repo + '/actions';
    return api('/api/release/status').then(function (res) {
      var target = res.runUrl || res.actionsUrl || link.href;
      link.href = target;
      link.textContent = res.state === 'success' ? '打开下载页' : '打开 Actions';
      if (res.state === 'success') {
        row.className = 'cloud-status success';
        text.textContent = '✓ ' + res.message + '（云端制品与客户端升级源已就绪）';
        showBanner('success', res.message + '：' + (res.releaseUrl || ''));
        loadCloudLogs(target, 'success', false);
        return;
      }
      if (res.state === 'failed') {
        row.className = 'cloud-status error';
        text.textContent = '✕ ' + res.message;
        showBanner('error', res.message + '：' + target);
        loadCloudLogs(target, 'failed', false);
        return;
      }
      if (res.state === 'running') {
        row.className = 'cloud-status info';
        text.textContent = '● ' + res.message + '（下方实时显示打包步骤与日志）';
        loadCloudLogs(target, 'running', cloudLogsKey ? 'silent' : false);
        if (auto && cloudPollCount < 40) {
          cloudPollCount += 1;
          cloudPollTimer = window.setTimeout(function () { checkCloudStatus(true); }, 15000);
        }
        return;
      }
      hideCloudLogs();
      row.className = 'cloud-status';
      text.textContent = res.message;
    }).catch(function (err) {
      row.className = 'cloud-status';
      text.textContent = '查询构建状态失败：' + err.message;
    });
  }

  function hideCloudLogs() {
    cloudLogsRunUrl = '';
    cloudLogsKey = '';
    cloudLogsState = '';
    cloudLogsMode = 'auto';
    resetCloudConsole();
    $('cloudLogsPanel').hidden = true;
  }

  function renderCloudSteps(steps) {
    var box = $('cloudSteps');
    box.textContent = '';
    if (!steps || !steps.length) {
      box.hidden = true;
      return;
    }
    box.hidden = cloudStepsCollapsed;
    steps.forEach(function (step) {
      var chip = document.createElement('span');
      var cls = step.conclusion === 'success' ? 'success'
        : (step.conclusion === 'failure' || step.conclusion === 'cancelled' || step.conclusion === 'timed_out' ? 'failure'
          : (step.status === 'in_progress' ? 'in_progress' : ''));
      chip.className = 'cloud-step' + (cls ? ' ' + cls : '');
      var icon = cls === 'success' ? '✓ ' : (cls === 'failure' ? '✕ ' : (cls === 'in_progress' ? '● ' : '○ '));
      chip.textContent = icon + step.name;
      box.appendChild(chip);
    });
  }

  function buildCloudLogBlock(res) {
    var lines = ['── 云端构建日志 · ' + (res.tag || '') + ' · ' + (res.jobName || 'windows-installer') + ' ──'];
    if (res.steps && res.steps.length && !res.logs) {
      lines.push('当前步骤：' + res.steps.map(function (s) {
        return (s.conclusion === 'success' ? '✓ ' : (s.conclusion === 'failure' ? '✕ ' : (s.status === 'in_progress' ? '● ' : '○ '))) + s.name;
      }).join('  '));
    }
    if (res.failedSteps && res.failedSteps.length) lines.push('失败步骤：' + res.failedSteps.join('、'));
    if (res.logs) {
      lines = lines.concat(res.logs.split('\n'));
      if (res.truncated) {
        lines.push(cloudLogsMode === 'full'
          ? '（日志超过 500 KB，已截取首尾）'
          : (res.state === 'failed' ? '（已提取关键错误片段，点击上方「完整日志」查看全部）' : '（已展示日志尾部，点击上方「完整日志」查看全部）'));
      }
    } else if (res.logsPending) {
      lines.push('GitHub 正在云端打包，日志归档后自动输出到此处（每 15 秒刷新步骤进度）…');
    } else {
      lines.push(res.message || '暂未获取到日志内容，请点击「打开 Actions」查看。');
    }
    return lines;
  }

  function stepChanges(prevSteps, nextSteps) {
    var prevMap = {};
    (prevSteps || []).forEach(function (s) { prevMap[s.name] = s.status + ':' + (s.conclusion || ''); });
    var out = [];
    (nextSteps || []).forEach(function (s) {
      var sig = s.status + ':' + (s.conclusion || '');
      if (prevMap[s.name] === sig) return;
      if (s.conclusion === 'success') out.push('[cloud] ✓ ' + s.name);
      else if (s.conclusion === 'failure' || s.conclusion === 'cancelled') out.push('[cloud] ✕ ' + s.name + '（' + s.conclusion + '）');
      else if (s.status === 'in_progress') out.push('[cloud] ● 开始执行：' + s.name);
    });
    return out;
  }

  function syncCloudToConsole(res, forceReset) {
    var key = String(res.runId || '') + '|' + res.state + '|' + cloudLogsMode;
    var nextLines = buildCloudLogBlock(res);
    var prev = cloudLastPayload;
    var isNewBlock = forceReset || key !== cloudConsoleRunKey;

    if (isNewBlock) {
      appendConsoleLines((logLines.length ? [''] : []).concat(nextLines));
      cloudConsoleRunKey = key;
      cloudConsoleLines = nextLines;
      cloudLastPayload = res;
      return;
    }

    var oldLines = cloudConsoleLines;
    var prefix = 0;
    while (prefix < oldLines.length && prefix < nextLines.length && oldLines[prefix] === nextLines[prefix]) prefix += 1;
    var suffix = 0;
    while (
      suffix < oldLines.length - prefix
      && suffix < nextLines.length - prefix
      && oldLines[oldLines.length - 1 - suffix] === nextLines[nextLines.length - 1 - suffix]
    ) suffix += 1;
    var added = nextLines.slice(prefix, nextLines.length - suffix);
    var changes = prev ? stepChanges(prev.steps, res.steps) : [];
    if (changes.length || added.length) {
      appendConsoleLines(changes.concat(added));
    }
    cloudConsoleLines = nextLines;
    cloudLastPayload = res;
  }

  function loadCloudLogs(runUrl, state, force) {
    if (cloudLogsLoading) return;
    var key = runUrl + '|' + state + '|' + cloudLogsMode;
    if (!force && cloudLogsKey === key && cloudLastPayload && state !== 'running') {
      $('cloudLogsPanel').hidden = false;
      return;
    }
    var silent = force === 'silent';
    cloudLogsLoading = true;
    cloudLogsRunUrl = runUrl;
    cloudLogsState = state;
    var panel = $('cloudLogsPanel');
    panel.hidden = false;
    if (!silent) {
      $('cloudLogsTitle').textContent = '云端构建日志（正在拉取…）';
      if (!cloudLastPayload) $('cloudSteps').hidden = true;
      $('btnFullCloudLogs').hidden = true;
    }
    api('/api/release/logs?mode=' + encodeURIComponent(cloudLogsMode)).then(function (res) {
      if (!res.ok || (res.state !== 'running' && res.state !== 'success' && res.state !== 'failed')) {
        hideCloudLogs();
        return;
      }
      if (res.state !== state) {
        cloudLogsKey = '';
        checkCloudStatus(false);
        return;
      }
      cloudLogsKey = key;
      renderCloudSteps(res.steps);
      var stateLabel = res.state === 'success' ? '（已完成）' : (res.state === 'running' ? '（构建中）' : '');
      $('cloudLogsTitle').textContent = '云端构建日志' + stateLabel + (res.jobName ? ' · ' + res.jobName : '');
      $('btnFullCloudLogs').hidden = res.state === 'running' || Boolean(res.needsAuth) || !res.logs;
      $('btnFullCloudLogs').textContent = cloudLogsMode === 'full' ? '返回精简视图' : '完整日志';
      $('cloudLogsHint').textContent = res.needsAuth
        ? (res.message || '未检测到本机 GitHub 凭据，请点击「打开 Actions」查看')
        : '云端步骤与打包日志已同步输出到下方「任务日志」';
      syncCloudToConsole(res, force === true);
    }).catch(function (err) {
      if (!silent) $('cloudLogsHint').textContent = '拉取云端日志失败：' + err.message + '，请点击「打开 Actions」查看。';
    }).finally(function () {
      cloudLogsLoading = false;
    });
  }

  function startTask(action, extra) {
    lastRunDryRun = action === 'release' && Boolean(extra && extra.dryRun);
    if (cloudPollTimer) { window.clearTimeout(cloudPollTimer); cloudPollTimer = null; }
    hideCloudLogs();
    showBanner('info', '正在启动任务…');
    return api('/api/run', { method: 'POST', body: Object.assign({ action: action }, extra || {}) }).then(function (res) {
      if (!res.ok) {
        showBanner('error', res.error || '启动失败');
        return;
      }
      showBanner('', '');
      pollTask();
    });
  }

  function askConfirm(title, body, okText, onOk) {
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    $('btnConfirmOk').textContent = okText || '确认';
    pendingConfirm = onOk;
    $('confirmDialog').showModal();
  }

  function saveRemote() {
    var input = $('inputGithubRepo').value.trim();
    if (!input) {
      showBanner('error', '请先填写 GitHub 仓库，例如 owner/repo 或 git@github.com:owner/repo.git');
      $('inputGithubRepo').focus();
      return;
    }
    var needInit = Boolean(overview && !overview.git.ok);
    var doSave = function () {
      $('btnSaveRemote').disabled = true;
      api('/api/git/remote', { method: 'POST', body: { input: input, init: needInit } }).then(function (res) {
        if (!res.ok) {
          showBanner('error', res.error || '保存 GitHub 远程失败');
          return;
        }
        showBanner('success', 'GitHub 远程已保存：' + res.repo + (res.pkgUpdated ? '（已同步 package.json 更新源）' : ''));
        refreshOverview();
      }).catch(function (err) {
        showBanner('error', '保存失败：' + err.message);
      }).finally(function () {
        $('btnSaveRemote').disabled = false;
      });
    };
    if (needInit) {
      askConfirm(
        '初始化 Git 仓库并关联远程？',
        '当前目录尚未初始化 Git。保存时将执行 git init、把 origin 设为 ' + input + '，并更新 package.json 的 repository 字段（不会自动提交或推送代码）。',
        '初始化并保存',
        doSave
      );
    } else {
      doSave();
    }
  }

  function handleAction(kind) {
    var skipBuild = $('optSkipTestsBuild').checked;
    var skipLocal = $('optSkipTestsBuild').checked;
    var baseUrl = $('inputBaseUrl').value.trim();
    if (kind === 'dev' || kind === 'app-window' || kind === 'dashboard' || kind === 'build') {
      startTask(kind, { skipTests: skipBuild });
      return;
    }
    if (kind === 'release-dry') {
      startTask('release', { spec: currentSpec, tag: selectedTag, branch: selectedBranch, dryRun: true });
      return;
    }
    if (kind === 'release-local') {
      startTask('release', { local: true, spec: currentSpec, tag: selectedTag, skipTests: skipLocal, baseUrl: baseUrl });
      return;
    }
    if (kind === 'release-cloud') {
      var current = overview ? overview.version : '0.0.0';
      var next = selectedTag ? selectedTag.replace(/^desktop-v/, '') : bumpVersion(current, currentSpec);
      var repo = overview && overview.git.repo ? overview.git.repo : '（未识别 GitHub 仓库，请先在上方配置）';
      var targetBranch = selectedBranch || (overview && overview.git.branch) || '';
      var body;
      if (selectedTag) {
        body = '将推送已有标签 ' + selectedTag + ' 到 ' + repo + '（不会修改版本号或创建提交）。如果远程已存在同名标签，将强制覆盖并重新触发云端构建。';
      } else if (currentSpec === 'keep') {
        body = '将保持 package.json 版本不变（v' + current + '），创建并推送标签 desktop-v' + next +
          ' 到 ' + repo + '。如果本地或远程已存在同名标签，将自动覆盖为当前提交（版本号不变），并重新触发 GitHub Actions 构建。';
      } else {
        body = '将自动把 package.json 从 v' + current + ' 升至 v' + next +
          '、同步全部内置插件版本、创建 release 提交并推送标签 desktop-v' + next + ' 到 ' + repo +
          '。推送后由 GitHub Actions 自动构建安装包与更新清单，已安装用户可在「维护」页检查升级。';
      }
      if (targetBranch) body = '发布分支：' + targetBranch + '。\n' + body;
      askConfirm('发布 aimux v' + next + ' 到 GitHub Releases？', body, '确认发布', function () {
        startTask('release', { spec: currentSpec, tag: selectedTag, branch: selectedBranch });
      });
    }
  }

  document.querySelectorAll('[data-run]').forEach(function (btn) {
    btn.addEventListener('click', function () { handleAction(btn.getAttribute('data-run')); });
  });
  document.querySelectorAll('[data-spec]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      currentSpec = btn.getAttribute('data-spec');
      document.querySelectorAll('[data-spec]').forEach(function (b) {
        var active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-checked', active ? 'true' : 'false');
      });
      updateVersionPreview();
    });
  });

  $('btnConfirmCancel').addEventListener('click', function () { pendingConfirm = null; $('confirmDialog').close(); });
  $('btnConfirmOk').addEventListener('click', function () {
    var fn = pendingConfirm;
    pendingConfirm = null;
    $('confirmDialog').close();
    if (fn) fn();
  });
  $('btnSaveRemote').addEventListener('click', saveRemote);
  $('inputGithubRepo').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); saveRemote(); }
  });
  $('selectBranch').addEventListener('change', function (e) {
    selectedBranch = e.target.value;
    var isNonMain = selectedBranch && selectedBranch !== 'main' && selectedBranch !== 'master';
    $('branchHint').hidden = !isNonMain;
    if (isNonMain) $('branchHint').textContent = '提示：当前选择的是非主分支 ' + selectedBranch + '，将按你的选择从该分支发布。';
  });
  $('selectTag').addEventListener('change', function (e) {
    selectedTag = e.target.value;
    updateVersionPreview();
  });
  $('btnRefresh').addEventListener('click', refreshOverview);
  $('btnCheckCloud').addEventListener('click', function () { cloudPollCount = 0; checkCloudStatus(false); });
  $('btnRefreshCloudLogs').addEventListener('click', function () {
    cloudLogsMode = 'auto';
    loadCloudLogs(cloudLogsRunUrl, cloudLogsState, true);
  });
  $('btnFullCloudLogs').addEventListener('click', function () {
    cloudLogsMode = cloudLogsMode === 'full' ? 'auto' : 'full';
    loadCloudLogs(cloudLogsRunUrl, cloudLogsState, true);
  });
  $('btnToggleCloudLogs').addEventListener('click', function () {
    cloudStepsCollapsed = !cloudStepsCollapsed;
    $('cloudSteps').hidden = cloudStepsCollapsed || !$('cloudSteps').childNodes.length;
    $('btnToggleCloudLogs').textContent = cloudStepsCollapsed ? '展开步骤' : '收起步骤';
  });
  $('btnStop').addEventListener('click', function () { api('/api/stop', { method: 'POST', body: {} }).then(pollTask); });
  $('btnOpenBundle').addEventListener('click', function () {
    api('/api/open', { method: 'POST', body: { target: 'bundle' } }).then(function (r) { if (!r.ok) showBanner('error', r.error); });
  });
  $('btnOpenLogs').addEventListener('click', function () {
    api('/api/open', { method: 'POST', body: { target: 'logs' } }).then(function (r) { if (!r.ok) showBanner('error', r.error); });
  });
  $('btnGenManifest').addEventListener('click', function () {
    startTask('manifest', { baseUrl: $('inputBaseUrl').value.trim() });
  });
  $('btnClearLogs').addEventListener('click', function () {
    logLines = [];
    logView.textContent = '';
    if (cloudLastPayload && cloudConsoleRunKey) cloudConsoleLines = buildCloudLogBlock(cloudLastPayload);
  });
  $('btnCopyLogs').addEventListener('click', function () {
    var text = logLines.join('\n');
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { showBanner('success', '日志已复制到剪贴板'); });
  });

  if (!token) {
    showBanner('error', '缺少访问令牌，请通过根目录 desktop-studio.cmd 启动并打开工作台。');
  } else {
    refreshOverview();
    pollTask().then(function () { checkCloudStatus(false); });
    window.setInterval(pollTask, 600);
  }
})();
