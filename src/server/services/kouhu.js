'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SUPPORTED_LANGUAGES = new Set(['cpp', 'c', 'python', 'java']);
const MAX_NARRATION_LENGTH = 12000;
const MAX_CODE_LENGTH = 100000;
const DEFAULT_SKILL_PATH = path.resolve(__dirname, '../../../skills/kouhu-mode/SKILL.md');

function truncateText(value, limit) {
  return String(value ?? '')
    .trim()
    .slice(0, limit);
}

function asObjectArray(value, fields) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string') {
      const text = truncateText(item, 1000);
      return text ? [Object.fromEntries(fields.map((field, index) => [field, index === 0 ? text : '']))] : [];
    }
    if (!item || typeof item !== 'object') return [];
    const normalized = {};
    for (const field of fields) normalized[field] = truncateText(item[field], 2000);
    return Object.values(normalized).some(Boolean) ? [normalized] : [];
  });
}

function sliceBalancedObject(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString && character === '\\') {
      escaped = true;
      continue;
    }
    if (character === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (character === '{') depth++;
    if (character === '}' && --depth === 0) return text.slice(start, index + 1);
  }
  return null;
}

function parseJsonObject(text) {
  const source = String(text ?? '').trim();
  if (!source) throw new Error('模型没有返回内容');
  try {
    const parsed = JSON.parse(source);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  for (const fence of source.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    try {
      const parsed = JSON.parse(fence[1]);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  let start = source.indexOf('{');
  while (start >= 0) {
    const candidate = sliceBalancedObject(source, start);
    if (candidate) {
      try {
        const parsed = JSON.parse(candidate);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      } catch {}
    }
    start = source.indexOf('{', start + (candidate?.length || 1));
  }
  throw new Error('模型返回的口胡结果不是有效 JSON');
}

function normalizeLanguage(language) {
  const normalized = String(language ?? '')
    .trim()
    .toLowerCase();
  if (!SUPPORTED_LANGUAGES.has(normalized)) throw new Error('口胡挑战不支持该编程语言');
  return normalized;
}

function normalizeNarration(narration) {
  const normalized = String(narration ?? '').trim();
  if (!normalized) throw new Error('请先口述这道题的解题思路');
  if (normalized.length > MAX_NARRATION_LENGTH) {
    throw new Error(`口述内容不能超过 ${MAX_NARRATION_LENGTH} 个字符`);
  }
  return normalized;
}

function sanitizeProblem(problem) {
  if (!problem || typeof problem !== 'object') throw new Error('缺少题目信息');
  if (!Number.isSafeInteger(problem.id) || problem.id <= 0) throw new Error('题目 ID 无效');
  const title = truncateText(problem.title, 300);
  if (!title) throw new Error('题目标题不能为空');
  const samples = (Array.isArray(problem.tests) ? problem.tests : []).slice(0, 2).map((test) => ({
    input: truncateText(test?.input, 2000),
    output: truncateText(test?.output, 2000),
  }));
  return {
    id: problem.id,
    title,
    difficulty: truncateText(problem.difficulty, 30),
    tags: Array.isArray(problem.tags) ? problem.tags.slice(0, 20).map((tag) => truncateText(tag, 50)) : [],
    description: truncateText(problem.description, 12000),
    input_format: truncateText(problem.input_format, 4000),
    output_format: truncateText(problem.output_format, 4000),
    constraints: truncateText(problem.constraints, 4000),
    time_limit: Number.isFinite(Number(problem.time_limit)) ? Number(problem.time_limit) : null,
    memory_limit: Number.isFinite(Number(problem.memory_limit)) ? Number(problem.memory_limit) : null,
    samples,
  };
}

function normalizeSteps(value) {
  const steps = asObjectArray(value, ['id', 'text']);
  const seen = new Set();
  return steps.flatMap((step) => {
    const id = step.id || `S${seen.size + 1}`;
    const text = step.text || step.id;
    if (!text || seen.has(id)) return [];
    seen.add(id);
    return [{ id, text }];
  });
}

function normalizeNamedItems(value, fields) {
  return asObjectArray(value, fields).filter((item) => Object.values(item).some(Boolean));
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const text = truncateText(item, 1000);
    return text ? [text] : [];
  });
}

function normalizeGeneration(raw, language) {
  const explicitSteps = normalizeSteps(raw.explicitSteps ?? raw.explicit_steps ?? raw.steps);
  if (!explicitSteps.length) throw new Error('口述中没有识别到可实现的解题步骤，请补充描述后重试');
  const implementedSteps = normalizeStringList(raw.implementedSteps ?? raw.implemented_steps);
  const code = String(raw.code ?? '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!code) throw new Error('模型没有生成代码');
  if (code.length > MAX_CODE_LENGTH) throw new Error('模型生成的代码过长');
  return {
    language,
    explicitSteps,
    ambiguities: normalizeNamedItems(raw.ambiguities, ['topic', 'reason']),
    omissions: normalizeNamedItems(raw.omissions, ['topic', 'problemReference']),
    code,
    implementedSteps,
    pendingDecisions: normalizeNamedItems(raw.pendingDecisions ?? raw.pending_decisions, ['topic', 'reason']),
  };
}

function normalizeAudit(raw, generation) {
  const violations = normalizeNamedItems(raw.violations, ['kind', 'evidence', 'reason']);
  const reviewedOmissions = normalizeNamedItems(raw.reviewedOmissions ?? raw.reviewed_omissions, [
    'topic',
    'problemReference',
  ]);
  const passed = raw.passed === true && violations.length === 0;
  return {
    passed,
    violations,
    reviewedOmissions: reviewedOmissions.length ? reviewedOmissions : generation.omissions,
  };
}

function createKouhuService({ llmChat, skillPath = DEFAULT_SKILL_PATH, readFile = fs.readFileSync } = {}) {
  if (typeof llmChat !== 'function') throw new Error('kouhu service requires llmChat');
  const skill = readFile(skillPath, 'utf8').trim();
  if (!skill) throw new Error('口胡模式 Skill 为空');
  const skillVersion = crypto.createHash('sha256').update(skill).digest('hex').slice(0, 12);

  async function generate({ config, problem, language, narration, onProgress = () => {} }) {
    const safeProblem = sanitizeProblem(problem);
    const targetLanguage = normalizeLanguage(language);
    const safeNarration = normalizeNarration(narration);
    const generationInput = {
      task: 'generate',
      language: targetLanguage,
      problem: safeProblem,
      narration: safeNarration,
    };

    await onProgress({ stage: 'generating', message: '正在按口述思路生成代码…' });
    const generatedText = await llmChat(
      config,
      [
        { role: 'system', content: skill },
        { role: 'user', content: JSON.stringify(generationInput) },
      ],
      12000,
    );
    const generation = normalizeGeneration(parseJsonObject(generatedText.text), targetLanguage);

    await onProgress({ stage: 'auditing', message: '正在检查代码是否擅自补全思路…' });
    const auditInput = {
      task: 'audit',
      language: targetLanguage,
      problem: safeProblem,
      narration: safeNarration,
      candidate: generation,
    };
    const auditedText = await llmChat(
      config,
      [
        { role: 'system', content: skill },
        { role: 'user', content: JSON.stringify(auditInput) },
      ],
      4096,
    );
    const audit = normalizeAudit(parseJsonObject(auditedText.text), generation);

    return {
      ...generation,
      audit,
      applyable: audit.passed,
      skillVersion,
    };
  }

  return { generate, skillVersion };
}

module.exports = {
  createKouhuService,
  parseJsonObject,
  normalizeGeneration,
  normalizeAudit,
  sanitizeProblem,
};
