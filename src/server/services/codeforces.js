'use strict';

const { fetch, fetchJSON } = require('../utils/http-client');
const { htmlToMarkdown } = require('../utils/rich-text-source');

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
    let memoryLimit = 256;
    
    try {
        const problemUrl = `https://codeforces.com/contest/${info.contestId}/problem/${info.problemIndex}`;
        const resp = await fetch(problemUrl);
        if (resp.status === 200 && !resp.data.includes('Just a moment')) {
            const stmtMatch = resp.data.match(/<div[^>]*class="[^"]*statement[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<div/i);
            if (stmtMatch) {
                description = htmlToMarkdown(stmtMatch[1]) || description;
            }
            const tlMatch = resp.data.match(/time limit[:\s]*(\d+)\s*ms/i);
            const mlMatch = resp.data.match(/memory limit[:\s]*(\d+)\s*MB/i);
            if (tlMatch) { timeLimit = parseInt(tlMatch[1]) || 1000; constraints += `时间限制: ${tlMatch[1]}ms\n`; }
            if (mlMatch) { memoryLimit = parseInt(mlMatch[1]) || 256; constraints += `内存限制: ${mlMatch[1]}MB\n`; }
            const inMatch = resp.data.match(/<div[^>]*class="[^"]*input[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            const outMatch = resp.data.match(/<div[^>]*class="[^"]*output[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
            if (inMatch) inputFormat = htmlToMarkdown(inMatch[1]);
            if (outMatch) outputFormat = htmlToMarkdown(outMatch[1]);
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
        memory_limit: memoryLimit,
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

module.exports = {
  extractCFProblem,
  crawlCodeforcesSingle,
  crawlCodeforcesContest,
};
