'use strict';

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let TMP_DIR = path.join(os.tmpdir(), 'att-eval');
fs.mkdirSync(TMP_DIR, { recursive: true });

function setTmpDirectory(directory) {
  TMP_DIR = path.resolve(directory);
  fs.mkdirSync(TMP_DIR, { recursive: true });
}

// ===== 语言配置 =====
const IS_WIN = process.platform === 'win32';
const EXE_EXT = IS_WIN ? '.exe' : '.bin';
const PY_CMD = IS_WIN ? 'python' : 'python3';

function binPathOf(srcPath) {
  return srcPath.slice(0, -path.extname(srcPath).length) + EXE_EXT;
}

const LANGUAGES = {
  cpp: {
    filename: 'solution.cpp',
    compile: (p) => ['g++', ['-O2', '-std=c++17', '-o', binPathOf(p), p, '-DONLINE_JUDGE']],
    run: (p) => [binPathOf(p), []],
  },
  c: {
    filename: 'solution.c',
    compile: (p) => ['gcc', ['-O2', '-std=c11', '-o', binPathOf(p), p, '-DONLINE_JUDGE']],
    run: (p) => [binPathOf(p), []],
  },
  python: {
    filename: 'solution.py',
    compile: (p) => [PY_CMD, ['-X', 'utf8', '-m', 'py_compile', p]],
    run: (p) => [PY_CMD, ['-X', 'utf8', p]],
  },
  java: {
    filename: 'Main.java',
    compile: (p) => [
      'javac',
      ['-J-Dstdout.encoding=UTF-8', '-J-Dstderr.encoding=UTF-8', '-encoding', 'UTF-8', '-d', path.dirname(p), p],
    ],
    run: (p) => ['java', ['-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-cp', path.dirname(p), 'Main']],
  },
};

// ===== 资源限制 =====
// 注意：评测器以启动应用的系统账号运行用户代码，不是安全沙箱，无法隔离文件系统与网络访问。
// 这里只做“尽力而为”的资源约束：墙钟超时（全平台）、输出上限（全平台）、CPU 时间与单文件写入上限（POSIX），
// 以及支持 RLIMIT_AS 的系统（如 Linux）上的虚拟内存上限；Windows 目前只有墙钟超时与进程树清理。
const DEFAULT_RUN_TIMEOUT_MS = 5000;
const MIN_RUN_TIMEOUT_MS = 200;
const MAX_RUN_TIMEOUT_MS = 15000;
const DEFAULT_MEMORY_LIMIT_MB = 256;
const MIN_MEMORY_LIMIT_MB = 64;
const MAX_MEMORY_LIMIT_MB = 2048;

// 输出上限：单条 stdout / stderr 超过此字节数即截断，避免恶意/异常代码疯狂输出撑爆内存。
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
// ulimit -f 的单位是块（bash 为 1024 字节、dash 为 512 字节），131072 块约 64–128 MB，足够普通程序运行。
const MAX_WRITTEN_FILE_BLOCKS = 131072;

let memoryUlimitChecked = null;
function supportsMemoryUlimit() {
  if (memoryUlimitChecked !== null) return memoryUlimitChecked;
  if (IS_WIN) {
    memoryUlimitChecked = false;
    return memoryUlimitChecked;
  }
  try {
    // macOS 不支持通过 sh 设置 RLIMIT_AS（ulimit -v 返回失败），因此启动时探测一次。
    memoryUlimitChecked = spawnSync('/bin/sh', ['-c', 'ulimit -v 65536'], { stdio: 'ignore' }).status === 0;
  } catch {
    memoryUlimitChecked = false;
  }
  return memoryUlimitChecked;
}

function normalizeRunTimeout(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_RUN_TIMEOUT_MS;
  return Math.min(MAX_RUN_TIMEOUT_MS, Math.max(MIN_RUN_TIMEOUT_MS, Math.round(number)));
}

function normalizeMemoryLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return DEFAULT_MEMORY_LIMIT_MB;
  return Math.min(MAX_MEMORY_LIMIT_MB, Math.max(MIN_MEMORY_LIMIT_MB, Math.round(number)));
}

// 题面字段 time_limit（毫秒）/ memory_limit（MB）真正参与评测；也接受 timeoutMs / memoryLimitMB 形式的覆盖值。
function resolveRunLimits(problem = {}, overrides = {}) {
  const timeoutMs =
    overrides.timeoutMs ?? overrides.timeLimitMs ?? problem?.time_limit ?? problem?.timeoutMs ?? problem?.timeLimitMs;
  const memoryLimitMB = overrides.memoryLimitMB ?? problem?.memory_limit ?? problem?.memoryLimitMB;
  return {
    timeoutMs: normalizeRunTimeout(timeoutMs),
    memoryLimitMB: normalizeMemoryLimit(memoryLimitMB),
  };
}

// 把用户程序包进 /bin/sh：先设置 ulimit，再 exec 目标程序，PID 与进程组保持不变，超时仍可整组清理。
function buildLimitedRunInvocation(cmd, args, limits = {}) {
  if (IS_WIN) return { command: cmd, args };
  const timeoutMs = limits.timeoutMs || DEFAULT_RUN_TIMEOUT_MS;
  const cpuSeconds = Math.max(1, Math.ceil(timeoutMs / 1000));
  const statements = [
    `ulimit -t ${cpuSeconds} 2>/dev/null || true`,
    `ulimit -f ${MAX_WRITTEN_FILE_BLOCKS} 2>/dev/null || true`,
  ];
  if (Number(limits.memoryLimitMB) > 0 && supportsMemoryUlimit()) {
    statements.push(`ulimit -v ${Math.round(Number(limits.memoryLimitMB)) * 1024} 2>/dev/null || true`);
  }
  const script = `${statements.join('; ')}; exec "$@"`;
  return { command: '/bin/sh', args: ['-c', script, 'att-runner', cmd, ...args] };
}

function appendCapped(target, chunk, truncated) {
  const room = MAX_OUTPUT_BYTES - target.length;
  if (room <= 0) {
    truncated.flag = true;
    return target;
  }
  const keep = chunk.slice(0, room);
  if (keep.length < chunk.length) truncated.flag = true;
  return target + keep;
}

function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const invocation = opts.resourceLimits
      ? buildLimitedRunInvocation(cmd, args, opts.resourceLimits)
      : { command: cmd, args };
    // detached + 独立进程组：超时时能连同用户代码 fork 的子进程一起清理，避免残留僵尸进程。
    const proc = spawn(invocation.command, invocation.args, {
      cwd: opts.cwd,
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    let stdout = '',
      stderr = '',
      timedOut = false;
    const truncated = { flag: false };
    const startTime = Date.now();
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(proc);
    }, opts.timeout);
    proc.stdout.setEncoding('utf8').on('data', (chunk) => {
      stdout = appendCapped(stdout, chunk, truncated);
    });
    proc.stderr.setEncoding('utf8').on('data', (chunk) => {
      stderr = appendCapped(stderr, chunk, truncated);
    });
    proc.stdin.on('error', (err) => {
      if (err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') stderr += err.message;
    });
    proc.on('error', (err) => {
      stderr += err.message;
    });
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      // 命中 ulimit -t 时进程收到 SIGXCPU，对判题而言同样属于超时。
      const cpuExceeded = signal === 'SIGXCPU';
      resolve({
        code: code ?? -1,
        signal,
        stdout,
        stderr,
        time: Date.now() - startTime,
        timeOut: timedOut || cpuExceeded,
        truncated: truncated.flag,
      });
    });
    proc.stdin.end(opts.input);
  });
}

// 结束进程及其整个子进程树：Windows 用 taskkill /T，POSIX 用负 PID 杀进程组。
function killProcessTree(proc) {
  if (!proc.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () => {
        proc.kill();
      });
    } else {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {
        proc.kill('SIGKILL');
      }
    }
  } catch {
    proc.kill();
  }
}

async function withCompiledProgram(language, sourceCode, execute, options = {}) {
  if (!Object.hasOwn(LANGUAGES, language)) {
    return { error: '不支持的语言', stage: 'compile', compiled: false };
  }
  if (typeof sourceCode !== 'string') {
    return { error: '缺少源代码', stage: 'compile', compiled: false };
  }
  if (sourceCode.length > 2 * 1024 * 1024) {
    return { error: '源代码过长（最多 2MB）', stage: 'compile', compiled: false };
  }
  const lang = LANGUAGES[language];
  const limits = resolveRunLimits(options);
  const cwd = await fs.promises.mkdtemp(path.join(TMP_DIR, 'run-'));
  try {
    const sourcePath = path.join(cwd, lang.filename);
    await fs.promises.writeFile(sourcePath, sourceCode);
    const [cmd, args] = lang.compile(sourcePath);
    const result = await runCommand(cmd, args, { cwd, timeout: 15000 });
    if (result.code !== 0 || result.timeOut) {
      const error = result.timeOut ? '编译超时' : result.stderr || result.stdout || '编译失败';
      return { error, stage: 'compile', compiled: false };
    }
    if (!execute) return { compiled: true };
    const [program, baseArgs] = lang.run(sourcePath);
    const programArgs = [...baseArgs];
    // JVM 会预留大块虚拟地址空间，不能套用 RLIMIT_AS 内存上限；改为限制堆大小。
    if (language === 'java' && limits.memoryLimitMB > 0) {
      programArgs.unshift(`-Xmx${limits.memoryLimitMB}m`);
    }
    const resourceLimits = {
      timeoutMs: limits.timeoutMs,
      memoryLimitMB: language === 'java' ? 0 : limits.memoryLimitMB,
    };
    return await execute((input) =>
      runCommand(program, programArgs, {
        cwd,
        timeout: limits.timeoutMs,
        input: String(input ?? ''),
        resourceLimits,
      }),
    );
  } finally {
    await fs.promises
      .rm(cwd, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 })
      .catch((err) => console.warn('[ATT] 清理评测目录失败:', err.message));
  }
}

function handleJudge(problem, language, sourceCode, overrides = {}) {
  if (!Array.isArray(problem.tests) || !problem.tests.length) {
    return { error: '没有可评测的测试用例', stage: 'judge' };
  }
  const limits = resolveRunLimits(problem, overrides);
  return withCompiledProgram(
    language,
    sourceCode,
    async (run) => {
      const results = [];
      for (const [id, tc] of problem.tests.entries()) {
        const result = await run(tc.input);
        const expected = String(tc.output ?? '')
          .replace(/\r\n/g, '\n')
          .trim();
        const actual = result.stdout.replace(/\r\n/g, '\n').trim();
        const pass = result.code === 0 && expected === actual && !result.timeOut;
        results.push({ id, ...result, pass, expected, actual });
      }
      return { results };
    },
    limits,
  );
}

// 批量运行样例时只编译一次。
function handleRunBatch(language, sourceCode, inputs, options = {}) {
  return withCompiledProgram(
    language,
    sourceCode,
    async (run) => {
      const results = [];
      for (const [slotIndex, input] of inputs.entries()) {
        results.push({ slotIndex, ...(await run(input)) });
      }
      return { results };
    },
    options,
  );
}

module.exports = {
  LANGUAGES,
  DEFAULT_RUN_TIMEOUT_MS,
  MIN_RUN_TIMEOUT_MS,
  MAX_RUN_TIMEOUT_MS,
  DEFAULT_MEMORY_LIMIT_MB,
  MIN_MEMORY_LIMIT_MB,
  MAX_MEMORY_LIMIT_MB,
  MAX_OUTPUT_BYTES,
  setTmpDirectory,
  normalizeRunTimeout,
  normalizeMemoryLimit,
  resolveRunLimits,
  supportsMemoryUlimit,
  buildLimitedRunInvocation,
  runCommand,
  withCompiledProgram,
  handleJudge,
  handleRunBatch,
};
