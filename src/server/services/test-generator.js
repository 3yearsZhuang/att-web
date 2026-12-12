'use strict';

const { extractTestCaseArray, normalizeOneTest } = require('./test-cases');

function createTestGenerator({ llmChat, testStore }) {
  async function generateTestsWithLLM(config, problem) {
    if (
      !Number.isSafeInteger(problem?.id)
      || problem.id <= 0
      || typeof problem.title !== 'string'
      || !problem.title.trim()
    ) {
      throw new Error('题目信息无效，无法保存测试数据');
    }

    const samples = (Array.isArray(problem.tests) ? problem.tests : [])
      .map(normalizeOneTest)
      .filter(Boolean)
      .slice(0, 3);
    const sampleText = samples.length
      ? `\n\n官方样例（输入输出格式参考）：\n${samples
        .map((test) => `in: ${JSON.stringify(test.input)} → out: ${JSON.stringify(test.output)}`)
        .join('\n')}`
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

    const { text, stopReason } = await llmChat(
      config,
      [{ role: 'user', content: prompt }],
      8192,
    );
    const tests = extractTestCaseArray(text);
    if (!tests.length) {
      const reason = stopReason ? `（模型结束原因：${stopReason}）` : '';
      throw new Error(`模型未返回可用的测试用例 JSON，请重试或更换模型${reason}`);
    }

    return { tests, ...testStore.saveLocalTests(problem, tests, config.model) };
  }

  return { generateTestsWithLLM };
}

module.exports = { createTestGenerator };
