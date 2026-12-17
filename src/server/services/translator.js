'use strict';

const http2 = require('node:http2');
const llm = require('./llm');
const { sliceBalancedArray, sliceBalancedObject } = require('../utils/balanced-json');

const TRANSLATE_LANG_NAMES = {
  auto: 'auto-detect',
  'zh-CN': 'Simplified Chinese',
  en: 'English',
  ja: 'Japanese',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
};

// 免费翻译引擎（无需 API Key）：Bing 网页翻译优先，Google 备用
const FREE_TRANSLATE_LANG_CODES = {
  auto: 'auto-detect',
  'zh-CN': 'zh-Hans',
  en: 'en',
  ja: 'ja',
  fr: 'fr',
  de: 'de',
  es: 'es',
};

const BING_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36 Edg/153.0.0.0';
const NETWORK_FAIL_RE = /ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|timeout|Timeout|GOAWAY|socket/i;
const PAGE_TRANSLATE_NEEDLE = /[A-Za-z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;
const PAGE_TRANSLATION_CACHE_LIMIT = 5000;
const CRAWL_PROBLEM_TEXT_FIELDS = ['title', 'description', 'input_format', 'output_format', 'constraints'];

function asProblemText(value) {
  return value == null ? '' : typeof value === 'string' ? value : String(value);
}

function parseTranslationObject(text) {
  if (typeof text !== 'string') return null;
  const candidates = [text.trim()];
  for (const fence of text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    candidates.push(fence[1].trim());
  }
  let start = text.indexOf('{');
  while (start >= 0) {
    const candidate = sliceBalancedObject(text, start);
    if (candidate) candidates.push(candidate);
    start = text.indexOf('{', start + (candidate?.length || 1));
  }
  for (const candidate of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    return parsed;
  }
  return null;
}

function parseStringArray(text) {
  if (typeof text !== 'string') return null;
  const candidates = [text.trim()];
  for (const fence of text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    candidates.push(fence[1].trim());
  }
  let start = text.indexOf('[');
  while (start >= 0) {
    const candidate = sliceBalancedArray(text, start);
    if (candidate) candidates.push(candidate);
    start = text.indexOf('[', start + (candidate?.length || 1));
  }
  for (const candidate of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    const list = Array.isArray(parsed) ? parsed : parsed?.translations;
    if (Array.isArray(list) && list.every((item) => typeof item === 'string')) return list;
  }
  return null;
}

function cleanTranslationText(text) {
  let result = String(text ?? '').trim();
  const fence = result.match(/^```(?:text|markdown|plaintext)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i);
  if (fence) result = fence[1].trim();
  if ((result.startsWith('"') && result.endsWith('"')) || (result.startsWith("'") && result.endsWith("'"))) {
    result = result.slice(1, -1).trim();
  }
  return result;
}

function splitForTranslate(text, maxLen) {
  if (text.length <= maxLen) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > maxLen) {
    // 尽量在句末/换行处断开，避免破坏语义
    let cut = -1;
    for (const re of [/\n/g, /[。！？!?；;]\s*/g, /[.]\s/g]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(rest)) && m.index + m[0].length <= maxLen) cut = m.index + m[0].length;
      if (cut >= maxLen * 0.5) break;
    }
    if (cut <= 0) cut = maxLen;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.trim()) chunks.push(rest);
  return chunks;
}

// 保护数学表达式/代码片段不被机器翻译改写（如 A+B、O(n log n)、10^9）
// 完整的 $...$ / $$...$$ / \(...\) / \[...\] 公式先整体保护，避免内部被拆开翻译
function protectMathTokens(text) {
  const tokens = [];
  const stash = (value) => {
    tokens.push(value);
    return '\u27E6' + (tokens.length - 1) + '\u27E7';
  };
  const protectedText = String(text)
    // Markdown 图片（含本地图片地址）整体保护，避免 URL 被翻译引擎改写或拆断
    .replace(/!\[[^\]]*\]\([^)\s]+(?:\s+(?:"[^"]*"|'[^']*'))?\)/g, stash)
    .replace(/\$\$[\s\S]*?\$\$/g, stash)
    .replace(/\\\[[\s\S]*?\\\]/g, stash)
    .replace(/\\\([\s\S]*?\\\)/g, stash)
    .replace(/\$(?!\s)([^$\n]*?[^\s$])\$/g, stash)
    .replace(
      /O\([^)]*\)|[A-Za-z0-9_.)\]]+(?:\s*(?:<=|>=|<|>|=|\+|-|\*|\/|\^)\s*[A-Za-z0-9_([[]+)+|\\[a-zA-Z]+(?:\{[^}]*\})?/g,
      (match) => {
        // 纯连字符单词（well-known）不保护，避免整词不译
        if (/^[A-Za-z]+-[A-Za-z]+$/.test(match)) return match;
        return stash(match);
      },
    );
  return { protectedText, tokens };
}

function restoreMathTokens(text, tokens) {
  return String(text).replace(/\u27E6\s*(\d+)\s*\u27E7/g, (match, index) => {
    const token = tokens[Number(index)];
    return token == null ? match : token;
  });
}

function crawledFieldNeedsChinese(value) {
  const text = String(value ?? '').trim();
  if (!text) return false;
  const chineseCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinLetters = (text.match(/[A-Za-z]/g) || []).length;
  const englishWords = text.match(/[A-Za-z]{2,}/g) || [];
  // 中英混杂的题面只在大段英文时翻译，避免把夹杂的少量英文术语误判为外语题面。
  if (chineseCount > 0) {
    return latinLetters > Math.max(12, chineseCount * 2) && englishWords.length >= 2;
  }
  // 纯英文/数字内容至少需要两个英文单词，或本身就是一个完整英文单词（如标题 Watermelon）。
  if (englishWords.length >= 2) return latinLetters >= 6;
  return !/\s/.test(text) && /^[A-Za-z][A-Za-z'-]*$/.test(text);
}

function createTranslator({ llmChat = llm.llmChat } = {}) {
  let bingConfig = null;
  const engineCooldown = { bing: 0, google: 0 };
  const pageTranslationCache = new Map();

  async function getBingConfig() {
    if (bingConfig && Date.now() - bingConfig.ts < bingConfig.expiry) return bingConfig;
    const home = await globalThis.fetch('https://cn.bing.com/translator', {
      headers: { 'User-Agent': BING_UA },
      signal: AbortSignal.timeout(10000),
    });
    if (!home.ok) throw new Error('Bing 翻译页面获取失败（HTTP ' + home.status + '）');
    const html = await home.text();
    const IG = html.match(/IG:"([^"]+)"/)?.[1];
    const IID = html.match(/data-iid="([^"]+)"/)?.[1];
    const ap = html.match(/params_AbusePreventionHelper\s?=\s?\[([^\]]+)\]/)?.[1];
    if (!IG || !IID || !ap) throw new Error('Bing 翻译页面参数缺失，接口可能已变更');
    const [key, token, expiry] = JSON.parse('[' + ap + ']');
    bingConfig = { IG, IID, token, key: String(key), expiry: Number(expiry) || 3600000, ts: Date.now() };
    return bingConfig;
  }

  function bingH2Post(path, body, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const session = http2.connect('https://cn.bing.com');
      let settled = false;
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          session.close();
        } catch {}
        fn();
      };
      const timer = setTimeout(() => finish(() => reject(new Error('Bing 翻译请求超时'))), 15000);
      // 会话级错误必须接住，否则 unhandled 'error' 会直接终止进程
      session.on('error', (e) => finish(() => reject(e)));
      session.on('goaway', () => finish(() => reject(new Error('Bing 会话被关闭（GOAWAY）'))));
      const req = session.request({
        ':method': 'POST',
        ':path': path,
        'user-agent': BING_UA,
        referer: 'https://cn.bing.com/translator',
        'content-type': 'application/x-www-form-urlencoded',
        ...extraHeaders,
      });
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        finish(() => resolve(text));
      });
      req.on('error', (e) => finish(() => reject(e)));
      req.end(body);
    });
  }

  async function translateWithBing(text, sourceLang, targetLang) {
    const from = FREE_TRANSLATE_LANG_CODES[sourceLang] || 'auto-detect';
    const to = FREE_TRANSLATE_LANG_CODES[targetLang] || targetLang;
    const cfg = await getBingConfig();
    const pieces = splitForTranslate(String(text ?? '').trim(), 4800);
    const outputs = [];
    for (const piece of pieces) {
      const path = `/ttranslatev3?isVertical=1&IG=${cfg.IG}&IID=${cfg.IID}`;
      const body = new URLSearchParams({
        fromLang: from,
        text: piece,
        to,
        token: cfg.token,
        key: cfg.key,
        tryFetchingGenderDebiasedTranslations: 'true',
      }).toString();
      const raw = await bingH2Post(path, body);
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error('Bing 翻译返回格式异常');
      }
      const item = Array.isArray(data) ? data[0] : null;
      const translation = item?.translations?.[0]?.text;
      if (typeof translation !== 'string') {
        throw new Error('Bing 翻译请求被拒绝（' + JSON.stringify(data).slice(0, 120) + '）');
      }
      outputs.push(translation);
    }
    return { translation: outputs.join(''), model: 'bing-free' };
  }

  async function translateWithGoogle(text, sourceLang, targetLang) {
    const to = FREE_TRANSLATE_LANG_CODES[targetLang] || targetLang;
    const sl = FREE_TRANSLATE_LANG_CODES[sourceLang] || 'auto';
    const params = new URLSearchParams({ client: 'gtx', sl, tl: to, dt: 't', ie: 'UTF-8', oe: 'UTF-8' });
    const url =
      'https://translate.googleapis.com/translate_a/single?' +
      params.toString() +
      '&q=' +
      encodeURIComponent(String(text ?? '').slice(0, 15000));
    const res = await globalThis.fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
    });
    if (!res.ok) throw new Error('Google 翻译请求失败（HTTP ' + res.status + '）');
    const data = await res.json();
    const segments = Array.isArray(data?.[0])
      ? data[0].map((seg) => (Array.isArray(seg) ? String(seg[0] ?? '') : '')).join('')
      : '';
    const translation = segments.trim();
    if (!translation) throw new Error('Google 翻译返回为空');
    return { translation, model: 'google-free' };
  }

  async function translateTextFree(text, sourceLang, targetLang) {
    const input = String(text ?? '').trim();
    if (!input) throw new Error('请输入要翻译的文本');
    const engines = [];
    if (Date.now() >= engineCooldown.bing) engines.push(['bing', translateWithBing]);
    if (Date.now() >= engineCooldown.google) engines.push(['google', translateWithGoogle]);
    if (!engines.length) throw new Error('翻译服务暂时不可用，请稍后重试');
    let lastError = null;
    for (const [name, engine] of engines) {
      try {
        return await engine(input, sourceLang, targetLang);
      } catch (e) {
        const desc = (e?.message || '') + ' ' + (e?.cause?.code || '') + ' ' + (e?.code || '');
        console.error(`[Free] ${name} failed: ${desc.trim().slice(0, 160)}`);
        lastError = e;
        if (name === 'bing') bingConfig = null; // 失败后强制重新获取会话参数
        if (NETWORK_FAIL_RE.test(desc)) engineCooldown[name] = Date.now() + 60000;
      }
    }
    throw new Error('免费翻译不可用（需要网络）：' + (lastError?.message || '网络请求失败'));
  }

  async function translateProblemWithLLM(config, problem, targetLang) {
    const target = targetLang === 'en' ? 'English' : 'Simplified Chinese';
    const asText = (value) =>
      value == null ? '' : (typeof value === 'string' ? value : String(value)).slice(0, 20000);
    const source = {
      title: asText(problem?.title),
      description: asText(problem?.description),
      input_format: asText(problem?.input_format),
      output_format: asText(problem?.output_format),
      constraints: asText(problem?.constraints),
    };
    if (!source.title && !source.description) throw new Error('题目内容为空，无法翻译');

    const prompt = `You are a professional translator for competitive programming problems. Translate the problem statement below into ${target}.

Rules:
- Preserve all mathematical notation, formulas, identifiers, variable names, code, numbers, and sample data exactly as they are.
- Keep Markdown markers (#, **, -, backticks) and LaTeX math delimiters and commands ($...$, $$...$$, \\(...\\), \\[...\\], \\frac, \\le, etc.) exactly as they are.
- Keep the original line breaks and paragraph structure.
- Do not solve the problem, summarize it, or add explanations.
- Return ONLY one JSON object with exactly these string keys: title, description, input_format, output_format, constraints.

Problem statement:
${JSON.stringify(source, null, 2)}`;

    const { text, stopReason } = await llmChat(config, [{ role: 'user', content: prompt }], 8192);
    const parsed = parseTranslationObject(text);
    if (!parsed) {
      const reason = stopReason ? '（模型结束原因：' + stopReason + '）' : '';
      throw new Error('模型未返回可用的翻译 JSON，请重试或更换模型' + reason);
    }
    const translation = {};
    for (const key of Object.keys(source)) {
      const value = parsed[key];
      translation[key] = typeof value === 'string' ? value : asText(value);
    }
    if (!translation.title && !translation.description) throw new Error('模型返回的译文为空，请重试');
    return { translation, model: config.model };
  }

  async function translateTextWithLLM(config, text, sourceLang, targetLang) {
    const source = TRANSLATE_LANG_NAMES[sourceLang] || 'auto-detect';
    const target = TRANSLATE_LANG_NAMES[targetLang] || TRANSLATE_LANG_NAMES[sourceLang] || targetLang;
    const input = String(text ?? '').slice(0, 20000);
    if (!input.trim()) throw new Error('请输入要翻译的文本');

    const prompt = `You are a professional translator. Translate the text below from ${source} into ${target}.

Rules:
- Return ONLY the translated text, with no explanations, notes, quotes, or code fences.
- Preserve line breaks, paragraph structure, punctuation style, and formatting.
- Keep code, identifiers, formulas, numbers, URLs, and proper names unchanged when they should not be translated.

Text to translate:
${input}`;

    const { text: raw, stopReason } = await llmChat(config, [{ role: 'user', content: prompt }], 4096);
    const translation = cleanTranslationText(raw);
    if (!translation) {
      const reason = stopReason ? '（模型结束原因：' + stopReason + '）' : '';
      throw new Error('模型返回的译文为空，请重试或更换模型' + reason);
    }
    return { translation, model: config.model };
  }

  async function translateProblemFree(problem, targetLang) {
    const fields = {
      title: asProblemText(problem?.title),
      description: asProblemText(problem?.description),
      input_format: asProblemText(problem?.input_format),
      output_format: asProblemText(problem?.output_format),
      constraints: asProblemText(problem?.constraints),
    };
    if (!Object.values(fields).some((value) => value.trim())) throw new Error('题目内容为空，无法翻译');
    const translation = {};
    let model = '';
    for (const [key, value] of Object.entries(fields)) {
      if (!value.trim()) {
        translation[key] = '';
        continue;
      }
      const { protectedText, tokens } = protectMathTokens(value);
      const result = await translateTextFree(protectedText, 'auto', targetLang);
      translation[key] = restoreMathTokens(result.translation, tokens);
      model = result.model;
    }
    if (!Object.values(translation).some((value) => value.trim())) throw new Error('免费翻译未返回译文，请重试');
    return { translation, model };
  }

  // 爬取结果在预览和入库前统一转为简体中文；只处理非中文字段，样例输入输出不参与翻译。
  async function translateCrawledProblemToChinese(problem) {
    const source = {};
    for (const key of CRAWL_PROBLEM_TEXT_FIELDS) {
      if (crawledFieldNeedsChinese(problem?.[key])) source[key] = String(problem[key]);
    }
    if (!Object.keys(source).length) return problem;

    let result;
    try {
      result = await translateProblemFree(source, 'zh-CN');
    } catch (e) {
      throw new Error(`题目「${problem?.title || problem?.id || '未知'}」自动翻译失败：${e.message}`);
    }
    const localized = { ...problem };
    for (const key of Object.keys(source)) {
      const value = result.translation?.[key];
      if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`题目「${problem?.title || problem?.id || '未知'}」的 ${key} 字段未返回有效中文译文`);
      }
      localized[key] = value;
    }
    return localized;
  }

  async function translateCrawledResultToChinese(result, onProgress) {
    const isBatch = Array.isArray(result?.problems);
    const problems = isBatch ? result.problems : [result];
    if (!problems.length) return result;

    const localized = new Array(problems.length);
    let cursor = 0;
    let completed = 0;
    const worker = async () => {
      while (cursor < problems.length) {
        const index = cursor++;
        localized[index] = await translateCrawledProblemToChinese(problems[index]);
        completed++;
        if (onProgress) onProgress(completed, problems.length, localized[index]);
      }
    };
    // 批量爬取最多同时翻译两道题，兼顾速度与免费翻译服务稳定性。
    await Promise.all(Array.from({ length: Math.min(2, problems.length) }, worker));
    return isBatch ? { ...result, problems: localized } : localized[0];
  }

  function rememberPageTranslation(key, value) {
    if (pageTranslationCache.size >= PAGE_TRANSLATION_CACHE_LIMIT) {
      const oldest = pageTranslationCache.keys().next().value;
      pageTranslationCache.delete(oldest);
    }
    pageTranslationCache.set(key, value);
  }

  // 整页界面字符串免费翻译：内存缓存 + 并发请求，避免重复翻译
  async function translatePageStringsFree(strings, targetLang) {
    const items = Array.isArray(strings) ? strings.slice(0, 400).map((s) => String(s ?? '')) : [];
    if (!items.length) return { translations: [], model: 'bing-free' };
    const cacheKey = (text) => targetLang + '\u0001' + text;
    const pending = [...new Set(items.filter((s) => s.trim() && PAGE_TRANSLATE_NEEDLE.test(s)))].filter(
      (s) => !pageTranslationCache.has(cacheKey(s)),
    );
    let model = 'bing-free';
    let failed = 0;
    const queue = [...pending];
    const worker = async () => {
      while (queue.length) {
        const text = queue.shift();
        try {
          const result = await translateTextFree(text, 'auto', targetLang);
          rememberPageTranslation(cacheKey(text), result.translation);
          if (result.model) model = result.model;
        } catch (e) {
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(4, queue.length)) }, worker));
    if (pending.length && failed === pending.length) {
      throw new Error('免费翻译暂不可用，请检查网络后重试');
    }
    const translations = items.map((text) => {
      if (!text.trim() || !PAGE_TRANSLATE_NEEDLE.test(text)) return text;
      return pageTranslationCache.get(cacheKey(text)) || text;
    });
    return { translations, model };
  }

  async function translatePageStringsWithLLM(config, strings, targetLang) {
    const items = Array.isArray(strings) ? strings.slice(0, 80).map((s) => String(s ?? '')) : [];
    if (!items.length) return { translations: [], model: config.model };
    const target = TRANSLATE_LANG_NAMES[targetLang] || 'Simplified Chinese';

    const prompt = `You are a UI localization translator. Translate each string below into ${target}.

Rules:
- Return ONLY a JSON array of strings, in the exact same order as the input.
- One output string per input string. Do not add explanations, notes, or keys.
- Preserve placeholders such as {0}, %s, {{name}}, variables, numbers, URLs, code identifiers, and HTML-free plain text exactly as they are.
- Keep each translation concise so it fits the same UI control.

Strings:
${JSON.stringify(items, null, 2)}`;

    const { text, stopReason } = await llmChat(config, [{ role: 'user', content: prompt }], 8192);
    const translations = parseStringArray(text);
    if (!translations || translations.length !== items.length) {
      const reason = stopReason ? '（模型结束原因：' + stopReason + '）' : '';
      throw new Error('模型未返回数量匹配的翻译数组，请重试或更换模型' + reason);
    }
    return { translations, model: config.model };
  }

  return Object.freeze({
    translateProblemWithLLM,
    translateTextWithLLM,
    translateTextFree,
    translateProblemFree,
    translateCrawledProblemToChinese,
    translateCrawledResultToChinese,
    translatePageStringsFree,
    translatePageStringsWithLLM,
  });
}

module.exports = {
  createTranslator,
  TRANSLATE_LANG_NAMES,
  FREE_TRANSLATE_LANG_CODES,
  parseTranslationObject,
  parseStringArray,
  cleanTranslationText,
  splitForTranslate,
  protectMathTokens,
  restoreMathTokens,
  crawledFieldNeedsChinese,
};
