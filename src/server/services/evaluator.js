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

function runCommand(cmd, args, opts = {}) {
    return new Promise((resolve) => {
        const proc = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true });
        let stdout = '', stderr = '', timedOut = false;
        const startTime = Date.now();
        const timer = setTimeout(() => {
            timedOut = true;
            proc.kill();
        }, opts.timeout);
        proc.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
        proc.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
        proc.stdin.on('error', (err) => {
            if (err.code !== 'EPIPE' && err.code !== 'ERR_STREAM_DESTROYED') stderr += err.message;
        });
        proc.on('error', err => { stderr += err.message; });
        proc.on('close', (code, signal) => {
            clearTimeout(timer);
            resolve({ code: code ?? -1, signal, stdout, stderr, time: Date.now() - startTime, timeOut: timedOut });
        });
        proc.stdin.end(opts.input);
    });
}

async function withCompiledProgram(language, sourceCode, execute) {
    if (!Object.hasOwn(LANGUAGES, language)) {
        return { error: '不支持的语言', stage: 'compile', compiled: false };
    }
    if (typeof sourceCode !== 'string') {
        return { error: '缺少源代码', stage: 'compile', compiled: false };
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
