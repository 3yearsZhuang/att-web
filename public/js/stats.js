'use strict';

// ===== 学习统计：热力图、倒计时、欢迎页与统计页 =====

// ===== 学习记录 / 热力图 =====
const ACTIVITY_KEY = 'att-activity-v1';
const HEATMAP_METRIC_KEY = 'att-heatmap-metric';
let activityState = { version: 1, days: {}, backfilled: false };
let heatmapMetric = 'submissions';
let selectedHeatDate = null;

function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeActivityDay(raw) {
  const submissions = Math.max(0, Math.floor(Number(raw?.submissions) || 0));
  const rawIds = Array.isArray(raw?.solvedIds) ? raw.solvedIds : [];
  const solvedIds = Array.from(new Set(rawIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)));
  const solved = solvedIds.length ? solvedIds.length : Math.max(0, Math.floor(Number(raw?.solved) || 0));
  return { submissions, solved, solvedIds };
}

function saveActivity() {
  try {
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(activityState));
  } catch (e) {
    console.warn('保存学习记录失败', e);
  }
}

function backfillActivity() {
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  if (!all || typeof all !== 'object' || Array.isArray(all)) return;
  const firstSolvedAt = new Map();
  const perDay = new Map();
  for (const [problemKey, subs] of Object.entries(all)) {
    const problemId = Number(problemKey);
    if (!Array.isArray(subs)) continue;
    for (const sub of subs) {
      const at = Number(sub?.at);
      if (!Number.isFinite(at) || at <= 0) continue;
      const key = localDateKey(at);
      if (!perDay.has(key)) perDay.set(key, { submissions: 0, solvedIds: new Set() });
      perDay.get(key).submissions += 1;
      if (sub?.verdict === 'AC' && Number.isSafeInteger(problemId) && problemId > 0) {
        const prev = firstSolvedAt.get(problemId);
        if (prev === undefined || at < prev) firstSolvedAt.set(problemId, at);
      }
    }
  }
  for (const [problemId, at] of firstSolvedAt) {
    const key = localDateKey(at);
    if (!perDay.has(key)) perDay.set(key, { submissions: 0, solvedIds: new Set() });
    perDay.get(key).solvedIds.add(problemId);
  }
  for (const [key, info] of perDay) {
    const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
    day.submissions = Math.max(day.submissions || 0, info.submissions);
    const ids = new Set([...(Array.isArray(day.solvedIds) ? day.solvedIds : []), ...info.solvedIds]);
    day.solvedIds = Array.from(ids);
    day.solved = Math.max(day.solved || 0, day.solvedIds.length);
    activityState.days[key] = day;
  }
}

function loadActivity() {
  const parsed = safeJsonParse(localStorage.getItem(ACTIVITY_KEY), null);
  const days = {};
  if (
    parsed &&
    typeof parsed === 'object' &&
    parsed.days &&
    typeof parsed.days === 'object' &&
    !Array.isArray(parsed.days)
  ) {
    for (const [key, value] of Object.entries(parsed.days)) {
      if (!parseDateKey(key)) continue;
      days[key] = normalizeActivityDay(value);
    }
  }
  activityState = { version: 1, days, backfilled: Boolean(parsed?.backfilled) };
  if (!activityState.backfilled) {
    backfillActivity();
    activityState.backfilled = true;
    saveActivity();
  }
}

function loadHeatmapMetric() {
  try {
    const saved = localStorage.getItem(HEATMAP_METRIC_KEY);
    if (saved === 'solved' || saved === 'submissions') heatmapMetric = saved;
  } catch {
    /* ignore */
  }
}

function setHeatmapMetric(metric) {
  if (metric !== 'solved' && metric !== 'submissions') return;
  heatmapMetric = metric;
  try {
    localStorage.setItem(HEATMAP_METRIC_KEY, metric);
  } catch {
    /* ignore */
  }
  renderStats();
}

function recordActivity({ problemId, newlySolved = false, at = Date.now() }) {
  const key = localDateKey(at);
  const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
  day.submissions = (day.submissions || 0) + 1;
  if (newlySolved && Number.isSafeInteger(Number(problemId))) {
    const id = Number(problemId);
    if (!Array.isArray(day.solvedIds)) day.solvedIds = [];
    if (!day.solvedIds.includes(id)) {
      day.solvedIds.push(id);
      day.solved = day.solvedIds.length;
    }
  }
  activityState.days[key] = day;
  saveActivity();
  refreshActivityUi();
}

function refreshActivityUi() {
  if (document.getElementById('tab-stats')?.classList.contains('active')) {
    renderStats();
    return;
  }
  const welcome = document.getElementById('welcome');
  if (welcome && welcome.style.display !== 'none') renderWelcome();
}

function computeActivityStats() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today);
  let totalSubmissions = 0;
  let totalSolved = 0;
  let activeDays = 0;
  for (const day of Object.values(activityState.days)) {
    totalSubmissions += day.submissions || 0;
    totalSolved += day.solved || 0;
    if ((day.submissions || 0) > 0) activeDays += 1;
  }
  let currentStreak = 0;
  const cursor = new Date(today);
  if (!((activityState.days[todayKey]?.submissions || 0) > 0)) cursor.setDate(cursor.getDate() - 1);
  while ((activityState.days[localDateKey(cursor)]?.submissions || 0) > 0) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const activeKeys = Object.keys(activityState.days)
    .filter((key) => (activityState.days[key]?.submissions || 0) > 0)
    .sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate = null;
  for (const key of activeKeys) {
    const date = parseDateKey(key);
    if (!date) continue;
    if (prevDate) {
      const diff = Math.round((date - prevDate) / 86400000);
      run = diff === 1 ? run + 1 : 1;
    } else {
      run = 1;
    }
    prevDate = date;
    if (run > longestStreak) longestStreak = run;
  }
  let weekSubmissions = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    weekSubmissions += activityState.days[localDateKey(d)]?.submissions || 0;
  }
  const todayDay = activityState.days[todayKey] || { submissions: 0, solved: 0 };
  return {
    totalSubmissions,
    totalSolved,
    activeDays,
    currentStreak,
    longestStreak,
    weekSubmissions,
    today: { submissions: todayDay.submissions || 0, solved: todayDay.solved || 0 },
  };
}

function activitySummaryText() {
  const stats = computeActivityStats();
  if (stats.totalSubmissions === 0) {
    return '还没有做题记录：提交一次代码，热力图就会点亮今天';
  }
  return `🔥 连续学习 ${stats.currentStreak} 天 · 今日提交 ${stats.today.submissions} 次 · 近 7 天提交 ${stats.weekSubmissions} 次`;
}

function heatLevel(count, metric) {
  if (!(count > 0)) return 0;
  if (metric === 'solved') return count >= 5 ? 4 : count >= 3 ? 3 : count >= 2 ? 2 : 1;
  return count >= 10 ? 4 : count >= 6 ? 3 : count >= 3 ? 2 : 1;
}

function heatmapDetailHtml(dateKey) {
  const date = parseDateKey(dateKey);
  if (!date) return '点击任意一天查看当天详情';
  const day = activityState.days[dateKey] || { submissions: 0, solved: 0, solvedIds: [] };
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const names = (Array.isArray(day.solvedIds) ? day.solvedIds : []).map((id) => {
    const problem = state.problems.find((item) => item.id === id);
    return problem ? `${String(id).padStart(3, '0')} ${problem.title}` : `#${id}`;
  });
  const solvedText = day.solved
    ? `新通过 ${day.solved} 题${names.length ? `（${names.slice(0, 5).map(escapeHtml).join('、')}${names.length > 5 ? ` 等 ${names.length} 题` : ''}）` : ''}`
    : '没有新通过题目';
  return `<b>${dateKey}</b>（${weekdays[date.getDay()]}）· 提交 <b>${day.submissions}</b> 次 · ${solvedText}`;
}

function selectHeatCell(dateKey) {
  if (!parseDateKey(dateKey)) return;
  selectedHeatDate = dateKey;
  document.querySelectorAll('#statsContent .heat-cell.selected').forEach((el) => el.classList.remove('selected'));
  document
    .querySelectorAll(`#statsContent .heat-cell[data-heat-date="${dateKey}"]`)
    .forEach((el) => el.classList.add('selected'));
  const detail = document.getElementById('heatmapDetail');
  if (detail) detail.innerHTML = heatmapDetailHtml(dateKey);
}

function renderHeatmapSection() {
  const metric = heatmapMetric;
  const stats = computeActivityStats();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = localDateKey(today);
  const dayOffset = (today.getDay() + 6) % 7; // 周一为一周的开始
  const start = new Date(today);
  start.setDate(start.getDate() - dayOffset - 52 * 7);
  const weeks = 53;
  const monthLabels = [];
  const columns = [];
  let lastMonth = -1;
  for (let w = 0; w < weeks; w += 1) {
    const weekStart = new Date(start);
    weekStart.setDate(start.getDate() + w * 7);
    const month = weekStart.getMonth();
    if (month !== lastMonth) {
      monthLabels.push(`<span class="heat-month" style="grid-column:${w + 1}">${month + 1}月</span>`);
      lastMonth = month;
    }
    let cells = '';
    for (let d = 0; d < 7; d += 1) {
      const date = new Date(weekStart);
      date.setDate(weekStart.getDate() + d);
      const key = localDateKey(date);
      if (date > today) {
        cells += '<span class="heat-cell future" aria-hidden="true"></span>';
        continue;
      }
      const day = activityState.days[key] || { submissions: 0, solved: 0, solvedIds: [] };
      const count = metric === 'solved' ? day.solved : day.submissions;
      const level = heatLevel(count, metric);
      const label = `${key} · 提交 ${day.submissions} 次 · 新通过 ${day.solved} 题`;
      cells += `<button type="button" tabindex="-1" class="heat-cell level-${level}${selectedHeatDate === key ? ' selected' : ''}" data-heat-date="${key}" title="${escapeAttr(label)}" aria-label="${escapeAttr(label)}"></button>`;
    }
    columns.push(`<div class="heat-col">${cells}</div>`);
  }
  const metricHint =
    metric === 'solved'
      ? '当前按「新通过题数」着色：同一天首次 AC 的题目才计入。'
      : '当前按「提交次数」着色：每次提交（含未通过）都会计入。';
  return `<div class="stats-section heatmap-section">
    <div class="stats-section-head">
      <h3>学习热力图</h3>
      <label class="heatmap-metric-label" for="heatmapMetric">统计口径
        <select id="heatmapMetric">
          <option value="submissions"${metric === 'submissions' ? ' selected' : ''}>提交次数</option>
          <option value="solved"${metric === 'solved' ? ' selected' : ''}>新通过题数</option>
        </select>
      </label>
    </div>
    <p class="stats-section-hint">最近一年每天的学习记录；点击任意一天查看当天详情。${metricHint}</p>
    <div class="heatmap-summary">
      <span class="heatmap-chip">累计提交 <b>${stats.totalSubmissions}</b> 次</span>
      <span class="heatmap-chip">新通过 <b>${stats.totalSolved}</b> 题</span>
      <span class="heatmap-chip">活跃 <b>${stats.activeDays}</b> 天</span>
      <span class="heatmap-chip">当前连续 <b>${stats.currentStreak}</b> 天</span>
      <span class="heatmap-chip">最长连续 <b>${stats.longestStreak}</b> 天</span>
    </div>
    <div class="heatmap-scroll">
      <div class="heatmap">
        <div class="heatmap-months" aria-hidden="true">${monthLabels.join('')}</div>
        <div class="heatmap-body">
          <div class="heatmap-weekdays" aria-hidden="true"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span></div>
          <div class="heatmap-grid" role="img" aria-label="学习热力图">${columns.join('')}</div>
        </div>
      </div>
    </div>
    <div class="heatmap-footer">
      <span class="heatmap-detail" id="heatmapDetail">${heatmapDetailHtml(selectedHeatDate || todayKey)}</span>
      <span class="heatmap-legend">少 <i class="heat-cell level-0"></i><i class="heat-cell level-1"></i><i class="heat-cell level-2"></i><i class="heat-cell level-3"></i><i class="heat-cell level-4"></i> 多</span>
    </div>
  </div>`;
}

// ===== 倒计时 =====
const COUNTDOWN_KEY = 'att-countdowns-v1';
let countdowns = [];
let countdownDialog = null;
let countdownTimer = null;

function loadCountdowns() {
  const parsed = safeJsonParse(localStorage.getItem(COUNTDOWN_KEY), []);
  countdowns = Array.isArray(parsed)
    ? parsed
        .filter(
          (item) =>
            item && typeof item.id === 'string' && typeof item.title === 'string' && Number.isFinite(item.targetAt),
        )
        .map((item) => ({
          id: item.id,
          title: item.title.trim().slice(0, 40) || '倒计时',
          targetAt: item.targetAt,
          createdAt: Number(item.createdAt) || Date.now(),
        }))
    : [];
}

function saveCountdowns() {
  try {
    localStorage.setItem(COUNTDOWN_KEY, JSON.stringify(countdowns));
  } catch {
    showToast('保存倒计时失败：本地存储不可用', 'error');
  }
}

function sortedCountdowns() {
  return [...countdowns].sort((a, b) => a.targetAt - b.targetAt);
}

function nearestCountdown(now = Date.now()) {
  return sortedCountdowns().find((item) => item.targetAt > now) || null;
}

function countdownParts(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  };
}

function formatDateTimeLocal(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTimeText(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '-';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function countdownClockHtml(item, compact = false) {
  if (compact) {
    return `<span class="countdown-clock compact" data-countdown-clock="${escapeAttr(item.id)}"><span data-cd="days">0</span>天 <span data-cd="hours">00</span>:<span data-cd="minutes">00</span>:<span data-cd="seconds">00</span></span>`;
  }
  return `<span class="countdown-clock" data-countdown-clock="${escapeAttr(item.id)}">
    <span class="cd-num" data-cd="days">0</span><span class="cd-unit">天</span>
    <span class="cd-num" data-cd="hours">00</span><span class="cd-unit">时</span>
    <span class="cd-num" data-cd="minutes">00</span><span class="cd-unit">分</span>
    <span class="cd-num" data-cd="seconds">00</span><span class="cd-unit">秒</span>
  </span>`;
}

function countdownWelcomeHtml() {
  const nearest = nearestCountdown();
  if (!nearest) {
    return `<div class="welcome-countdown empty">
      <button type="button" class="welcome-countdown-empty" data-welcome-action="countdown-new">⏳ 还没有倒计时 · 添加考试 / 比赛倒计时 →</button>
    </div>`;
  }
  return `<div class="welcome-countdown">
    <button type="button" class="welcome-countdown-main" data-welcome-action="countdown-manage" title="点击查看全部倒计时">
      <span class="welcome-countdown-label">⏳ 距离「<b>${escapeHtml(nearest.title)}</b>」还有</span>
      ${countdownClockHtml(nearest)}
    </button>
    <button type="button" class="btn btn-ghost btn-sm" data-welcome-action="countdown-new">＋ 新建</button>
  </div>`;
}

function renderCountdownSection() {
  const now = Date.now();
  const items = sortedCountdowns();
  const nearest = nearestCountdown(now);
  const list = items.length
    ? items
        .map((item) => {
          const ended = item.targetAt <= now;
          const isNearest = Boolean(nearest && nearest.id === item.id);
          return `<div class="countdown-item ${ended ? 'ended' : ''} ${isNearest ? 'nearest' : ''}">
        <div class="countdown-item-main">
          <div class="countdown-item-title">${escapeHtml(item.title)}${isNearest ? '<span class="countdown-nearest-tag">最近</span>' : ''}${ended ? '<span class="countdown-ended-tag">已到达</span>' : ''}</div>
          <div class="countdown-item-date">目标时间：${escapeHtml(formatDateTimeText(item.targetAt))}</div>
        </div>
        <div class="countdown-item-time">${ended ? '<span class="cd-ended">已到达</span>' : countdownClockHtml(item)}</div>
        <div class="countdown-item-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="edit" data-countdown-id="${escapeAttr(item.id)}">编辑</button>
          <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="delete" data-countdown-id="${escapeAttr(item.id)}">删除</button>
        </div>
      </div>`;
        })
        .join('')
    : '<div class="countdown-empty">还没有倒计时。可以添加考试、比赛或截止日期，欢迎页与侧栏会实时显示最近一项。</div>';
  return `<div class="stats-section" id="countdownSection">
    <div class="stats-section-head">
      <h3>倒计时</h3>
      <button type="button" class="btn btn-ghost btn-sm" data-countdown-action="new">＋ 新建倒计时</button>
    </div>
    ${list}
  </div>`;
}

function tickCountdowns() {
  const now = Date.now();
  document.querySelectorAll('[data-countdown-clock]').forEach((clock) => {
    const item = countdowns.find((entry) => entry.id === clock.dataset.countdownClock);
    if (!item) return;
    const remaining = item.targetAt - now;
    if (remaining <= 0) {
      if (!clock.classList.contains('ended')) {
        clock.classList.add('ended');
        clock.innerHTML = '<span class="cd-ended">已到达</span>';
      }
      return;
    }
    const parts = countdownParts(remaining);
    const set = (key, value) => {
      const node = clock.querySelector(`[data-cd="${key}"]`);
      if (node) node.textContent = value;
    };
    set('days', String(parts.days));
    set('hours', String(parts.hours).padStart(2, '0'));
    set('minutes', String(parts.minutes).padStart(2, '0'));
    set('seconds', String(parts.seconds).padStart(2, '0'));
  });
}

function startCountdownTimer() {
  if (countdownTimer) return;
  countdownTimer = setInterval(tickCountdowns, 1000);
}

function renderSidebarCountdown() {
  const el = document.getElementById('sidebarCountdown');
  if (!el) return;
  const nearest = nearestCountdown();
  if (!nearest) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  el.title = `距离「${nearest.title}」还有 · 点击查看全部倒计时`;
  el.innerHTML = `<span class="sc-icon">⏳</span><span class="sc-title">${escapeHtml(nearest.title)}</span>${countdownClockHtml(nearest, true)}`;
  tickCountdowns();
}

function renderCountdownUi() {
  renderSidebarCountdown();
  renderWelcome();
  if (document.getElementById('tab-stats')?.classList.contains('active')) renderStats();
  tickCountdowns();
}

function openCountdownDialog(options = {}) {
  const overlay = document.getElementById('countdownDialogOverlay');
  const title = document.getElementById('countdownDialogTitle');
  const titleInput = document.getElementById('countdownTitleInput');
  const targetInput = document.getElementById('countdownTargetInput');
  const status = document.getElementById('countdownDialogStatus');
  if (!overlay || !titleInput || !targetInput) return;
  const item = options.id ? countdowns.find((entry) => entry.id === options.id) : null;
  countdownDialog = { id: item ? item.id : null };
  if (title) title.textContent = item ? '编辑倒计时' : '新建倒计时';
  if (status) status.textContent = '';
  titleInput.value = item ? item.title : '';
  if (item) {
    targetInput.value = formatDateTimeLocal(item.targetAt);
  } else {
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 7);
    defaultDate.setHours(9, 0, 0, 0);
    targetInput.value = formatDateTimeLocal(defaultDate.getTime());
  }
  overlay.classList.add('show');
  setTimeout(() => titleInput.focus(), 0);
}

function closeCountdownDialog() {
  document.getElementById('countdownDialogOverlay')?.classList.remove('show');
  countdownDialog = null;
}

function saveCountdownDialog() {
  if (!countdownDialog) return;
  const titleInput = document.getElementById('countdownTitleInput');
  const targetInput = document.getElementById('countdownTargetInput');
  const status = document.getElementById('countdownDialogStatus');
  const title = String(titleInput?.value || '').trim();
  if (!title) {
    if (status) status.textContent = '请输入倒计时名称';
    titleInput?.focus();
    return;
  }
  if (title.length > 40) {
    if (status) status.textContent = '名称不能超过 40 个字符';
    return;
  }
  const targetAt = targetInput?.value ? new Date(targetInput.value).getTime() : NaN;
  if (!Number.isFinite(targetAt)) {
    if (status) status.textContent = '请选择有效的目标时间';
    targetInput?.focus();
    return;
  }
  if (countdownDialog.id) {
    const item = countdowns.find((entry) => entry.id === countdownDialog.id);
    if (!item) {
      closeCountdownDialog();
      return;
    }
    item.title = title;
    item.targetAt = targetAt;
    showToast(`倒计时「${title}」已更新`, 'success');
  } else {
    const id = `cd${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    countdowns.push({ id, title, targetAt, createdAt: Date.now() });
    showToast(`已创建倒计时「${title}」`, 'success');
  }
  saveCountdowns();
  closeCountdownDialog();
  renderCountdownUi();
}

function deleteCountdown(id) {
  const item = countdowns.find((entry) => entry.id === id);
  if (!item) return;
  if (!confirm(`确定删除倒计时「${item.title}」吗？`)) return;
  countdowns = countdowns.filter((entry) => entry.id !== id);
  saveCountdowns();
  renderCountdownUi();
  showToast(`已删除倒计时「${item.title}」`, 'success');
}

function jumpToStatsTab() {
  const statsTab = document.querySelector('.tab[data-tab="stats"]');
  if (statsTab && !statsTab.classList.contains('active')) statsTab.click();
  else if (document.getElementById('tab-stats')?.classList.contains('active')) renderStats();
}

function jumpToCountdownSection() {
  jumpToStatsTab();
  requestAnimationFrame(() => {
    document.getElementById('countdownSection')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  });
}

function handleCountdownAction(action, id) {
  if (action === 'new') openCountdownDialog();
  else if (action === 'edit') openCountdownDialog({ id });
  else if (action === 'delete') deleteCountdown(id);
  else if (action === 'manage') jumpToCountdownSection();
}

// ===== 欢迎页（快捷操作 + 继续上次）=====
function formatVideoTime(value) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function latestSubmissionProblem() {
  const all = safeJsonParse(localStorage.getItem('att-submissions'), {});
  if (!all || typeof all !== 'object') return null;
  let bestId = null;
  let bestAt = -1;
  for (const [id, subs] of Object.entries(all)) {
    if (!Array.isArray(subs) || !subs.length) continue;
    for (const sub of subs) {
      const at = Number(sub?.at) || 0;
      if (at > bestAt) {
        bestAt = at;
        bestId = Number(id);
      }
    }
  }
  if (bestId === null) return null;
  return state.problems.find((p) => p.id === bestId) || null;
}

function renderWelcome() {
  const welcome = document.getElementById('welcome');
  if (!welcome) return;
  const continueReading = window.ATTLibrary?.getContinueReading?.() || null;
  const continueWatching = window.ATTLibrary?.getContinueWatching?.() || null;
  const lastProblem = latestSubmissionProblem();
  const recent = [];
  if (lastProblem) {
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-problem" data-id="${lastProblem.id}">
      <span class="welcome-recent-tag">继续做题</span>
      <span class="welcome-recent-title">${String(lastProblem.id).padStart(3, '0')}. ${escapeHtml(lastProblem.title)}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  if (continueReading?.ebook) {
    const totalUnits = continueReading.total || continueReading.ebook.chapterCount || '?';
    const unit = continueReading.unit || '章';
    const chapterLabel = `第 ${(continueReading.index ?? continueReading.chapter) + 1} / ${totalUnits} ${unit}`;
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-ebook" data-id="${escapeHtml(continueReading.ebook.id)}">
      <span class="welcome-recent-tag green">继续阅读</span>
      <span class="welcome-recent-title">《${escapeHtml(continueReading.ebook.title)}》 · ${chapterLabel}${continueReading.percent ? ` · ${continueReading.percent}%` : ''}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  if (continueWatching?.video) {
    const watching = continueWatching;
    const progressText = watching.finished
      ? '已看完'
      : `看到 ${formatVideoTime(watching.position)} / ${watching.duration ? formatVideoTime(watching.duration) : '?'} · ${watching.percent}%`;
    recent.push(`<button type="button" class="welcome-recent-item" data-welcome-action="continue-video" data-id="${escapeHtml(watching.video.id)}">
      <span class="welcome-recent-tag purple">继续观看</span>
      <span class="welcome-recent-title">🎬 ${escapeHtml(watching.video.title)} · ${progressText}</span>
      <span class="welcome-recent-go">打开 →</span>
    </button>`);
  }
  welcome.innerHTML = `
    <div class="welcome-logo">AT</div>
    <h2>欢迎使用 Algorithm <span>Training</span></h2>
    <p class="welcome-sub">从左侧资料库选择题目、电子书或视频；也可以先爬取题目并直接指定保存到某个文件夹。</p>
    ${countdownWelcomeHtml()}
    <button type="button" class="welcome-activity" data-welcome-action="stats" title="查看学习热力图与详细统计">
      <span>${escapeHtml(activitySummaryText())}</span>
      <span class="welcome-activity-go">查看热力图 →</span>
    </button>
    <div class="welcome-actions">
      <button type="button" class="welcome-action" data-welcome-action="random">
        <span class="welcome-action-icon">🎲</span>
        <span class="welcome-action-title">随机一题</span>
        <span class="welcome-action-desc">${state.problems.length ? `从 ${state.problems.length} 题中抽一题` : '题库为空，可先爬取题目'}</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="crawl">
        <span class="welcome-action-icon">🕸</span>
        <span class="welcome-action-title">爬取题目</span>
        <span class="welcome-action-desc">洛谷 / Codeforces，可指定文件夹</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="import-ebook">
        <span class="welcome-action-icon">📚</span>
        <span class="welcome-action-title">导入电子书</span>
        <span class="welcome-action-desc">EPUB / PDF / TXT / Markdown / HTML</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="import-video">
        <span class="welcome-action-icon">🎬</span>
        <span class="welcome-action-title">导入视频</span>
        <span class="welcome-action-desc">MP4 / WebM / OGV / MOV，可放进文件夹</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="new-folder">
        <span class="welcome-action-icon">📁</span>
        <span class="welcome-action-title">新建文件夹</span>
        <span class="welcome-action-desc">给题目、电子书和视频分类</span>
      </button>
      <button type="button" class="welcome-action" data-welcome-action="stats">
        <span class="welcome-action-icon">📊</span>
        <span class="welcome-action-title">学习统计</span>
        <span class="welcome-action-desc">热力图 · 倒计时 · 文件夹进度</span>
      </button>
    </div>
    ${recent.length ? `<div class="welcome-recent"><div class="welcome-recent-head">继续上次</div>${recent.join('')}</div>` : ''}
    <p class="welcome-foot">提交 / 评测 / AI 使用本机服务；网页版可通过 <b>start.bat</b> 启动</p>
  `;
  tickCountdowns();
}

function handleWelcomeClick(event) {
  const button = event.target?.closest?.('[data-welcome-action]');
  if (!button) return;
  const action = button.dataset.welcomeAction;
  if (action === 'random') pickRandomProblem();
  else if (action === 'crawl') document.querySelector('.tab[data-tab="crawl"]')?.click();
  else if (action === 'import-ebook') document.getElementById('btnImportEbook')?.click();
  else if (action === 'import-video') document.getElementById('btnImportVideo')?.click();
  else if (action === 'new-folder') window.ATTLibrary?.openFolderDialog?.({ mode: 'new', parentId: null });
  else if (action === 'stats') jumpToStatsTab();
  else if (action === 'countdown-new') openCountdownDialog();
  else if (action === 'countdown-manage') jumpToCountdownSection();
  else if (action === 'continue-problem') {
    const problem = state.problems.find((p) => p.id === Number(button.dataset.id));
    if (problem) {
      window.ATTLibrary?.revealProblem?.(problem.id);
      selectProblem(problem);
    }
  } else if (action === 'continue-ebook') {
    window.ATTLibrary?.openEbookById?.(button.dataset.id);
  } else if (action === 'continue-video') {
    window.ATTLibrary?.openVideoById?.(button.dataset.id);
  }
}

// ===== Stats =====
function renderFolderStatsHtml() {
  const rows = window.ATTLibrary?.getFolderStats?.() || [];
  if (!rows.length) return '';
  const items = rows
    .map((row) => {
      const pct = row.problemCount ? Math.round((row.solvedCount / row.problemCount) * 100) : 0;
      const indent = row.depth > 0 ? `<span class="folder-stat-indent">${'　'.repeat(row.depth)}└ </span>` : '';
      return `<button type="button" class="folder-stat-row" data-stat-folder="${escapeAttr(row.id)}" title="点击在左侧资料库中查看「${escapeAttr(row.path)}」">
      <span class="folder-stat-name">${indent}📁 ${escapeHtml(row.name)}</span>
      <span class="folder-stat-meta">${row.problemCount} 题${row.ebookCount ? ` · ${row.ebookCount} 本` : ''}${row.videoCount ? ` · ${row.videoCount} 个视频` : ''}</span>
      <span class="folder-stat-track"><span class="folder-stat-fill" style="width:${pct}%"></span></span>
      <span class="folder-stat-count">${row.problemCount ? `${row.solvedCount}/${row.problemCount}` : '—'}</span>
    </button>`;
    })
    .join('');
  return `<div class="stats-section">
    <h3>资料库文件夹进度</h3>
    <p class="stats-section-hint">包含子文件夹；点击任意文件夹可跳转到左侧资料库查看。</p>
    <div class="folder-stat-list">${items}</div>
  </div>`;
}

function renderStats() {
  const content = document.getElementById('statsContent');
  const total = state.problems.length;
  const solved = state.problems.filter((p) => state.progress[p.id]?.solved).length;
  const attempted = state.problems.filter((p) => state.progress[p.id]?.attempted).length;

  const easyTotal = state.problems.filter((p) => p.difficulty === 'easy').length;
  const easySolved = state.problems.filter((p) => p.difficulty === 'easy' && state.progress[p.id]?.solved).length;
  const medTotal = state.problems.filter((p) => p.difficulty === 'medium').length;
  const medSolved = state.problems.filter((p) => p.difficulty === 'medium' && state.progress[p.id]?.solved).length;
  const hardTotal = state.problems.filter((p) => p.difficulty === 'hard').length;
  const hardSolved = state.problems.filter((p) => p.difficulty === 'hard' && state.progress[p.id]?.solved).length;

  // Tag stats
  const tagMap = Object.create(null);
  state.problems.forEach((p) => {
    (Array.isArray(p.tags) ? p.tags : []).forEach((t) => {
      if (!tagMap[t]) tagMap[t] = { total: 0, solved: 0 };
      tagMap[t].total++;
      if (state.progress[p.id]?.solved) tagMap[t].solved++;
    });
  });
  const tags = Object.entries(tagMap).sort((a, b) => b[1].solved - a[1].solved);

  const easyPct = easyTotal ? Math.round((easySolved / easyTotal) * 100) : 0;
  const medPct = medTotal ? Math.round((medSolved / medTotal) * 100) : 0;
  const hardPct = hardTotal ? Math.round((hardSolved / hardTotal) * 100) : 0;

  content.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card green">
        <div class="stat-value">${solved}</div>
        <div class="stat-label">已通过</div>
      </div>
      <div class="stat-card yellow">
        <div class="stat-value">${attempted}</div>
        <div class="stat-label">已尝试</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${total}</div>
        <div class="stat-label">总题数</div>
      </div>
      <div class="stat-card green">
        <div class="stat-value">${total ? Math.round((solved / total) * 100) : 0}%</div>
        <div class="stat-label">总通过率</div>
      </div>
    </div>
    
    ${renderHeatmapSection()}
    ${renderCountdownSection()}
    
    <div class="stats-section">
      <h3>难度进度</h3>
      <div class="diff-list">
        <div class="diff-row">
          <span class="diff-name easy">简单</span>
          <div class="diff-track"><div class="diff-fill easy" style="width:${easyPct}%"></div></div>
          <span class="diff-count">${easySolved}/${easyTotal}</span>
        </div>
        <div class="diff-row">
          <span class="diff-name medium">中等</span>
          <div class="diff-track"><div class="diff-fill medium" style="width:${medPct}%"></div></div>
          <span class="diff-count">${medSolved}/${medTotal}</span>
        </div>
        <div class="diff-row">
          <span class="diff-name hard">困难</span>
          <div class="diff-track"><div class="diff-fill hard" style="width:${hardPct}%"></div></div>
          <span class="diff-count">${hardSolved}/${hardTotal}</span>
        </div>
      </div>
    </div>
    
    ${renderFolderStatsHtml()}
    
    <div class="stats-section">
      <h3>标签统计</h3>
      <div class="tag-cloud">
        ${tags
          .map(
            ([tag, s]) =>
              `<div class="tag-item">${escapeHtml(tag)} <span class="count">${s.solved}/${s.total}</span></div>`,
          )
          .join('')}
      </div>
    </div>
  `;
}
