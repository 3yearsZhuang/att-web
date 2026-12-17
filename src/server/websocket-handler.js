'use strict';

function send(socket, payload) {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(payload));
  }
}

const MAX_SOURCE_CODE_LENGTH = 2 * 1024 * 1024;
const MAX_TEST_CASES = 500;
const MAX_BATCH_INPUTS = 500;

function validateSourceCode(sourceCode) {
  if (typeof sourceCode !== 'string') throw new Error('缺少源代码');
  if (sourceCode.length > MAX_SOURCE_CODE_LENGTH) throw new Error('源代码过长（最多 2MB）');
}

async function handleMessage(message, socket, services, socketLLMConfig) {
  const { evaluator, kouhu, llm, logger, translator } = services;
  if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') {
    throw new Error('无效的请求消息');
  }

  switch (message.type) {
    case 'ping':
      send(socket, { type: 'pong' });
      return socketLLMConfig;

    case 'set-llm-config': {
      const config = llm.normalizeLLMConfig(message);
      const nextConfig = config.apiKey || config.provider === 'custom' ? config : null;
      send(socket, { type: 'llm-config-set', id: message.id, ok: true, model: nextConfig?.model });
      return nextConfig;
    }

    case 'llm-test': {
      const config = llm.normalizeLLMConfig(message);
      logger.info?.(`[Agent] LLM test: ${config.provider} ${config.model}`);
      try {
        const result = await llm.llmTest(config);
        send(socket, {
          type: 'llm-test-result',
          id: message.id,
          ok: true,
          model: config.model,
          latency: result.latency,
          echo: (result.text || '').substring(0, 20),
        });
      } catch (error) {
        send(socket, { type: 'llm-test-result', id: message.id, ok: false, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'llm-list-models': {
      const config = llm.normalizeLLMConfig(message);
      logger.info?.(`[Agent] List models: ${config.provider}`);
      try {
        const models = await llm.llmListModels(config);
        send(socket, { type: 'llm-models-result', id: message.id, models });
      } catch (error) {
        send(socket, { type: 'llm-models-result', id: message.id, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'kouhu-generate': {
      if (!message.problem || typeof message.problem !== 'object') throw new Error('缺少题目信息');
      logger.info?.('[Kouhu] Generate:', message.problem.title, message.language);
      try {
        const config = llm.getLLMConfig(message.llmConfig, socketLLMConfig);
        const result = await kouhu.generate({
          config,
          problem: message.problem,
          language: message.language,
          narration: message.narration,
          onProgress(progress) {
            send(socket, { type: 'kouhu-progress', id: message.id, ...progress });
          },
        });
        send(socket, { type: 'kouhu-result', id: message.id, ...result });
      } catch (error) {
        send(socket, { type: 'kouhu-result', id: message.id, error: error.message });
      }
      return socketLLMConfig;
    }
    case 'judge': {
      if (!message.problem || typeof message.problem !== 'object') {
        throw new Error('缺少题目信息');
      }
      validateSourceCode(message.sourceCode);
      if (Array.isArray(message.problem.tests) && message.problem.tests.length > MAX_TEST_CASES) {
        throw new Error(`测试用例数量过多（最多 ${MAX_TEST_CASES} 组）`);
      }
      const localTests = services.testStore.loadLocalTests(message.problem.id);
      const problem = localTests ? { ...message.problem, tests: localTests } : message.problem;
      logger.info?.(
        `[ATT] Judge: ${problem.title} (${message.language})${localTests ? ` [local testdata: ${localTests.length} cases]` : ''}`,
      );
      const result = await evaluator.handleJudge(problem, message.language, message.sourceCode);
      send(socket, {
        type: 'judge-result',
        id: message.id,
        source: localTests ? 'local' : 'builtin',
        ...result,
      });
      return socketLLMConfig;
    }

    case 'run': {
      validateSourceCode(message.sourceCode);
      logger.info?.(`[ATT] Run (${message.language})`);
      const result = await evaluator.withCompiledProgram(
        message.language,
        message.sourceCode,
        (run) => run(message.input),
        { timeoutMs: message.timeLimitMs, memoryLimitMB: message.memoryLimitMb },
      );
      send(socket, { type: 'run-result', id: message.id, slotIndex: message.slotIndex ?? 0, ...result });
      return socketLLMConfig;
    }

    case 'run-batch': {
      if (!Array.isArray(message.inputs)) throw new Error('样例输入必须是数组');
      if (message.inputs.length > MAX_BATCH_INPUTS) throw new Error(`样例数量过多（最多 ${MAX_BATCH_INPUTS} 个）`);
      validateSourceCode(message.sourceCode);
      logger.info?.(`[ATT] Run-batch (${message.language}, ${message.inputs.length} inputs)`);
      const result = await evaluator.handleRunBatch(message.language, message.sourceCode, message.inputs, {
        timeoutMs: message.timeLimitMs,
        memoryLimitMB: message.memoryLimitMb,
      });
      send(socket, {
        type: 'run-batch-result',
        id: message.id,
        ...(result.error ? { error: result.error, results: [] } : { results: result.results }),
      });
      return socketLLMConfig;
    }

    case 'compile': {
      validateSourceCode(message.sourceCode);
      logger.info?.(`[ATT] Compile (${message.language})`);
      const result = await evaluator.withCompiledProgram(message.language, message.sourceCode);
      send(socket, { type: 'compile-result', id: message.id, ...result });
      return socketLLMConfig;
    }

    case 'crawl-cf': {
      logger.info?.(`[CF] Crawl: ${message.url || message.contestId}`);
      send(socket, {
        type: 'crawl-progress',
        requestId: message.id,
        stage: 'fetching',
        message: '正在获取 Codeforces 题目...',
      });
      let result;
      const crawlOptions = services.imageCache ? { imageCache: services.imageCache } : {};
      if (message.url) {
        result = await services.codeforces.crawlCodeforcesSingle(message.url, crawlOptions);
        send(socket, {
          type: 'crawl-progress',
          requestId: message.id,
          stage: 'fetched',
          message: `已获取: ${result.title}`,
        });
      } else if (message.contestId) {
        const contest = await services.codeforces.crawlCodeforcesContest(message.contestId, crawlOptions);
        result = { contestName: contest.contestName, problems: contest.problems };
      } else {
        throw new Error('请输入 Codeforces 题目 URL 或比赛 ID');
      }
      const count = Array.isArray(result?.problems) ? result.problems.length : 1;
      send(socket, {
        type: 'crawl-progress',
        requestId: message.id,
        stage: 'translating',
        message: `已获取 ${count} 道题目，正在转换为简体中文...`,
      });
      result = await translator.translateCrawledResultToChinese(result, (done, total, problem) => {
        send(socket, {
          type: 'crawl-progress',
          requestId: message.id,
          stage: 'translating',
          message: `中文题面处理完成 ${done}/${total}：${problem.title}`,
        });
      });
      send(socket, { type: 'crawl-result', ...result, requestId: message.id });
      return socketLLMConfig;
    }

    case 'crawl-lg': {
      logger.info?.(`[LG] Crawl: ${message.pid || message.psId}`);
      send(socket, {
        type: 'crawl-progress',
        requestId: message.id,
        stage: 'fetching',
        message: '正在获取洛谷题目...',
      });
      let result;
      if (message.pid) {
        result = await services.luogu.crawlLuoguSingle(message.pid);
        send(socket, {
          type: 'crawl-progress',
          requestId: message.id,
          stage: 'fetched',
          message: `已获取: ${result.title}`,
        });
      } else if (message.psId) {
        const problemSet = await services.luogu.crawlLuoguProblemSet(message.psId);
        result = { title: problemSet.title, problems: problemSet.problems };
      } else {
        throw new Error('请输入洛谷题号或题单 ID');
      }
      const count = Array.isArray(result?.problems) ? result.problems.length : 1;
      send(socket, {
        type: 'crawl-progress',
        requestId: message.id,
        stage: 'translating',
        message: `已获取 ${count} 道题目，正在转换为简体中文...`,
      });
      result = await translator.translateCrawledResultToChinese(result, (done, total, problem) => {
        send(socket, {
          type: 'crawl-progress',
          requestId: message.id,
          stage: 'translating',
          message: `中文题面处理完成 ${done}/${total}：${problem.title}`,
        });
      });
      send(socket, { type: 'crawl-result', ...result, requestId: message.id });
      return socketLLMConfig;
    }

    case 'translate-problem': {
      const targetLang = message.targetLang === 'en' ? 'en' : 'zh-CN';
      logger.info?.(`[Agent] Translating problem: ${message.problem?.title} -> ${targetLang}`);
      try {
        const config = llm.getLLMConfig(message.llmConfig, socketLLMConfig);
        const result = await translator.translateProblemWithLLM(config, message.problem, targetLang);
        send(socket, { type: 'translate-result', id: message.id, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-result', id: message.id, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'translate-problem-free': {
      const targetLang = message.targetLang === 'en' ? 'en' : 'zh-CN';
      logger.info?.(`[Free] Translating problem: ${message.problem?.title} -> ${targetLang}`);
      try {
        const result = await translator.translateProblemFree(message.problem, targetLang);
        send(socket, { type: 'translate-result', id: message.id, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-result', id: message.id, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'translate-text': {
      const sourceLang = String(message.sourceLang || 'auto');
      const targetLang = String(message.targetLang || 'zh-CN');
      logger.info?.(`[Agent] Translating text: ${sourceLang} -> ${targetLang}`);
      try {
        const config = llm.getLLMConfig(message.llmConfig, socketLLMConfig);
        const result = await translator.translateTextWithLLM(config, message.text, sourceLang, targetLang);
        send(socket, { type: 'translate-text-result', id: message.id, sourceLang, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-text-result', id: message.id, sourceLang, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'translate-free': {
      const sourceLang = String(message.sourceLang || 'auto');
      const targetLang = String(message.targetLang || 'zh-CN');
      logger.info?.(`[Free] Translating text: ${sourceLang} -> ${targetLang}`);
      try {
        const result = await translator.translateTextFree(message.text, sourceLang, targetLang);
        send(socket, { type: 'translate-free-result', id: message.id, sourceLang, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-free-result', id: message.id, sourceLang, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'translate-page-free': {
      const targetLang = String(message.targetLang || 'zh-CN');
      logger.info?.(
        `[Free] Translating ${Array.isArray(message.strings) ? message.strings.length : 0} UI strings -> ${targetLang}`,
      );
      try {
        const result = await translator.translatePageStringsFree(message.strings, targetLang);
        send(socket, { type: 'translate-page-result', id: message.id, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-page-result', id: message.id, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'translate-page': {
      const targetLang = String(message.targetLang || 'zh-CN');
      logger.info?.(
        `[Agent] Translating ${Array.isArray(message.strings) ? message.strings.length : 0} UI strings -> ${targetLang}`,
      );
      try {
        const config = llm.getLLMConfig(message.llmConfig, socketLLMConfig);
        const result = await translator.translatePageStringsWithLLM(config, message.strings, targetLang);
        send(socket, { type: 'translate-page-result', id: message.id, targetLang, ...result });
      } catch (error) {
        send(socket, { type: 'translate-page-result', id: message.id, targetLang, error: error.message });
      }
      return socketLLMConfig;
    }

    case 'generate-tests': {
      logger.info?.('[Agent] Generating tests for:', message.problem?.title);
      send(socket, {
        type: 'agent-progress',
        id: message.id,
        stage: 'thinking',
        message: '把题目交给模型，正在造数据...',
      });
      try {
        const config = llm.getLLMConfig(message.llmConfig, socketLLMConfig);
        const result = await services.testGenerator.generateTestsWithLLM(config, message.problem);
        send(socket, {
          type: 'agent-progress',
          id: message.id,
          stage: 'done',
          message: `已生成 ${result.tests.length} 组并存入本地`,
        });
        send(socket, { type: 'agent-result', id: message.id, ...result });
      } catch (error) {
        send(socket, { type: 'agent-result', id: message.id, error: error.message });
      }
      return socketLLMConfig;
    }

    default:
      send(socket, { type: 'error', message: `Unknown message type: ${message.type}` });
      return socketLLMConfig;
  }
}

module.exports = { handleMessage };
