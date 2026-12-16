'use strict';

(() => {
  const STORAGE_KEY = 'att-library-v1';
  const UNFILED_KEY = '__unfiled__';
  const BUILTIN_FOLDERS = [
    { id: 'builtin-notes', name: '文件笔记', builtin: 'ebook' },
    { id: 'builtin-videos', name: '视频', builtin: 'video' },
    { id: 'builtin-problems', name: '题目', builtin: 'problem' },
  ];
  const BUILTIN_KINDS = new Set(['ebook', 'video', 'problem']);
  const BUILTIN_ORDER = new Map(BUILTIN_FOLDERS.map((item, index) => [item.id, index]));
  const BUILTIN_BY_ID = new Map(BUILTIN_FOLDERS.map(item => [item.id, item]));

  const library = {
    folders: [],
    problemFolders: {},
    ebookFolders: {},
    videoFolders: {},
    collapsed: {},
  };

  let ebooks = [];
  let videos = [];
  let selectedFolderId = null;
  let folderDialog = null;
  let pendingMoveAfterCreate = null;
  let importing = false;
  let initialized = false;
  let dragPayload = null;

  function $(id) {
    return document.getElementById(id);
  }

  function bridge() {
    return window.ATT || null;
  }

  function esc(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(message, type) {
    bridge()?.showToast?.(message, type);
  }

  function notifyCrawlFoldersChanged() {
    bridge()?.refreshCrawlFolderSelect?.();
  }

  function notifyProblemFolderChanged() {
    bridge()?.refreshProblemFolderBadge?.();
  }

  function loadLibrary() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (parsed && typeof parsed === 'object') {
        const folders = Array.isArray(parsed.folders) ? parsed.folders : [];
        const seen = new Set();
        library.folders = [];
        for (const folder of folders) {
          if (!folder || typeof folder.id !== 'string' || !folder.id || seen.has(folder.id)) continue;
          if (typeof folder.name !== 'string' || !folder.name.trim()) continue;
          seen.add(folder.id);
          const canonical = BUILTIN_BY_ID.get(folder.id);
          const builtin = canonical ? canonical.builtin : (BUILTIN_KINDS.has(folder.builtin) ? folder.builtin : null);
          library.folders.push({
            id: folder.id,
            name: folder.name.trim().slice(0, 40),
            parentId: builtin ? null : (typeof folder.parentId === 'string' && folder.parentId ? folder.parentId : null),
            ...(builtin ? { builtin } : {}),
          });
        }
        // 清理无效父级，避免循环引用
        for (const folder of library.folders) {
          if (folder.parentId && !seen.has(folder.parentId)) folder.parentId = null;
        }
        for (const folder of library.folders) {
          const visited = new Set([folder.id]);
          let current = folder.parentId;
          while (current) {
            if (visited.has(current)) {
              folder.parentId = null;
              break;
            }
            visited.add(current);
            current = library.folders.find(item => item.id === current)?.parentId || null;
          }
        }
        const folderIds = new Set(library.folders.map(folder => folder.id));
        library.problemFolders = {};
        for (const [key, value] of Object.entries(parsed.problemFolders || {})) {
          if (folderIds.has(value)) library.problemFolders[key] = value;
        }
        library.ebookFolders = {};
        for (const [key, value] of Object.entries(parsed.ebookFolders || {})) {
          if (folderIds.has(value)) library.ebookFolders[key] = value;
        }
        library.videoFolders = {};
        for (const [key, value] of Object.entries(parsed.videoFolders || {})) {
          if (folderIds.has(value)) library.videoFolders[key] = value;
        }
        library.collapsed = {};
        for (const [key, value] of Object.entries(parsed.collapsed || {})) {
          if (value) library.collapsed[key] = true;
        }
      }
    } catch {
      library.folders = [];
      library.problemFolders = {};
      library.ebookFolders = {};
      library.videoFolders = {};
      library.collapsed = {};
    }
    // 确保三类默认文件夹始终存在：文件笔记 / 视频 / 题目
    let builtinsChanged = false;
    for (const builtin of BUILTIN_FOLDERS) {
      const existing = library.folders.find(folder => folder.id === builtin.id);
      if (!existing) {
        library.folders.push({ id: builtin.id, name: builtin.name, parentId: null, builtin: builtin.builtin });
        builtinsChanged = true;
      } else {
        if (existing.builtin !== builtin.builtin) { existing.builtin = builtin.builtin; builtinsChanged = true; }
        if (existing.parentId !== null) { existing.parentId = null; builtinsChanged = true; }
      }
    }
    // 清理父级指向不存在文件夹的子文件夹
    for (const folder of library.folders) {
      if (folder.builtin) continue;
      if (folder.parentId && !library.folders.some(item => item.id === folder.parentId)) folder.parentId = null;
    }
    if (builtinsChanged) saveLibrary();
  }

  function saveLibrary() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
    } catch {
      toast('保存文件夹结构失败：本地存储不可用', 'error');
    }
  }

  function newFolderId() {
    return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  }

  function folderById(id) {
    return library.folders.find(folder => folder.id === id) || null;
  }

  function defaultFolderFor(kind) {
    return library.folders.find(folder => folder.builtin === kind) || null;
  }

  function isFolderCompatible(kind, folderId) {
    const folder = folderById(folderId);
    return Boolean(folder && (!folder.builtin || folder.builtin === kind));
  }

  function sortFolders(a, b) {
    const aOrder = BUILTIN_ORDER.has(a.id) ? BUILTIN_ORDER.get(a.id) : Infinity;
    const bOrder = BUILTIN_ORDER.has(b.id) ? BUILTIN_ORDER.get(b.id) : Infinity;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.name.localeCompare(b.name, 'zh-CN');
  }

  function childFolders(parentId) {
    return library.folders
      .filter(folder => (folder.parentId || null) === (parentId || null))
      .sort(sortFolders);
  }

  function folderPath(id) {
    const names = [];
    const visited = new Set();
    let current = folderById(id);
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? folderById(current.parentId) : null;
    }
    return names.join(' / ');
  }

  function explicitFolderFor(kind, id) {
    const map = folderMapForKind(kind);
    const folderId = map[String(id)];
    return folderId && folderById(folderId) ? folderId : null;
  }

  // 未手动归类的条目按类型自动进入默认分类文件夹
  function folderForKindItem(kind, id) {
    return explicitFolderFor(kind, id) || defaultFolderFor(kind)?.id || null;
  }

  function folderForProblem(problemId) {
    return folderForKindItem('problem', problemId);
  }

  function folderForEbook(ebookId) {
    return folderForKindItem('ebook', ebookId);
  }

  function folderForVideo(videoId) {
    return folderForKindItem('video', videoId);
  }

  function folderPathForKind(kind, id) {
    const folderId = folderForKindItem(kind, id);
    return folderId ? folderPath(folderId) : '未分类';
  }

  function allProblems() {
    return bridge()?.getProblems?.() || [];
  }

  function folderItems(folderId, includeChildren = false) {
    const problems = [];
    const books = [];
    const videoItems = [];
    const source = allProblems();
    const visit = (id) => {
      for (const problem of source) {
        if (folderForProblem(problem.id) === id) problems.push(problem);
      }
      for (const book of ebooks) {
        if (folderForEbook(book.id) === id) books.push(book);
      }
      for (const video of videos) {
        if (folderForVideo(video.id) === id) videoItems.push(video);
      }
      if (includeChildren) {
        for (const child of childFolders(id)) visit(child.id);
      }
    };
    visit(folderId);
    return { problems, books, videos: videoItems };
  }

  function solvedCount(problems) {
    const progress = bridge()?.getProgress?.() || {};
    return problems.filter(problem => progress[problem.id]?.solved).length;
  }

  function unfiledItems() {
    const { problems, books, videos: videoItems } = folderItems(null);
    return { problems: problems.sort((a, b) => a.id - b.id), books, videos: videoItems };
  }

  function formatVideoDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    return `${minutes}:${String(secs).padStart(2, '0')}`;
  }

  function formatFileSize(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    if (value >= 1024) return `${Math.round(value / 1024)} KB`;
    return `${value} B`;
  }

  function currentKeyword() {
    return String($('searchInput')?.value || '').trim().toLowerCase();
  }

  function problemStatus(problem) {
    const progress = bridge()?.getProgress?.()?.[problem.id];
    if (progress?.solved) return 'solved';
    if (progress?.attempted) return 'attempted';
    return '';
  }

  function problemRowHtml(problem, options = {}) {
    const active = bridge()?.getCurrentProblem?.()?.id === problem.id && !isReaderActive();
    const src = problem.source === 'luogu' ? 'lg' : (problem.source === 'codeforces' ? 'CF' : '');
    const hint = options.folderHint ? `<span class="lib-item-hint">${esc(options.folderHint)}</span>` : '';
    return `<div class="problem-item lib-item ${active ? 'active' : ''}" data-kind="problem" data-id="${esc(problem.id)}" draggable="true" tabindex="0" role="treeitem" title="${esc(problem.title)}">
      <span class="pstatus ${problemStatus(problem)}"></span>
      <span class="pid">${String(problem.id).padStart(3, '0')}</span>
      ${src ? `<span class="src-badge">${src}</span>` : ''}
      <span class="ptitle">${esc(problem.title)}</span>
      ${hint}
      <span class="lib-item-actions">
        <button type="button" data-action="move-item" title="移动到文件夹">⇄</button>
      </span>
    </div>`;
  }

  function ebookRowHtml(book, options = {}) {
    const active = window.ATTEbookReader?.getCurrentId?.() === book.id;
    const icon = book.format === 'epub' ? '📖' : (book.format === 'pdf' ? '📕' : '📄');
    const hint = options.folderHint ? `<span class="lib-item-hint">${esc(options.folderHint)}</span>` : '';
    return `<div class="ebook-item lib-item ${active ? 'active' : ''}" data-kind="ebook" data-id="${esc(book.id)}" draggable="true" tabindex="0" role="treeitem" title="${esc(book.title)}${book.author ? ' · ' + esc(book.author) : ''}">
      <span class="ebook-icon">${icon}</span>
      <span class="ebook-title">${esc(book.title)}</span>
      ${hint}
      <span class="ebook-format">${esc(book.format)}</span>
      <span class="lib-item-actions">
        <button type="button" data-action="move-item" title="移动到文件夹">⇄</button>
        <button type="button" data-action="delete-ebook" title="删除电子书">🗑</button>
      </span>
    </div>`;
  }

  function videoRowHtml(video, options = {}) {
    const active = window.ATTVideoPlayer?.getCurrentId?.() === video.id;
    const hint = options.folderHint ? `<span class="lib-item-hint">${esc(options.folderHint)}</span>` : '';
    const duration = Number.isFinite(video.duration) && video.duration > 0
      ? `<span class="video-duration">${esc(formatVideoDuration(video.duration))}</span>` : '';
    const title = `${video.title}${video.size ? ' · ' + formatFileSize(video.size) : ''}`;
    return `<div class="video-item lib-item ${active ? 'active' : ''}" data-kind="video" data-id="${esc(video.id)}" draggable="true" tabindex="0" role="treeitem" title="${esc(title)}">
      <span class="video-icon">🎬</span>
      <span class="video-title">${esc(video.title)}</span>
      ${hint}
      ${duration}
      <span class="video-format">${esc(video.format)}</span>
      <span class="lib-item-actions">
        <button type="button" data-action="move-item" title="移动到文件夹">⇄</button>
        <button type="button" data-action="delete-video" title="删除视频">🗑</button>
      </span>
    </div>`;
  }

  function isReaderActive() {
    const reader = $('readerView');
    const video = $('videoView');
    return Boolean((reader && !reader.hidden) || (video && !video.hidden));
  }

  function folderNodeHtml(folder) {
    const childrenFolders = childFolders(folder.id);
    const { problems, books, videos: videoItems } = folderItems(folder.id);
    problems.sort((a, b) => a.id - b.id);
    const hasChildren = childrenFolders.length + problems.length + books.length + videoItems.length > 0;
    const collapsed = Boolean(library.collapsed[folder.id]);
    const recursive = folderItems(folder.id, true);
    const total = recursive.problems.length + recursive.books.length + recursive.videos.length;
    const solved = solvedCount(recursive.problems);
    const progressHtml = recursive.problems.length
      ? `<span class="lib-progress" title="已通过 ${solved} / ${recursive.problems.length} 题">${solved}/${recursive.problems.length}</span>`
      : '';
    const rowTitle = `${folder.name} · 共 ${total} 项（含子文件夹）· ${recursive.problems.length} 题 / ${recursive.books.length} 本 / ${recursive.videos.length} 个视频 · 已通过 ${solved} 题`;
    const builtinTag = folder.builtin ? '<span class="lib-builtin-tag" title="默认分类文件夹，不可删除">默认</span>' : '';
    const rowTitleFull = folder.builtin ? `默认分类「${folder.name}」· ${rowTitle}` : rowTitle;
    let html = `<div class="lib-group" data-group-folder="${esc(folder.id)}">
      <div class="lib-row ${selectedFolderId === folder.id ? 'selected' : ''} ${folder.builtin ? 'builtin' : ''}" data-folder-id="${esc(folder.id)}" role="treeitem" tabindex="0" aria-expanded="${!collapsed}" title="${esc(rowTitleFull)}">
        <button class="lib-toggle" type="button" data-action="toggle-folder" aria-label="${collapsed ? '展开' : '收起'}文件夹">${hasChildren ? (collapsed ? '▸' : '▾') : '·'}</button>
        <span class="lib-folder-icon">${collapsed ? '📁' : '📂'}</span>
        <span class="lib-folder-name">${esc(folder.name)}</span>
        ${builtinTag}
        ${progressHtml}
        <span class="lib-count" title="共 ${total} 项">${total}</span>
        <span class="lib-actions">
          <button type="button" data-action="new-subfolder" title="新建子文件夹">＋</button>
          <button type="button" data-action="rename-folder" title="重命名">✎</button>
          ${folder.builtin ? '' : '<button type="button" data-action="delete-folder" title="删除文件夹">🗑</button>'}
        </span>
      </div>`;
    if (hasChildren) {
      html += `<div class="lib-children ${collapsed ? 'collapsed' : ''}">`;
      html += childrenFolders.map(child => folderNodeHtml(child)).join('');
      html += problems.map(problem => problemRowHtml(problem)).join('');
      html += books.map(book => ebookRowHtml(book)).join('');
      html += videoItems.map(video => videoRowHtml(video)).join('');
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function unfiledNodeHtml(items) {
    const total = items.problems.length + items.books.length + items.videos.length;
    if (!total) return '';
    const collapsed = Boolean(library.collapsed[UNFILED_KEY]);
    const solved = solvedCount(items.problems);
    const progressHtml = items.problems.length
      ? `<span class="lib-progress" title="已通过 ${solved} / ${items.problems.length} 题">${solved}/${items.problems.length}</span>`
      : '';
    const rowTitle = `未分类 · ${items.problems.length} 题 / ${items.books.length} 本 / ${items.videos.length} 个视频 · 已通过 ${solved} 题`;
    let html = `<div class="lib-group" data-group-folder="">
      <div class="lib-row ${selectedFolderId === '' ? 'selected' : ''}" data-folder-id="" data-unfiled="1" role="treeitem" tabindex="0" aria-expanded="${!collapsed}" title="${esc(rowTitle)}">
        <button class="lib-toggle" type="button" data-action="toggle-folder" aria-label="${collapsed ? '展开' : '收起'}未分类">${collapsed ? '▸' : '▾'}</button>
        <span class="lib-folder-icon">${collapsed ? '📁' : '📂'}</span>
        <span class="lib-folder-name">未分类</span>
        ${progressHtml}
        <span class="lib-count" title="共 ${total} 项">${total}</span>
      </div>
      <div class="lib-children ${collapsed ? 'collapsed' : ''}">`;
    html += items.problems.map(problem => problemRowHtml(problem)).join('');
    html += items.books.map(book => ebookRowHtml(book)).join('');
    html += items.videos.map(video => videoRowHtml(video)).join('');
    html += '</div></div>';
    return html;
  }

  function renderSearchResults(keyword) {
    const problems = allProblems();
    const matchedProblems = problems.filter(problem => {
      const haystack = [problem.title, problem.source || '', ...(problem.tags || [])].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const matchedBooks = ebooks.filter(book => {
      const haystack = [book.title, book.author || '', book.fileName || ''].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const matchedVideos = videos.filter(video => {
      const haystack = [video.title, video.fileName || '', video.format || ''].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const total = matchedProblems.length + matchedBooks.length + matchedVideos.length;
    if (!total) {
      return '<p class="lib-empty-hint" style="text-align:center">无匹配的题目、电子书或视频</p>';
    }
    let html = `<div class="lib-search-label">搜索结果 · ${total} 项（题目 ${matchedProblems.length} · 电子书 ${matchedBooks.length} · 视频 ${matchedVideos.length}）</div>`;
    html += matchedProblems.map(problem => problemRowHtml(problem, { folderHint: folderPathForKind('problem', problem.id) })).join('');
    html += matchedBooks.map(book => ebookRowHtml(book, { folderHint: folderPathForKind('ebook', book.id) })).join('');
    html += matchedVideos.map(video => videoRowHtml(video, { folderHint: folderPathForKind('video', video.id) })).join('');
    return html;
  }

  function importFolderFor(kind) {
    if (selectedFolderId && isFolderCompatible(kind, selectedFolderId)) return selectedFolderId;
    return defaultFolderFor(kind)?.id || null;
  }

  function targetHintText() {
    if (!selectedFolderId || !folderById(selectedFolderId)) {
      return '默认分类：题目 →「题目」，电子书 →「文件笔记」，视频 →「视频」';
    }
    const folder = folderById(selectedFolderId);
    if (folder.builtin) {
      const kindName = { problem: '题目', ebook: '电子书', video: '视频' }[folder.builtin];
      const other = { problem: '电子书和视频', ebook: '视频和题目', video: '题目和电子书' }[folder.builtin];
      return `当前目标：📁 ${folder.name}（${kindName}会导入到这里；${other}仍按默认分类）`;
    }
    return `当前目标：📁 ${folderPath(selectedFolderId) || '文件夹'}（题目、电子书和视频导入都会保存到这里）`;
  }

  function render() {
    const list = $('problemList');
    if (!list) return;
    const previousScroll = list.scrollTop;
    const ebookCount = $('ebookCount');
    if (ebookCount) ebookCount.textContent = ebooks.length;
    const videoCount = $('videoCount');
    if (videoCount) videoCount.textContent = videos.length;
    if (selectedFolderId && selectedFolderId !== '' && !folderById(selectedFolderId)) selectedFolderId = null;
    const importButton = $('btnImportEbook');
    if (importButton) {
      const target = importFolderFor('ebook');
      importButton.title = `导入 EPUB / PDF / TXT / Markdown / HTML 电子书到「${target ? folderPath(target) : '文件笔记'}」`;
    }
    const importVideoButton = $('btnImportVideo');
    if (importVideoButton) {
      const target = importFolderFor('video');
      importVideoButton.title = `导入 MP4 / WebM / OGV / MOV 视频到「${target ? folderPath(target) : '视频'}」`;
    }
    const targetHint = $('libraryTargetHint');
    if (targetHint) {
      const hintText = targetHintText();
      targetHint.textContent = hintText;
      targetHint.title = hintText;
    }

    const keyword = currentKeyword();
    if (keyword) {
      list.innerHTML = renderSearchResults(keyword);
      list.scrollTop = previousScroll;
      return;
    }

    const rootFolders = childFolders(null);
    const unfiled = unfiledItems();
    let html = rootFolders.map(folder => folderNodeHtml(folder)).join('');
    html += unfiledNodeHtml(unfiled);
    const hasContent = rootFolders.length > 0 || unfiled.problems.length + unfiled.books.length + unfiled.videos.length > 0;
    if (!hasContent) {
      html += `<div class="lib-empty-hint">
        还没有题目、电子书或视频。<br>
        点击上方 <b>＋ 新建文件夹</b> 创建自定义分类，再导入 <b>EPUB / PDF / TXT / Markdown / HTML</b> 电子书或 <b>MP4 / WebM / OGV / MOV</b> 视频；
        新爬取的题目会自动进入「题目」，你也可以把条目拖到自定义文件夹，或在「爬取」页直接指定保存文件夹。
      </div>`;
    }
    list.innerHTML = html;
    list.scrollTop = previousScroll;
  }

  // ===== 文件夹弹窗 =====
  function openFolderDialog(options) {
    folderDialog = options || {};
    const overlay = $('folderDialogOverlay');
    const input = $('folderDialogInput');
    const title = $('folderDialogTitle');
    const hint = $('folderDialogHint');
    const status = $('folderDialogStatus');
    if (!overlay || !input) return;
    status.textContent = '';
    if (folderDialog.mode === 'rename') {
      title.textContent = '重命名文件夹';
      hint.textContent = '修改文件夹名称，不影响其中的题目、电子书和视频。';
      input.value = folderDialog.name || '';
    } else {
      title.textContent = folderDialog.title || (folderDialog.mode === 'sub' ? '新建子文件夹' : '新建文件夹');
      const parent = folderDialog.parentId ? folderById(folderDialog.parentId) : null;
      hint.textContent = folderDialog.hint || (parent ? `将创建在「${parent.name}」中。` : '创建后可以把题目、电子书或视频拖进文件夹分类。');
      input.value = '';
    }
    overlay.classList.add('show');
    setTimeout(() => { input.focus(); input.select(); }, 0);
  }

  function closeFolderDialog() {
    $('folderDialogOverlay')?.classList.remove('show');
    pendingMoveAfterCreate = null;
    folderDialog = null;
  }

  function confirmFolderDialog() {
    if (!folderDialog) return;
    const input = $('folderDialogInput');
    const status = $('folderDialogStatus');
    const name = String(input?.value || '').trim();
    if (!name) {
      if (status) status.textContent = '请输入文件夹名称';
      input?.focus();
      return;
    }
    if (name.length > 40) {
      if (status) status.textContent = '名称不能超过 40 个字符';
      return;
    }
    const mode = folderDialog.mode;
    if (mode === 'rename') {
      const folder = folderById(folderDialog.folderId);
      if (!folder) { closeFolderDialog(); return; }
      const duplicate = library.folders.some(other =>
        other.id !== folder.id && (other.parentId || null) === (folder.parentId || null) &&
        other.name.toLowerCase() === name.toLowerCase()
      );
      if (duplicate) {
        if (status) status.textContent = '同级已有同名文件夹';
        return;
      }
      folder.name = name;
      saveLibrary();
      closeFolderDialog();
      render();
      notifyCrawlFoldersChanged();
      toast(`文件夹已重命名为「${name}」`, 'success');
      return;
    }
    const parentId = mode === 'sub' ? folderDialog.parentId : null;
    const duplicate = library.folders.some(other =>
      (other.parentId || null) === (parentId || null) && other.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      if (status) status.textContent = '同级已有同名文件夹';
      return;
    }
    const folder = { id: newFolderId(), name, parentId: parentId || null };
    library.folders.push(folder);
    if (parentId) delete library.collapsed[parentId];
    delete library.collapsed[folder.id];
    const keepSelection = Boolean(folderDialog.keepSelection);
    const onCreated = typeof folderDialog.onCreated === 'function' ? folderDialog.onCreated : null;
    const pendingMove = pendingMoveAfterCreate;
    pendingMoveAfterCreate = null;
    if (!keepSelection) selectedFolderId = folder.id;
    saveLibrary();
    closeFolderDialog();
    if (pendingMove) {
      assignItem(pendingMove.kind, pendingMove.id, folder.id);
      toast(`已创建「${name}」并移动过去`, 'success');
    } else if (onCreated) {
      onCreated(folder);
    } else {
      toast(`已创建文件夹「${name}」`, 'success');
    }
    render();
    notifyCrawlFoldersChanged();
  }

  // ===== 移动弹窗 =====
  function folderMapForKind(kind) {
    if (kind === 'ebook') return library.ebookFolders;
    if (kind === 'video') return library.videoFolders;
    return library.problemFolders;
  }

  function folderForKind(kind, id) {
    if (kind === 'ebook') return folderForEbook(id);
    if (kind === 'video') return folderForVideo(id);
    return folderForProblem(id);
  }

  function assignItem(kind, id, folderId) {
    const map = folderMapForKind(kind);
    const key = String(id);
    const valid = folderId && folderById(folderId) ? folderId : null;
    if (valid) map[key] = valid;
    else delete map[key];
    saveLibrary();
  }

  function assignProblems(problemIds, folderId) {
    const ids = Array.from(problemIds || []).filter(id => id !== null && id !== undefined);
    if (!ids.length) return 0;
    let valid = folderId && folderById(folderId) ? folderId : null;
    if (valid && !isFolderCompatible('problem', valid)) valid = defaultFolderFor('problem')?.id || null;
    for (const id of ids) {
      const key = String(id);
      if (valid) library.problemFolders[key] = valid;
      else delete library.problemFolders[key];
    }
    if (valid) delete library.collapsed[valid];
    saveLibrary();
    render();
    notifyProblemFolderChanged();
    return ids.length;
  }

  function flattenFolders(parentId = null, depth = 0, out = []) {
    for (const folder of childFolders(parentId)) {
      out.push({ folder, depth, path: folderPath(folder.id) });
      flattenFolders(folder.id, depth + 1, out);
    }
    return out;
  }

  function openMoveDialog(kind, id) {
    const overlay = $('moveDialogOverlay');
    const list = $('moveList');
    const title = $('moveDialogTitle');
    if (!overlay || !list) return;
    const current = folderForKind(kind, id);
    title.textContent = kind === 'ebook' ? '移动电子书到文件夹' : (kind === 'video' ? '移动视频到文件夹' : '移动题目到文件夹');
    const defaultFolder = defaultFolderFor(kind);
    const options = flattenFolders().filter(({ folder }) => !folder.builtin || folder.builtin === kind);
    let html = options.map(({ folder, path }) => {
      const isDefault = folder.builtin === kind;
      return `<button type="button" class="move-option ${current === folder.id ? 'current' : ''}" data-move-folder="${esc(folder.id)}">
      <span>${isDefault ? '⭐' : '📁'}</span><span class="move-path">${esc(path)}${isDefault ? '（默认分类）' : ''}</span>${current === folder.id ? '<span class="move-check">当前位置</span>' : ''}
    </button>`;
    }).join('');
    html += `<button type="button" class="move-option" data-move-new="1"><span>＋</span><span class="move-path">新建文件夹并移动过去…</span></button>`;
    list.innerHTML = html;
    overlay.classList.add('show');
    overlay.dataset.kind = kind;
    overlay.dataset.id = String(id);
    void defaultFolder;
  }

  function closeMoveDialog() {
    $('moveDialogOverlay')?.classList.remove('show');
  }

  function moveItem(kind, id, folderId) {
    if (folderId && folderById(folderId) && !isFolderCompatible(kind, folderId)) {
      toast('默认分类文件夹只接收对应类型的条目，请选择自定义文件夹', 'error');
      return;
    }
    assignItem(kind, id, folderId);
    if (folderId) delete library.collapsed[folderId];
    render();
    if (kind === 'problem') notifyProblemFolderChanged();
    else if (kind === 'video') window.ATTVideoPlayer?.refreshHeader?.();
    else window.ATTEbookReader?.refreshHeader?.();
    const targetId = folderId && folderById(folderId) ? folderId : defaultFolderFor(kind)?.id;
    const name = targetId ? folderPath(targetId) : '默认分类';
    toast(`已移动到「${name}」`, 'success');
  }

  function reassignDeletedFolderItems(kind, folderId, parentId) {
    const map = folderMapForKind(kind);
    const parent = parentId ? folderById(parentId) : null;
    // 自定义文件夹可放任意类型，但默认分类只接收对应类型：不兼容时回到该类型的默认分类
    const parentCompatible = Boolean(parent) && (!parent.builtin || parent.builtin === kind);
    for (const [key, value] of Object.entries(map)) {
      if (value !== folderId) continue;
      if (parentCompatible) map[key] = parentId;
      else delete map[key];
    }
  }

  function deleteFolder(folderId) {
    const folder = folderById(folderId);
    if (!folder) return;
    if (folder.builtin) {
      toast('默认分类文件夹不能删除，可以重命名或在其下新建子文件夹', 'error');
      return;
    }
    const childIds = library.folders.filter(item => item.parentId === folderId).map(item => item.id);
    const extra = childIds.length
      ? `其中的 ${childIds.length} 个子文件夹会移到上一级`
      : '其中的题目、电子书和视频会移到上一级（根目录则回到默认分类）';
    if (!confirm(`确定删除文件夹「${folder.name}」吗？${extra}，不会被删除。`)) return;
    const parentId = folder.parentId || null;
    reassignDeletedFolderItems('problem', folderId, parentId);
    reassignDeletedFolderItems('ebook', folderId, parentId);
    reassignDeletedFolderItems('video', folderId, parentId);
    for (const child of library.folders) {
      if (child.parentId === folderId) child.parentId = parentId;
    }
    library.folders = library.folders.filter(item => item.id !== folderId);
    delete library.collapsed[folderId];
    if (selectedFolderId === folderId) selectedFolderId = parentId;
    saveLibrary();
    render();
    notifyProblemFolderChanged();
    notifyCrawlFoldersChanged();
    toast(`已删除文件夹「${folder.name}」`, 'success');
  }

  function toggleFolder(folderId) {
    const key = folderId || UNFILED_KEY;
    if (library.collapsed[key]) delete library.collapsed[key];
    else library.collapsed[key] = true;
    saveLibrary();
    render();
  }

  // ===== 电子书 =====
  async function loadEbooks() {
    try {
      const response = await fetch('/api/ebooks', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data.ok && Array.isArray(data.ebooks)) {
        ebooks = data.ebooks;
        for (const book of ebooks) {
          if (library.ebookFolders[book.id] && !folderById(library.ebookFolders[book.id])) {
            delete library.ebookFolders[book.id];
          }
        }
        saveLibrary();
      }
    } catch {
      // 服务不可用时保持空列表
    }
    render();
    bridge()?.refreshWelcome?.();
  }

  async function importEbookFiles(fileList, targetFolderId) {
    const files = Array.from(fileList || []);
    if (!files.length || importing) return;
    importing = true;
    const button = $('btnImportEbook');
    const originalText = button?.textContent || '导入电子书';
    if (button) { button.disabled = true; button.textContent = '导入中…'; }
    const requestedFolder = targetFolderId === undefined ? selectedFolderId : targetFolderId;
    const folderId = requestedFolder && isFolderCompatible('ebook', requestedFolder)
      ? requestedFolder : (defaultFolderFor('ebook')?.id || null);
    let importedCount = 0;
    try {
      for (const file of files) {
        if (!/\.(epub|pdf|html?|txt|md|markdown)$/i.test(file.name)) {
          toast(`「${file.name}」不是支持的格式（仅支持 EPUB / PDF / TXT / MD / HTML）`, 'error');
          continue;
        }
        if (button) button.textContent = `导入中 ${files.indexOf(file) + 1}/${files.length}`;
        try {
          const response = await fetch(`/api/ebooks?name=${encodeURIComponent(file.name)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || !data?.ok) {
            throw new Error(data?.error || `导入失败（HTTP ${response.status}）`);
          }
          const meta = data.ebook;
          ebooks = [meta, ...ebooks.filter(item => item.id !== meta.id)];
          if (folderId) {
            library.ebookFolders[meta.id] = folderId;
            delete library.collapsed[folderId];
          }
          importedCount += 1;
          toast(`已导入《${meta.title}》（${meta.chapterCount} ${meta.format === 'pdf' ? '节' : '章'}）`, 'success');
        } catch (error) {
          toast(`导入「${file.name}」失败：${error.message || '未知错误'}`, 'error');
        }
      }
      if (importedCount) {
        saveLibrary();
        render();
        bridge()?.refreshWelcome?.();
      }
    } finally {
      importing = false;
      if (button) { button.disabled = false; button.textContent = originalText; }
    }
  }

  function clearQuizFor(kind, id) {
    if (window.ATTStudyQuiz?.removeSource) {
      window.ATTStudyQuiz.removeSource(kind, id);
      return;
    }
    try {
      const key = 'att-quiz-v1';
      const parsed = JSON.parse(localStorage.getItem(key) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        delete parsed[`${kind}:${id}`];
        localStorage.setItem(key, JSON.stringify(parsed));
      }
    } catch { /* ignore */ }
  }

  function clearReaderProgressFor(ebookId) {
    try {
      const key = 'att-reader-progress';
      const parsed = JSON.parse(localStorage.getItem(key) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed[ebookId]) {
        delete parsed[ebookId];
        localStorage.setItem(key, JSON.stringify(parsed));
      }
    } catch { /* ignore */ }
  }

  async function deleteEbook(ebookId) {
    const book = ebooks.find(item => item.id === ebookId);
    if (!book) return;
    if (!confirm(`确定删除电子书《${book.title}》吗？文件会从本机数据目录中移除，无法恢复。`)) return;
    try {
      const response = await fetch(`/api/ebooks/${encodeURIComponent(ebookId)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      ebooks = ebooks.filter(item => item.id !== ebookId);
      delete library.ebookFolders[ebookId];
      saveLibrary();
      if (window.ATTEbookReader?.getCurrentId?.() === ebookId) {
        window.ATTEbookReader.close?.();
      }
      clearReaderProgressFor(ebookId);
      clearQuizFor('ebook', ebookId);
      render();
      bridge()?.refreshWelcome?.();
      toast(`已删除《${book.title}》`, 'success');
    } catch (error) {
      toast(`删除失败：${error.message || '未知错误'}`, 'error');
    }
  }

  function openEbook(ebookId) {
    const book = ebooks.find(item => item.id === ebookId);
    if (!book) return;
    window.ATTEbookReader?.open?.(book);
  }

  // ===== 视频 =====
  const VIDEO_EXT_RE = /\.(mp4|m4v|webm|ogv|ogg|mov)$/i;
  const EBOOK_EXT_RE = /\.(epub|pdf|html?|txt|md|markdown)$/i;
  const VIDEO_PROGRESS_KEY = 'att-video-progress-v1';
  let importingVideo = false;

  async function loadVideos() {
    try {
      const response = await fetch('/api/videos', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data.ok && Array.isArray(data.videos)) {
        videos = data.videos;
        let changed = false;
        for (const video of videos) {
          if (library.videoFolders[video.id] && !folderById(library.videoFolders[video.id])) {
            delete library.videoFolders[video.id];
            changed = true;
          }
        }
        if (changed) saveLibrary();
      }
    } catch {
      // 服务不可用时保持空列表
    }
    render();
    bridge()?.refreshWelcome?.();
  }

  function uploadVideoFile(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/videos?name=${encodeURIComponent(file.name)}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300 && data?.ok) resolve(data.video);
        else reject(new Error(data?.error || `上传失败（HTTP ${xhr.status}）`));
      };
      xhr.onerror = () => reject(new Error('网络错误，上传失败'));
      xhr.onabort = () => reject(new Error('上传已取消'));
      xhr.send(file);
    });
  }

  async function importVideoFiles(fileList, targetFolderId) {
    const files = Array.from(fileList || []);
    if (!files.length || importingVideo) return;
    importingVideo = true;
    const button = $('btnImportVideo');
    const originalText = button?.textContent || '导入视频';
    if (button) { button.disabled = true; button.textContent = '上传中…'; }
    const requestedFolder = targetFolderId === undefined ? selectedFolderId : targetFolderId;
    const folderId = requestedFolder && isFolderCompatible('video', requestedFolder)
      ? requestedFolder : (defaultFolderFor('video')?.id || null);
    let importedCount = 0;
    try {
      for (const file of files) {
        if (!VIDEO_EXT_RE.test(file.name)) {
          toast(`「${file.name}」不是支持的视频格式（仅支持 MP4 / WebM / OGV / MOV）`, 'error');
          continue;
        }
        const label = `上传中 ${files.indexOf(file) + 1}/${files.length}`;
        if (button) button.textContent = label;
        try {
          const video = await uploadVideoFile(file, (ratio) => {
            if (button) button.textContent = `${label} · ${Math.round(ratio * 100)}%`;
          });
          videos = [video, ...videos.filter(item => item.id !== video.id)];
          if (folderId) {
            library.videoFolders[video.id] = folderId;
            delete library.collapsed[folderId];
          }
          importedCount += 1;
          toast(`已导入视频「${video.title}」`, 'success');
        } catch (error) {
          toast(`导入「${file.name}」失败：${error.message || '未知错误'}`, 'error');
        }
      }
      if (importedCount) {
        saveLibrary();
        render();
        bridge()?.refreshWelcome?.();
      }
    } finally {
      importingVideo = false;
      if (button) { button.disabled = false; button.textContent = originalText; }
    }
  }

  async function importDroppedFiles(fileList, targetFolderId) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const bookFiles = [];
    const videoFiles = [];
    for (const file of files) {
      if (VIDEO_EXT_RE.test(file.name)) videoFiles.push(file);
      else if (EBOOK_EXT_RE.test(file.name)) bookFiles.push(file);
      else toast(`「${file.name}」不是支持的格式（电子书支持 EPUB / PDF / TXT / MD / HTML，视频支持 MP4 / WebM / OGV / MOV）`, 'error');
    }
    if (bookFiles.length) await importEbookFiles(bookFiles, targetFolderId);
    if (videoFiles.length) await importVideoFiles(videoFiles, targetFolderId);
  }

  async function deleteVideo(videoId) {
    const video = videos.find(item => item.id === videoId);
    if (!video) return;
    if (!confirm(`确定删除视频「${video.title}」吗？文件会从本机数据目录中移除，无法恢复。`)) return;
    try {
      const response = await fetch(`/api/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      videos = videos.filter(item => item.id !== videoId);
      delete library.videoFolders[videoId];
      saveLibrary();
      if (window.ATTVideoPlayer?.getCurrentId?.() === videoId) {
        window.ATTVideoPlayer.close?.();
      }
      try {
        const progress = JSON.parse(localStorage.getItem(VIDEO_PROGRESS_KEY) || '{}');
        if (progress && typeof progress === 'object' && progress[videoId]) {
          delete progress[videoId];
          localStorage.setItem(VIDEO_PROGRESS_KEY, JSON.stringify(progress));
        }
      } catch { /* ignore */ }
      clearQuizFor('video', videoId);
      render();
      bridge()?.refreshWelcome?.();
      toast(`已删除视频「${video.title}」`, 'success');
    } catch (error) {
      toast(`删除失败：${error.message || '未知错误'}`, 'error');
    }
  }

  function openVideo(videoId) {
    const video = videos.find(item => item.id === videoId);
    if (!video) return;
    window.ATTVideoPlayer?.open?.(video);
  }

  function updateVideoMeta(videoId, meta) {
    if (!videoId || !meta) return;
    const index = videos.findIndex(item => item.id === videoId);
    if (index === -1) return;
    videos[index] = { ...videos[index], ...meta };
    render();
  }

  // ===== 事件处理 =====
  function handleListClick(event) {
    const actionButton = event.target.closest?.('[data-action]');
    if (actionButton) {
      event.stopPropagation();
      const action = actionButton.dataset.action;
      const group = actionButton.closest('[data-group-folder]');
      const folderId = group?.querySelector('.lib-row')?.dataset.folderId ?? null;
      const item = actionButton.closest('.lib-item');
      if (action === 'toggle-folder') {
        toggleFolder(folderId || '');
      } else if (action === 'new-subfolder' && folderId) {
        openFolderDialog({ mode: 'sub', parentId: folderId });
      } else if (action === 'rename-folder' && folderId) {
        const folder = folderById(folderId);
        if (folder) openFolderDialog({ mode: 'rename', folderId, name: folder.name });
      } else if (action === 'delete-folder' && folderId) {
        deleteFolder(folderId);
      } else if (action === 'move-item' && item) {
        openMoveDialog(item.dataset.kind, item.dataset.id);
      } else if (action === 'delete-ebook' && item) {
        deleteEbook(item.dataset.id);
      } else if (action === 'delete-video' && item) {
        deleteVideo(item.dataset.id);
      }
      return;
    }

    const folderRow = event.target.closest?.('.lib-row[data-folder-id]');
    if (folderRow) {
      const folderId = folderRow.dataset.folderId || '';
      const isUnfiled = folderRow.dataset.unfiled === '1';
      const key = isUnfiled ? UNFILED_KEY : folderId;
      selectedFolderId = isUnfiled ? '' : (folderId || null);
      // 点击文件夹行用于选中目标并展开；折叠/收起由左侧箭头控制
      if (library.collapsed[key]) delete library.collapsed[key];
      saveLibrary();
      render();
      notifyCrawlFoldersChanged();
      return;
    }

    const item = event.target.closest?.('.lib-item');
    if (!item) return;
    if (item.dataset.kind === 'problem') {
      const id = Number(item.dataset.id);
      const problem = allProblems().find(p => p.id === id);
      if (problem) bridge()?.selectProblem?.(problem);
    } else if (item.dataset.kind === 'ebook') {
      openEbook(item.dataset.id);
    } else if (item.dataset.kind === 'video') {
      openVideo(item.dataset.id);
    }
  }

  function handleListKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target;
    if (!target || target.closest?.('button, input, select, textarea')) return;
    const row = target.closest?.('.lib-row[data-folder-id]');
    const item = target.closest?.('.lib-item');
    if (!row && !item) return;
    event.preventDefault();
    target.click();
  }

  function folderIdFromDropTarget(target) {
    const row = target.closest?.('.lib-row[data-folder-id]');
    if (row) return row.dataset.unfiled === '1' ? '' : (row.dataset.folderId || null);
    const group = target.closest?.('[data-group-folder]');
    if (group) {
      const groupRow = group.querySelector('.lib-row');
      if (groupRow) return groupRow.dataset.unfiled === '1' ? '' : (groupRow.dataset.folderId || null);
    }
    return undefined;
  }

  function clearDropHighlights() {
    document.querySelectorAll('.drop-target').forEach(el => el.classList.remove('drop-target'));
  }

  function handleDragStart(event) {
    const item = event.target.closest?.('.lib-item');
    if (!item) return;
    dragPayload = { kind: item.dataset.kind, id: item.dataset.id };
    try {
      event.dataTransfer.setData('application/x-att-library', JSON.stringify(dragPayload));
      event.dataTransfer.setData('text/plain', item.dataset.id);
      event.dataTransfer.effectAllowed = 'move';
    } catch { /* ignore */ }
    item.classList.add('dragging');
  }

  function handleDragEnd() {
    dragPayload = null;
    clearDropHighlights();
    document.querySelectorAll('.lib-item.dragging').forEach(el => el.classList.remove('dragging'));
  }

  function handleDragOver(event) {
    const types = Array.from(event.dataTransfer?.types || []);
    const hasFiles = types.includes('Files');
    const hasItem = types.includes('application/x-att-library') || types.includes('text/plain');
    if (!hasFiles && !hasItem) return;
    const folderId = folderIdFromDropTarget(event.target);
    if (folderId === undefined) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = hasFiles ? 'copy' : 'move';
    const row = event.target.closest?.('.lib-row[data-folder-id]')
      || event.target.closest?.('[data-group-folder]')?.querySelector('.lib-row[data-folder-id]');
    if (row && !row.classList.contains('drop-target')) {
      clearDropHighlights();
      row.classList.add('drop-target');
    }
  }

  function handleDrop(event) {
    const folderId = folderIdFromDropTarget(event.target);
    if (folderId === undefined) return;
    event.preventDefault();
    clearDropHighlights();
    const files = Array.from(event.dataTransfer?.files || []);
    if (files.length) {
      importDroppedFiles(files, folderId);
      return;
    }
    let payload = dragPayload;
    if (!payload) {
      try {
        const raw = event.dataTransfer.getData('application/x-att-library');
        if (raw) payload = JSON.parse(raw);
      } catch { /* ignore */ }
    }
    if (!payload || !payload.kind || payload.id == null) return;
    if (folderId && folderById(folderId) && !isFolderCompatible(payload.kind, folderId)) {
      toast('默认分类文件夹只接收对应类型的条目，请拖到自定义文件夹', 'error');
      return;
    }
    const current = folderForKind(payload.kind, payload.id);
    if ((current || '') === (folderId || '')) return;
    if (folderId === '') {
      delete folderMapForKind(payload.kind)[String(payload.id)];
      saveLibrary();
    } else {
      assignItem(payload.kind, payload.id, folderId || null);
      delete library.collapsed[folderId];
    }
    render();
    if (payload.kind === 'problem') notifyProblemFolderChanged();
    else if (payload.kind === 'video') window.ATTVideoPlayer?.refreshHeader?.();
    else window.ATTEbookReader?.refreshHeader?.();
    const targetId = folderId || defaultFolderFor(payload.kind)?.id;
    const name = targetId ? folderPath(targetId) : '默认分类';
    toast(`已移动到「${name}」`, 'success');
  }

  function handleMoveListClick(event) {
    const option = event.target.closest?.('[data-move-folder], [data-move-new]');
    if (!option) return;
    const overlay = $('moveDialogOverlay');
    const kind = overlay?.dataset.kind;
    const id = overlay?.dataset.id;
    if (!kind || !id) return;
    if (option.dataset.moveNew) {
      closeMoveDialog();
      pendingMoveAfterCreate = { kind, id };
      openFolderDialog({ mode: 'new', parentId: null });
      return;
    }
    const folderId = option.dataset.moveFolder || '';
    closeMoveDialog();
    moveItem(kind, id, folderId);
  }

  function bindEvents() {
    $('problemList')?.addEventListener('click', handleListClick);
    $('problemList')?.addEventListener('keydown', handleListKeydown);
    $('problemList')?.addEventListener('dragstart', handleDragStart);
    $('problemList')?.addEventListener('dragend', handleDragEnd);
    $('problemList')?.addEventListener('dragover', handleDragOver);
    $('problemList')?.addEventListener('dragleave', (event) => {
      const row = event.target.closest?.('.lib-row');
      if (row && !row.contains(event.relatedTarget)) row.classList.remove('drop-target');
    });
    $('problemList')?.addEventListener('drop', handleDrop);

    $('btnNewFolder')?.addEventListener('click', () => openFolderDialog({ mode: 'new', parentId: null }));
    $('btnImportEbook')?.addEventListener('click', () => $('ebookFileInput')?.click());
    $('ebookFileInput')?.addEventListener('change', (event) => {
      const input = event.target;
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length) importEbookFiles(files, selectedFolderId);
    });
    $('btnImportVideo')?.addEventListener('click', () => $('videoFileInput')?.click());
    $('videoFileInput')?.addEventListener('change', (event) => {
      const input = event.target;
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length) importVideoFiles(files, selectedFolderId);
    });

    $('btnFolderDialogConfirm')?.addEventListener('click', confirmFolderDialog);
    $('btnFolderDialogCancel')?.addEventListener('click', closeFolderDialog);
    $('folderDialogOverlay')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeFolderDialog();
    });
    $('folderDialogInput')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); confirmFolderDialog(); }
    });
    $('btnMoveCancel')?.addEventListener('click', closeMoveDialog);
    $('moveDialogOverlay')?.addEventListener('click', (event) => {
      if (event.target === event.currentTarget) closeMoveDialog();
    });
    $('moveList')?.addEventListener('click', handleMoveListClick);
    $('searchInput')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !event.target.value) return;
      event.target.value = '';
      event.target.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if ($('folderDialogOverlay')?.classList.contains('show')) closeFolderDialog();
      else if ($('moveDialogOverlay')?.classList.contains('show')) closeMoveDialog();
    });
  }

  function expandAncestors(folderId) {
    let changed = false;
    while (folderId) {
      if (library.collapsed[folderId]) {
        delete library.collapsed[folderId];
        changed = true;
      }
      folderId = folderById(folderId)?.parentId || null;
    }
    return changed;
  }

  function revealProblem(problemId) {
    let changed = expandAncestors(folderForProblem(problemId));
    if (library.collapsed[UNFILED_KEY] && !folderForProblem(problemId)) {
      delete library.collapsed[UNFILED_KEY];
      changed = true;
    }
    if (changed) saveLibrary();
  }

  function clearSearchAndFilter() {
    const input = $('searchInput');
    if (input && input.value) {
      input.value = '';
    }
  }

  function revealEbook(ebookId) {
    const book = ebooks.find(item => item.id === ebookId);
    if (!book) return false;
    clearSearchAndFilter();
    const folderId = folderForEbook(ebookId);
    expandAncestors(folderId);
    if (!folderId && library.collapsed[UNFILED_KEY]) delete library.collapsed[UNFILED_KEY];
    selectedFolderId = folderId || '';
    saveLibrary();
    render();
    const target = $('problemList')?.querySelector(`.ebook-item[data-id="${ebookId}"]`);
    if (target) {
      target.scrollIntoView?.({ block: 'center' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 2400);
    }
    return true;
  }

  function revealVideo(videoId) {
    const video = videos.find(item => item.id === videoId);
    if (!video) return false;
    clearSearchAndFilter();
    const folderId = folderForVideo(videoId);
    expandAncestors(folderId);
    if (!folderId && library.collapsed[UNFILED_KEY]) delete library.collapsed[UNFILED_KEY];
    selectedFolderId = folderId || '';
    saveLibrary();
    render();
    const target = $('problemList')?.querySelector(`.video-item[data-id="${videoId}"]`);
    if (target) {
      target.scrollIntoView?.({ block: 'center' });
      target.classList.add('flash');
      setTimeout(() => target.classList.remove('flash'), 2400);
    }
    return true;
  }

  function focusFolder(folderId) {
    clearSearchAndFilter();
    const normalized = folderId && folderById(folderId) ? folderId : '';
    expandAncestors(normalized || null);
    if (!normalized && library.collapsed[UNFILED_KEY]) delete library.collapsed[UNFILED_KEY];
    selectedFolderId = normalized;
    saveLibrary();
    render();
    const row = $('problemList')?.querySelector(`.lib-row[data-folder-id="${normalized}"]`);
    if (row) {
      row.scrollIntoView?.({ block: 'start' });
      row.classList.add('flash');
      setTimeout(() => row.classList.remove('flash'), 2400);
    }
    return true;
  }

  function getProblemFolder(problemId) {
    const folderId = folderForProblem(problemId);
    return { id: folderId, path: folderId ? folderPath(folderId) : '' };
  }

  function getEbookFolder(ebookId) {
    const folderId = folderForEbook(ebookId);
    return { id: folderId, path: folderId ? folderPath(folderId) : '' };
  }

  function getVideoFolder(videoId) {
    const folderId = folderForVideo(videoId);
    return { id: folderId, path: folderId ? folderPath(folderId) : '' };
  }

  function getFolderStats() {
    const rows = [];
    const collect = (folder, depth) => {
      const recursive = folderItems(folder.id, true);
      if (recursive.problems.length || recursive.books.length || recursive.videos.length) {
        rows.push({
          id: folder.id,
          depth,
          name: folder.name,
          path: folderPath(folder.id),
          problemCount: recursive.problems.length,
          solvedCount: solvedCount(recursive.problems),
          ebookCount: recursive.books.length,
          videoCount: recursive.videos.length,
        });
      }
      for (const child of childFolders(folder.id)) collect(child, depth + 1);
    };
    for (const folder of childFolders(null)) collect(folder, 0);
    const unfiled = folderItems(null, false);
    if (unfiled.problems.length || unfiled.books.length || unfiled.videos.length) {
      rows.push({
        id: '',
        depth: 0,
        name: '未分类',
        path: '未分类',
        problemCount: unfiled.problems.length,
        solvedCount: solvedCount(unfiled.problems),
        ebookCount: unfiled.books.length,
        videoCount: unfiled.videos.length,
      });
    }
    return rows;
  }

  function getContinueReading() {
    try {
      const progress = JSON.parse(localStorage.getItem('att-reader-progress') || '{}');
      let best = null;
      for (const book of ebooks) {
        const entry = progress[book.id];
        if (!entry || !Number.isFinite(entry.updatedAt)) continue;
        if (!best || entry.updatedAt > best.entry.updatedAt) best = { book, entry };
      }
      if (!best) return null;
      const isPdf = best.book.format === 'pdf';
      const chapter = Number.isInteger(best.entry.chapter) ? best.entry.chapter : 0;
      const page = Number.isInteger(best.entry.pdfPage) ? best.entry.pdfPage : chapter;
      return {
        ebook: best.book,
        chapter,
        index: isPdf ? page : chapter,
        total: isPdf ? (best.book.pageCount || best.book.chapterCount || 0) : (best.book.chapterCount || 0),
        unit: isPdf ? '页' : '章',
        percent: Number.isFinite(best.entry.scroll) ? Math.round(best.entry.scroll * 100) : 0,
      };
    } catch {
      return null;
    }
  }

  function getContinueWatching() {
    try {
      const progress = JSON.parse(localStorage.getItem(VIDEO_PROGRESS_KEY) || '{}');
      let best = null;
      for (const video of videos) {
        const entry = progress?.[video.id];
        if (!entry || !Number.isFinite(entry.updatedAt)) continue;
        if (!best || entry.updatedAt > best.entry.updatedAt) best = { video, entry };
      }
      if (!best) return null;
      const duration = Number.isFinite(best.entry.duration) && best.entry.duration > 0
        ? best.entry.duration : (best.video.duration || 0);
      const rawPosition = Number.isFinite(best.entry.position) ? best.entry.position : 0;
      const position = duration > 0 ? Math.min(rawPosition, duration) : Math.max(0, rawPosition);
      const percent = duration > 0 ? Math.min(100, Math.round(position / duration * 100)) : 0;
      return {
        video: best.video,
        position,
        duration,
        percent,
        finished: duration > 0 && position >= duration - 1,
      };
    } catch {
      return null;
    }
  }

  function listFolders() {
    return flattenFolders().map(({ folder, path, depth }) => ({
      id: folder.id,
      name: folder.name,
      path,
      depth,
      builtin: folder.builtin || null,
    }));
  }

  function openEbookById(ebookId) {
    openEbook(ebookId);
  }

  function init() {
    if (initialized) return;
    initialized = true;
    loadLibrary();
    bindEvents();
    render();
    loadEbooks();
    loadVideos();
  }

  window.ATTLibrary = Object.freeze({
    render,
    refreshEbooks: loadEbooks,
    refreshVideos: loadVideos,
    revealProblem,
    revealEbook,
    revealVideo,
    focusFolder,
    openFolderDialog,
    openMoveDialog,
    openEbookById,
    openVideoById: openVideo,
    updateVideoMeta,
    listFolders,
    assignProblems,
    getProblemFolder,
    getEbookFolder,
    getVideoFolder,
    getFolderStats,
    getContinueReading,
    getContinueWatching,
    getSelectedFolderId: () => selectedFolderId,
    getDefaultFolderId: (kind) => defaultFolderFor(kind)?.id || null,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
