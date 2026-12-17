'use strict';

const DEFAULT_REPO = 'wait-yyy/att-web';
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_FAILURE_TTL_MS = 60 * 1000;
const DEFAULT_MIN_FORCE_INTERVAL_MS = 15 * 1000;
const DEFAULT_TIMEOUT_MS = 8000;

function parseVersion(input) {
  if (typeof input !== 'string') return null;
  const match = input.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.').filter(Boolean) : [],
  };
}

function compareParsedVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  const a = left.prerelease;
  const b = right.prerelease;
  if (!a.length && !b.length) return 0;
  if (!a.length) return 1;
  if (!b.length) return -1;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] === undefined) return -1;
    if (b[index] === undefined) return 1;
    if (a[index] === b[index]) continue;
    const aNumeric = /^\d+$/.test(a[index]);
    const bNumeric = /^\d+$/.test(b[index]);
    if (aNumeric && bNumeric) return Number(a[index]) > Number(b[index]) ? 1 : -1;
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
    return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  return compareParsedVersions(a, b);
}

function classifyAsset(name) {
  const assetName = String(name || '');
  if (/\.exe$/i.test(assetName)) return /setup/i.test(assetName) ? 'installer' : 'portable';
  if (/\.(msi|msix)$/i.test(assetName)) return 'installer';
  if (/\.(zip|7z|tar\.gz)$/i.test(assetName)) return 'archive';
  return 'other';
}

function selectLatestRelease(releases) {
  if (!Array.isArray(releases)) return null;
  const candidates = [];
  for (const release of releases) {
    if (!release || release.draft || release.prerelease) continue;
    const parsed = parseVersion(release.tag_name || release.name || '');
    if (!parsed) continue;
    candidates.push({ release, parsed });
  }
  candidates.sort((left, right) => compareParsedVersions(right.parsed, left.parsed));
  return candidates.length ? candidates[0].release : null;
}

function buildReleaseInfo(release) {
  if (!release) return null;
  const downloads = (Array.isArray(release.assets) ? release.assets : [])
    .filter(
      (asset) =>
        asset && typeof asset.name === 'string' && asset.name && typeof asset.browser_download_url === 'string',
    )
    .map((asset) => ({
      name: String(asset.name || ''),
      url: asset.browser_download_url,
      size: Number.isFinite(asset.size) ? asset.size : 0,
      kind: classifyAsset(asset.name),
    }));
  const pick = (kind) => downloads.find((download) => download.kind === kind) || null;
  return {
    version: String(release.tag_name || release.name || '').replace(/^v/i, ''),
    tag: String(release.tag_name || ''),
    name: String(release.name || release.tag_name || ''),
    url: typeof release.html_url === 'string' ? release.html_url : '',
    publishedAt: release.published_at || null,
    notes: typeof release.body === 'string' ? release.body : '',
    downloads,
    installer: pick('installer'),
    portable: pick('portable'),
  };
}

function buildCommitInfo(commit) {
  if (!commit || typeof commit.sha !== 'string') return null;
  const payload = commit.commit || {};
  const message = typeof payload.message === 'string' ? payload.message.split('\n')[0].trim() : '';
  return {
    sha: commit.sha,
    shortSha: commit.sha.slice(0, 7),
    message,
    date: payload.author?.date || payload.committer?.date || null,
    url: typeof commit.html_url === 'string' ? commit.html_url : '',
  };
}

function describeError(error) {
  const message = String(error?.message || error || '');
  if (/频率受限|rate limit/i.test(message)) return 'GitHub API 访问频率受限，请稍后再试';
  if (/HTTP 404|Not Found/i.test(message)) return '未找到更新源仓库（404）';
  return '无法连接 GitHub 检查更新，请检查网络后重试';
}

function parsePackageVersion(payload) {
  if (!payload || typeof payload.content !== 'string') return null;
  try {
    const decoded = Buffer.from(payload.content.replace(/\s+/g, ''), 'base64').toString('utf8');
    const metadata = JSON.parse(decoded);
    return parseVersion(metadata?.version) ? String(metadata.version).replace(/^v/i, '') : null;
  } catch (error) {
    return null;
  }
}

function apiHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'att-update-checker',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function requestJson(fetchImpl, url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const response = await fetchImpl(url, {
      headers: options.headers || {},
      signal: controller.signal,
    });
    if (!response || !response.ok) {
      const status = response ? response.status : 0;
      const remaining = response?.headers?.get?.('x-ratelimit-remaining');
      if (status === 403 && remaining === '0') {
        throw new Error('GitHub API 访问频率受限（HTTP 403 rate limit）');
      }
      throw new Error(`HTTP ${status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function createUpdateChecker(options = {}) {
  const currentVersion = String(options.currentVersion || '0.0.0');
  const repo = String(options.repo || DEFAULT_REPO);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowFn = options.now || (() => Date.now());
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const failureTtlMs = options.failureTtlMs ?? DEFAULT_FAILURE_TTL_MS;
  const minForceIntervalMs = options.minForceIntervalMs ?? DEFAULT_MIN_FORCE_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const token = options.token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const repoUrl = `https://github.com/${repo}`;

  let cached = null;
  let lastRequestAt = 0;
  let inflight = null;

  async function runCheck() {
    lastRequestAt = nowFn();
    const checkedAt = new Date(nowFn()).toISOString();
    const base = { ok: false, currentVersion, checkedAt, repoUrl };

    if (typeof fetchImpl !== 'function') {
      return { ...base, error: '当前环境不支持联网检查更新' };
    }

    const headers = apiHeaders(token);
    const [releasesResult, packageResult, commitResult] = await Promise.allSettled([
      requestJson(fetchImpl, `https://api.github.com/repos/${repo}/releases?per_page=10`, { headers, timeoutMs }),
      requestJson(fetchImpl, `https://api.github.com/repos/${repo}/contents/package.json?ref=main`, {
        headers,
        timeoutMs,
      }),
      requestJson(fetchImpl, `https://api.github.com/repos/${repo}/commits/main`, { headers, timeoutMs }),
    ]);

    if (releasesResult.status === 'rejected') {
      return { ...base, error: describeError(releasesResult.reason) };
    }

    const release = selectLatestRelease(releasesResult.value);
    const releaseInfo = buildReleaseInfo(release);
    const remoteMainVersion = packageResult.status === 'fulfilled' ? parsePackageVersion(packageResult.value) : null;
    const commitInfo = commitResult.status === 'fulfilled' ? buildCommitInfo(commitResult.value) : null;

    let latestVersion = releaseInfo ? releaseInfo.version : null;
    let source = releaseInfo ? 'release' : 'none';
    if (remoteMainVersion && (!latestVersion || compareVersions(remoteMainVersion, latestVersion) > 0)) {
      latestVersion = remoteMainVersion;
      source = 'main';
    }
    if (!latestVersion) {
      return { ...base, error: '未能从 GitHub 获取版本信息' };
    }

    const comparison = compareVersions(latestVersion, currentVersion);
    return {
      ok: true,
      currentVersion,
      latestVersion,
      hasUpdate: comparison !== null && comparison > 0,
      source,
      repoUrl,
      release: releaseInfo,
      main: {
        version: remoteMainVersion,
        commit: commitInfo,
      },
      checkedAt,
    };
  }

  async function check({ force = false } = {}) {
    const now = nowFn();
    if (cached && !force && now < cached.expiresAt) return cached.payload;
    if (inflight) return inflight;
    if (force && cached && now - lastRequestAt < minForceIntervalMs) return cached.payload;

    inflight = runCheck()
      .then((payload) => {
        const lifetime = payload.ok ? ttlMs : failureTtlMs;
        cached = { payload, expiresAt: nowFn() + lifetime };
        return payload;
      })
      .catch((error) => ({
        ok: false,
        currentVersion,
        checkedAt: new Date(nowFn()).toISOString(),
        error: describeError(error),
        repoUrl,
      }))
      .finally(() => {
        inflight = null;
      });
    return inflight;
  }

  return { check };
}

module.exports = {
  DEFAULT_REPO,
  buildCommitInfo,
  buildReleaseInfo,
  classifyAsset,
  compareVersions,
  createUpdateChecker,
  parseVersion,
  selectLatestRelease,
};
