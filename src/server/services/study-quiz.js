'use strict';

const { sliceBalancedArray, sliceBalancedObject } = require('../utils/balanced-json');
const llm = require('./llm');

const MAX_EBOOK_CHARS = 10000;
const MAX_VIDEO_NOTES = 4000;
const MAX_FRAMES = 10;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const FRAME_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

class StudyQuizError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'StudyQuizError';
    this.statusCode = statusCode;
  }
}

function decodeHtmlEntities(text) {
  return String(text ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function htmlToText(html) {
  return decodeHtmlEntities(
    String(html ?? '')
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/?(p|div|br|li|tr|h[1-6]|blockquote|section|article|pre|table)[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function trimRangeText(text, label, meta = {}) {
  let output = String(text || '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const originalLength = output.length;
  let truncated = false;
  if (output.length > MAX_EBOOK_CHARS) {
    truncated = true;
    output = output.slice(0, MAX_EBOOK_CHARS);
    const lastBreak = output.lastIndexOf('\n');
    if (lastBreak > MAX_EBOOK_CHARS * 0.7) output = output.slice(0, lastBreak);
    output += '\n\n（材料较长，以上为截取的前部分内容，请基于已提供的部分出题）';
  }
  return {
    text: output,
    label,
    meta: {
      ...meta,
      truncated,
      charCount: Math.min(originalLength, MAX_EBOOK_CHARS),
      originalLength,
    },
  };
}

// 旧版本导入的 PDF 未单独保存 textPages，这里从章节 HTML 中按页拆分提取文字。
function extractPdfPageTextsFromChapters(chapters) {
  const combined = (Array.isArray(chapters) ? chapters : []).map((chapter) => String(chapter?.html || '')).join('\n');
  const pages = [];
  const pattern =
    /<div class="pdf-page(?:\s[^"]*)?"[^>]*data-page="(\d+)"[^>]*>([\s\S]*?)(?=<div class="pdf-page(?:\s[^"]*)?"|$)/g;
  let match;
  while ((match = pattern.exec(combined)) !== null) {
    const page = Number(match[1]);
    if (!Number.isInteger(page) || page < 1) continue;
    let text = htmlToText(match[2]);
    text = text.replace(/^第\s*\d+\s*页\s*·?\s*本页以文字方式显示\s*/i, '').trim();
    pages[Math.max(0, page - 1)] = text;
  }
  return pages.map((item) => item || '');
}

function parsePositiveInt(value) {
  if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return NaN;
}

function extractEbookMaterial(book, options = {}) {
  const meta = book?.meta || {};
  const chapters = Array.isArray(book?.chapters) ? book.chapters : [];
  const title = String(meta.title || '电子书').slice(0, 160);
  const wantsPageRange = options.pageStart !== undefined || options.pageEnd !== undefined;
  const wantsChapterRange = options.chapterStart !== undefined || options.chapterEnd !== undefined;
  // PDF 默认按页码出题；只有明确传入章节范围（文字模式 PDF 的阅读器没有分页视图）时才走章节提取
  if (meta.format === 'pdf' && (wantsPageRange || !wantsChapterRange)) {
    const storedPages = Array.isArray(book?.textPages) ? book.textPages : null;
    const hasStoredText = storedPages && storedPages.some((text) => String(text || '').trim());
    const pageTexts = hasStoredText ? storedPages : extractPdfPageTextsFromChapters(chapters);
    const total = Math.max(
      Number.isFinite(Number(meta.pageCount)) ? Number(meta.pageCount) : 0,
      pageTexts.length,
      chapters.length,
    );
    const start = parsePositiveInt(options.pageStart);
    const end = parsePositiveInt(options.pageEnd);
    if (!Number.isInteger(total) || total < 1) throw new StudyQuizError('这本 PDF 没有可用的页面信息', 422);
    if (!Number.isInteger(start) || !Number.isInteger(end)) throw new StudyQuizError('请填写有效的页码范围');
    if (start < 1 || end < 1 || start > end || end > total) {
      throw new StudyQuizError(`页码范围需在 1–${total} 之间，且起始页不能大于结束页`);
    }
    const parts = [];
    for (let page = start; page <= end; page += 1) {
      const text = String(pageTexts[page - 1] || '').trim();
      if (text) parts.push(`[第 ${page} 页]\n${text}`);
    }
    if (!parts.length) {
      throw new StudyQuizError(
        '选中的页面没有可提取的文字。这本 PDF 可能是扫描版或由旧版本以图片方式导入，请删除后重新导入；扫描版 PDF 暂不支持文字出题。',
        422,
      );
    }
    const label = start === end ? `《${title}》第 ${start} 页` : `《${title}》第 ${start}–${end} 页`;
    return trimRangeText(parts.join('\n\n'), label, { unit: 'page', start, end, total });
  }
  const total = chapters.length;
  if (!total) throw new StudyQuizError('这本电子书没有可用的章节', 422);
  const start = parsePositiveInt(options.chapterStart);
  const end = parsePositiveInt(options.chapterEnd);
  if (!Number.isInteger(start) || !Number.isInteger(end)) throw new StudyQuizError('请填写有效的章节范围');
  if (start < 1 || end < 1 || start > end || end > total) {
    throw new StudyQuizError(`章节范围需在 1–${total} 之间，且起始章节不能大于结束章节`);
  }
  const parts = [];
  for (let index = start; index <= end; index += 1) {
    const chapter = chapters[index - 1] || {};
    const text = htmlToText(chapter.html);
    if (!text) continue;
    const chapterTitle = String(chapter.title || `第 ${index} 章`).trim();
    parts.push(`【${chapterTitle}】\n${text}`);
  }
  if (!parts.length) throw new StudyQuizError('选中的章节没有可用的文字内容', 422);
  const label = start === end ? `《${title}》第 ${start} 章` : `《${title}》第 ${start}–${end} 章`;
  return trimRangeText(parts.join('\n\n'), label, { unit: 'chapter', start, end, total });
}

function normalizeFrames(frames) {
  if (frames === undefined || frames === null) return [];
  if (!Array.isArray(frames)) throw new StudyQuizError('视频画面数据格式无效');
  if (frames.length > MAX_FRAMES + 5) throw new StudyQuizError(`视频画面数量过多（最多 ${MAX_FRAMES} 张）`);
  const result = [];
  for (const frame of frames.slice(0, MAX_FRAMES)) {
    if (!frame || typeof frame !== 'object') continue;
    let data = String(frame.data || '').trim();
    let mime = String(frame.mime || 'image/jpeg').toLowerCase();
    const dataUrl = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(data);
    if (dataUrl) {
      mime = dataUrl[1].toLowerCase();
      data = dataUrl[2];
    }
    data = data.replace(/\s+/g, '');
    if (!data) continue;
    if (!FRAME_MIMES.has(mime)) throw new StudyQuizError('视频画面仅支持 JPEG / PNG / WebP 图片');
    if (!/^[A-Za-z0-9+/]+=*$/.test(data)) throw new StudyQuizError('视频画面数据不是有效的 base64 图片');
    const bytes = Math.floor((data.length * 3) / 4);
    if (bytes > MAX_FRAME_BYTES) throw new StudyQuizError('单张视频画面过大，请降低采样分辨率后重试');
    const time = Number.isFinite(Number(frame.time)) && Number(frame.time) >= 0 ? Number(frame.time) : null;
    result.push({ mime, data, time });
  }
  return result;
}

function extractVideoMaterial(body = {}) {
  const title =
    String(body.videoTitle || body.title || '视频')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160) || '视频';
  const timeStart = Number(body.timeStart);
  const timeEnd = Number(body.timeEnd);
  if (!Number.isFinite(timeStart) || !Number.isFinite(timeEnd) || timeStart < 0 || timeEnd <= timeStart) {
    throw new StudyQuizError('视频时间段无效：起始时间需小于结束时间');
  }
  const notes = String(body.notes || '')
    .trim()
    .slice(0, MAX_VIDEO_NOTES);
  const frames = normalizeFrames(body.frames);
  if (!frames.length && !notes) {
    throw new StudyQuizError('请至少抽取视频画面，或在「补充文字 / 字幕 / 笔记」中填写内容后再生成');
  }
  const label = `视频《${title}》${formatTime(timeStart)}–${formatTime(timeEnd)}`;
  return {
    title,
    label,
    notes,
    frames,
    timeStart,
    timeEnd,
    meta: {
      frameCount: frames.length,
      notesLength: notes.length,
      notesTruncated: String(body.notes || '').trim().length > MAX_VIDEO_NOTES,
    },
  };
}

function normalizeCount(value) {
  const count = parsePositiveInt(value);
  if (!Number.isFinite(count)) return 5;
  return Math.min(12, Math.max(1, count));
}

function buildQuizMessages(input) {
  const count = normalizeCount(input.count);
  const kind = input.kind === 'video' ? 'video' : 'ebook';
  const title = String(input.title || (kind === 'video' ? '视频' : '电子书')).slice(0, 160);
  const label = String(input.label || title).slice(0, 200);
  const blocks = [];
  const rules = [
    `请生成 ${count} 道用于主动回忆和记忆巩固的问答题目。`,
    '要求：',
    '1. 题目必须严格来自所给材料，覆盖关键概念、定义、原理、步骤、易错点或重要结论，不要编造材料中没有的内容。',
    '2. 每题只考查一个核心知识点，问题要具体、清晰、可回答；答案完整、准确、简洁，便于自测后核对。',
    '3. 使用与材料相同的语言出题；可附一句记忆提示（hint），没有合适提示时填空字符串。',
    '4. 只输出一个 JSON 对象，不要输出 Markdown 代码块、解释或额外文字。格式：',
    '{"questions":[{"question":"问题","answer":"答案","hint":"记忆提示"}]}',
  ].join('\n');

  if (kind === 'ebook') {
    const text = String(input.text || '').trim();
    blocks.push({
      type: 'text',
      text: `${rules}\n\n材料来源：${label}\n\n材料正文：\n${text}`,
    });
    return [{ role: 'user', content: blocks }];
  }

  const frames = Array.isArray(input.frames) ? input.frames : [];
  const notes = String(input.notes || '').trim();
  const intro = [
    rules,
    '',
    frames.length
      ? `材料来源：${label}，以下按时间顺序附上从该视频片段抽取的 ${frames.length} 张画面截图${notes ? '，并附有学习者补充的文字 / 字幕 / 笔记' : ''}。请结合画面中可见的内容（板书、公式、代码、图表、字幕等）和补充文字出题，不要臆测画面中无法确认的细节。`
      : `材料来源：${label}。当前仅提供学习者整理的文字材料（字幕 / 讲义 / 笔记），请据此出题。`,
  ].join('\n');
  blocks.push({ type: 'text', text: intro });
  if (notes) blocks.push({ type: 'text', text: `补充文字（字幕 / 笔记）：\n${notes}` });
  frames.forEach((frame, index) => {
    const caption =
      frame.time === null ? `画面 ${index + 1}` : `画面 ${index + 1}（视频时间 ${formatTime(frame.time)}）`;
    blocks.push({ type: 'text', text: caption });
    blocks.push({ type: 'image', mime: frame.mime, data: frame.data });
  });
  return [{ role: 'user', content: blocks }];
}

function collectJsonCandidates(text) {
  const source = String(text || '');
  const candidates = [source.trim()];
  for (const fence of source.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi)) {
    candidates.push(fence[1].trim());
  }
  let objectStart = source.indexOf('{');
  while (objectStart >= 0) {
    const candidate = sliceBalancedObject(source, objectStart);
    if (candidate) candidates.push(candidate);
    objectStart = source.indexOf('{', objectStart + (candidate?.length || 1));
  }
  let arrayStart = source.indexOf('[');
  while (arrayStart >= 0) {
    const candidate = sliceBalancedArray(source, arrayStart);
    if (candidate) candidates.push(candidate);
    arrayStart = source.indexOf('[', arrayStart + (candidate?.length || 1));
  }
  return candidates;
}

function cleanItemText(value, maxLength) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function parseQuizResponse(text, expectedCount) {
  const limit = normalizeCount(expectedCount);
  for (const candidate of collectJsonCandidates(text)) {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    let list = null;
    if (Array.isArray(parsed)) list = parsed;
    else if (parsed && typeof parsed === 'object') {
      list = parsed.questions || parsed.items || parsed.data?.questions || parsed.result?.questions;
    }
    if (!Array.isArray(list)) continue;
    const questions = [];
    const seen = new Set();
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const question = cleanItemText(item.question ?? item.q ?? item.prompt, 600);
      const answer = String(item.answer ?? item.a ?? item.response ?? '')
        .trim()
        .slice(0, 2000);
      const hint = String(item.hint ?? item.tip ?? '')
        .trim()
        .slice(0, 300);
      if (!question || !answer) continue;
      const key = question.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      questions.push({ question, answer, hint });
      if (questions.length >= limit) break;
    }
    if (questions.length) return questions;
  }
  throw new StudyQuizError('模型返回的内容无法解析为问答题目，请重试或更换模型', 502);
}

function createStudyQuizService({ llmChat = llm.llmChat } = {}) {
  async function generate(request = {}) {
    const kind = request.kind === 'video' ? 'video' : 'ebook';
    const count = normalizeCount(request.count);
    const messages = buildQuizMessages({ ...request, kind, count });
    const rawConfig = request.llmConfig && typeof request.llmConfig === 'object' ? request.llmConfig : null;
    const config = llm.getLLMConfig(rawConfig, null);
    try {
      if (!config.apiKey && config.provider !== 'custom') {
        throw new StudyQuizError('未配置 API Key，请先在「设置 → LLM 接口」中填写并保存', 400);
      }
      if (!config.model) throw new StudyQuizError('请先在「设置 → LLM 接口」中填写模型 ID', 400);
      try {
        llm.llmEndpoints(config);
      } catch (error) {
        throw new StudyQuizError(error.message, 400);
      }
    } catch (error) {
      if (error instanceof StudyQuizError) throw error;
      throw new StudyQuizError(error.message || 'LLM 配置无效', 400);
    }
    let raw;
    try {
      raw = await llmChat(config, messages, 2048);
    } catch (error) {
      const detail = String(error?.message || '未知错误').slice(0, 300);
      throw new StudyQuizError(`AI 生成失败：${detail}`, 502);
    }
    const text = typeof raw === 'string' ? raw : raw?.text;
    const questions = parseQuizResponse(text, count);
    return {
      questions,
      label: request.label || '',
      meta: request.meta || {},
    };
  }
  return { generate };
}

module.exports = {
  MAX_EBOOK_CHARS,
  MAX_FRAMES,
  MAX_FRAME_BYTES,
  MAX_VIDEO_NOTES,
  StudyQuizError,
  buildQuizMessages,
  createStudyQuizService,
  extractEbookMaterial,
  extractPdfPageTextsFromChapters,
  extractVideoMaterial,
  htmlToText,
  normalizeFrames,
  parseQuizResponse,
};
