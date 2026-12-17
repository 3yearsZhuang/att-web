'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createProblemImageCache } = require('../src/server/services/problem-images');

const {
  convertCodeforcesMath,
  extractPreText,
  parseCodeforcesProblemHtml,
  parseMemoryLimitMb,
  parseTimeLimitMs,
} = require('../src/server/utils/codeforces-html');
const {
  crawlCodeforcesContest,
  crawlCodeforcesSingle,
  extractCFProblem,
  fetchCodeforcesPage,
} = require('../src/server/services/codeforces');

const PROBLEM_HTML = `<!DOCTYPE html>
<html><body>
<div class="problem-statement">
  <div class="header">
    <div class="title">A. Sample Problem</div>
    <div class="time-limit">
      <div class="property-title">time limit per test</div>
      2 seconds
    </div>
    <div class="memory-limit">
      <div class="property-title">memory limit per test</div>
      256 megabytes
    </div>
  </div>
  <div>
    <p>Given $$$n$$$ integers $$$a_i$$$ and the following sum:</p>
    <p>$$$$ \\sum_{i=1}^{n} a_i $$$$</p>
  </div>
  <div class="input-specification">
    <div class="section-title">Input</div>
    <p>The first line contains $$$n$$$ ($$$1 \\le n \\le 100$$$).</p>
  </div>
  <div class="output-specification">
    <div class="section-title">Output</div>
    <p>Print the sum.</p>
  </div>
  <div class="sample-tests">
    <div class="section-title">Example</div>
    <div class="sample-test">
      <div class="input">
        <div class="title">Input</div>
        <pre data-content="3
1 2 3
"><div class="test-example-line test-example-line-even test-example-line-0">3</div><div class="test-example-line test-example-line-odd test-example-line-1">1 2 3</div></pre>
      </div>
      <div class="output">
        <div class="title">Output</div>
        <pre>6
</pre>
      </div>
      <div class="input">
        <div class="title">Input</div>
        <pre>2<br>4 &lt; 5<br></pre>
      </div>
      <div class="output">
        <div class="title">Output</div>
        <pre>9</pre>
      </div>
    </div>
  </div>
  <div class="note">
    <div class="section-title">Note</div>
    <p>For the first test case, $$$a_1 + a_2 + a_3 = 6$$$ which is $$$&lt; 10$$$.</p>
  </div>
</div>
</body></html>`;

test('parseCodeforcesProblemHtml extracts statement, limits, note and samples', () => {
  const parsed = parseCodeforcesProblemHtml(PROBLEM_HTML);
  assert.ok(parsed);
  assert.equal(parsed.title, 'A. Sample Problem');
  assert.equal(parsed.timeLimit, 2000);
  assert.equal(parsed.memoryLimit, 256);

  assert.match(parsed.description, /Given \$n\$ integers \$a_i\$/);
  assert.match(parsed.description, /\$\$\\sum_\{i=1\}\^\{n\} a_i\$\$/);
  assert.ok(!parsed.description.includes('$$$'));
  assert.match(parsed.description, /### Note/);
  assert.match(parsed.description, /which is \$< 10\$/);

  assert.equal(parsed.inputFormat, 'The first line contains $n$ ($1 \\le n \\le 100$).');
  assert.equal(parsed.outputFormat, 'Print the sum.');

  assert.deepEqual(parsed.tests, [
    { input: '3\n1 2 3', output: '6' },
    { input: '2\n4 < 5', output: '9' },
  ]);
});

test('parseCodeforcesProblemHtml handles interactive problems without input/output sections', () => {
  const html = `<div class="problem-statement">
    <div class="header">
      <div class="title">F1. Interactive</div>
      <div class="time-limit"><div class="property-title">time limit per test</div>3 seconds</div>
      <div class="memory-limit"><div class="property-title">memory limit per test</div>512 megabytes</div>
    </div>
    <div>
      <p>This is an interactive problem.</p>
      <p><span class="tex-font-style-bf">Interaction</span></p>
      <p>Ask queries.</p>
    </div>
    <div class="sample-tests">
      <div class="section-title">Example</div>
      <div class="sample-test">
        <div class="input"><div class="title">Input</div><pre>6 1 2</pre></div>
        <div class="output"><div class="title">Output</div><pre>! 5</pre></div>
      </div>
    </div>
  </div>`;
  const parsed = parseCodeforcesProblemHtml(html);
  assert.ok(parsed);
  assert.equal(parsed.timeLimit, 3000);
  assert.equal(parsed.memoryLimit, 512);
  assert.match(parsed.description, /This is an interactive problem/);
  assert.match(parsed.description, /Ask queries\./);
  assert.equal(parsed.inputFormat, '');
  assert.equal(parsed.outputFormat, '');
  assert.deepEqual(parsed.tests, [{ input: '6 1 2', output: '! 5' }]);
});

test('parseCodeforcesProblemHtml rejects challenge and unrelated pages', () => {
  assert.equal(parseCodeforcesProblemHtml('<html><title>Just a moment...</title></html>'), null);
  assert.equal(parseCodeforcesProblemHtml(''), null);
  assert.equal(parseCodeforcesProblemHtml(undefined), null);
});

test('convertCodeforcesMath converts inline and display delimiters', () => {
  assert.equal(convertCodeforcesMath('value $$$x$$$'), 'value $x$');
  assert.equal(convertCodeforcesMath('$$$ x + y $$$'), '$x + y$');
  assert.equal(convertCodeforcesMath('$$$$ a + b $$$$'), '$$a + b$$');
  assert.equal(convertCodeforcesMath('$$$a$$$ and $$$b$$$'), '$a$ and $b$');
});

test('extractPreText supports data-content, line divs and plain text with br', () => {
  const withData = '<pre data-content="1\n2 &lt; 3\n"><div class="test-example-line">1</div></pre>';
  assert.equal(extractPreText(withData), '1\n2 < 3');
  const withLines = '<pre><div class="test-example-line">10</div><div class="test-example-line">20</div></pre>';
  assert.equal(extractPreText(withLines), '10\n20');
  const withBr = '<pre>YES<br>NO<br></pre>';
  assert.equal(extractPreText(withBr), 'YES\nNO');
});

test('parseTimeLimitMs and parseMemoryLimitMb parse Codeforces units', () => {
  assert.equal(parseTimeLimitMs('time limit per test 2 seconds'), 2000);
  assert.equal(parseTimeLimitMs('1 second'), 1000);
  assert.equal(parseTimeLimitMs('500 milliseconds'), 500);
  assert.equal(parseTimeLimitMs('250 ms'), 250);
  assert.equal(parseTimeLimitMs('unknown'), null);

  assert.equal(parseMemoryLimitMb('memory limit per test 256 megabytes'), 256);
  assert.equal(parseMemoryLimitMb('512 MB'), 512);
  assert.equal(parseMemoryLimitMb('64 megabytes'), 64);
  assert.equal(parseMemoryLimitMb('1 gigabyte'), 1024);
  assert.equal(parseMemoryLimitMb('2048 kilobytes'), 2);
  assert.equal(parseMemoryLimitMb('unknown'), null);
});

test('extractCFProblem supports contest, problemset and gym URLs', () => {
  assert.deepEqual(extractCFProblem('https://codeforces.com/contest/1700/problem/A'), {
    contestId: '1700',
    problemIndex: 'A',
  });
  assert.deepEqual(extractCFProblem('https://codeforces.com/problemset/problem/4/A'), {
    contestId: '4',
    problemIndex: 'A',
  });
  assert.deepEqual(extractCFProblem('https://codeforces.com/gym/102001/problem/A'), {
    contestId: '102001',
    problemIndex: 'A',
  });
  assert.equal(extractCFProblem('https://example.com/contest/1'), null);
});

test('fetchCodeforcesPage falls back to the next source when Cloudflare blocks the first', async () => {
  const sources = [
    { name: 'codeforces', buildUrl: () => 'https://mock/blocked', timeoutMs: 100 },
    { name: 'translate', buildUrl: () => 'https://mock/proxy', timeoutMs: 100 },
  ];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === 'https://mock/blocked') {
      return { status: 403, data: '<html><title>Just a moment...</title></html>' };
    }
    return { status: 200, data: PROBLEM_HTML };
  };
  const page = await fetchCodeforcesPage('1700', 'A', { fetchImpl, sources });
  assert.equal(page.htmlSource, 'translate');
  assert.deepEqual(calls, ['https://mock/blocked', 'https://mock/proxy']);
  assert.equal(page.tests.length, 2);

  const networkErrorFetch = async (url) => {
    if (url === 'https://mock/blocked') throw new Error('Request timeout');
    return { status: 200, data: PROBLEM_HTML };
  };
  const recovered = await fetchCodeforcesPage('1700', 'A', { fetchImpl: networkErrorFetch, sources });
  assert.equal(recovered.htmlSource, 'translate');
});

test('fetchCodeforcesPage reports a clear error when every source fails', async () => {
  const sources = [
    { name: 'codeforces', buildUrl: () => 'https://mock/a', timeoutMs: 100 },
    { name: 'translate', buildUrl: () => 'https://mock/b', timeoutMs: 100 },
  ];
  const fetchImpl = async () => ({ status: 403, data: '<title>Just a moment...</title>' });
  await assert.rejects(() => fetchCodeforcesPage('1700', 'A', { fetchImpl, sources }), /Codeforces 题面获取失败/);
});

test('crawlCodeforcesSingle builds a complete problem with statement and samples', async () => {
  const problems = [{ contestId: 1700, index: 'A', name: 'Sample Problem', rating: 800, tags: ['greedy', 'math'] }];
  const sources = [
    { name: 'mock', buildUrl: (contestId, index) => `https://mock/${contestId}/${index}`, timeoutMs: 100 },
  ];
  const fetchImpl = async () => ({ status: 200, data: PROBLEM_HTML });

  const result = await crawlCodeforcesSingle('https://codeforces.com/problemset/problem/1700/A', {
    problems,
    fetchImpl,
    sources,
  });
  assert.equal(result.id, 10000 + 1700 * 100 + 'A'.charCodeAt(0));
  assert.equal(result.title, '1700A. Sample Problem');
  assert.equal(result.source, 'codeforces');
  assert.equal(result.source_url, 'https://codeforces.com/contest/1700/problem/A');
  assert.equal(result.difficulty, 'easy');
  assert.equal(result.time_limit, 2000);
  assert.equal(result.memory_limit, 256);
  assert.deepEqual(result.tags, ['Codeforces', 'greedy', 'math']);
  assert.equal(result.tests.length, 2);
  assert.equal(result.tests[0].input, '3\n1 2 3');
  assert.match(result.constraints, /来源: Codeforces 1700A/);
  assert.match(result.constraints, /难度评分: 800/);
  assert.match(result.constraints, /时间限制: 2000ms/);
  assert.match(result.constraints, /内存限制: 256MB/);
  assert.deepEqual(result._cfInfo, { contestId: '1700', problemIndex: 'A' });
});

test('crawlCodeforcesSingle downloads statement images and rewrites them to local URLs', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'att-cf-images-'));
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const htmlWithImage = PROBLEM_HTML.replace(
    '<p>For the first test case,',
    '<p><img class="tex-graphics" src="https://espresso.codeforces.com/abc123.png"></p><p>For the first test case,',
  );
  const imageCalls = [];
  const imageCache = createProblemImageCache({
    dataDir,
    logger: { warn() {} },
    fetchImpl: async (url) => {
      imageCalls.push(url);
      return { status: 200, data: pngBytes };
    },
  });
  const problems = [{ contestId: 1700, index: 'A', name: 'Image Problem', rating: 1200, tags: ['math'] }];
  const sources = [
    { name: 'mock', buildUrl: (contestId, index) => `https://mock/${contestId}/${index}`, timeoutMs: 100 },
  ];
  try {
    const result = await crawlCodeforcesSingle('https://codeforces.com/contest/1700/problem/A', {
      problems,
      fetchImpl: async () => ({ status: 200, data: htmlWithImage }),
      sources,
      imageCache,
    });
    const match = result.description.match(/!\[\]\((\/api\/problem-images\/[a-f0-9]{32}\.png)\)/);
    assert.ok(match, 'description should reference the local image URL');
    assert.ok(!result.description.includes('espresso.codeforces.com'));
    assert.deepEqual(imageCalls, ['https://espresso.codeforces.com/abc123.png']);
    const savedPath = path.join(dataDir, 'problem-images', path.basename(match[1]));
    assert.deepEqual(fs.readFileSync(savedPath), pngBytes);
    assert.equal(result.tests.length, 2);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('crawlCodeforcesContest fetches every problem of the contest in order', async () => {
  const problems = [
    { contestId: 1700, index: 'A', name: 'First', rating: 800, tags: ['greedy'] },
    { contestId: 1700, index: 'B', name: 'Second', rating: 1500, tags: ['math'] },
    { contestId: 1701, index: 'A', name: 'Other Contest', rating: 2000, tags: ['dp'] },
  ];
  const sources = [
    { name: 'mock', buildUrl: (contestId, index) => `https://mock/${contestId}/${index}`, timeoutMs: 100 },
  ];
  const fetchImpl = async () => ({ status: 200, data: PROBLEM_HTML });

  const contest = await crawlCodeforcesContest('1700', { problems, fetchImpl, sources });
  assert.equal(contest.contestName, 'Codeforces Contest 1700');
  assert.deepEqual(
    contest.problems.map((problem) => problem.title),
    ['1700A. First', '1700B. Second'],
  );
  assert.equal(contest.problems[0].difficulty, 'easy');
  assert.equal(contest.problems[1].difficulty, 'medium');
  assert.ok(contest.problems.every((problem) => problem.tests.length === 2));
});
