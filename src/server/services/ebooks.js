'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { escapeHtml } = require('../utils/escape-html');

const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;
const MAX_CHAPTERS = 600;
const MAX_CHAPTER_HTML = 2 * 1024 * 1024;
const MAX_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_ASSET_COUNT = 800;
const MAX_ASSET_TOTAL_BYTES = 120 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 300 * 1024 * 1024;
const MAX_PDF_PAGES = 4000;
const PDF_CHAPTER_TARGET = 80;
const MAX_PDF_CHAPTER_HTML = 1536 * 1024;
const MAX_PDF_RENDER_PAGES = 1500;
const MAX_PDF_RENDER_TOTAL_BYTES = 300 * 1024 * 1024;
const MAX_PDF_PAGE_IMAGE_BYTES = 4 * 1024 * 1024;
const PDF_RENDER_SCALE = 3;
const PDF_RENDER_MAX_DIMENSION = 2200;
const PDF_RENDER_FALLBACK_SCALE = 1.5;
const PDF_RENDER_CHAPTERS = 300;

const ID_PATTERN = /^[a-z0-9]{8,32}$/;
const ASSET_FILE_PATTERN = /^[a-f0-9]{32}\.(?:png|jpg|jpeg|gif|webp|bmp)$/i;
const SUPPORTED_FORMATS = new Map([
  ['.epub', 'epub'],
  ['.pdf', 'pdf'],
  ['.html', 'html'],
  ['.htm', 'html'],
  ['.txt', 'txt'],
  ['.md', 'md'],
  ['.markdown', 'md'],
]);
const IMAGE_EXTENSIONS = new Map([
  ['.png', 'png'],
  ['.jpg', 'jpg'],
  ['.jpeg', 'jpg'],
  ['.gif', 'gif'],
  ['.webp', 'webp'],
  ['.bmp', 'bmp'],
]);

class EbookError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'EbookError';
    this.statusCode = statusCode;
  }
}

function decodeEntities(value) {
  return String(value ?? '')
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

function stripTags(value) {
  return decodeEntities(String(value ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTagAttributes(raw) {
  const attrs = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let match;
  while ((match = pattern.exec(String(raw || ''))) !== null) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

function normalizeZipPath(value) {
  let pathname = String(value || '')
    .trim()
    .replace(/\\/g, '/');
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // 保留原始路径
  }
  pathname = pathname.replace(/^\/+/, '');
  const parts = [];
  for (const part of pathname.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function resolveZipPath(baseDir, href) {
  const withoutFragment = String(href || '')
    .split('#')[0]
    .split('?')[0];
  if (!withoutFragment) return '';
  if (withoutFragment.startsWith('/')) return normalizeZipPath(withoutFragment);
  const baseParts = String(baseDir || '')
    .split('/')
    .filter(Boolean);
  return normalizeZipPath([...baseParts, withoutFragment].join('/'));
}

function decodeTextBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    for (let index = 0; index + 1 < swapped.length; index += 2) {
      const temp = swapped[index];
      swapped[index] = swapped[index + 1];
      swapped[index + 1] = temp;
    }
    return swapped.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buffer);
    } catch {
      return buffer.toString('utf8');
    }
  }
}

const ALLOWED_TAGS = new Set([
  'a',
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'caption',
  'code',
  'dd',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'li',
  'nav',
  'ol',
  'p',
  'pre',
  'rp',
  'rt',
  'ruby',
  's',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
]);
const VOID_TAGS = new Set(['br', 'hr', 'img']);
const DROPPED_BLOCKS = ['script', 'style', 'head', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'noscript'];

function stripDroppedBlocks(html) {
  let output = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  for (const tag of DROPPED_BLOCKS) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    output = output.replace(paired, '');
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    output = output.replace(selfClosing, '');
  }
  return output;
}

function sanitizeHtml(html, options = {}) {
  const resolveImage = typeof options.resolveImage === 'function' ? options.resolveImage : null;
  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const cleaned = stripDroppedBlocks(html);
  return cleaned.replace(
    /<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g,
    (whole, closing, rawName, rawAttrs) => {
      const name = rawName.toLowerCase();
      if (!ALLOWED_TAGS.has(name)) return '';
      if (closing) return VOID_TAGS.has(name) ? '' : `</${name}>`;
      const attrs = parseTagAttributes(rawAttrs);
      const kept = [];
      if (name === 'a') {
        const href = String(attrs.href || '').trim();
        if (/^(https?:|mailto:)/i.test(href)) {
          kept.push(`href="${escapeHtml(href)}"`);
          kept.push('target="_blank"');
          kept.push('rel="noopener noreferrer"');
        } else if (href.startsWith('#')) {
          kept.push(`href="${escapeHtml(href)}"`);
        }
        if (attrs.title) kept.push(`title="${escapeHtml(attrs.title)}"`);
      } else if (name === 'img') {
        let src = String(attrs.src || '').trim();
        if (resolveImage && src && !src.startsWith('data:')) src = resolveImage(src) || '';
        const safeSrc =
          src.startsWith('/api/ebooks/') ||
          /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(src) ||
          (allowRemoteImages && /^https?:\/\//i.test(src));
        if (!safeSrc) return '';
        kept.push(`src="${escapeHtml(src)}"`);
        kept.push(`alt="${escapeHtml(attrs.alt || '')}"`);
        if (attrs.title) kept.push(`title="${escapeHtml(attrs.title)}"`);
      } else if (name === 'td' || name === 'th') {
        for (const attr of ['colspan', 'rowspan']) {
          if (/^\d{1,3}$/.test(attrs[attr] || '')) kept.push(`${attr}="${attrs[attr]}"`);
        }
      }
      const attrText = kept.length ? ` ${kept.join(' ')}` : '';
      return VOID_TAGS.has(name) ? `<${name}${attrText}>` : `<${name}${attrText}>`;
    },
  );
}

function extractBody(html) {
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
  if (bodyMatch) return bodyMatch[1];
  return String(html || '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '');
}

function limitHtml(html, maxLength) {
  const text = String(html || '');
  if (text.length <= maxLength) return text;
  const cut = text.lastIndexOf('>', maxLength);
  return cut > 0 ? text.slice(0, cut + 1) : '';
}

function makeChapterHtml(text) {
  const blocks = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/);
  const paragraphs = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    paragraphs.push(`<p>${escapeHtml(trimmed).replace(/\n/g, '<br>')}</p>`);
  }
  return paragraphs.join('\n');
}

function splitTextChapters(text) {
  const normalized = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '');
  const lines = normalized.split('\n');
  const headingPattern =
    /^\s*(?:第\s*[0-9零〇一二三四五六七八九十百千万两]+\s*[章节回卷部篇集].*|Chapter\s+[0-9IVXLC]+.*|CHAPTER\s+[0-9IVXLC]+.*|(?:序章|前言|楔子|后记|尾声|番外)(?:\s*[:：·\-—].*)?)$/;
  const chapters = [];
  let current = { title: '', lines: [] };
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && trimmed.length <= 60 && headingPattern.test(trimmed)) {
      if (current.lines.some((item) => item.trim())) chapters.push(current);
      current = { title: trimmed, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.some((item) => item.trim()) || chapters.length === 0) chapters.push(current);
  const hasHeading = chapters.some((chapter) => chapter.title);
  if (chapters.length > MAX_CHAPTERS || (!hasHeading && normalized.length > 12000)) {
    const chunks = [];
    const maxChars = 12000;
    let buffer = '';
    for (const line of lines) {
      buffer += line + '\n';
      if (buffer.length >= maxChars) {
        chunks.push({ title: `第 ${chunks.length + 1} 节`, lines: buffer.split('\n') });
        buffer = '';
      }
    }
    if (buffer.trim() || chunks.length === 0) {
      chunks.push({ title: `第 ${chunks.length + 1} 节`, lines: buffer.split('\n') });
    }
    return chunks.slice(0, MAX_CHAPTERS);
  }
  return chapters.map((chapter, index) => ({
    title: chapter.title || (chapters.length === 1 ? '正文' : `第 ${index + 1} 章`),
    lines: chapter.lines,
  }));
}

function renderMarkdown(text) {
  try {
    const factory = require('../../../public/vendor/markdown-it/markdown-it.min.js');
    const MarkdownIt = typeof factory === 'function' ? factory : factory.default;
    if (typeof MarkdownIt === 'function') {
      const instance = MarkdownIt({ html: false, linkify: true, breaks: false });
      return instance.render(String(text || ''));
    }
  } catch {
    // 退回纯文本
  }
  return makeChapterHtml(text);
}

function parsePlainOrMarkdown(format, buffer) {
  const text = decodeTextBuffer(buffer);
  if (!text.trim()) throw new EbookError('文件内容为空');
  if (format === 'md') {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const sections = [];
    let current = { title: '', lines: [] };
    const headingPattern = /^#{1,2}\s+(.+?)\s*#*\s*$/;
    for (const line of lines) {
      const match = headingPattern.exec(line);
      if (match) {
        if (current.lines.some((item) => item.trim())) sections.push(current);
        current = { title: match[1].trim().slice(0, 80), lines: [] };
      } else {
        current.lines.push(line);
      }
    }
    if (current.lines.some((item) => item.trim()) || sections.length === 0) sections.push(current);
    const usable = sections.slice(0, MAX_CHAPTERS).map((section, index) => ({
      id: `c${index + 1}`,
      title: section.title || (sections.length === 1 ? '正文' : `第 ${index + 1} 节`),
      html: limitHtml(
        sanitizeHtml(renderMarkdown(section.lines.join('\n')), { allowRemoteImages: true }),
        MAX_CHAPTER_HTML,
      ),
    }));
    return { chapters: usable.filter((chapter) => chapter.html.trim()), assets: new Map() };
  }
  const split = splitTextChapters(text);
  const chapters = split
    .map((chapter, index) => ({
      id: `c${index + 1}`,
      title: chapter.title || `第 ${index + 1} 章`,
      html: limitHtml(makeChapterHtml(chapter.lines.join('\n')), MAX_CHAPTER_HTML),
    }))
    .filter((chapter) => chapter.html.trim());
  if (!chapters.length) throw new EbookError('未能从文件中解析出正文');
  return { chapters, assets: new Map() };
}

function buildTocMap(zipEntries, manifestItems, opfDir) {
  const toc = new Map();
  const candidates = [];
  for (const item of manifestItems.values()) {
    if (item.properties && /\bnav\b/.test(item.properties)) candidates.push(item);
    if (/\.ncx$/i.test(item.href) || item.mediaType === 'application/x-dtbncx+xml') candidates.push(item);
  }
  for (const item of candidates) {
    const entryPath = resolveZipPath(opfDir, item.href);
    const entry = zipEntries.get(entryPath);
    if (!entry) continue;
    let text = '';
    try {
      text = entry.getData().toString('utf8');
    } catch {
      continue;
    }
    if (/\.ncx$/i.test(entryPath) || item.mediaType === 'application/x-dtbncx+xml') {
      const pattern = /<navPoint\b[^>]*>[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b([^>]*)\/?>/gi;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const attrs = parseTagAttributes(match[2]);
        const target = resolveZipPath(opfDir, attrs.src || '');
        const label = stripTags(match[1]);
        if (target && label && !toc.has(target)) toc.set(target, label.slice(0, 80));
      }
    } else {
      const baseDir = path.posix.dirname(entryPath) === '.' ? '' : path.posix.dirname(entryPath);
      const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const attrs = parseTagAttributes(match[1]);
        const target = resolveZipPath(baseDir, attrs.href || '');
        const label = stripTags(match[2]);
        if (target && label && !toc.has(target)) toc.set(target, label.slice(0, 80));
      }
    }
  }
  return toc;
}

// adm-zip 只在导入 EPUB 时才需要：延迟加载后，未安装完整依赖（例如只装了 ws）的环境仍可启动服务，
// 其余功能（做题、评测、视频等）不受影响，导入 EPUB 时再给出明确的依赖缺失提示。
let admZipModule = null;

function loadAdmZip() {
  if (admZipModule) return admZipModule;
  try {
    admZipModule = require('adm-zip');
  } catch {
    const error = new EbookError('EPUB 解析组件未安装，请先运行 npm ci --omit=dev 安装完整依赖后重试', 500);
    error.expose = true;
    throw error;
  }
  return admZipModule;
}

function parseEpub(buffer, id) {
  let zip;
  try {
    const AdmZip = loadAdmZip();
    zip = new AdmZip(buffer);
  } catch (error) {
    if (error instanceof EbookError) throw error;
    throw new EbookError('EPUB 文件损坏或不是有效的压缩包');
  }
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new EbookError('EPUB 中包含过多文件，无法导入', 413);
  }
  const zipEntries = new Map();
  let totalUncompressed = 0;
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const declaredSize = Number(entry.header?.size) || 0;
    if (declaredSize > MAX_ZIP_ENTRY_BYTES) {
      throw new EbookError('EPUB 中包含过大的文件，无法导入', 413);
    }
    totalUncompressed += declaredSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_BYTES) {
      throw new EbookError('EPUB 解压后体积过大，无法导入', 413);
    }
    zipEntries.set(normalizeZipPath(entry.entryName), entry);
  }

  let opfPath = '';
  const containerEntry = zipEntries.get('META-INF/container.xml');
  if (containerEntry) {
    const containerXml = containerEntry.getData().toString('utf8');
    const match =
      /<rootfile\b[^>]*full-path\s*=\s*"([^"]+)"/i.exec(containerXml) ||
      /<rootfile\b[^>]*full-path\s*=\s*'([^']+)'/i.exec(containerXml);
    if (match) opfPath = normalizeZipPath(match[1]);
  }
  if (!opfPath || !zipEntries.has(opfPath)) {
    const fallback = [...zipEntries.keys()].find((name) => name.toLowerCase().endsWith('.opf'));
    if (!fallback) throw new EbookError('EPUB 中缺少 OPF 文件');
    opfPath = fallback;
  }
  const opfDir = path.posix.dirname(opfPath) === '.' ? '' : path.posix.dirname(opfPath);
  const opfText = zipEntries.get(opfPath).getData().toString('utf8');

  const titleMatch = /<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opfText);
  const creatorMatch = /<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opfText);
  const bookTitle = stripTags(titleMatch?.[1] || '');
  const bookAuthor = stripTags(creatorMatch?.[1] || '');

  const manifestItems = new Map();
  const itemPattern = /<item\b([^>]*)\/?>/gi;
  let itemMatch;
  while ((itemMatch = itemPattern.exec(opfText)) !== null) {
    const attrs = parseTagAttributes(itemMatch[1]);
    if (!attrs.id || !attrs.href) continue;
    manifestItems.set(attrs.id, {
      id: attrs.id,
      href: attrs.href,
      mediaType: (attrs['media-type'] || '').toLowerCase(),
      properties: attrs.properties || '',
    });
  }
  const spineItems = [];
  const itemrefPattern = /<itemref\b([^>]*)\/?>/gi;
  let itemrefMatch;
  while ((itemrefMatch = itemrefPattern.exec(opfText)) !== null) {
    const attrs = parseTagAttributes(itemrefMatch[1]);
    if (attrs.idref) spineItems.push(attrs.idref);
  }
  if (!spineItems.length) throw new EbookError('EPUB 中缺少阅读顺序（spine）');

  const tocMap = buildTocMap(zipEntries, manifestItems, opfDir);
  const assets = new Map();
  let assetTotalBytes = 0;

  const storeAsset = (entryPath) => {
    const extension = path.posix.extname(entryPath).toLowerCase();
    const normalizedExt = IMAGE_EXTENSIONS.get(extension);
    if (!normalizedExt) return '';
    const entry = zipEntries.get(entryPath);
    if (!entry) return '';
    let data;
    try {
      data = entry.getData();
    } catch {
      return '';
    }
    if (!data.length || data.length > MAX_ASSET_BYTES) return '';
    if (assets.size >= MAX_ASSET_COUNT || assetTotalBytes + data.length > MAX_ASSET_TOTAL_BYTES) return '';
    const digest = crypto.createHash('sha1').update(data).digest('hex').slice(0, 32);
    const fileName = `${digest}.${normalizedExt}`;
    if (!assets.has(fileName)) {
      assets.set(fileName, data);
      assetTotalBytes += data.length;
    }
    return `/api/ebooks/${id}/assets/${fileName}`;
  };

  const chapters = [];
  for (const idref of spineItems) {
    if (chapters.length >= MAX_CHAPTERS) break;
    const item = manifestItems.get(idref);
    if (!item) continue;
    if (item.mediaType && !/x?html|xml/.test(item.mediaType)) continue;
    const entryPath = resolveZipPath(opfDir, item.href);
    const entry = zipEntries.get(entryPath);
    if (!entry) continue;
    let raw;
    try {
      raw = entry.getData().toString('utf8');
    } catch {
      continue;
    }
    if (raw.length > MAX_ZIP_ENTRY_BYTES) continue;
    let body = extractBody(raw);
    // 部分 EPUB 使用 SVG image 标签承载插图
    body = body.replace(/<image\b([^>]*)\/?>/gi, (whole, attrsRaw) => {
      const attrs = parseTagAttributes(attrsRaw);
      const src = attrs['xlink:href'] || attrs.href || '';
      return src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(attrs.alt || '')}">` : '';
    });
    const chapterDir = path.posix.dirname(entryPath) === '.' ? '' : path.posix.dirname(entryPath);
    const html = limitHtml(
      sanitizeHtml(body, {
        resolveImage: (src) => {
          if (/^https?:\/\//i.test(src) || src.startsWith('/api/ebooks/')) return '';
          const assetPath = resolveZipPath(chapterDir, src);
          return assetPath ? storeAsset(assetPath) : '';
        },
      }),
      MAX_CHAPTER_HTML,
    );
    const headingMatch = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
    const title = stripTags(headingMatch?.[1] || '') || tocMap.get(entryPath) || `第 ${chapters.length + 1} 章`;
    if (!html.replace(/<[^>]*>/g, '').trim() && !/<img\b/i.test(html)) continue;
    chapters.push({ id: `c${chapters.length + 1}`, title: title.slice(0, 80), html });
  }
  if (!chapters.length) throw new EbookError('未能从 EPUB 中解析出正文');
  return { title: bookTitle, author: bookAuthor, chapters, assets };
}

let pdfModulePromise = null;

function loadPdfModule() {
  if (!pdfModulePromise) {
    pdfModulePromise = import('pdfjs-dist/legacy/build/pdf.mjs').catch((error) => {
      pdfModulePromise = null;
      throw new EbookError('PDF 解析组件加载失败', 500);
    });
  }
  return pdfModulePromise;
}

function pdfResourcePath(name) {
  const packageFile = require.resolve('pdfjs-dist/package.json');
  return `${path.join(path.dirname(packageFile), name).replace(/\\/g, '/')}/`;
}

function extractPdfPageHtml(items) {
  const lines = [];
  let line = null;
  const flush = () => {
    if (line && line.text.trim()) lines.push(line);
    line = null;
  };
  for (const item of items || []) {
    if (!item || typeof item.str !== 'string') continue;
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    const height = Math.abs(Number(item.height) || Number(transform[3]) || 10) || 10;
    const width = Number(item.width) || 0;
    if (item.str) {
      if (!line) {
        line = { x, y, height, right: x + width, text: item.str };
      } else if (Math.abs(line.y - y) > Math.max(2, Math.min(line.height, height) * 0.45)) {
        flush();
        line = { x, y, height, right: x + width, text: item.str };
      } else {
        const gap = x - line.right;
        const needsSpace = gap > Math.max(1, height * 0.25) && !/\s$/.test(line.text) && !/^\s/.test(item.str);
        line.text += (needsSpace ? ' ' : '') + item.str;
        line.right = Math.max(line.right, x + width);
        line.height = Math.max(line.height, height);
      }
    }
    if (item.hasEOL) flush();
  }
  flush();
  if (!lines.length) return '';

  const cleaned = [];
  for (const entry of lines) {
    // 部分 PDF 的 ToUnicode 映射会把汉字写成康熙部首/兼容字形（如 ⼀ 而非 一），统一还原
    const text = entry.text
      .replace(/[\u2E80-\u2EFF\u2F00-\u2FDF\uFB00-\uFB06]/g, (char) => {
        const normalized = char.normalize('NFKC');
        return normalized && normalized !== char ? normalized : char;
      })
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) cleaned.push({ ...entry, text });
  }
  if (!cleaned.length) return '';

  const heights = cleaned.map((entry) => entry.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 10;
  const maxWidth = Math.max(...cleaned.map((entry) => entry.right - entry.x), 1);
  const paragraphs = [];
  let currentLines = [];
  let previous = null;
  const flushParagraph = () => {
    if (!currentLines.length) return;
    paragraphs.push(currentLines.join(''));
    currentLines = [];
  };
  for (const entry of cleaned) {
    if (previous) {
      const verticalGap = previous.y - entry.y;
      const previousWidth = previous.right - previous.x;
      const previousShort = previousWidth < maxWidth * 0.72;
      const endsSentence = /[。！？.!?…：:;；"”』」）)]$/.test(previous.text);
      const indented = entry.x > previous.x + medianHeight * 1.2;
      if (
        verticalGap > medianHeight * 1.9 ||
        (previousShort && endsSentence && (indented || verticalGap > medianHeight * 1.2))
      ) {
        flushParagraph();
      }
    }
    const last = currentLines.length ? currentLines[currentLines.length - 1] : '';
    const needsSpace = last && /[A-Za-z0-9]$/.test(last) && /^[A-Za-z0-9]/.test(entry.text);
    currentLines.push((needsSpace ? ' ' : '') + entry.text);
    previous = entry;
  }
  flushParagraph();
  return paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n');
}

function extractPdfPagePlainText(items) {
  const html = extractPdfPageHtml(items);
  if (!html) return '';
  return html
    .split(/\n+/)
    .map((line) => stripTags(line))
    .filter(Boolean)
    .join('\n');
}

async function resolvePdfDestination(doc, dest) {
  try {
    let explicit = dest;
    if (typeof dest === 'string') explicit = await doc.getDestination(dest);
    if (!Array.isArray(explicit) || !explicit.length) return -1;
    const target = explicit[0];
    if (Number.isInteger(target)) return target;
    if (target && typeof target === 'object') return await doc.getPageIndex(target);
  } catch {
    // 目录目标无法解析时跳过
  }
  return -1;
}

async function collectPdfOutline(doc, outline, depth = 0, results = []) {
  if (!Array.isArray(outline) || depth > 2) return results;
  for (const item of outline) {
    if (results.length >= MAX_CHAPTERS) break;
    const pageIndex = await resolvePdfDestination(doc, item?.dest);
    const title = String(item?.title || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
    if (pageIndex >= 0 && pageIndex < doc.numPages && title) {
      results.push({ pageIndex, title });
    }
    if (Array.isArray(item?.items) && item.items.length) {
      await collectPdfOutline(doc, item.items, depth + 1, results);
    }
  }
  return results;
}

function loadCanvasModule() {
  try {
    const canvasModule = require('@napi-rs/canvas');
    return typeof canvasModule?.createCanvas === 'function' ? canvasModule : null;
  } catch {
    return null;
  }
}

function pdfPageHtml(entry, page) {
  if (typeof entry === 'string') entry = { url: entry };
  if (entry && entry.url) {
    const sizeAttrs = entry.width && entry.height ? ` width="${entry.width}" height="${entry.height}"` : '';
    return `<div class="pdf-page" data-page="${page}"><img src="${escapeHtml(entry.url)}"${sizeAttrs} alt="第 ${page} 页" loading="lazy" decoding="async"></div>`;
  }
  if (entry && entry.html) {
    return `<div class="pdf-page pdf-page-text" data-page="${page}"><div class="pdf-page-note">第 ${page} 页 · 本页以文字方式显示</div>${entry.html}</div>`;
  }
  return `<div class="pdf-page pdf-page-error" data-page="${page}"><div class="pdf-page-note">第 ${page} 页渲染失败，可尝试删除后重新导入</div></div>`;
}

function buildPdfImageChapters(entries) {
  const chapters = [];
  const total = entries.length;
  if (!total) return chapters;
  const perChapter = total <= PDF_RENDER_CHAPTERS ? 1 : Math.ceil(total / PDF_RENDER_CHAPTERS);
  for (let start = 1; start <= total; start += perChapter) {
    if (chapters.length >= MAX_CHAPTERS) break;
    const end = Math.min(total, start + perChapter - 1);
    const pages = [];
    for (let page = start; page <= end; page += 1) {
      pages.push(pdfPageHtml(entries[page - 1], page));
    }
    const title = start === end ? `第 ${start} 页` : `第 ${start}–${end} 页`;
    chapters.push({ id: `c${chapters.length + 1}`, title, html: pages.join('\n') });
  }
  return chapters;
}

async function renderPdfPageToBuffer(page, canvasModule) {
  const baseViewport = page.getViewport({ scale: 1 });
  const maxDimension = Math.max(baseViewport.width, baseViewport.height, 1);
  const preferred = Math.min(PDF_RENDER_SCALE, PDF_RENDER_MAX_DIMENSION / maxDimension);
  const scales = [preferred];
  if (preferred > PDF_RENDER_FALLBACK_SCALE) scales.push(PDF_RENDER_FALLBACK_SCALE);
  for (const scale of scales) {
    try {
      const viewport = page.getViewport({ scale });
      const width = Math.max(1, Math.ceil(viewport.width));
      const height = Math.max(1, Math.ceil(viewport.height));
      const canvas = canvasModule.createCanvas(width, height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      await page.render({ canvasContext: context, viewport }).promise;

      let extension = 'webp';
      let data;
      try {
        data = canvas.toBuffer('image/webp', 86);
      } catch {
        extension = 'jpg';
        data = canvas.toBuffer('image/jpeg', 88);
      }
      if (data.length > MAX_PDF_PAGE_IMAGE_BYTES) {
        data = canvas.toBuffer('image/webp', 70);
        extension = 'webp';
      }
      if (data.length > MAX_PDF_PAGE_IMAGE_BYTES) {
        data = canvas.toBuffer('image/jpeg', 78);
        extension = 'jpg';
      }
      if (data.length && data.length <= MAX_PDF_PAGE_IMAGE_BYTES) return { data, extension, width, height };
    } catch {
      // 当前倍率失败时尝试较低倍率
    }
  }
  return null;
}

async function renderPdfPages(doc, id) {
  const canvasModule = loadCanvasModule();
  if (!canvasModule) return null;
  const assets = new Map();
  const entries = [];
  const textPages = [];
  let totalBytes = 0;
  let imagePages = 0;
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    let page = null;
    let entry = null;
    try {
      page = await doc.getPage(pageNumber);
      const rendered = await renderPdfPageToBuffer(page, canvasModule);
      if (rendered) {
        if (totalBytes + rendered.data.length > MAX_PDF_RENDER_TOTAL_BYTES) return null;
        totalBytes += rendered.data.length;
        const digest = crypto.createHash('sha1').update(rendered.data).digest('hex').slice(0, 32);
        const fileName = `${digest}.${rendered.extension}`;
        if (!assets.has(fileName)) assets.set(fileName, rendered.data);
        entry = { url: `/api/ebooks/${id}/assets/${fileName}`, width: rendered.width, height: rendered.height };
        imagePages += 1;
      }
    } catch {
      entry = null;
    }
    if (!entry) {
      // 单页渲染失败时退回文字提取，避免整本书丢失这一页
      let html = '';
      try {
        if (!page) page = await doc.getPage(pageNumber);
        const content = await page.getTextContent();
        html = extractPdfPageHtml(content?.items || []);
      } catch {
        html = '';
      }
      entry = html.trim() ? { html } : { error: true };
    }
    // 同时保留每页的文字层，供电子书 AI 问答使用（图片模式下页面本身不可读文字）
    try {
      if (!page) page = await doc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      textPages.push(extractPdfPagePlainText(textContent?.items || []));
    } catch {
      textPages.push('');
    }
    try {
      page?.cleanup?.();
    } catch {
      /* ignore */
    }
    entries.push(entry);
  }
  if (!imagePages) return null;
  const chapters = buildPdfImageChapters(entries);
  if (!chapters.length) return null;
  return { chapters, assets, renderMode: 'image', pageCount: doc.numPages, textPages };
}

async function parsePdf(buffer, id) {
  let pdfjs;
  try {
    pdfjs = await loadPdfModule();
  } catch (error) {
    if (error instanceof EbookError) throw error;
    throw new EbookError('PDF 解析组件加载失败', 500);
  }
  let doc;
  let loadingTask = null;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: pdfResourcePath('cmaps'),
      cMapPacked: true,
      standardFontDataUrl: pdfResourcePath('standard_fonts'),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
  } catch (error) {
    if (error?.name === 'PasswordException') throw new EbookError('该 PDF 已加密，无法导入', 400);
    throw new EbookError('PDF 文件损坏或无法解析', 400);
  }

  try {
    if (doc.numPages > MAX_PDF_PAGES) {
      throw new EbookError(`PDF 页数过多（超过 ${MAX_PDF_PAGES} 页），无法导入`, 413);
    }
    let bookTitle = '';
    let bookAuthor = '';
    try {
      const metadata = await doc.getMetadata();
      bookTitle = String(metadata?.info?.Title || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
      bookAuthor = String(metadata?.info?.Author || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
    } catch {
      // 忽略元数据读取失败
    }

    if (doc.numPages <= MAX_PDF_RENDER_PAGES) {
      let rendered = null;
      try {
        rendered = await renderPdfPages(doc, id);
      } catch {
        rendered = null;
      }
      if (rendered) {
        return {
          title: bookTitle,
          author: bookAuthor,
          chapters: rendered.chapters,
          assets: rendered.assets,
          renderMode: 'image',
          pageCount: rendered.pageCount || doc.numPages,
          textPages: rendered.textPages || [],
        };
      }
    }

    const pageHtmls = [];
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
      let html = '';
      try {
        const page = await doc.getPage(pageNumber);
        const content = await page.getTextContent();
        html = extractPdfPageHtml(content?.items || []);
        page.cleanup?.();
      } catch {
        html = '';
      }
      pageHtmls.push(html);
    }
    if (!pageHtmls.some((html) => html.trim())) {
      throw new EbookError('未能从 PDF 中提取出文字，可能是扫描版或纯图片 PDF', 400);
    }

    const chapters = [];
    const pushPages = (startPage, endPage, chapterTitle) => {
      let htmlBuffer = '';
      let part = 1;
      const flushPart = () => {
        if (!htmlBuffer.trim()) return;
        const suffix = part === 1 ? '' : `（续${part - 1 === 1 ? '' : ` ${part - 1}`}）`;
        chapters.push({
          id: `c${chapters.length + 1}`,
          title: `${chapterTitle}${suffix}`.slice(0, 80),
          html: limitHtml(htmlBuffer, MAX_CHAPTER_HTML),
        });
        htmlBuffer = '';
        part += 1;
      };
      for (let page = startPage; page <= endPage; page += 1) {
        const html = pageHtmls[page - 1];
        if (!html) continue;
        if (htmlBuffer.trim() && htmlBuffer.length + html.length > MAX_PDF_CHAPTER_HTML) flushPart();
        htmlBuffer += html;
      }
      flushPart();
    };

    let outline = [];
    try {
      outline = await collectPdfOutline(doc, await doc.getOutline());
    } catch {
      outline = [];
    }
    if (outline.length) {
      outline.sort((a, b) => a.pageIndex - b.pageIndex);
      const starts = [];
      for (const item of outline) {
        if (!starts.length || starts[starts.length - 1].pageIndex !== item.pageIndex) starts.push(item);
      }
      const segments = [];
      if (starts[0].pageIndex > 0 && pageHtmls.slice(0, starts[0].pageIndex).some((html) => html.trim())) {
        segments.push({ startPage: 1, endPage: starts[0].pageIndex, title: '开篇' });
      }
      for (let index = 0; index < starts.length; index += 1) {
        const startPage = starts[index].pageIndex + 1;
        const endPage = index + 1 < starts.length ? starts[index + 1].pageIndex : doc.numPages;
        if (endPage >= startPage) segments.push({ startPage, endPage, title: starts[index].title });
      }
      for (const segment of segments) {
        if (chapters.length >= MAX_CHAPTERS) break;
        if (!pageHtmls.slice(segment.startPage - 1, segment.endPage).some((html) => html.trim())) continue;
        pushPages(segment.startPage, segment.endPage, segment.title);
      }
    }
    if (!chapters.length) {
      const groupSize = doc.numPages <= PDF_CHAPTER_TARGET ? 1 : Math.ceil(doc.numPages / PDF_CHAPTER_TARGET);
      for (let start = 1; start <= doc.numPages; start += groupSize) {
        if (chapters.length >= MAX_CHAPTERS) break;
        const end = Math.min(doc.numPages, start + groupSize - 1);
        if (!pageHtmls.slice(start - 1, end).some((html) => html.trim())) continue;
        const title = start === end ? `第 ${start} 页` : `第 ${start}–${end} 页`;
        pushPages(start, end, title);
      }
    }
    const usable = chapters.slice(0, MAX_CHAPTERS);
    if (!usable.length) throw new EbookError('未能从 PDF 中解析出正文');
    return {
      title: bookTitle,
      author: bookAuthor,
      chapters: usable,
      assets: new Map(),
      renderMode: 'text',
      pageCount: doc.numPages,
      textPages: pageHtmls.map((html) =>
        String(html || '')
          .split(/\n+/)
          .map((line) => stripTags(line))
          .filter(Boolean)
          .join('\n'),
      ),
    };
  } finally {
    try {
      await loadingTask?.destroy?.();
    } catch {
      /* ignore */
    }
    try {
      await doc?.destroy?.();
    } catch {
      /* ignore */
    }
  }
}

function parseHtmlBook(buffer) {
  const text = decodeTextBuffer(buffer);
  if (!text.trim()) throw new EbookError('文件内容为空');
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(text);
  const bookTitle = stripTags(titleMatch?.[1] || '').slice(0, 160);
  const body = extractBody(text);
  const headingPattern = /<h[12]\b[^>]*>[\s\S]*?<\/h[12]\s*>/gi;
  const marks = [];
  let match;
  while ((match = headingPattern.exec(body)) !== null) {
    marks.push({ index: match.index, title: stripTags(match[0]).slice(0, 80) });
  }
  const sections = [];
  if (marks.length) {
    if (marks[0].index > 0) sections.push({ title: '', html: body.slice(0, marks[0].index) });
    for (let index = 0; index < marks.length; index += 1) {
      const start = marks[index].index;
      const end = index + 1 < marks.length ? marks[index + 1].index : body.length;
      sections.push({ title: marks[index].title, html: body.slice(start, end) });
    }
  } else {
    sections.push({ title: '', html: body });
  }
  const chapters = [];
  for (const section of sections) {
    if (chapters.length >= MAX_CHAPTERS) break;
    const html = limitHtml(sanitizeHtml(section.html, { allowRemoteImages: true }), MAX_CHAPTER_HTML);
    if (!html.replace(/<[^>]*>/g, '').trim() && !/<img\b/i.test(html)) continue;
    chapters.push({
      id: `c${chapters.length + 1}`,
      title: section.title || (sections.length === 1 ? '正文' : `第 ${chapters.length + 1} 节`),
      html,
    });
  }
  if (!chapters.length) throw new EbookError('未能从 HTML 中解析出正文');
  return { title: bookTitle, author: '', chapters, assets: new Map() };
}

function createEbookLibrary({ dataDir, logger = console } = {}) {
  if (!dataDir) throw new Error('createEbookLibrary requires dataDir');
  const rootDir = path.join(path.resolve(dataDir), 'ebooks');
  const indexFile = path.join(rootDir, 'index.json');

  function ensureRoot() {
    fs.mkdirSync(rootDir, { recursive: true });
  }

  function atomicWrite(filePath, content) {
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content);
    fs.renameSync(tempPath, filePath);
  }

  function readIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      if (Array.isArray(parsed)) {
        return parsed.filter((item) => item && ID_PATTERN.test(item.id));
      }
    } catch {
      // 索引缺失时从单书文件重建
    }
    const rebuilt = [];
    try {
      for (const name of fs.readdirSync(rootDir)) {
        if (!name.endsWith('.json') || name === 'index.json') continue;
        try {
          const book = JSON.parse(fs.readFileSync(path.join(rootDir, name), 'utf8'));
          if (book?.meta && ID_PATTERN.test(book.meta.id)) rebuilt.push(book.meta);
        } catch {
          // 跳过损坏文件
        }
      }
    } catch {
      return [];
    }
    rebuilt.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return rebuilt;
  }

  function saveIndex(list) {
    ensureRoot();
    atomicWrite(indexFile, JSON.stringify(list, null, 2));
  }

  function list() {
    ensureRoot();
    return readIndex();
  }

  function get(id) {
    if (!ID_PATTERN.test(String(id || ''))) throw new EbookError('电子书不存在', 404);
    const filePath = path.join(rootDir, `${id}.json`);
    if (!fs.existsSync(filePath)) throw new EbookError('电子书不存在', 404);
    try {
      const book = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (!book || !Array.isArray(book.chapters)) throw new Error('invalid');
      return book;
    } catch {
      throw new EbookError('电子书文件已损坏', 500);
    }
  }

  async function importFile({ fileName, buffer }) {
    const baseName = path.basename(String(fileName || '未命名').replace(/[\\/]+/g, '/'));
    const extension = path.extname(baseName).toLowerCase();
    const format = SUPPORTED_FORMATS.get(extension);
    if (!format) throw new EbookError('仅支持导入 EPUB、PDF、TXT、Markdown、HTML 电子书', 415);
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new EbookError('文件内容为空');
    if (buffer.length > MAX_UPLOAD_BYTES) throw new EbookError('文件超过 80MB 上限', 413);

    ensureRoot();
    const id = crypto.randomBytes(8).toString('hex');
    const fallbackTitle = baseName.slice(0, Math.max(1, baseName.length - extension.length)) || '未命名电子书';
    let parsed;
    try {
      if (format === 'epub') {
        parsed = parseEpub(buffer, id);
        if (!parsed.title) parsed.title = fallbackTitle;
      } else if (format === 'pdf') {
        parsed = await parsePdf(buffer, id);
        if (!parsed.title) parsed.title = fallbackTitle;
      } else if (format === 'html') {
        parsed = parseHtmlBook(buffer);
        if (!parsed.title) parsed.title = fallbackTitle;
      } else {
        const parsedText = parsePlainOrMarkdown(format, buffer);
        parsed = { title: fallbackTitle, author: '', ...parsedText };
      }
    } catch (error) {
      if (error instanceof EbookError) throw error;
      logger.warn?.('[ebooks] 解析失败', error?.message || error);
      throw new EbookError('无法解析该电子书文件，请确认文件未损坏', 400);
    }
    if (!parsed.chapters.length) throw new EbookError('未能从文件中解析出正文');

    const now = new Date().toISOString();
    const meta = {
      id,
      title:
        String(parsed.title || fallbackTitle)
          .trim()
          .slice(0, 160) || fallbackTitle,
      author: String(parsed.author || '')
        .trim()
        .slice(0, 120),
      format,
      fileName: baseName.slice(0, 200),
      size: buffer.length,
      chapterCount: parsed.chapters.length,
      createdAt: now,
    };
    if (format === 'pdf') {
      meta.renderMode = parsed.renderMode === 'image' ? 'image' : 'text';
      meta.pageCount = Number.isFinite(parsed.pageCount) ? parsed.pageCount : 0;
    }
    const bookDir = path.join(rootDir, id);
    try {
      if (parsed.assets && parsed.assets.size) {
        fs.mkdirSync(bookDir, { recursive: true });
        for (const [name, data] of parsed.assets) {
          if (!ASSET_FILE_PATTERN.test(name)) continue;
          fs.writeFileSync(path.join(bookDir, name), data);
        }
      }
      const bookData = { meta, chapters: parsed.chapters };
      if (Array.isArray(parsed.textPages) && parsed.textPages.length) {
        bookData.textPages = parsed.textPages.map((text) => String(text || '').slice(0, 20000));
      }
      atomicWrite(path.join(rootDir, `${id}.json`), JSON.stringify(bookData));
      const index = readIndex().filter((item) => item.id !== id);
      index.unshift(meta);
      saveIndex(index);
    } catch (error) {
      try {
        fs.rmSync(bookDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
      try {
        fs.rmSync(path.join(rootDir, `${id}.json`), { force: true });
      } catch {
        /* ignore */
      }
      logger.error?.('[ebooks] 保存失败', error?.message || error);
      throw new EbookError('保存电子书失败，请检查磁盘空间', 500);
    }
    return meta;
  }

  function remove(id) {
    if (!ID_PATTERN.test(String(id || ''))) throw new EbookError('电子书不存在', 404);
    const filePath = path.join(rootDir, `${id}.json`);
    if (!fs.existsSync(filePath)) throw new EbookError('电子书不存在', 404);
    fs.rmSync(filePath, { force: true });
    fs.rmSync(path.join(rootDir, id), { recursive: true, force: true });
    saveIndex(readIndex().filter((item) => item.id !== id));
    return { ok: true };
  }

  function assetFilePath(id, fileName) {
    if (!ID_PATTERN.test(String(id || '')) || !ASSET_FILE_PATTERN.test(String(fileName || ''))) return null;
    const directory = path.resolve(rootDir, id);
    const filePath = path.resolve(directory, fileName);
    const relative = path.relative(directory, filePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
    return filePath;
  }

  return {
    directory: rootDir,
    list,
    get,
    importFile,
    remove,
    assetFilePath,
    limits: { maxUploadBytes: MAX_UPLOAD_BYTES },
  };
}

module.exports = {
  ASSET_FILE_PATTERN,
  buildPdfImageChapters,
  EbookError,
  ID_PATTERN,
  MAX_UPLOAD_BYTES,
  createEbookLibrary,
  decodeTextBuffer,
  extractPdfPagePlainText,
  parsePlainOrMarkdown,
  sanitizeHtml,
  splitTextChapters,
};
