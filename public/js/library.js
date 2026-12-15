'use strict';

(() => {
  const STORAGE_KEY = 'att-library-v1';
  const UNFILED_KEY = '__unfiled__';

  const library = {
    folders: [],
    problemFolders: {},
    ebookFolders: {},
    collapsed: {},
  };

  let ebooks = [];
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
          library.folders.push({
            id: folder.id,
            name: folder.name.trim().slice(0, 40),
            parentId: typeof folder.parentId === 'string' && folder.parentId ? folder.parentId : null,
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
        library.collapsed = {};
        for (const [key, value] of Object.entries(parsed.collapsed || {})) {
          if (value) library.collapsed[key] = true;
        }
      }
    } catch {
      library.folders = [];
    }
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

  function childFolders(parentId) {
    return library.folders
      .filter(folder => (folder.parentId || null) === (parentId || null))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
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

  function folderForProblem(problemId) {
    const folderId = library.problemFolders[String(problemId)];
    return folderId && folderById(folderId) ? folderId : null;
  }

  function folderForEbook(ebookId) {
    const folderId = library.ebookFolders[String(ebookId)];
    return folderId && folderById(folderId) ? folderId : null;
  }

  function countRecursive(folderId) {
    const problems = (bridge()?.getProblems?.() || []).filter(p => folderForProblem(p.id) === folderId);
    const books = ebooks.filter(book => folderForEbook(book.id) === folderId);
    let total = problems.length + books.length;
    for (const child of childFolders(folderId)) total += countRecursive(child.id);
    return total;
  }

  function unfiledItems() {
    const problems = (bridge()?.getProblems?.() || []).filter(p => !folderForProblem(p.id));
    const books = ebooks.filter(book => !folderForEbook(book.id));
    return { problems, books };
  }

  function currentFilter() {
    const active = document.querySelector('.filter-btn[data-diff].active');
    return active?.dataset?.diff || 'all';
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
    return `<div class="problem-item lib-item ${active ? 'active' : ''}" data-kind="problem" data-id="${esc(problem.id)}" draggable="true" title="${esc(problem.title)}">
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
    const icon = book.format === 'epub' ? '📖' : '📄';
    const hint = options.folderHint ? `<span class="lib-item-hint">${esc(options.folderHint)}</span>` : '';
    return `<div class="ebook-item lib-item ${active ? 'active' : ''}" data-kind="ebook" data-id="${esc(book.id)}" draggable="true" title="${esc(book.title)}${book.author ? ' · ' + esc(book.author) : ''}">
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

  function isReaderActive() {
    const view = $('readerView');
    return Boolean(view && !view.hidden);
  }

  function folderNodeHtml(folder) {
    const childrenFolders = childFolders(folder.id);
    const problems = (bridge()?.getProblems?.() || [])
      .filter(problem => folderForProblem(problem.id) === folder.id)
      .sort((a, b) => a.id - b.id);
    const books = ebooks.filter(book => folderForEbook(book.id) === folder.id);
    const hasChildren = childrenFolders.length + problems.length + books.length > 0;
    const collapsed = Boolean(library.collapsed[folder.id]);
    const total = countRecursive(folder.id);
    let html = `<div class="lib-group" data-group-folder="${esc(folder.id)}">
      <div class="lib-row ${selectedFolderId === folder.id ? 'selected' : ''}" data-folder-id="${esc(folder.id)}" role="treeitem" aria-expanded="${!collapsed}" title="${esc(folder.name)}">
        <button class="lib-toggle" type="button" data-action="toggle-folder" aria-label="展开或收起">${hasChildren ? (collapsed ? '▸' : '▾') : '·'}</button>
        <span class="lib-folder-icon">${collapsed ? '📁' : '📂'}</span>
        <span class="lib-folder-name">${esc(folder.name)}</span>
        <span class="lib-count" title="共 ${total} 项">${total}</span>
        <span class="lib-actions">
          <button type="button" data-action="new-subfolder" title="新建子文件夹">＋</button>
          <button type="button" data-action="rename-folder" title="重命名">✎</button>
          <button type="button" data-action="delete-folder" title="删除文件夹">🗑</button>
        </span>
      </div>`;
    if (hasChildren) {
      html += `<div class="lib-children ${collapsed ? 'collapsed' : ''}">`;
      html += childrenFolders.map(child => folderNodeHtml(child)).join('');
      html += problems.map(problem => problemRowHtml(problem)).join('');
      html += books.map(book => ebookRowHtml(book)).join('');
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function unfiledNodeHtml(items) {
    const total = items.problems.length + items.books.length;
    if (!total) return '';
    const collapsed = Boolean(library.collapsed[UNFILED_KEY]);
    let html = `<div class="lib-group" data-group-folder="">
      <div class="lib-row ${selectedFolderId === '' ? 'selected' : ''}" data-folder-id="" data-unfiled="1" role="treeitem" aria-expanded="${!collapsed}" title="未分类">
        <button class="lib-toggle" type="button" data-action="toggle-folder" aria-label="展开或收起">${collapsed ? '▸' : '▾'}</button>
        <span class="lib-folder-icon">${collapsed ? '📁' : '📂'}</span>
        <span class="lib-folder-name">未分类</span>
        <span class="lib-count" title="共 ${total} 项">${total}</span>
      </div>
      <div class="lib-children ${collapsed ? 'collapsed' : ''}">`;
    html += items.problems.map(problem => problemRowHtml(problem)).join('');
    html += items.books.map(book => ebookRowHtml(book)).join('');
    html += '</div></div>';
    return html;
  }

  function renderSearchResults(keyword) {
    const problems = bridge()?.getProblems?.() || [];
    const diff = currentFilter();
    const matchedProblems = problems.filter(problem => {
      if (diff !== 'all' && problem.difficulty !== diff) return false;
      const haystack = [problem.title, problem.source || '', ...(problem.tags || [])].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const matchedBooks = ebooks.filter(book => {
      const haystack = [book.title, book.author || '', book.fileName || ''].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const total = matchedProblems.length + matchedBooks.length;
    if (!total) {
      return '<p class="lib-empty-hint" style="text-align:center">无匹配的题目或电子书</p>';
    }
    let html = `<div class="lib-search-label">搜索结果 · ${total} 项</div>`;
    html += matchedProblems.map(problem => {
      const folderId = folderForProblem(problem.id);
      return problemRowHtml(problem, { folderHint: folderId ? folderPath(folderId) : '未分类' });
    }).join('');
    html += matchedBooks.map(book => {
      const folderId = folderForEbook(book.id);
      return ebookRowHtml(book, { folderHint: folderId ? folderPath(folderId) : '未分类' });
    }).join('');
    return html;
  }

  function render() {
    const list = $('problemList');
    if (!list) return;
    const ebookCount = $('ebookCount');
    if (ebookCount) ebookCount.textContent = ebooks.length;
    if (selectedFolderId && selectedFolderId !== '' && !folderById(selectedFolderId)) selectedFolderId = null;
    const importButton = $('btnImportEbook');
    if (importButton) {
      importButton.title = selectedFolderId === null
        ? '导入 EPUB / TXT / Markdown 电子书；先点击文件夹可导入到该文件夹'
        : `导入 EPUB / TXT / Markdown 电子书到「${selectedFolderId ? (folderPath(selectedFolderId) || '文件夹') : '未分类'}」`;
    }

    const keyword = String($('searchInput')?.value || '').trim().toLowerCase();
    if (keyword) {
      list.innerHTML = renderSearchResults(keyword);
      return;
    }

    const rootFolders = childFolders(null);
    const unfiled = unfiledItems();
    let html = rootFolders.map(folder => folderNodeHtml(folder)).join('');
    html += unfiledNodeHtml(unfiled);
    if (!html.trim()) {
      html = `<div class="lib-empty-hint">
        还没有题目或电子书。<br>
        点击上方 <b>＋ 新建文件夹</b> 创建分类，再导入 <b>EPUB / TXT / Markdown</b> 电子书；
        新爬取的题目会出现在「未分类」中，可拖到任意文件夹。
      </div>`;
    }
    list.innerHTML = html;
  }

  // ===== 文件夹弹窗 =====
  function openFolderDialog(options) {
    folderDialog = options;
    const overlay = $('folderDialogOverlay');
    const input = $('folderDialogInput');
    const title = $('folderDialogTitle');
    const hint = $('folderDialogHint');
    const status = $('folderDialogStatus');
    if (!overlay || !input) return;
    status.textContent = '';
    if (options.mode === 'rename') {
      title.textContent = '重命名文件夹';
      hint.textContent = '修改文件夹名称，不影响其中的题目和电子书。';
      input.value = options.name || '';
    } else {
      title.textContent = options.mode === 'sub' ? '新建子文件夹' : '新建文件夹';
      const parent = options.parentId ? folderById(options.parentId) : null;
      hint.textContent = parent ? `将创建在「${parent.name}」中。` : '创建后可以把题目或电子书拖进文件夹分类。';
      input.value = '';
    }
    overlay.classList.add('show');
    setTimeout(() => { input.focus(); input.select(); }, 0);
  }

  function closeFolderDialog() {
    $('folderDialogOverlay')?.classList.remove('show');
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
    selectedFolderId = folder.id;
    saveLibrary();
    closeFolderDialog();
    if (pendingMoveAfterCreate) {
      const target = pendingMoveAfterCreate;
      pendingMoveAfterCreate = null;
      assignItem(target.kind, target.id, folder.id);
      toast(`已创建「${name}」并移动过去`, 'success');
    } else {
      toast(`已创建文件夹「${name}」`, 'success');
    }
    render();
  }

  // ===== 移动弹窗 =====
  function assignItem(kind, id, folderId) {
    const map = kind === 'ebook' ? library.ebookFolders : library.problemFolders;
    const key = String(id);
    if (folderId) map[key] = folderId;
    else delete map[key];
    saveLibrary();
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
    const current = kind === 'ebook' ? folderForEbook(id) : folderForProblem(id);
    title.textContent = kind === 'ebook' ? '移动电子书到文件夹' : '移动题目到文件夹';
    const options = flattenFolders();
    let html = `<button type="button" class="move-option ${current ? '' : 'current'}" data-move-folder="">
      <span>📥</span><span class="move-path">未分类</span>${current ? '' : '<span class="move-check">当前位置</span>'}
    </button>`;
    html += options.map(({ folder, path }) => `<button type="button" class="move-option ${current === folder.id ? 'current' : ''}" data-move-folder="${esc(folder.id)}">
      <span>📁</span><span class="move-path">${esc(path)}</span>${current === folder.id ? '<span class="move-check">当前位置</span>' : ''}
    </button>`).join('');
    html += `<button type="button" class="move-option" data-move-new="1"><span>＋</span><span class="move-path">新建文件夹并移动过去…</span></button>`;
    list.innerHTML = html;
    overlay.classList.add('show');
    overlay.dataset.kind = kind;
    overlay.dataset.id = String(id);
  }

  function closeMoveDialog() {
    $('moveDialogOverlay')?.classList.remove('show');
  }

  function moveItem(kind, id, folderId) {
    assignItem(kind, id, folderId);
    if (folderId) delete library.collapsed[folderId];
    render();
    const name = folderId ? folderPath(folderId) : '未分类';
    toast(`已移动到「${name}」`, 'success');
  }

  function deleteFolder(folderId) {
    const folder = folderById(folderId);
    if (!folder) return;
    const childIds = library.folders.filter(item => item.parentId === folderId).map(item => item.id);
    const extra = childIds.length ? `，其中的 ${childIds.length} 个子文件夹` : '';
    if (!confirm(`确定删除文件夹「${folder.name}」吗？${extra}里的题目和电子书会移到上一级，不会被删除。`)) return;
    const parentId = folder.parentId || null;
    for (const [key, value] of Object.entries(library.problemFolders)) {
      if (value === folderId) {
        if (parentId) library.problemFolders[key] = parentId;
        else delete library.problemFolders[key];
      }
    }
    for (const [key, value] of Object.entries(library.ebookFolders)) {
      if (value === folderId) {
        if (parentId) library.ebookFolders[key] = parentId;
        else delete library.ebookFolders[key];
      }
    }
    for (const child of library.folders) {
      if (child.parentId === folderId) child.parentId = parentId;
    }
    library.folders = library.folders.filter(item => item.id !== folderId);
    delete library.collapsed[folderId];
    if (selectedFolderId === folderId) selectedFolderId = parentId;
    saveLibrary();
    render();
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
  }

  async function importEbookFiles(fileList, targetFolderId) {
    const files = Array.from(fileList || []);
    if (!files.length || importing) return;
    importing = true;
    const button = $('btnImportEbook');
    const originalText = button?.textContent || '导入电子书';
    if (button) { button.disabled = true; button.textContent = '导入中…'; }
    const folderId = targetFolderId === undefined ? selectedFolderId : targetFolderId;
    let importedCount = 0;
    try {
      for (const file of files) {
        if (!/\.(epub|txt|md|markdown)$/i.test(file.name)) {
          toast(`「${file.name}」不是支持的格式（仅支持 EPUB / TXT / MD）`, 'error');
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
          toast(`已导入《${meta.title}》（${meta.chapterCount} 章）`, 'success');
        } catch (error) {
          toast(`导入「${file.name}」失败：${error.message || '未知错误'}`, 'error');
        }
      }
      if (importedCount) {
        saveLibrary();
        render();
      }
    } finally {
      importing = false;
      if (button) { button.disabled = false; button.textContent = originalText; }
    }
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
      render();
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
      }
      return;
    }

    const folderRow = event.target.closest?.('.lib-row[data-folder-id]');
    if (folderRow) {
      const folderId = folderRow.dataset.folderId || '';
      const isUnfiled = folderRow.dataset.unfiled === '1';
      selectedFolderId = isUnfiled ? '' : (folderId || null);
      toggleFolder(folderId);
      return;
    }

    const item = event.target.closest?.('.lib-item');
    if (!item) return;
    if (item.dataset.kind === 'problem') {
      const id = Number(item.dataset.id);
      const problem = (bridge()?.getProblems?.() || []).find(p => p.id === id);
      if (problem) bridge()?.selectProblem?.(problem);
    } else if (item.dataset.kind === 'ebook') {
      openEbook(item.dataset.id);
    }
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
    const row = event.target.closest?.('.lib-row[data-folder-id]');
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
      importEbookFiles(files, folderId);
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
    if (payload.kind === 'problem' && folderId === '') delete library.problemFolders[String(payload.id)];
    else if (payload.kind === 'ebook' && folderId === '') delete library.ebookFolders[String(payload.id)];
    else assignItem(payload.kind, payload.id, folderId || null);
    render();
    const name = folderId ? folderPath(folderId) : '未分类';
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
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if ($('folderDialogOverlay')?.classList.contains('show')) closeFolderDialog();
      else if ($('moveDialogOverlay')?.classList.contains('show')) closeMoveDialog();
    });
  }

  function revealProblem(problemId) {
    let folderId = folderForProblem(problemId);
    let changed = false;
    while (folderId) {
      if (library.collapsed[folderId]) {
        delete library.collapsed[folderId];
        changed = true;
      }
      folderId = folderById(folderId)?.parentId || null;
    }
    if (library.collapsed[UNFILED_KEY] && !folderForProblem(problemId)) {
      delete library.collapsed[UNFILED_KEY];
      changed = true;
    }
    if (changed) saveLibrary();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    loadLibrary();
    bindEvents();
    render();
    loadEbooks();
  }

  window.ATTLibrary = Object.freeze({
    render,
    refreshEbooks: loadEbooks,
    revealProblem,
    openFolderDialog,
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
