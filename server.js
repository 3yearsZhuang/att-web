#!/usr/bin/env node
/**
 * Algorithm Training Tool - Local Server
 * 
 * 功能：
 * 1. 评测服务（WebSocket）- 编译/运行/评测 C++/C/Python/Java
 * 2. Codeforces 题目爬取 - 按题号/URL/比赛爬取
 * 3. 洛谷题目爬取 - 按题号/题单爬取
 * 4. LLM Agent 造数据 - 分析题目生成测试用例
 * 
 * 启动后监听 ws://localhost:9876
 */

const { WebSocketServer } = require('ws');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { randomUUID } = require('crypto');
const https = require('https');
const http = require('http');

const PORT = +(process.env.ATT_PORT || 9876);
const HTTP_PORT = +(process.env.ATT_HTTP_PORT || 9877);
const TMP_DIR = path.join(os.tmpdir(), 'att-eval');
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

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

// ===== HTTP 请求工具（带 cookie 和重定向处理） =====
function fetch(url, opts = {}, cookies = {}, redirectCount = 0) {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) return reject(new Error('Too many redirects'));
        const mod = url.startsWith('https') ? https : http;
        const cookieStr = Object.entries(cookies).map(([k,v]) => `${k}=${v}`).join('; ');
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            ...(cookieStr ? { 'Cookie': cookieStr } : {}),
            ...opts.headers,
        };
        const req = mod.get(url, { headers, timeout: 20000 }, (res) => {
            // 收集 Set-Cookie
            (res.headers['set-cookie'] || []).forEach(sc => {
                const [pair] = sc.split(';');
                const eqIdx = pair.indexOf('=');
                if (eqIdx > 0) {
                    cookies[pair.substring(0, eqIdx).trim()] = pair.substring(eqIdx + 1).trim();
                }
            });
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                let loc = res.headers.location;
                if (loc.startsWith('/')) {
                    const u = new URL(url);
                    loc = `${u.protocol}//${u.host}${loc}`;
                }
                res.resume();
                return resolve(fetch(loc, opts, cookies, redirectCount + 1));
            }
            let data = '';
            res.on('data', d => data += d);
            res.on('end', () => resolve({ status: res.statusCode, data, headers: res.headers }));
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
    });
}

function fetchJSON(url, opts = {}) {
    return fetch(url, opts).then(r => {
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        try { return JSON.parse(r.data); }
        catch { throw new Error('Response is not JSON'); }
    });
}

// 从 HTML 中提取洛谷嵌入的 JSON 数据
function extractLuoguData(html) {
    // 洛谷数据在 <script id="lentille-context" type="application/json"> 中
    const match = html.match(/<script[^>]*id="lentille-context"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/);
    if (match) {
        try { return JSON.parse(match[1]); } catch {}
    }
    // 尝试其他可能的嵌入位置
    const altMatch = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});/);
    if (altMatch) {
        try { return JSON.parse(altMatch[1]); } catch {}
    }
    return null;
}

// HTML 转纯文本
function htmlToText(html) {
    return html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<\/div>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// ===== 评测核心 =====
let clientId = 0;
const clients = new Map();

function runCommand(cmd, args, opts = {}) {
    return new Promise((resolve) => {
        const proc = spawn(cmd, args, { cwd: opts.cwd });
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

// ===== Codeforces 爬取模块 =====
const CF_API = 'https://codeforces.com/api';

function extractCFProblem(url) {
    const m1 = url.match(/\/contest\/(\d+)\/problem\/(\w+)/);
    const m2 = url.match(/\/problemset\/problem\/(\d+)\/(\w+)/);
    if (m1) return { contestId: m1[1], problemIndex: m1[2] };
    if (m2) return { contestId: m2[1], problemIndex: m2[2] };
    return null;
}

async function crawlCodeforcesSingle(url) {
    const info = extractCFProblem(url);
    if (!info) throw new Error('无法解析 Codeforces URL，格式如 https://codeforces.com/contest/1700/problem/A');
    
    // 使用 problemset.problems API 获取所有题目元数据
    const allProblems = await fetchJSON(`${CF_API}/problemset.problems`);
    if (allProblems.status !== 'OK') throw new Error(`Codeforces API 异常: ${allProblems.comment || '未知'}`);
    
    const problem = allProblems.result.problems.find(p => 
        p.contestId === parseInt(info.contestId) && p.index === info.problemIndex
    );
    if (!problem) throw new Error(`未找到题目 ${info.contestId}${info.problemIndex}`);
    
    // 尝试爬取 HTML 页面获取完整描述
    let description = problem.name || `Codeforces ${info.contestId}${info.problemIndex}`;
    let constraints = '';
    let inputFormat = '';
    let outputFormat = '';
    let timeLimit = 1000;
    
    try {
        const problemUrl = `https://codeforces.com/contest/${info.contestId}/problem/${info.problemIndex}`;
        const resp = await fetch(problemUrl);
        if (resp.status === 200 && !resp.data.includes('Just a moment')) {
            const stmtMatch = resp.data.match(/<div[^>]*class="[^"]*statement[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<div/i);
            if (stmtMatch) {
                description = htmlToText(stmtMatch[1]);
            }
            const tlMatch = resp.data.match(/time limit[:\s]*(\d+)\s*ms/i);
            const mlMatch = resp.data.match(/memory limit[:\s]*(\d+)\s*MB/i);
            if (tlMatch) { timeLimit = parseInt(tlMatch[1]); constraints += `时间限制: ${tlMatch[1]}ms\n`; }
            if (mlMatch) constraints += `内存限制: ${mlMatch[1]}MB\n`;
            const inMatch = resp.data.match(/<div[^>]*class="[^"]*input[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            const outMatch = resp.data.match(/<div[^>]*class="[^"]*output[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            if (inMatch) inputFormat = htmlToText(inMatch[1]);
            if (outMatch) outputFormat = htmlToText(outMatch[1]);
        }
    } catch(e) {
        // HTML 爬取失败（Cloudflare 等），使用 API 元数据
        console.log(`[CF] HTML crawl failed for ${info.contestId}${info.problemIndex}: ${e.message}`);
    }
    
    if (!constraints) {
        constraints = `来源: Codeforces ${info.contestId}${info.problemIndex}\n标签: ${(problem.tags || []).join(', ')}`;
    }
    
    // 确定难度
    const difficulty = (problem.tags || []).some(t => ['dp', 'graphs', 'math', 'geometry', 'string'].includes(t)) ? 'medium' : 
                      (problem.tags || []).some(t => ['brute force', 'implementation', 'sortings'].includes(t)) ? 'easy' : 'medium';
    
    return {
        id: 10000 + parseInt(info.contestId) * 100 + info.problemIndex.charCodeAt(0),
        title: `${info.contestId}${info.problemIndex}. ${problem.name}`,
        difficulty,
        tags: ['Codeforces', ...(problem.tags || [])],
        description,
        input_format: inputFormat || '请参考原题页面',
        output_format: outputFormat || '请参考原题页面',
        constraints,
        time_limit: timeLimit,
        memory_limit: 256,
        source_url: `https://codeforces.com/contest/${info.contestId}/problem/${info.problemIndex}`,
        source: 'codeforces',
        tests: [],
        _cfInfo: { contestId: info.contestId, problemIndex: info.problemIndex }
    };
}

async function crawlCodeforcesContest(contestId) {
    const allProblems = await fetchJSON(`${CF_API}/problemset.problems`);
    if (allProblems.status !== 'OK') throw new Error(`Codeforces API 异常`);
    
    const contestProblems = allProblems.result.problems.filter(p => p.contestId === parseInt(contestId));
    if (contestProblems.length === 0) throw new Error(`比赛 ${contestId} 无题目数据`);
    
    const results = [];
    for (const p of contestProblems) {
        const url = `https://codeforces.com/contest/${contestId}/problem/${p.index}`;
        try {
            const problem = await crawlCodeforcesSingle(url);
            results.push(problem);
        } catch(e) {
            console.error(`[CF] Failed: ${contestId}${p.index}: ${e.message}`);
        }
    }
    return { contestName: `Codeforces Contest ${contestId}`, problems: results };
}

// ===== 洛谷爬取模块 =====
const LG_BASE = 'https://www.luogu.com.cn';

async function crawlLuoguSingle(pid) {
    const cleanPid = pid.replace(/^[PU]\d+/, (m) => m.replace(/^[PU]/, ''));
    const prefix = pid.match(/^[PU]/) ? pid[0] : 'P';
    const fullPid = prefix + cleanPid;
    
    // 洛谷需要 cookie 才能通过 302 重定向
    const cookies = {};
    let htmlData = null;
    let problemData = null;
    
    try {
        const resp = await fetch(`${LG_BASE}/problem/${fullPid}`, {}, cookies);
        if (resp.status === 200) {
            htmlData = resp.data;
            // 从嵌入的 JSON 中提取题目数据
            const extracted = extractLuoguData(resp.data);
            if (extracted && extracted.data && extracted.data.problem) {
                problemData = extracted.data.problem;
            }
        }
    } catch(e) {
        throw new Error(`洛谷爬取失败: ${e.message}`);
    }
    
    if (!problemData) {
        // 回退：从 HTML title 提取基本信息
        if (htmlData) {
            const titleMatch = htmlData.match(/<title>(.*?)<\/title>/);
            problemData = {
                name: titleMatch ? titleMatch[1].replace(/ - 洛谷$/, '').trim() : `Luogu ${fullPid}`,
                difficulty: 5,
                content: { description: '请参考原题页面获取完整描述' },
                samples: [],
            };
        } else {
            throw new Error('未找到该洛谷题目');
        }
    }
    
    const title = problemData.name || problemData.title || `Luogu ${fullPid}`;
    const difficultyMap = { 1:'easy',2:'easy',3:'easy',4:'medium',5:'medium',6:'hard',7:'hard',8:'hard',9:'hard',10:'hard' };
    const difficulty = difficultyMap[problemData.difficulty] || 'medium';
    
    // 提取描述 - 洛谷的 content 可能包含 HTML
    const contentObj = problemData.content || problemData;
    const rawDesc = contentObj.description || contentObj.background || contentObj.content || '';
    const description = rawDesc
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim() || '请参考原题页面';
    
    // 提取样例 - 洛谷 samples 是 [["input", "output"], ...] 格式
    const tests = [];
    if (problemData.samples && Array.isArray(problemData.samples)) {
        for (const sample of problemData.samples) {
            if (Array.isArray(sample) && sample.length >= 2) {
                tests.push({
                    input: (sample[0] || '').replace(/\\n/g, '\n').trim(),
                    output: (sample[1] || '').replace(/\\n/g, '\n').trim(),
                });
            }
        }
    }
    
    // 提取标签 - 洛谷 tags 可能是 ID 数组，需要映射
    let tagNames = [];
    if (Array.isArray(problemData.tags)) {
        // 洛谷 tag ID 到名称的简单映射（常见标签）
        const tagIdMap = { 2: '入门', 108: '游戏', 100: '字符串', 101: '数学', 102: '几何', 103: '模拟', 
            104: '排序', 105: '贪心', 106: '递推', 107: '搜索', 109: '动态规划', 110: '图论',
            111: '最短路', 112: '数据结构', 113: '树', 114: '并查集', 115: '背包', 116: '博弈论',
            117: '数论', 118: '线段树', 119: '树状数组', 120: '树形DP', 121: '状态压缩', 122: '二分查找',
            123: '双指针', 124: '分治', 125: '单调栈', 126: '单调队列', 127: 'ST表', 128: 'Bitset',
            129: '字典树', 130: 'KMP', 131: '表达式', 132: '网络流', 133: '强联通分量', 134: '二分图',
            135: '欧拉回路', 136: '快速幂', 137: '矩阵', 138: 'FFT', 139: 'LCT', 140: '莫队算法',
            141: '后缀数组', 142: '哈希', 143: '主席树', 144: 'Splay', 145: '替罪羊树', 146: '块状链表',
            147: '树套树', 148: 'KD树', 149: '整体二分', 150: '猫树', 151: '可并堆', 152: '左偏树',
            153: '裴蜀定理', 154: '对中国剩余定理', 155: '卢卡斯定理', 156: 'Mobius反演', 157: '杜教筛',
            158: '调和级数', 159: '约数个数', 160: '约数和', 161: '欧拉函数', 162: 'gcd', 163: 'lcm',
            164: '素数', 165: '分解质因数', 166: '进制', 167: '高精度', 168: 'FFT', 169: 'NTT',
            170: '博弈论', 171: '线性基', 172: '线性规划', 173: '单纯形法', 174: '费用流', 175: '上下界费用流',
            176: '差分约束', 177: '2-SAT', 178: '3-SAT', 179: '拟阵', 180: '线性基', 181: '虚树',
            182: '点分治', 183: '边分治', 184: 'DSU on tree', 185: '启发式合并', 186: 'LCT', 187: '树链剖分',
            188: 'Sack', 189: '长链剖分', 190: '块状树', 191: '动态仙人掌', 192: '动态树' };
        tagNames = problemData.tags.map(t => tagIdMap[t] || `tag${t}`);
    }
    
    return {
        id: 20000 + parseInt(cleanPid),
        title,
        difficulty,
        tags: ['Luogu', ...tagNames],
        description,
        input_format: '请参考原题页面',
        output_format: '请参考原题页面',
        constraints: `来源: 洛谷 ${fullPid}\n难度: ${problemData.difficulty || '?'}/10\n时间限制: ${problemData.timeLimit || '1000'}ms\n内存限制: ${problemData.memoryLimit || '256'}MB`,
        time_limit: 2000,
        memory_limit: 256,
        source_url: `${LG_BASE}/problem/${fullPid}`,
        source: 'luogu',
        tests,
        _lgInfo: { pid: fullPid }
    };
}

async function crawlLuoguProblemSet(psId) {
    // 爬取题单
    const results = [];
    try {
        const resp = await fetch(`${LG_BASE}/problemSet/${psId}?_allowApi`);
        if (resp.status === 200) {
            try {
                const data = JSON.parse(resp.data);
                if (data.list) {
                    for (const item of data.list) {
                        try {
                            const problem = await crawlLuoguSingle(item.problemId || item.id);
                            results.push(problem);
                        } catch(e) {
                            console.error(`[LG] Failed: ${item.problemId || item.id}: ${e.message}`);
                        }
                    }
                }
            } catch {
                // HTML 页面，提取题目链接
                const links = resp.data.match(/\/problem\/([PU]\d+)/g) || [];
                const seen = new Set();
                for (const link of links) {
                    if (!seen.has(link)) {
                        seen.add(link);
                        try {
                            const problem = await crawlLuoguSingle(link.replace('/', ''));
                            results.push(problem);
                        } catch(e) {
                            console.error(`[LG] Failed: ${link}: ${e.message}`);
                        }
                    }
                }
            }
        }
    } catch(e) {
        throw new Error(`洛谷题单爬取失败: ${e.message}`);
    }
    
    if (results.length === 0) throw new Error('题单中未找到有效题目');
    return { title: `Luogu 题单 ${psId}`, problems: results };
}

// ===== LLM 统一接口层 =====
function normalizeLLMConfig(values = {}) {
    const provider = values.provider || (values.anthropic ? 'anthropic' : 'openai');
    const anthropic = provider === 'anthropic' || values.anthropic === true;
    const temperature = Number.parseFloat(values.temperature);
    return {
        provider,
        apiKey: String(values.apiKey ?? '').trim(),
        baseUrl: String(values.baseUrl ?? (anthropic ? 'https://api.anthropic.com' : 'https://api.openai.com/v1')).trim(),
        model: String(values.model ?? (anthropic ? '' : 'gpt-4o-mini')).trim(),
        temperature: temperature >= 0 && temperature <= 2 ? temperature : 0.7,
        anthropic,
    };
}

function getLLMConfig(requestConfig, socketConfig) {
    if (requestConfig && typeof requestConfig === 'object') return normalizeLLMConfig(requestConfig);
    if (socketConfig?.apiKey || socketConfig?.provider === 'custom') return socketConfig;
    return normalizeLLMConfig({
        provider: process.env.LLM_PROVIDER,
        apiKey: process.env.LLM_API_KEY,
        baseUrl: process.env.LLM_BASE_URL,
        model: process.env.LLM_MODEL,
        temperature: process.env.LLM_TEMPERATURE,
    });
}

function llmEndpoints(cfg) {
    if (!cfg.apiKey && cfg.provider !== 'custom') throw new Error('未配置 API Key，请在「设置 → LLM 接口」中填写');
    let base;
    try {
        base = new URL(cfg.baseUrl);
        if (!['http:', 'https:'].includes(base.protocol)) throw new Error();
    } catch {
        throw new Error('Base URL 无效，请填写 http:// 或 https:// 的接口地址');
    }
    const pathname = base.pathname.replace(/\/+$/, '');
    const endpoint = pathname.match(/\/(chat\/completions|responses|messages|models)$/i);
    let prefix = endpoint ? pathname.slice(0, endpoint.index) : pathname;
    if (cfg.anthropic && !endpoint && !prefix.endsWith('/v1')) prefix += '/v1';
    const prefixes = !cfg.anthropic && !prefix && !endpoint ? ['', '/v1'] : [prefix];
    function urls(resource) {
        return prefixes.map(pathPrefix => {
            const url = new URL(base);
            url.pathname = pathPrefix + '/' + resource;
            return url;
        });
    }
    const protocols = cfg.anthropic ? ['messages']
        : endpoint?.[1].toLowerCase() === 'responses' ? ['responses', 'chat/completions']
        : ['chat/completions', 'responses'];
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.anthropic) {
        headers['x-api-key'] = cfg.apiKey;
        headers['anthropic-version'] = '2023-06-01';
    } else if (cfg.apiKey) {
        headers.Authorization = 'Bearer ' + cfg.apiKey;
    }
    return { urls, protocols, headers };
}

function llmRequest(method, url, headers, body, timeoutMs) {
    return new Promise((resolve, reject) => {
        const transport = url.protocol === 'https:' ? https : http;
        const payload = body === null ? null : JSON.stringify(body);
        const req = transport.request(url, {
            method,
            headers: payload ? { ...headers, 'Content-Length': Buffer.byteLength(payload) } : headers,
            signal: AbortSignal.timeout(timeoutMs),
        }, res => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { data += chunk; });
            res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode, data }));
        });
        req.on('error', err => reject(err.name === 'AbortError'
            ? new Error('模型接口请求超时') : err));
        req.end(payload);
    });
}

function llmFailure(cfg, response) {
    let parsed;
    try { parsed = JSON.parse(response.data); } catch {}
    const apiError = parsed?.error;
    const raw = apiError?.message || parsed?.message || (typeof apiError === 'string' ? apiError : response.data);
    const detail = cfg.apiKey ? String(raw).replaceAll(cfg.apiKey, '[已隐藏]') : String(raw);
    return {
        status: response.status,
        code: apiError?.code,
        param: apiError?.param,
        detail,
        error: new Error('HTTP ' + response.status + (detail ? ' · ' + detail.slice(0, 300) : '')),
    };
}

function canTryAnotherEndpoint(failure) {
    if (failure.status === 405 || failure.status === 501) return true;
    const modelMissing = failure.code === 'model_not_found' || /\bmodel\b.{0,80}(?:not found|does not exist|no access)/i.test(failure.detail);
    if (failure.status === 404) return !modelMissing;
    return failure.status === 400 && /(?:use|only supports?|unsupported endpoint).{0,60}(?:\bresponses\b|chat\/completions)/i.test(failure.detail);
}

function buildChatBody(cfg, protocol, messages, maxTokens) {
    const body = { model: cfg.model, temperature: cfg.temperature };
    if (protocol === 'responses') return { ...body, input: messages, max_output_tokens: maxTokens };
    return { ...body, messages, max_tokens: maxTokens };
}

function compatibleChatBody(protocol, body, failure) {
    if (![400, 422].includes(failure.status)) return null;
    const updated = { ...body };
    let changed = false;
    if (protocol === 'chat/completions' && 'max_tokens' in updated && /\bmax_completion_tokens\b/i.test(failure.detail)) {
        updated.max_completion_tokens = updated.max_tokens;
        delete updated.max_tokens;
        changed = true;
    }
    const incompatibleTemperature = failure.param === 'temperature'
        || /\btemperature\b.{0,80}(?:not support|unsupported|only the default|unknown)/i.test(failure.detail)
        || /(?:unsupported|unknown).{0,40}\btemperature\b/i.test(failure.detail);
    if ('temperature' in updated && incompatibleTemperature) {
        delete updated.temperature;
        changed = true;
    }
    return changed ? updated : null;
}

function extractChatText(protocol, parsed) {
    let text = '';
    let stopReason;
    if (protocol === 'responses') {
        const blocks = (parsed.output || []).filter(item => item.type === 'message').flatMap(item => item.content || []);
        text = parsed.output_text || blocks.filter(block => block.type === 'output_text').map(block => block.text).join('');
        stopReason = parsed.incomplete_details?.reason || parsed.status;
        if (!text && blocks.some(block => block.type === 'refusal')) stopReason = 'refusal';
    } else if (protocol === 'messages') {
        text = (parsed.content || []).filter(block => block.type === 'text').map(block => block.text).join('');
        stopReason = parsed.stop_reason;
    } else {
        const choice = parsed.choices?.[0];
        const content = choice?.message?.content ?? choice?.text;
        text = Array.isArray(content) ? content.map(block => block?.text || '').join('') : content;
        stopReason = choice?.message?.refusal ? 'refusal' : choice?.finish_reason;
    }
    if (typeof text !== 'string' || !text.trim()) {
        throw new Error('模型未返回正文' + (stopReason ? '（' + stopReason + '）' : ''));
    }
    return { text, stopReason };
}

async function llmChat(cfg, messages, maxTokens) {
    if (!cfg.model) throw new Error('请填写模型 ID，可先在设置里拉取模型列表');
    const endpoints = llmEndpoints(cfg);
    let failure;
    for (const protocol of endpoints.protocols) {
        for (const url of endpoints.urls(protocol)) {
            let body = buildChatBody(cfg, protocol, messages, maxTokens);
            while (body) {
                const response = await llmRequest('POST', url, endpoints.headers, body, 90000);
                if (response.status >= 200 && response.status < 300) {
                    let parsed;
                    try { parsed = JSON.parse(response.data); } catch {
                        throw new Error('接口响应不是 JSON，请检查 Base URL');
                    }
                    if (!parsed || typeof parsed !== 'object') throw new Error('接口返回的 JSON 格式无效');
                    if (parsed.error) throw llmFailure(cfg, response).error;
                    return extractChatText(protocol, parsed);
                }
                failure = llmFailure(cfg, response);
                body = compatibleChatBody(protocol, body, failure);
            }
            if (!canTryAnotherEndpoint(failure)) throw failure.error;
        }
    }
    throw failure.error;
}

async function llmTest(cfg) {
    const startedAt = Date.now();
    const { text } = await llmChat(cfg, [{ role: 'user', content: '只回复两个字：连通' }], 512);
    return { text, latency: Date.now() - startedAt };
}

async function llmListModels(cfg) {
    const endpoints = llmEndpoints(cfg);
    let failure;
    for (const url of endpoints.urls('models')) {
        const response = await llmRequest('GET', url, endpoints.headers, null, 20000);
        if (response.status === 200) {
            let body;
            try { body = JSON.parse(response.data); } catch {
                throw new Error('模型列表响应不是 JSON，请检查 Base URL');
            }
            const models = body?.data ?? body?.models ?? body;
            if (!Array.isArray(models)) throw new Error('模型列表响应格式无效');
            return models.map(model => typeof model === 'string' ? model : { id: model?.id || model?.name })
                .filter(model => typeof model === 'string' ? model : model.id);
        }
        failure = llmFailure(cfg, response);
        if (!canTryAnotherEndpoint(failure)) break;
    }
    throw failure.error;
}

// ===== LLM 输出 → 测试用例 =====
function sliceBalancedArray(text, start) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (escaped) { escaped = false; continue; }
        if (inString && c === '\\') { escaped = true; continue; }
        if (c === '"') { inString = !inString; continue; }
        if (inString) continue;
        if (c === '[') depth++;
        if (c === ']' && --depth === 0) return text.slice(start, i + 1);
    }
    return null;
}

function normalizeOneTest(test) {
    if (!test || typeof test !== 'object') return null;
    const asText = value => {
        if (value == null) return null;
        if (Array.isArray(value)) return value.map(part => String(part ?? '')).join('\n');
        return typeof value === 'object' ? JSON.stringify(value) : String(value);
    };
    const input = asText(test.input ?? test.stdin);
    const output = asText(test.output ?? test.expected ?? test.stdout);
    return input === null || output === null ? null : { input, output };
}

function parseTestCases(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { return []; }
    const list = Array.isArray(parsed) ? parsed : parsed?.tests ?? parsed?.test_cases ?? parsed?.cases;
    return Array.isArray(list) ? list.map(normalizeOneTest).filter(Boolean) : [];
}

function extractTestCaseArray(text) {
    const direct = parseTestCases(text);
    if (direct.length) return direct;
    for (const fence of text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
        const tests = parseTestCases(fence[1]);
        if (tests.length) return tests;
    }
    let start = text.indexOf('[');
    while (start >= 0) {
        const candidate = sliceBalancedArray(text, start);
        if (candidate) {
            const tests = parseTestCases(candidate);
            if (tests.length) return tests;
        }
        start = text.indexOf('[', start + (candidate?.length || 1));
    }
    return [];
}

// ===== 本地测试点存取：testdata/{id}.json（AI 造的数据落盘，提交时直接取用）=====
const TESTDATA_DIR = path.join(__dirname, 'testdata');
if (!fs.existsSync(TESTDATA_DIR)) fs.mkdirSync(TESTDATA_DIR, { recursive: true });

function localTestPath(id) { return path.join(TESTDATA_DIR, `${id}.json`); }

// 存：官方自带测试(若有) + 本次 AI 生成；后续提交以此为判题依据
function saveLocalTests(problem, aiTests, model) {
    const official = (Array.isArray(problem.tests) ? problem.tests : []).map(normalizeOneTest).filter(Boolean);
    const record = {
        id: problem.id,
        title: problem.title || '',
        model: model || '',
        savedAt: new Date().toISOString(),
        officialCount: official.length,
        tests: [...official, ...aiTests],
    };
    const file = localTestPath(problem.id);
    const pendingFile = file + '.' + randomUUID() + '.tmp';
    try {
        fs.writeFileSync(pendingFile, JSON.stringify(record, null, 2), 'utf8');
        fs.renameSync(pendingFile, file);
    } catch (err) {
        try { fs.rmSync(pendingFile, { force: true }); } catch {}
        throw new Error('模型已生成用例，但写入 testdata 目录失败（' + (err.code || '写入失败') + '）');
    }
    return { savedTo: file, judgeTests: record.tests };
}

// 取：文件存在且 tests 非空 → 返回数组；否则 null
function loadLocalTests(id) {
    if (typeof id !== 'number') return null;
    try {
        const raw = fs.readFileSync(localTestPath(id), 'utf8');
        const j = JSON.parse(raw);
        if (j && Array.isArray(j.tests) && j.tests.length) return j.tests;
    } catch (e) {}
    return null;
}

// 造数据并把结果存到本地（testdata/{id}.json）；处理流程：题面+官方样例 → LLM → 剥围栏取数组 → 归一 → 落盘
async function generateTestsWithLLM(config, problem) {
    if (!Number.isSafeInteger(problem?.id) || problem.id <= 0 || typeof problem.title !== 'string' || !problem.title.trim()) {
        throw new Error('题目信息无效，无法保存测试数据');
    }
    const samples = (Array.isArray(problem.tests) ? problem.tests : []).map(normalizeOneTest).filter(Boolean).slice(0, 3);
    const sampleText = samples.length
        ? '\n\n官方样例（输入输出格式参考）：\n' + samples.map(t => `in: ${JSON.stringify(t.input)} → out: ${JSON.stringify(t.output)}`).join('\n')
        : '';

    const prompt = `生成算法题的测试数据。输出恰好 5 个对象的 JSON 数组（可放在 \`\`\`json 代码块中），每个对象仅有两个键 "input" 和 "output"，都是字符串。除代码块外不要任何其他文字。

示例（题目：A+B Problem，输入两个整数输出它们的和）：
\`\`\`json
[{"input": "1 2", "output": "3"}, {"input": "-5 5", "output": "0"}, {"input": "99 1", "output": "100"}, {"input": "0 0", "output": "0"}, {"input": "1000000000 999999999", "output": "1999999999"}]
\`\`\`

覆盖最小边界、普通输入、特殊构造及极端值。优先选择能完整列出且便于核对的输入，不展开很长的数组。output 必须是标准算法的正确答案。多行在 JSON 中用 \\n 表示。题目允许无输入或空输出时，对应字段填空字符串，保留两个字段。

题目信息：
标题：${problem.title}
难度：${problem.difficulty || ''}
描述：${problem.description || ''}
输入格式：${problem.input_format || ''}
输出格式：${problem.output_format || ''}
数据范围：${problem.constraints || ''}${sampleText}`;

    const { text, stopReason } = await llmChat(config, [{ role: 'user', content: prompt }], 8192);
    const aiTests = extractTestCaseArray(text);
    if (!aiTests.length) {
        const reason = stopReason ? '（模型结束原因：' + stopReason + '）' : '';
        throw new Error('模型未返回可用的测试用例 JSON，请重试或更换模型' + reason);
    }
    return { tests: aiTests, ...saveLocalTests(problem, aiTests, config.model) };
}

// ===== WebSocket 服务 =====
const wss = new WebSocketServer({ port: PORT });

wss.on('connection', (ws) => {
    const id = ++clientId;
    let socketLLMConfig = null;
    clients.set(id, ws);
    console.log(`[ATT] Client #${id} connected (total: ${clients.size})`);

    ws.on('message', async (data) => {
        let msg;
        try {
            msg = JSON.parse(data.toString());
            
            switch (msg.type) {
                case 'ping':
                    ws.send(JSON.stringify({ type: 'pong' }));
                    break;

                case 'set-llm-config': {
                    const config = normalizeLLMConfig(msg);
                    socketLLMConfig = config.apiKey || config.provider === 'custom' ? config : null;
                    ws.send(JSON.stringify({ type: 'llm-config-set', id: msg.id, ok: true, model: socketLLMConfig?.model }));
                    break;
                }

                case 'llm-test': {
                    console.log(`[Agent] LLM test: ${msg.provider || 'openai'} ${msg.model}`);
                    const testCfg = normalizeLLMConfig(msg);
                    try {
                        const r = await llmTest(testCfg);
                        ws.send(JSON.stringify({ type: 'llm-test-result', id: msg.id, ok: true, model: testCfg.model, latency: r.latency, echo: (r.text || '').substring(0, 20) }));
                    } catch(e) {
                        ws.send(JSON.stringify({ type: 'llm-test-result', id: msg.id, ok: false, error: e.message }));
                    }
                    break;
                }

                case 'llm-list-models': {
                    console.log(`[Agent] List models: ${msg.provider || 'openai'}`);
                    const modelsConfig = normalizeLLMConfig(msg);
                    try {
                        const models = await llmListModels(modelsConfig);
                        ws.send(JSON.stringify({ type: 'llm-models-result', id: msg.id, models }));
                    } catch(e) {
                        ws.send(JSON.stringify({ type: 'llm-models-result', id: msg.id, error: e.message }));
                    }
                    break;
                }

                case 'judge': {
                    // 本地测试点优先：AI 造数据已落盘的题，以 testdata/{id}.json 为准（与前端传的样例/隐藏集无关）
                    const localTests = loadLocalTests(msg.problem.id);
                    const judgedProblem = localTests ? { ...msg.problem, tests: localTests } : msg.problem;
                    console.log(`[ATT] Judge: ${judgedProblem.title} (${msg.language})${localTests ? ` [local testdata: ${localTests.length} cases]` : ''}`);
                    const result = await handleJudge(judgedProblem, msg.language, msg.sourceCode);
                    ws.send(JSON.stringify({ type: 'judge-result', id: msg.id, source: localTests ? 'local' : 'builtin', ...result }));
                    break;
                }

                case 'run': {
                    console.log(`[ATT] Run (${msg.language})`);
                    const runResult = await withCompiledProgram(msg.language, msg.sourceCode, run => run(msg.input));
                    ws.send(JSON.stringify({ type: 'run-result', id: msg.id, slotIndex: msg.slotIndex ?? 0, ...runResult }));
                    break;
                }

                case 'run-batch': {
                    console.log(`[ATT] Run-batch (${msg.language}, ${msg.inputs.length} inputs)`);
                    const rr = await handleRunBatch(msg.language, msg.sourceCode, msg.inputs);
                    if (rr.error) {
                        ws.send(JSON.stringify({ type: 'run-batch-result', id: msg.id, error: rr.error, results: [] }));
                        break;
                    }
                    ws.send(JSON.stringify({ type: 'run-batch-result', id: msg.id, results: rr.results }));
                    break;
                }

                case 'compile': {
                    console.log(`[ATT] Compile (${msg.language})`);
                    const result = await withCompiledProgram(msg.language, msg.sourceCode);
                    ws.send(JSON.stringify({ type: 'compile-result', id: msg.id, ...result }));
                    break;
                }

                // ===== 爬取模块 =====
                case 'crawl-cf': {
                    console.log(`[CF] Crawl: ${msg.url || msg.contestId}`);
                    ws.send(JSON.stringify({ type: 'crawl-progress', requestId: msg.id, stage: 'fetching', message: '正在获取 Codeforces 题目...' }));
                    let result;
                    if (msg.url) {
                        result = await crawlCodeforcesSingle(msg.url);
                        ws.send(JSON.stringify({ type: 'crawl-progress', requestId: msg.id, stage: 'fetched', message: `已获取: ${result.title}` }));
                    } else if (msg.contestId) {
                        const contestResult = await crawlCodeforcesContest(msg.contestId);
                        result = { contestName: contestResult.contestName, problems: contestResult.problems };
                    }
                    ws.send(JSON.stringify({ type: 'crawl-result', ...result, requestId: msg.id }));
                    break;
                }

                case 'crawl-lg': {
                    console.log(`[LG] Crawl: ${msg.pid || msg.psId}`);
                    ws.send(JSON.stringify({ type: 'crawl-progress', requestId: msg.id, stage: 'fetching', message: '正在获取洛谷题目...' }));
                    let result;
                    if (msg.pid) {
                        result = await crawlLuoguSingle(msg.pid);
                        ws.send(JSON.stringify({ type: 'crawl-progress', requestId: msg.id, stage: 'fetched', message: `已获取: ${result.title}` }));
                    } else if (msg.psId) {
                        const psResult = await crawlLuoguProblemSet(msg.psId);
                        result = { title: psResult.title, problems: psResult.problems };
                    }
                    ws.send(JSON.stringify({ type: 'crawl-result', ...result, requestId: msg.id }));
                    break;
                }

                // ===== Agent 造数据：生成后直接存入本地 testdata/，提交时取用 =====
                case 'generate-tests': {
                    console.log('[Agent] Generating tests for:', msg.problem?.title);
                    ws.send(JSON.stringify({ type: 'agent-progress', id: msg.id, stage: 'thinking', message: '把题目交给模型，正在造数据...' }));
                    try {
                        const config = getLLMConfig(msg.llmConfig, socketLLMConfig);
                        const result = await generateTestsWithLLM(config, msg.problem);
                        ws.send(JSON.stringify({ type: 'agent-progress', id: msg.id, stage: 'done', message: '已生成 ' + result.tests.length + ' 组并存入本地' }));
                        ws.send(JSON.stringify({ type: 'agent-result', id: msg.id, ...result }));
                    } catch(e) {
                        ws.send(JSON.stringify({ type: 'agent-result', id: msg.id, error: e.message }));
                    }
                    break;
                }

                default:
                    ws.send(JSON.stringify({ type: 'error', message: `Unknown message type: ${msg.type}` }));
            }
        } catch (err) {
            console.error('[ATT] Error:', err);
            ws.send(JSON.stringify({ type: 'error', id: msg?.id, message: err.message }));
        }
    });

    ws.on('close', () => {
        clients.delete(id);
        console.log(`[ATT] Client #${id} disconnected (total: ${clients.size})`);
    });
});

console.log(`╔══════════════════════════════════════════════╗`);
console.log(`║  Algorithm Training Tool - Local Server      ║`);
console.log(`╠══════════════════════════════════════════════╣`);
console.log(`║  WebSocket: ws://localhost:${PORT}               ║`);
console.log(`║  Web page:  http://localhost:${HTTP_PORT}              ║`);
console.log(`║  Languages: C++ / C / Python / Java          ║`);
console.log(`║  Crawler: Codeforces + Luogu                 ║`);
console.log(`║  Agent: LLM test-data generation             ║`);
console.log(`╚══════════════════════════════════════════════╝`);
console.log('');

// ===== HTTP 静态文件服务 =====
const httpServer = http.createServer((req, res) => {
    let filePath = req.url === '/' ? '/index.html' : req.url;
    // 安全：防止路径穿越
    filePath = path.normalize(filePath).replace(/^(\.\.[\/\\])+/, '');
    const fullPath = path.join(__dirname, filePath);
    
    fs.readFile(fullPath, (err, data) => {
        if (err) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not found: ' + req.url);
            return;
        }
        const ext = path.extname(fullPath);
        const types = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'application/javascript',
            '.json': 'application/json; charset=utf-8',
            '.css': 'text/css',
            '.png': 'image/png',
            '.ico': 'image/x-icon',
        };
        res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
        res.end(data);
    });
});
httpServer.listen(HTTP_PORT, () => {
    console.log(`  Web page: http://localhost:${HTTP_PORT}`);
    console.log('');
    if (!process.env.LLM_API_KEY) {
        console.log('  [WARN] LLM_API_KEY not set. Agent test-data generation will be unavailable.');
        console.log('         You can set it in the Settings page of the web UI.');
        console.log('');
    }
    console.log('Waiting for connections... Press Ctrl+C to stop.');
});
