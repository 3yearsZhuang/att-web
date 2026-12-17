'use strict';

// ===== 渲染层：题面 / 题目列表 / 判题结果与报错面板 / 样例 / 提交记录 =====
// 所有动态 HTML 统一通过 core.js 提供的 html`` 模板拼装，插值默认转义；仅对受信任的渲染结果使用 raw()。

// ===== 渲染层：所有 HTML 拼装统一走 core.js 的 html`` 模板（插值默认转义，受信任片段用 raw()）=====

function renderProblemList() {
  if (window.ATTLibrary?.render) {
    window.ATTLibrary.render();
    return;
  }
  const list = document.getElementById('problemList');
  const kw = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  let filtered = state.problems;
  if (kw)
    filtered = filtered.filter(
      (p) =>
        p.title.toLowerCase().includes(kw) ||
        (p.source || '').toLowerCase().includes(kw) ||
        (p.tags || []).some((t) => String(t).toLowerCase().includes(kw)),
    );
  list.innerHTML = filtered.length
    ? html`${filtered.map((p) => {
        const prog = state.progress[p.id];
        const status = prog?.solved ? 'solved' : prog?.attempted ? 'attempted' : '';
        const src = p.source === 'luogu' ? 'lg' : p.source === 'codeforces' ? 'CF' : '';
        return html`<div class="problem-item ${state.currentProblem?.id === p.id ? 'active' : ''}" data-id="${p.id}">
          <span class="pstatus ${status}"></span>
          <span class="pid">${String(p.id).padStart(3, '0')}</span>
          ${src ? html`<span class="src-badge">${src}</span>` : ''}
          <span class="ptitle">${p.title}</span>
        </div>`;
      })}`
    : html`<p style="color:var(--fg3);text-align:center;padding:24px 10px;font-size:12.5px">无匹配题目</p>`;

  list.querySelectorAll('.problem-item').forEach((item) => {
    item.onclick = () => {
      const id = parseInt(item.dataset.id);
      const problem = state.problems.find((p) => p.id === id);
      if (problem) selectProblem(problem);
    };
  });
}

function problemFolderBadgeHtml(problem) {
  if (!problem || !window.ATTLibrary?.getProblemFolder) return '';
  const info = window.ATTLibrary.getProblemFolder(problem.id);
  return html`<button
    type="button"
    class="badge folder-badge"
    id="badgeProblemFolder"
    title="所属文件夹，点击可移动到其他文件夹"
  >
    📁 ${info?.path || '未分类'}
  </button>`;
}

// 题面翻译模块不可用时的降级渲染
function renderPlainProblemDescription(problem) {
  const desc = document.getElementById('problemDesc');
  const sourceLink = problemSourceLink(problem.source_url);
  desc.innerHTML = html`
    <h2>${problem.title}</h2>
    ${sourceLink ? html`<div class="problem-source">${sourceLink}</div>` : ''}
    <div class="section">
      <h3>题目描述</h3>
      <div class="rich-text">${raw(renderRichText(problem.description))}</div>
    </div>
    <div class="section">
      <h3>输入格式</h3>
      <div class="rich-text">${raw(renderRichText(problem.input_format))}</div>
    </div>
    <div class="section">
      <h3>输出格式</h3>
      <div class="rich-text">${raw(renderRichText(problem.output_format))}</div>
    </div>
    <div class="section">
      <h3>数据范围</h3>
      <div class="rich-text">${raw(renderRichText(problem.constraints))}</div>
    </div>
    <div class="section">
      <h3>时间/内存限制</h3>
      <p>${problem.time_limit ?? 1000}ms / ${problem.memory_limit ?? 256}MB</p>
    </div>
    <div class="section">
      <h3>测试用例</h3>
      <p>共 ${(problem.tests || []).length} 组，可在右侧「样例」标签中编辑</p>
    </div>
  `;
}

function renderDiagnosticList(diagnostics) {
  return html`<div class="diag-list">
    ${diagnostics.map((diag, index) => {
      const runtime = diag.stage === 'runtime';
      return html`<button
        type="button"
        class="diag-item${runtime ? ' runtime' : ''}"
        data-diag-index="${index}"
        title="点击跳转到代码中的位置"
      >
        <span class="diag-icon">!</span>
        <span class="diag-content">
          <span class="diag-loc">${diagnosticLocationText(diag)}</span>
          <span class="diag-msg">${diag.message}</span>
        </span>
        <span class="diag-jump">定位 ↗</span>
      </button>`;
    })}
  </div>`;
}

function renderRawErrorLines(err) {
  return html`${String(err)
    .split('\n')
    .map((line) => {
      const isError = /error:|Error:|错误|undefined reference|ld returned/.test(line);
      const fileMatch = line.match(/^([^\s(]+\.(?:cpp|c|h|hpp|java|py)):(\d+):/);
      const filePart = fileMatch ? html`<span class="err-file">${fileMatch[1]}</span>:${fileMatch[2]}:` : '';
      const contentPart = fileMatch ? line.substring(fileMatch[0].length) : line;
      return html`<div class="${isError ? 'err-line' : ''}">${filePart}${contentPart}</div>`;
    })}`;
}

function renderCompileErrorPanel(err, stage, diagnostics) {
  const runtime = stage === 'runtime';
  const title = runtime ? '运行出错' : '编译失败';
  const stageLabel = runtime ? '运行阶段' : '编译阶段';
  const count = diagnostics.length;
  const detail = count
    ? html`${renderDiagnosticList(diagnostics)}
        <details class="compile-raw">
          <summary>原始报错信息</summary>
          <pre>${err}</pre>
        </details>`
    : html`<pre>${renderRawErrorLines(err)}</pre>`;
  const note = count
    ? '点击错误项可跳转到代码对应行；编辑器中的红色波浪线和行号标红表示出错位置。'
    : '提示：请检查代码语法、缺少的头文件、变量声明等问题。常见原因：缺少 #include、变量未声明、括号不匹配等。';
  return html`<div class="compile-error-panel${runtime ? ' runtime' : ''}">
    <div class="compile-error-header">
      <span class="err-icon">!</span>
      <span class="err-title">${title}</span>
      ${count ? html`<span class="err-count">${count} 个错误</span>` : ''}
      <span class="err-stage">${stageLabel}</span>
    </div>
    <div class="compile-error-body">
      ${detail}
      <div class="err-note">${note}</div>
    </div>
  </div>`;
}

function renderRuntimeErrorBanner(diagnostics) {
  return html`<div class="compile-error-panel runtime">
    <div class="compile-error-header">
      <span class="err-icon">!</span>
      <span class="err-title">运行时错误</span>
      <span class="err-count">${diagnostics.length} 处</span>
      <span class="err-stage">程序运行阶段</span>
    </div>
    <div class="compile-error-body">
      ${renderDiagnosticList(diagnostics)}
      <div class="err-note">点击错误项可跳转到代码对应行；橙色波浪线标出运行出错位置。</div>
    </div>
  </div>`;
}

function renderResults() {
  const body = document.getElementById('resultsBody');
  const passRate = document.getElementById('passRate');

  if (!state.results.length) {
    body.innerHTML = html`<p style="color:var(--fg3);text-align:center;padding:20px">提交后此处显示用例结果</p>`;
    passRate.textContent = '- / -';
    passRate.className = 'pass-rate';
    clearCodeDiagnostics();
    return;
  }

  if (state.results[0]?.error) {
    const err = state.results[0].error;
    const stage = state.results[0].stage === 'runtime' ? 'runtime' : 'compile';
    const diagnostics = parseErrorDiagnostics(err, stage);
    applyCodeDiagnostics(diagnostics);
    body.innerHTML = renderCompileErrorPanel(err, stage, diagnostics);
    passRate.textContent = stage === 'runtime' ? '运行出错' : '编译失败';
    passRate.className = 'pass-rate none-pass';
    return;
  }

  const passed = state.results.filter((r) => r.pass).length;
  const total = state.results.length;
  passRate.textContent = `${passed} / ${total}`;
  passRate.className = 'pass-rate ' + (passed === total ? 'all-pass' : passed === 0 ? 'none-pass' : '');

  const runtimeDiagnostics = collectRuntimeDiagnostics(state.results);
  applyCodeDiagnostics(runtimeDiagnostics);

  body.innerHTML = html`${runtimeDiagnostics.length ? renderRuntimeErrorBanner(runtimeDiagnostics) : ''}${state.results.map(
    (r, i) => {
      const cls = r.pass ? 'pass' : 'fail';
      const statusText = r.pass ? '通过' : '失败';
      const isRun = state.resultsRunMode === true;
      const expectedBlock = isRun
        ? html`<div class="label">期望输出（样例）</div>
            <pre>${r.expected || '(空)'}</pre>`
        : r.pass
          ? ''
          : html`<div class="label">期望输出 <span style="color:var(--yellow)">（隐藏测试集，不可见）</span></div>
              <pre style="color:var(--fg3);font-style:italic">使用隐藏测试集判定，期望输出不展示</pre>`;
      const inputBlock = isRun
        ? html`<div class="label">输入（样例 ${i + 1}）</div>
            <pre>${r.tcInput || '(空)'}</pre>`
        : '';
      return html`<div class="test-case ${cls}">
        <div class="test-case-head" role="button" tabindex="0">
          <span class="tc-id">${isRun ? '样例' : '用例'} ${i + 1}</span>
          <span class="tc-status ${cls}">${statusText}</span>
          <span class="tc-time">${r.timeOut ? '超时' : html`${r.time}ms`}</span>
        </div>
        <div class="test-case-body">
          ${inputBlock}
          ${r.code !== 0 ? html`<div class="label">退出码: ${r.code}${r.signal ? html` (信号: ${r.signal})` : ''}</div>` : ''}
          ${
            r.stderr
              ? html`<div class="label">标准错误</div>
                  <pre style="color:var(--red)">${r.stderr}</pre>`
              : ''
          }
          <div class="label">程序输出</div>
          <pre>${r.actual || '(空)'}</pre>
          ${expectedBlock}
        </div>
      </div>`;
    },
  )}`;
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

function renderSamples() {
  const p = state.currentProblem;
  if (!p) return;
  const tests = p.tests || [];
  document.getElementById('sampleCount').textContent = `共 ${tests.length} 组用例`;
  const body = document.getElementById('samplesBody');
  if (!tests.length) {
    body.innerHTML = html`<p style="color:var(--fg3);text-align:center;padding:20px">暂无用例，点击「+ 新增用例」</p>`;
    if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
    return;
  }
  body.innerHTML = html`${tests.map(
    (t, i) =>
      html` <div class="tc-card">
        <div class="tc-card-head">
          <span class="num">用例 ${i + 1}</span>
          <span class="tc-src-badge${t._custom ? ' custom' : ''}">${t._custom ? '自定义' : '内置'}</span>
          <button type="button" class="tc-del" data-index="${i}" title="删除该用例">删除</button>
        </div>
        <div class="tc-card-body">
          <div class="tc-field-label">输入</div>
          <textarea class="tc-textarea" id="tc-in-${i}" rows="2">${t.input || ''}</textarea>
          <div class="tc-field-label mt">期望输出</div>
          <textarea class="tc-textarea" id="tc-out-${i}" rows="2">${t.output || ''}</textarea>
        </div>
      </div>`,
  )}`;
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

function renderSubmissions() {
  const p = state.currentProblem;
  if (!p) return;
  const body = document.getElementById('subsBody');
  const stats = document.getElementById('subStats');
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  const subs = Array.isArray(all?.[p.id]) ? all[p.id] : [];
  if (!subs.length) {
    stats.textContent = '暂无提交';
    body.innerHTML = html`<p style="color:var(--fg3);text-align:center;padding:20px">
      点击「提交」后此处显示评测记录<br />（AC / WA / TLE / CE / RE）
    </p>`;
    if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
    return;
  }
  const acs = subs.filter((s) => s.verdict === 'AC').length;
  stats.textContent = `本题 ${subs.length} 次提交 · AC ${acs}/${subs.length}`;
  const vname = { AC: '通过', WA: '答案错误', TLE: '超时', CE: '编译错误', RE: '运行时错误' };
  body.innerHTML = html`${subs.map(
    (s, i) =>
      html` <div class="sub-card ${s.verdict}">
        <div class="sub-head2" role="button" tabindex="0">
          <span class="idx">#${subs.length - i}</span>
          <span class="when">${s.timeStr}</span>
          <span class="verdict ${s.verdict}">${vname[s.verdict] || s.verdict}</span>
          <span class="score">${s.passed}/${s.total} · ${s.maxTime || 0}ms</span>
        </div>
        <div class="sub-detail">
          <div class="sub-stat-line">
            语言：${s.lang} · 判定：${s.verdict}${s.detail ? ' · 失败用例：' + s.detail : ''}
          </div>
          <div class="tc-field-label mt">提交代码</div>
          <div class="code-view">${s.code || ''}</div>
        </div>
      </div>`,
  )}`;
  if (typeof syncPanelToWindow === 'function') syncPanelToWindow();
}

function updateLineNumbers() {
  window.ATTSyntax?.refresh?.();
  if (window.ATTCodeErrors?.refreshGutter) {
    window.ATTCodeErrors.refreshGutter();
    return;
  }
  const lines = document.getElementById('codeInput').value.split('\n').length;
  document.getElementById('lineNumbers').innerHTML =
    html`${Array.from({ length: lines }, (_, i) => html`${i + 1}<br />`)}`;
  document.getElementById('lineNumbers').scrollTop = 0;
}

// 原题链接：只接受 http(s) 地址，在新窗口 / 系统浏览器中打开
function problemSourceLink(url, label = '原题链接 ↗') {
  const safe = safeHttpUrl(url);
  if (!safe) return '';
  return html`<a class="problem-source-link" href="${safe}" target="_blank" rel="noopener noreferrer" title="${safe}"
    >${label}</a
  >`;
}

// ===== 以下为不涉及动态 HTML 拼装的辅助函数 =====

function updateProgressRing() {
  const total = state.problems.length || 1;
  const solved = state.problems.filter((p) => state.progress[p.id]?.solved).length;
  const attempted = state.problems.filter((p) => state.progress[p.id]?.attempted).length;
  const pct = Math.round((solved / total) * 100);
  const C = 2 * Math.PI * 19;
  document.getElementById('ringFg').style.strokeDashoffset = String(C * (1 - solved / total));
  document.getElementById('ringVal').textContent = pct + '%';
  document.getElementById('ptSolved').textContent = solved;
  document.getElementById('ptAttempted').textContent = `已尝试 ${attempted} 题`;
  document.getElementById('ringFg').style.stroke = pct >= 60 ? 'var(--green)' : 'var(--accent)';
}

function renderRichText(value) {
  if (window.ATTRichText?.render) return window.ATTRichText.render(value);
  return escapeHtml(value).replace(/\n/g, '<br>');
}

function parseErrorDiagnostics(raw, stage) {
  try {
    const diagnostics = window.ATTDiagnostics?.parseError?.(raw, { language: state.currentLang, stage });
    return Array.isArray(diagnostics) ? diagnostics : [];
  } catch (e) {
    console.warn('解析报错信息失败', e);
    return [];
  }
}

function applyCodeDiagnostics(diagnostics) {
  state.codeDiagnostics = diagnostics;
  if (diagnostics.length) window.ATTCodeErrors?.setDiagnostics?.(diagnostics);
  else window.ATTCodeErrors?.clear?.();
}

function clearCodeDiagnostics() {
  state.codeDiagnostics = [];
  window.ATTCodeErrors?.clear?.();
}

function diagnosticLocationText(diag) {
  if (!Number.isInteger(diag.line)) return diag.stage === 'runtime' ? '运行时错误' : '编译错误';
  return diag.column ? `第 ${diag.line} 行，第 ${diag.column} 列` : `第 ${diag.line} 行`;
}

function collectRuntimeDiagnostics(results) {
  const found = [];
  const seen = new Set();
  for (const result of results || []) {
    if (!result || result.pass || typeof result.stderr !== 'string' || !result.stderr.trim()) continue;
    for (const diag of parseErrorDiagnostics(result.stderr, 'runtime')) {
      const key = `${diag.line ?? ''}:${diag.column ?? ''}:${diag.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(diag);
      if (found.length >= 20) return found;
    }
  }
  return found;
}
