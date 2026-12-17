'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { startApplication } = require('../src/server/app');
const {
  buildReleaseInfo,
  classifyAsset,
  compareVersions,
  createUpdateChecker,
  parseVersion,
  selectLatestRelease,
} = require('../src/server/services/update-checker');

const REPO = 'wait-yyy/att-web';
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases?per_page=10`;
const PACKAGE_URL = `https://api.github.com/repos/${REPO}/contents/package.json?ref=main`;
const COMMIT_URL = `https://api.github.com/repos/${REPO}/commits/main`;

function jsonResponse(data, options = {}) {
  const status = options.status ?? 200;
  const headers = options.headers || {};
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: async () => data,
  };
}

function encodePackage(metadata) {
  return Buffer.from(JSON.stringify(metadata), 'utf8').toString('base64');
}

function createFixture(overrides = {}) {
  const releaseAssets = overrides.releaseAssets ?? [
    {
      name: 'Algorithm.Training.Tool.Setup.1.5.0.exe',
      size: 115_900_000,
      browser_download_url: 'https://github.com/download/Setup-1.5.0.exe',
    },
    {
      name: 'Algorithm.Training.Tool.1.5.0.exe',
      size: 105_400_000,
      browser_download_url: 'https://github.com/download/Portable-1.5.0.exe',
    },
    { name: 'checksums.txt', size: 512, browser_download_url: 'https://github.com/download/checksums.txt' },
  ];
  const routes = overrides.routes || {
    [RELEASES_URL]: () =>
      jsonResponse([
        {
          tag_name: 'v1.5.0',
          name: 'ATT 1.5.0',
          html_url: 'https://github.com/wait-yyy/att-web/releases/tag/v1.5.0',
          published_at: '2026-12-20T10:00:00Z',
          body: '## 更新内容\n- 新增版本更新检查',
          draft: false,
          prerelease: false,
          assets: releaseAssets,
        },
        {
          tag_name: 'v1.4.0',
          name: 'ATT 1.4.0',
          html_url: 'https://github.com/wait-yyy/att-web/releases/tag/v1.4.0',
          published_at: '2026-12-16T04:00:00Z',
          body: '',
          draft: false,
          prerelease: false,
          assets: [],
        },
      ]),
    [PACKAGE_URL]: () =>
      jsonResponse({ content: encodePackage({ version: overrides.mainVersion ?? '1.5.0' }), encoding: 'base64' }),
    [COMMIT_URL]: () =>
      jsonResponse({
        sha: 'abcdef1234567890abcdef1234567890abcdef12',
        html_url: `https://github.com/${REPO}/commit/abcdef1234567890abcdef1234567890abcdef12`,
        commit: {
          message: 'feat: add update checker\n\ndetails',
          author: { date: '2026-12-20T09:00:00Z' },
        },
      }),
  };
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const handler = routes[url];
    if (!handler) throw new TypeError(`unexpected url: ${url}`);
    return handler(url);
  };
  return { calls, fetchImpl, routes };
}

test('compareVersions follows semantic version ordering', () => {
  assert.equal(compareVersions('1.4.0', '1.4.0'), 0);
  assert.equal(compareVersions('v1.5.0', '1.4.9'), 1);
  assert.equal(compareVersions('1.4.0', 'v1.4.1'), -1);
  assert.equal(compareVersions('1.4.0', '1.4.0-beta.1'), 1);
  assert.equal(compareVersions('1.4.0-beta.2', '1.4.0-beta.10'), -1);
  assert.equal(compareVersions('invalid', '1.0.0'), null);
  assert.deepEqual(parseVersion('v1.4.0-beta.1'), {
    major: 1,
    minor: 4,
    patch: 0,
    prerelease: ['beta', '1'],
  });
});

test('selectLatestRelease ignores drafts, prereleases and invalid tags', () => {
  const releases = [
    { tag_name: 'v1.5.0', draft: true, assets: [] },
    { tag_name: 'v1.6.0-rc.1', prerelease: true, assets: [] },
    { tag_name: 'nightly', assets: [] },
    { tag_name: 'v1.5.1', assets: [] },
    { tag_name: 'v1.4.0', assets: [] },
  ];
  assert.equal(selectLatestRelease(releases).tag_name, 'v1.5.1');
  assert.equal(selectLatestRelease([]), null);
  assert.equal(selectLatestRelease(null), null);
});

test('buildReleaseInfo classifies installer and portable assets', () => {
  assert.equal(classifyAsset('ATT Setup 1.5.0.exe'), 'installer');
  assert.equal(classifyAsset('ATT-1.5.0.exe'), 'portable');
  assert.equal(classifyAsset('ATT-1.5.0.msi'), 'installer');
  assert.equal(classifyAsset('ATT-1.5.0.zip'), 'archive');
  assert.equal(classifyAsset('notes.txt'), 'other');

  const info = buildReleaseInfo({
    tag_name: 'v1.5.0',
    name: 'ATT 1.5.0',
    html_url: 'https://example.test/release',
    published_at: '2026-12-20T10:00:00Z',
    body: 'notes',
    assets: [
      { name: 'ATT.Setup.1.5.0.exe', size: 1000, browser_download_url: 'https://example.test/setup.exe' },
      { name: 'ATT.1.5.0.exe', size: 900, browser_download_url: 'https://example.test/portable.exe' },
      { name: '', browser_download_url: 'https://example.test/broken' },
    ],
  });
  assert.equal(info.version, '1.5.0');
  assert.equal(info.installer.url, 'https://example.test/setup.exe');
  assert.equal(info.portable.url, 'https://example.test/portable.exe');
  assert.equal(info.downloads.length, 2);
  assert.equal(info.notes, 'notes');
});

test('update checker reports a newer release and caches results', async () => {
  const { calls, fetchImpl } = createFixture();
  let now = Date.parse('2026-12-16T05:00:00Z');
  const checker = createUpdateChecker({
    currentVersion: '1.4.0',
    fetchImpl,
    now: () => now,
    minForceIntervalMs: 1000,
    ttlMs: 10000,
  });

  const first = await checker.check();
  assert.equal(first.ok, true);
  assert.equal(first.hasUpdate, true);
  assert.equal(first.currentVersion, '1.4.0');
  assert.equal(first.latestVersion, '1.5.0');
  assert.equal(first.source, 'release');
  assert.equal(first.release.installer.name, 'Algorithm.Training.Tool.Setup.1.5.0.exe');
  assert.equal(first.release.portable.name, 'Algorithm.Training.Tool.1.5.0.exe');
  assert.equal(first.main.version, '1.5.0');
  assert.equal(first.main.commit.shortSha, 'abcdef1');
  assert.equal(first.main.commit.message, 'feat: add update checker');
  assert.equal(first.repoUrl, `https://github.com/${REPO}`);
  assert.equal(first.checkedAt, '2026-12-16T05:00:00.000Z');
  assert.equal(calls.length, 3);

  await checker.check();
  assert.equal(calls.length, 3, 'cached result should not trigger new requests');

  now += 500;
  await checker.check({ force: true });
  assert.equal(calls.length, 3, 'forced checks inside the minimum interval reuse the cache');

  now += 600;
  await checker.check({ force: true });
  assert.equal(calls.length, 6, 'forced checks after the interval refresh');

  now += 10001;
  await checker.check();
  assert.equal(calls.length, 9, 'expired cache triggers a refresh');
});

test('update checker prefers a newer main branch version over older releases', async () => {
  const { fetchImpl } = createFixture({ mainVersion: '2.0.0' });
  const checker = createUpdateChecker({ currentVersion: '1.4.0', fetchImpl });

  const result = await checker.check();
  assert.equal(result.ok, true);
  assert.equal(result.hasUpdate, true);
  assert.equal(result.latestVersion, '2.0.0');
  assert.equal(result.source, 'main');
  assert.equal(result.release.version, '1.5.0');
});

test('update checker reports no update when versions match', async () => {
  const { fetchImpl } = createFixture({ mainVersion: '1.5.0' });
  const checker = createUpdateChecker({ currentVersion: '1.5.0', fetchImpl });

  const result = await checker.check();
  assert.equal(result.ok, true);
  assert.equal(result.hasUpdate, false);
  assert.equal(result.latestVersion, '1.5.0');
  assert.equal(result.source, 'release');
});

test('update checker degrades gracefully when GitHub is unreachable or rate limited', async () => {
  const offline = createFixture({
    routes: {
      [RELEASES_URL]: () => {
        throw new TypeError('fetch failed');
      },
      [PACKAGE_URL]: () => jsonResponse({ content: encodePackage({ version: '1.5.0' }), encoding: 'base64' }),
      [COMMIT_URL]: () => jsonResponse({ sha: 'abc' }),
    },
  });
  let now = 1000;
  const offlineChecker = createUpdateChecker({
    currentVersion: '1.4.0',
    failureTtlMs: 5000,
    fetchImpl: offline.fetchImpl,
    now: () => now,
  });
  const offlineResult = await offlineChecker.check();
  assert.equal(offlineResult.ok, false);
  assert.match(offlineResult.error, /无法连接 GitHub/);
  assert.equal(offlineResult.currentVersion, '1.4.0');
  const callsAfterFirst = offline.calls.length;
  now += 1000;
  await offlineChecker.check();
  assert.equal(offline.calls.length, callsAfterFirst, 'failures are cached briefly');

  const limited = createFixture({
    routes: {
      [RELEASES_URL]: () =>
        jsonResponse(
          { message: 'rate limited' },
          {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0' },
          },
        ),
      [PACKAGE_URL]: () => jsonResponse({ content: encodePackage({ version: '1.5.0' }), encoding: 'base64' }),
      [COMMIT_URL]: () => jsonResponse({ sha: 'abc' }),
    },
  });
  const limitedChecker = createUpdateChecker({ currentVersion: '1.4.0', fetchImpl: limited.fetchImpl });
  const limitedResult = await limitedChecker.check();
  assert.equal(limitedResult.ok, false);
  assert.match(limitedResult.error, /频率受限/);
});

test('HTTP update-check endpoint exposes checker results and respects force', { timeout: 10000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'att-update-http-'));
  fs.copyFileSync(path.join(root, 'data', 'problems.json'), path.join(dataDirectory, 'problems.json'));

  const checkCalls = [];
  const application = await startApplication({
    dataDir: dataDirectory,
    host: '127.0.0.1',
    httpPort: 0,
    logger: { info() {}, warn() {}, error() {} },
    publicDir: path.join(root, 'public'),
    tmpDir: path.join(dataDirectory, 'tmp'),
    updateChecker: {
      async check(options) {
        checkCalls.push(options);
        return {
          ok: true,
          currentVersion: '1.4.0',
          latestVersion: '1.5.0',
          hasUpdate: true,
          source: 'release',
          repoUrl: `https://github.com/${REPO}`,
          release: null,
          main: { version: '1.5.0', commit: null },
          checkedAt: '2026-12-16T05:00:00.000Z',
        };
      },
    },
    wsPort: 0,
  });

  try {
    const firstResponse = await fetch(`${application.urls.http}/api/update-check`);
    assert.equal(firstResponse.status, 200);
    const firstPayload = await firstResponse.json();
    assert.equal(firstPayload.ok, true);
    assert.equal(firstPayload.latestVersion, '1.5.0');
    assert.deepEqual(checkCalls[0], { force: false });

    const forcedResponse = await fetch(`${application.urls.http}/api/update-check?force=1`);
    assert.equal(forcedResponse.status, 200);
    await forcedResponse.json();
    assert.deepEqual(checkCalls[1], { force: true });
  } finally {
    await application.close();
    fs.rmSync(dataDirectory, { recursive: true, force: true });
  }
});
