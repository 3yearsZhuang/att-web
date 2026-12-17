'use strict';

const { fetch, extractLuoguData } = require('../utils/http-client');
const { htmlToMarkdown } = require('../utils/rich-text-source');

const LG_BASE = 'https://www.luogu.com.cn';

function toPositiveNumber(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
}

// 洛谷题面是 Markdown + LaTeX，content 字段里也带 formatI/formatO 与 limits
function normalizeLuoguFields(problemData, fullPid) {
    const contentObj = problemData.content || problemData || {};
    const description = [contentObj.background, contentObj.description]
        .map(part => htmlToMarkdown(part))
        .filter(Boolean)
        .join('\n\n') || '请参考原题页面';
    const inputFormat = htmlToMarkdown(contentObj.formatI) || '请参考原题页面';
    const outputFormat = htmlToMarkdown(contentObj.formatO) || '请参考原题页面';

    const limits = problemData.limits || {};
    const rawTime = Array.isArray(limits.time) ? limits.time[0] : undefined;
    const rawMemoryKb = Array.isArray(limits.memory) ? limits.memory[0] : undefined;
    const timeLimit = toPositiveNumber(rawTime, toPositiveNumber(problemData.timeLimit, 1000));
    const memoryKb = toPositiveNumber(rawMemoryKb, 0);
    const memoryLimit = memoryKb > 0
        ? Math.max(1, Math.round(memoryKb / 1024))
        : toPositiveNumber(problemData.memoryLimit, 256);
    const shownDifficulty = toPositiveNumber(problemData.difficulty, 0) || '?';
    const constraints = [
        `来源: 洛谷 ${fullPid}`,
        `难度: ${shownDifficulty}/10`,
        `时间限制: ${timeLimit}ms`,
        `内存限制: ${memoryLimit}MB`,
    ].join('\n');

    return {
        description,
        input_format: inputFormat,
        output_format: outputFormat,
        constraints,
        time_limit: timeLimit,
        memory_limit: memoryLimit,
    };
}

async function crawlLuoguSingle(pid) {
    const normalizedPid = String(pid ?? '').trim().toUpperCase();
    if (!/^[PU]?\d{1,10}$/.test(normalizedPid)) {
        throw new Error('洛谷题号格式无效，示例：P1000');
    }
    const cleanPid = normalizedPid.replace(/^[PU]\d+/, (m) => m.replace(/^[PU]/, ''));
    const prefix = normalizedPid.match(/^[PU]/) ? normalizedPid[0] : 'P';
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
    
    // 提取描述、输入输出格式与限制（保留 Markdown 与 LaTeX）
    const fields = normalizeLuoguFields(problemData, fullPid);
    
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
        ...fields,
        source_url: `${LG_BASE}/problem/${fullPid}`,
        source: 'luogu',
        tests,
        _lgInfo: { pid: fullPid }
    };
}

async function crawlLuoguProblemSet(psId) {
    const normalizedId = String(psId ?? '').trim();
    if (!/^\d{1,10}$/.test(normalizedId)) {
        throw new Error('洛谷题单 ID 格式无效，请输入纯数字题单 ID');
    }
    // 爬取题单
    const results = [];
    try {
        const resp = await fetch(`${LG_BASE}/problemSet/${normalizedId}?_allowApi`);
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

module.exports = {
  crawlLuoguSingle,
  crawlLuoguProblemSet,
  normalizeLuoguFields,
};
