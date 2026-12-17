'use strict';

const { spawn } = require('node:child_process');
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
        compile: (p) => ['javac', [
            '-J-Dstdout.encoding=UTF-8', '-J-Dstderr.encoding=UTF-8',
            '-encoding', 'UTF-8', '-d', path.dirname(p), p,
        ]],
        run: (p) => ['java', [
            '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-cp', path.dirname(p), 'Main',
        ]],
    },
};

// 输出上限：单条 stdout / stderr 超过此字节数即截断，避免恶意/异常代码疯狂输出撑爆内存。
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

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
        // detached + 独立进程组：超时时能连同用户代码 fork 的子进程一起清理，避免残留僵尸进程。
        const proc = spawn(cmd, args, {
            cwd: opts.cwd,
            windowsHide: true,
            detached: process.platform !== 'win32',
        });
        let stdout = '', stderr = '', timedOut = false;
        const truncated = { flag: false };
        const startTime = Date.now();
        const timer = setTimeout(() => {
            timedOut = true;
            killProcessTree(proc);
        }, opts.timeout);
        proc.stdout.setEncoding('utf8').on('data', chunk => { stdout = appendCapped(stdout, chunk, truncated); });
        proc.stderr.setEncoding('utf8').on('data', chunk => { stderr = appendCapped(stderr, chunk, truncated); });
        proc.stdin.on('error', (err) => {
            if (err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') stderr += err.message;
        });
        proc.on('error', err => { stderr += err.message; });
        proc.on('close', (code, signal) => {
            clearTimeout(timer);
            resolve({ code: code ?? -1, signal, stdout, stderr, time: Date.now() - startTime, timeOut: timedOut, truncated: truncated.flag });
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

async function withCompiledProgram(language, sourceCode, execute) {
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
        const [program, programArgs] = lang.run(sourcePath);
        return await execute(input => runCommand(program, programArgs, {
            cwd, timeout: 5000, input: String(input ?? ''),
        }));
    } finally {
        await fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 })
            .catch(err => console.warn('[ATT] 清理评测目录失败:', err.message));
    }
}

function handleJudge(problem, language, sourceCode) {
    if (!Array.isArray(problem.tests) || !problem.tests.length) {
        return { error: '没有可评测的测试用例', stage: 'judge' };
    }
    return withCompiledProgram(language, sourceCode, async (run) => {
        const results = [];
        for (const [id, tc] of problem.tests.entries()) {
            const result = await run(tc.input);
            const expected = String(tc.output ?? '').replace(/\r\n/g, '\n').trim();
            const actual = result.stdout.replace(/\r\n/g, '\n').trim();
            const pass = result.code === 0 && expected === actual && !result.timeOut;
            results.push({ id, ...result, pass, expected, actual });
        }
        return { results };
    });
}

// 批量运行样例时只编译一次。
function handleRunBatch(language, sourceCode, inputs) {
    return withCompiledProgram(language, sourceCode, async (run) => {
        const results = [];
        for (const [slotIndex, input] of inputs.entries()) {
            results.push({ slotIndex, ...await run(input) });
        }
        return { results };
    });
}

module.exports = {
  LANGUAGES,
  setTmpDirectory,
  runCommand,
  withCompiledProgram,
  handleJudge,
  handleRunBatch,
};
