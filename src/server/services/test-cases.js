'use strict';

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

module.exports = {
  normalizeOneTest,
  parseTestCases,
  extractTestCaseArray,
};
