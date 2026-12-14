/**
 * CantoFlow — Main Application Controller
 * Manages Live Zoom Monitoring, Sequential Chunk Queue, Upload Analysis,
 * Local Persistence, Markdown Export, and Interactive Demo Mode.
 */

(function () {
  'use strict';

  const STORAGE_SETTINGS_KEY = 'cantoflow_settings_v1';
  const STORAGE_HISTORY_KEY = 'cantoflow_history_v1';

  const DEFAULT_SETTINGS = {
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    customModel: '',
    intervalSec: 45,
    maxFrameWidth: 768,
    thinkingLevel: 'minimal',
    primaryLang: 'cantonese-mix',
    writingStyle: 'formal-tc',
    domainGlossary: '',
    skipGuide: false,
    leftPanePct: 54
  };

  const $ = (id) => document.getElementById(id);
  const { formatSec, estimateCost, getModelPricing } = window.CantoFlowGemini;

  const state = {
    settings: loadSettings(),
    session: createEmptySession(),
    history: loadHistory(),
    capture: null,
    chunkQueue: [],
    isProcessingQueue: false,
    selectedUploadFile: null,
    demoTimers: [],
    isDemoRunning: false,
    previewExpanded: false,
    consecutiveSilentChunks: 0,
    isAutoFinishing: false
  };

  function createEmptyUsage() {
    return {
      inputTokens: 0,
      outputTokens: 0,
      thoughtTokens: 0,
      cachedTokens: 0,
      requests: 0
    };
  }

  function createEmptySession() {
    return {
      id: 'sess_' + Date.now(),
      title: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      durationSec: 0,
      chapters: [],   // [{ id, title, startSec, languages, segments: [{ id, startSec, endSec, text, visualSummary, thumbDataUrl }] }]
      takeaways: [],  // [{ id, startSec, segmentId, tag, point, detail }]
      glossary: [],   // [{ term, explanation }]
      review: null,   // { executive_summary, key_chapters, action_items, review_questions }
      usage: createEmptyUsage()
    };
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      const parsed = raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
      // Auto-migrate deprecated/restricted 2.x models to gemini-3.5-flash-lite
      const migrated = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.5-pro'];
      if (migrated.includes(parsed.model)) {
        parsed.model = 'gemini-3.5-flash-lite';
        try { localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(parsed)); } catch (_) {}
      }
      return parsed;
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettingsToStorage() {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(state.settings));
    } catch (_) {}
  }

  function getActiveModel() {
    if (state.settings.model === 'custom' && state.settings.customModel.trim()) {
      return state.settings.customModel.trim();
    }
    return state.settings.model === 'custom' ? 'gemini-3.5-flash-lite' : state.settings.model;
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function persistCurrentSession() {
    if (!state.session.chapters.length && !state.session.takeaways.length) return;
    state.session.updatedAt = new Date().toISOString();
    if (!state.session.title.trim()) {
      const firstTitle = state.session.chapters[0] && state.session.chapters[0].title;
      state.session.title = firstTitle || `學習筆記 ${new Date().toLocaleDateString('zh-HK')}`;
      $('session-title-input').value = state.session.title;
    }

    // Strip heavy full-res thumbnails when persisting to localStorage to avoid quota overflow
    const lightweight = {
      ...state.session,
      chapters: state.session.chapters.map((ch) => ({
        ...ch,
        segments: ch.segments.map((seg) => ({
          ...seg,
          thumbDataUrl: seg.thumbDataUrl && seg.thumbDataUrl.length < 45000 ? seg.thumbDataUrl : ''
        }))
      }))
    };

    const idx = state.history.findIndex((h) => h.id === lightweight.id);
    if (idx >= 0) {
      state.history[idx] = lightweight;
    } else {
      state.history.unshift(lightweight);
    }

    // Keep up to 30 recent sessions
    if (state.history.length > 30) {
      state.history = state.history.slice(0, 30);
    }

    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(state.history));
    } catch (_) {
      // Fallback: strip all thumbnails if storage is tight
      const minimal = state.history.map((h) => ({
        ...h,
        chapters: h.chapters.map((ch) => ({
          ...ch,
          segments: ch.segments.map((s) => ({ ...s, thumbDataUrl: '' }))
        }))
      }));
      try {
        localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(minimal));
      } catch (_) {}
    }

    renderHistoryList();
  }

  // =========================================================================
  // Utilities & UI Feedback
  // =========================================================================

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function showLiveAlert(msg, type = 'warning') {
    const el = $('live-alert-banner');
    const textEl = $('live-alert-text');
    if (!msg) {
      el.classList.add('hidden');
      if (textEl) textEl.textContent = '';
      return;
    }
    if (textEl) textEl.textContent = msg;
    el.className = `alert-banner ${type === 'error' ? 'error' : type === 'info' ? 'info' : ''}`;
    el.classList.remove('hidden');
  }

  function setStatus(mode, text) {
    const el = $('status-indicator');
    el.className = `status-indicator ${mode}`;
    $('status-text').textContent = text;
  }

  function updateApiDot() {
    const dot = $('api-key-dot');
    const hasKey = !!(state.settings.apiKey && state.settings.apiKey.trim());
    dot.className = `api-dot ${hasKey ? 'ready' : 'missing'}`;
    dot.title = hasKey ? '已設定 Gemini API Key' : '尚未設定 Gemini API Key';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tagClass(tag) {
    switch (tag) {
      case '畫面內容': return 'tag-visual';
      case '定義': return 'tag-def';
      case '行動項目': return 'tag-action';
      case '例子': return 'tag-example';
      default: return 'tag-key';
    }
  }

  // =========================================================================
  // Rendering: Takeaways, Glossary, Transcript, Review, History
  // =========================================================================

  function formatTokensShort(n) {
    const num = Number(n || 0);
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M tok`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}k tok`;
    return `${num} tok`;
  }

  function recordUsage(u) {
    if (!u) return;
    if (!state.session.usage) state.session.usage = createEmptyUsage();
    state.session.usage.inputTokens += Number(u.inputTokens || 0);
    state.session.usage.outputTokens += Number(u.outputTokens || 0);
    state.session.usage.thoughtTokens += Number(u.thoughtTokens || 0);
    state.session.usage.cachedTokens += Number(u.cachedTokens || 0);
    state.session.usage.requests += 1;
    renderUsage();
  }

  function renderUsage() {
    const u = state.session.usage || createEmptyUsage();
    const model = getActiveModel();
    const totalTok = u.inputTokens + u.outputTokens + u.thoughtTokens;
    const { usd, hkd, pricing } = estimateCost(u, model);

    $('usage-tokens-short').textContent = formatTokensShort(totalTok);
    $('usage-hkd-short').textContent = `HK$${hkd < 0.01 && hkd > 0 ? hkd.toFixed(3) : hkd.toFixed(2)}`;
    $('usage-model-badge').textContent = pricing.label || model;
    $('usage-input-val').textContent = u.inputTokens.toLocaleString('en-US');
    $('usage-output-val').textContent = u.outputTokens.toLocaleString('en-US');
    $('usage-thought-val').textContent = u.thoughtTokens.toLocaleString('en-US');
    $('usage-reqs-val').textContent = `${u.requests} 次`;
    $('usage-cost-detail').textContent = `HK$${hkd.toFixed(2)} ($${usd.toFixed(4)} USD)`;

    const tags = [
      `${state.settings.maxFrameWidth || 768}px 截圖${(state.settings.maxFrameWidth || 768) === 768 ? '（省 50%）' : ''}`,
      `${(state.settings.thinkingLevel || 'minimal') === 'minimal' ? 'Minimal 思考（省費）' : 'Low 思考'}`,
      `每 ${state.settings.intervalSec || 45}s 整理`
    ];
    $('usage-savings-tags').innerHTML = tags.map((t) => `<span class="saving-tag">${escapeHtml(t)}</span>`).join('');
  }

  function renderAll() {
    renderTakeaways();
    renderGlossary();
    renderTranscript();
    renderReview();
    renderUsage();
    updateActionButtons();
  }

  function updateActionButtons() {
    const hasContent = state.session.chapters.length > 0;
    $('btn-generate-review').disabled = !hasContent;
    $('btn-copy-md').disabled = !hasContent;
    $('btn-export-md').disabled = !hasContent;
    $('takeaways-count').textContent = String(state.session.takeaways.length);
    $('glossary-count').textContent = String(state.session.glossary.length);
  }

  function renderTakeaways() {
    const list = $('takeaways-list');
    const empty = $('takeaways-empty');
    if (!state.session.takeaways.length) {
      empty.classList.remove('hidden');
      list.innerHTML = '';
      return;
    }
    empty.classList.add('hidden');
    list.innerHTML = state.session.takeaways.map((item) => `
      <article class="takeaway-card">
        <div class="takeaway-meta">
          <span class="tag ${tagClass(item.tag)}">${escapeHtml(item.tag || '重點')}</span>
          <button class="timestamp-btn" data-jump-seg="${escapeHtml(item.segmentId || '')}" title="跳至對應逐字稿段落">
            ${formatSec(item.startSec)}
          </button>
        </div>
        <p class="takeaway-point">${escapeHtml(item.point)}</p>
        ${item.detail ? `<p class="takeaway-detail">${escapeHtml(item.detail)}</p>` : ''}
      </article>
    `).join('');

    list.querySelectorAll('[data-jump-seg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const segId = btn.getAttribute('data-jump-seg');
        const target = document.querySelector(`[data-segment-id="${segId}"]`);
        if (target) {
          switchMobilePane('transcript');
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('highlight');
          setTimeout(() => target.classList.remove('highlight'), 1800);
        }
      });
    });
  }

  function renderGlossary() {
    const list = $('glossary-list');
    const empty = $('glossary-empty');
    if (!state.session.glossary.length) {
      empty.classList.remove('hidden');
      list.innerHTML = '';
      return;
    }
    empty.classList.add('hidden');
    list.innerHTML = state.session.glossary.map((g) => `
      <div class="glossary-card">
        <div class="glossary-term">${escapeHtml(g.term)}</div>
        <p class="glossary-exp">${escapeHtml(g.explanation)}</p>
      </div>
    `).join('');
  }

  function renderTranscript() {
    const container = $('transcript-chapters');
    const empty = $('transcript-empty');
    const query = ($('transcript-search').value || '').trim().toLowerCase();

    if (!state.session.chapters.length) {
      empty.classList.remove('hidden');
      container.innerHTML = '';
      return;
    }
    empty.classList.add('hidden');

    const htmlParts = [];
    for (const ch of state.session.chapters) {
      const matchingSegs = query
        ? ch.segments.filter((s) =>
            (s.text || '').toLowerCase().includes(query) ||
            (s.visualSummary || '').toLowerCase().includes(query) ||
            (ch.title || '').toLowerCase().includes(query)
          )
        : ch.segments;

      if (!matchingSegs.length) continue;

      const langsHtml = (ch.languages || []).map((l) => `<span class="lang-badge">${escapeHtml(l)}</span>`).join('');
      const segsHtml = matchingSegs.map((seg) => `
        <div class="segment-item" data-segment-id="${escapeHtml(seg.id)}">
          <div class="segment-top">
            <span class="segment-time">${formatSec(seg.startSec)}${seg.endSec ? ' – ' + formatSec(seg.endSec) : ''}</span>
          </div>
          <p class="segment-text">${escapeHtml(seg.text)}</p>
          ${(seg.visualSummary || seg.thumbDataUrl) ? `
            <div class="segment-visual-note">
              ${seg.thumbDataUrl ? `<img class="segment-thumb" src="${seg.thumbDataUrl}" alt="擷取畫面" data-caption="${escapeHtml(seg.visualSummary || formatSec(seg.startSec) + ' 畫面截圖')}" />` : ''}
              <div class="segment-visual-text">
                <span class="segment-visual-label">畫面內容</span>
                ${escapeHtml(seg.visualSummary || '已擷取此段畫面截圖')}
              </div>
            </div>
          ` : ''}
        </div>
      `).join('');

      htmlParts.push(`
        <section class="chapter-block">
          <div class="chapter-heading">
            <h3 class="chapter-title">
              <span class="chapter-time">${formatSec(ch.startSec)}</span>
              <span>${escapeHtml(ch.title)}</span>
            </h3>
            <div class="lang-badges">${langsHtml}</div>
          </div>
          ${segsHtml}
        </section>
      `);
    }

    container.innerHTML = htmlParts.length
      ? htmlParts.join('')
      : '<div class="empty-state compact"><p>找不到符合搜尋關鍵字的逐字稿內容。</p></div>';

    container.querySelectorAll('.segment-thumb').forEach((img) => {
      img.addEventListener('click', () => {
        openLightbox(img.src, img.getAttribute('data-caption') || '');
      });
    });
  }

  function renderReview() {
    const empty = $('review-empty');
    const content = $('review-content');
    const r = state.session.review;
    if (!r) {
      empty.classList.remove('hidden');
      content.classList.add('hidden');
      content.innerHTML = '';
      return;
    }

    empty.classList.add('hidden');
    content.classList.remove('hidden');

    const chaptersHtml = (r.key_chapters || []).map((c) => `
      <div style="margin-bottom:12px;">
        <div style="font-weight:700; margin-bottom:4px;">${escapeHtml(c.title)}</div>
        <p>${escapeHtml(c.summary)}</p>
        ${c.bullets && c.bullets.length ? `<ul>${c.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>` : ''}
      </div>
    `).join('');

    const actionsHtml = (r.action_items && r.action_items.length)
      ? `<div class="review-section"><h3>行動項目與跟進事項</h3><ul>${r.action_items.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul></div>`
      : '';

    const quizHtml = (r.review_questions && r.review_questions.length)
      ? `<div class="review-section"><h3>自我複習問答</h3>${r.review_questions.map((q, i) => `
          <div class="quiz-card">
            <div class="quiz-q">Q${i + 1}. ${escapeHtml(q.question)}</div>
            <div class="quiz-a">${escapeHtml(q.answer)}</div>
          </div>
        `).join('')}</div>`
      : '';

    content.innerHTML = `
      <div class="review-section">
        <h3>核心摘要</h3>
        <p>${escapeHtml(r.executive_summary)}</p>
      </div>
      <div class="review-section">
        <h3>主題章節回顧</h3>
        ${chaptersHtml}
      </div>
      ${actionsHtml}
      ${quizHtml}
    `;
  }

  function renderHistoryList() {
    const list = $('history-list');
    const empty = $('history-empty');
    const badge = $('history-count-badge');

    badge.textContent = String(state.history.length);
    badge.classList.toggle('hidden', state.history.length === 0);

    if (!state.history.length) {
      empty.classList.remove('hidden');
      list.innerHTML = '';
      return;
    }

    empty.classList.add('hidden');
    list.innerHTML = state.history.map((item) => {
      const segCount = (item.chapters || []).reduce((acc, c) => acc + (c.segments ? c.segments.length : 0), 0);
      const dateStr = new Date(item.updatedAt || item.createdAt).toLocaleString('zh-HK', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      return `
        <div class="history-card">
          <div class="history-info">
            <div class="history-title">${escapeHtml(item.title || '未命名筆記')}</div>
            <div class="history-meta">
              <span>${dateStr}</span>
              <span>${(item.chapters || []).length} 個主題段落</span>
              <span>${(item.takeaways || []).length} 條重點</span>
              <span>${segCount} 段逐字稿</span>
            </div>
          </div>
          <div class="history-actions">
            <button class="btn btn-xs btn-secondary" data-open-history="${escapeHtml(item.id)}">開啟</button>
            <button class="btn btn-xs btn-ghost" data-del-history="${escapeHtml(item.id)}">刪除</button>
          </div>
        </div>
      `;
    }).join('');

    list.querySelectorAll('[data-open-history]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-open-history');
        const found = state.history.find((h) => h.id === id);
        if (!found) return;
        stopDemoIfRunning();
        state.session = JSON.parse(JSON.stringify(found));
        $('session-title-input').value = state.session.title || '';
        $('session-timer').textContent = formatSec(state.session.durationSec || 0);
        renderAll();
        switchMainMode('live');
        showToast(`已載入「${state.session.title}」`);
      });
    });

    list.querySelectorAll('[data-del-history]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-del-history');
        state.history = state.history.filter((h) => h.id !== id);
        try {
          localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(state.history));
        } catch (_) {}
        renderHistoryList();
        showToast('已刪除該筆紀錄');
      });
    });
  }

  // =========================================================================
  // Integrating AI Results into Current Session
  // =========================================================================

  function mergeLiveChunkResult(result, chunk) {
    if (!result || result.is_silence) return;

    const segId = 'seg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const thumb = chunk.frames && chunk.frames.length
      ? chunk.frames[chunk.frames.length - 1].dataUrl
      : '';

    const topicTitle = (result.topic_title || '').trim() || '課堂重點段落';
    const langs = Array.isArray(result.detected_languages) && result.detected_languages.length
      ? result.detected_languages
      : ['廣東話'];

    const lastChapter = state.session.chapters[state.session.chapters.length - 1];
    const shouldCreateChapter =
      !lastChapter ||
      result.is_new_topic ||
      (topicTitle && lastChapter.title !== topicTitle && lastChapter.segments.length >= 4);

    let targetChapter;
    if (shouldCreateChapter) {
      targetChapter = {
        id: 'ch_' + Date.now(),
        title: topicTitle,
        startSec: chunk.startSec,
        languages: langs,
        segments: []
      };
      state.session.chapters.push(targetChapter);
    } else {
      targetChapter = lastChapter;
      const mergedLangs = new Set([...(targetChapter.languages || []), ...langs]);
      targetChapter.languages = Array.from(mergedLangs);
    }

    if (result.transcript_paragraph && result.transcript_paragraph.trim()) {
      targetChapter.segments.push({
        id: segId,
        startSec: chunk.startSec,
        endSec: chunk.endSec,
        text: result.transcript_paragraph.trim(),
        visualSummary: (result.visual_summary || '').trim(),
        thumbDataUrl: thumb
      });
    }

    if (Array.isArray(result.live_takeaways)) {
      for (const tk of result.live_takeaways) {
        if (!tk || !tk.point) continue;
        state.session.takeaways.push({
          id: 'tk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
          startSec: chunk.startSec,
          segmentId: segId,
          tag: tk.tag || '重點',
          point: tk.point.trim(),
          detail: (tk.detail || '').trim()
        });
      }
    }

    if (Array.isArray(result.glossary)) {
      for (const g of result.glossary) {
        if (!g || !g.term || !g.explanation) continue;
        const exists = state.session.glossary.some(
          (item) => item.term.toLowerCase() === g.term.trim().toLowerCase()
        );
        if (!exists) {
          state.session.glossary.push({
            term: g.term.trim(),
            explanation: g.explanation.trim()
          });
        }
      }
    }

    state.session.durationSec = Math.max(state.session.durationSec, chunk.endSec || 0);
    renderAll();
    persistCurrentSession();

    // Auto-scroll to latest content gently
    const tScroll = $('transcript-scroll');
    tScroll.scrollTop = tScroll.scrollHeight;
    const pTakeaways = $('panel-takeaways');
    pTakeaways.scrollTop = pTakeaways.scrollHeight;
  }

  function getRecentContextSnippet() {
    const allSegs = [];
    for (const ch of state.session.chapters) {
      for (const s of ch.segments) {
        allSegs.push(s.text);
      }
    }
    return allSegs.slice(-2).join('\n');
  }

  async function processChunkQueue() {
    if (state.isProcessingQueue) return;
    state.isProcessingQueue = true;

    while (state.chunkQueue.length > 0) {
      const chunk = state.chunkQueue.shift();
      $('processing-indicator').classList.remove('hidden');
      $('processing-text').textContent = `正在分析 ${formatSec(chunk.startSec)} – ${formatSec(chunk.endSec)}（音訊${chunk.frames.length ? ' ＋ ' + chunk.frames.length + ' 張畫面' : ''}）...`;

      try {
        const lastCh = state.session.chapters[state.session.chapters.length - 1];
        const { data: result, usage } = await window.CantoFlowGemini.analyzeLiveChunk({
          apiKey: state.settings.apiKey,
          model: getActiveModel(),
          audioBlob: chunk.audioBlob,
          audioMimeType: chunk.mimeType,
          frames: chunk.frames,
          startSec: chunk.startSec,
          endSec: chunk.endSec,
          recentContext: getRecentContextSnippet(),
          currentChapterTitle: lastCh ? lastCh.title : '',
          primaryLang: state.settings.primaryLang,
          writingStyle: state.settings.writingStyle,
          domainGlossary: state.settings.domainGlossary,
          thinkingLevel: state.settings.thinkingLevel || 'minimal'
        });
        recordUsage(usage);
        if (result && result.is_silence) {
          state.consecutiveSilentChunks += 1;
          if (
            $('toggle-auto-finish').checked &&
            state.capture &&
            state.session.chapters.length > 0 &&
            state.consecutiveSilentChunks >= 2
          ) {
            triggerAutoFinish('ai-silence');
          }
        } else {
          state.consecutiveSilentChunks = 0;
          mergeLiveChunkResult(result, chunk);
        }
      } catch (err) {
        showLiveAlert(`本段分析失敗：${err.message}`, 'error');
      }
    }

    $('processing-indicator').classList.add('hidden');
    state.isProcessingQueue = false;
  }

  // =========================================================================
  // Live Capture Lifecycle
  // =========================================================================

  function handleStartLiveClick() {
    stopDemoIfRunning();

    if (!state.settings.apiKey || !state.settings.apiKey.trim()) {
      showToast('請先填入你的 Gemini API Key，或點右上角「體驗示範」先試看效果');
      openSettingsModal();
      return;
    }

    if (state.settings.skipGuide) {
      startRealCapture();
    } else {
      $('capture-guide-modal').classList.remove('hidden');
    }
  }

  async function startRealCapture() {
    $('capture-guide-modal').classList.add('hidden');
    showLiveAlert('');
    state.consecutiveSilentChunks = 0;
    state.isAutoFinishing = false;

    const muteLocal = $('toggle-mute-local').checked;
    const autoFinish = $('toggle-auto-finish').checked;

    const capture = new window.CantoFlowCapture.SessionCapture({
      intervalSec: state.settings.intervalSec,
      maxFrameWidth: state.settings.maxFrameWidth || 768,
      captureVision: $('toggle-vision').checked,
      includeMic: $('toggle-mic').checked,
      suppressLocalAudio: muteLocal,
      autoFinishOnSilence: autoFinish,
      silenceThresholdSec: 75,
      videoElement: $('live-video-preview'),
      onAudioLevel: (lvl) => {
        $('audio-meter-fill').style.width = `${lvl}%`;
      },
      onFrameCaptured: (_frame, total) => {
        $('capture-stats').textContent = `監看中 · 已擷取 ${total} 張畫面`;
      },
      onCountdownTick: (elapsed, remaining, total) => {
        $('session-timer').textContent = formatSec(elapsed);
        $('chunk-countdown').textContent = `${remaining}s`;
        const pct = Math.min(100, Math.round(((total - remaining) / total) * 100));
        $('chunk-progress-bar').style.width = `${pct}%`;
      },
      onSilenceProgress: (silentSec, thresholdSec) => {
        if (silentSec >= 15) {
          const left = Math.max(0, thresholdSec - silentSec);
          $('capture-stats').textContent = `偵測到靜音 · ${left}s 後自動結束並整理`;
        } else if (silentSec === 0 && state.capture) {
          $('capture-stats').textContent = `監看中 · 已擷取 ${state.capture.totalFramesCaptured} 張畫面`;
        }
      },
      onAutoSilenceTriggered: () => {
        triggerAutoFinish('audio-silence');
      },
      onWarning: (msg) => {
        showLiveAlert(msg, 'warning');
      },
      onChunkReady: (chunk) => {
        state.chunkQueue.push(chunk);
        processChunkQueue();
      },
      onEnded: () => {
        finishLiveUiState();
        showToast('畫面分享已結束，正在完成最後一段整理...');
      }
    });

    try {
      await capture.start();
      state.capture = capture;

      setStatus('recording', muteLocal ? '背景靜音監看中' : '監看錄音中');
      $('btn-start-live').classList.add('hidden');
      $('btn-pause-live').classList.remove('hidden');
      $('btn-stop-live').classList.remove('hidden');
      $('btn-snap-now').disabled = false;
      $('btn-flush-now').disabled = false;
      $('preview-empty-hint').classList.add('hidden');
      $('chunk-progress-wrap').classList.remove('hidden');
      $('capture-stats').textContent = muteLocal ? '靜音看片中 · 等待畫面變化' : '監看中 · 等待畫面變化';

      // Auto-expand preview briefly so user confirms the right Zoom window is captured
      setPreviewExpanded(true);
      if (muteLocal) {
        showLiveAlert('已啟用「背景靜音看片」：所選 Zoom 分頁在你的電腦不會出聲，AI 正在背景替你收音與截圖。', 'info');
      }
      showToast(muteLocal ? '已開始背景靜音監看 Zoom 分頁！' : '已開始監看 Zoom 聲音與畫面！');
    } catch (err) {
      if (err && err.name === 'NotAllowedError') {
        showToast('已取消選擇分享畫面');
      } else {
        showLiveAlert(`啟動監看失敗：${err.message || err}`, 'error');
      }
    }
  }

  async function triggerAutoFinish(_reason) {
    if (state.isAutoFinishing) return;
    state.isAutoFinishing = true;

    showLiveAlert('偵測到 Zoom 錄影／短片已播放完畢，正在自動收工並為你生成完整重點回顧...', 'info');
    showToast('偵測到播完靜音，正在自動收工並整理重點回顧！');

    if (state.capture) {
      await state.capture.stop(false);
      finishLiveUiState();
    }

    // Wait cleanly for any in-flight chunk analysis to complete before synthesizing full review
    let waitLoops = 0;
    while ((state.isProcessingQueue || state.chunkQueue.length > 0) && waitLoops < 90) {
      await new Promise((r) => setTimeout(r, 500));
      waitLoops += 1;
    }

    if (state.session.chapters.length > 0) {
      await handleGenerateReview();
      showLiveAlert('AI 已自動替你看完並整理完成！左側已為你開啟「完整回顧」，右側為完整分段繁體書面語逐字稿。', 'info');
    }

    state.isAutoFinishing = false;
  }

  function finishLiveUiState() {
    state.capture = null;
    setStatus('idle', '待機中');
    $('btn-start-live').classList.remove('hidden');
    $('btn-pause-live').classList.add('hidden');
    $('btn-pause-live').textContent = '暫停';
    $('btn-stop-live').classList.add('hidden');
    $('btn-snap-now').disabled = true;
    $('btn-flush-now').disabled = true;
    $('chunk-progress-wrap').classList.add('hidden');
    $('preview-empty-hint').classList.remove('hidden');
    setPreviewExpanded(false);
    $('audio-meter-fill').style.width = '0%';
    $('capture-stats').textContent = '已結束監看';
  }

  async function stopRealCapture() {
    if (!state.capture) return;
    $('btn-stop-live').disabled = true;
    await state.capture.stop(true);
    $('btn-stop-live').disabled = false;
    finishLiveUiState();
    showToast('已停止監看並整理最後一段內容');
  }

  function setPreviewExpanded(expanded) {
    state.previewExpanded = expanded;
    $('monitor-preview-wrap').classList.toggle('hidden', !expanded);
    $('btn-toggle-preview').textContent = expanded ? '收合畫面' : '展開畫面';
  }

  // =========================================================================
  // Generate Full Review
  // =========================================================================

  async function handleGenerateReview() {
    if (!state.session.chapters.length) return;

    // In demo mode without API key, populate the curated demo review immediately
    if (!state.settings.apiKey || !state.settings.apiKey.trim()) {
      if (state.session.id.startsWith('demo_')) {
        state.session.review = DEMO_REVIEW_DATA;
        recordUsage({ inputTokens: 1620, outputTokens: 640, thoughtTokens: 140 });
        renderReview();
        switchLeftSubtab('review');
        showToast('已生成示範課程的完整重點回顧！');
        return;
      }
      showToast('需要設定 Gemini API Key 才能生成 AI 重點回顧');
      openSettingsModal();
      return;
    }

    const btn = $('btn-generate-review');
    btn.disabled = true;
    btn.textContent = '整理回顧中...';
    switchLeftSubtab('review');

    try {
      const { data: review, usage } = await window.CantoFlowGemini.generateSessionReview({
        apiKey: state.settings.apiKey,
        model: getActiveModel(),
        sessionTitle: state.session.title,
        chapters: state.session.chapters,
        glossary: state.session.glossary
      });
      state.session.review = review;
      recordUsage(usage);
      renderReview();
      persistCurrentSession();
      showToast('完整重點回顧已生成！');
    } catch (err) {
      showLiveAlert(`生成重點回顧失敗：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '生成重點回顧';
    }
  }

  // =========================================================================
  // Offline Video / Zoom Recording Upload Analysis
  // =========================================================================

  function setSelectedUploadFile(file) {
    state.selectedUploadFile = file;
    $('upload-result-banner').classList.add('hidden');
    if (!file) {
      $('upload-file-card').classList.add('hidden');
      $('dropzone').classList.remove('hidden');
      return;
    }
    $('dropzone').classList.add('hidden');
    $('upload-file-card').classList.remove('hidden');
    $('upload-file-name').textContent = file.name;
    const sizeMb = (file.size / 1024 / 1024).toFixed(2);
    $('upload-file-meta').textContent = `${file.type || '影音檔案'} · ${sizeMb} MB`;
  }

  async function handleAnalyzeUpload() {
    const file = state.selectedUploadFile;
    if (!file) return;

    if (!state.settings.apiKey || !state.settings.apiKey.trim()) {
      showToast('請先設定 Gemini API Key 才能分析影片或錄音檔');
      openSettingsModal();
      return;
    }

    $('btn-analyze-file').disabled = true;
    $('btn-clear-file').disabled = true;
    $('upload-progress').classList.remove('hidden');
    $('upload-result-banner').classList.add('hidden');

    try {
      const videoFps = Number($('select-video-fps').value) || 0.5;
      const { data, usage } = await window.CantoFlowGemini.analyzeUploadedFile({
        apiKey: state.settings.apiKey,
        model: getActiveModel(),
        file,
        contextHint: $('upload-context-hint').value || '',
        videoFps,
        primaryLang: state.settings.primaryLang,
        writingStyle: state.settings.writingStyle,
        domainGlossary: state.settings.domainGlossary,
        onProgress: (msg) => {
          $('upload-progress-text').textContent = msg;
        }
      });

      // Convert result into a full session and open it in the main workspace
      const newSess = createEmptySession();
      newSess.title = data.suggested_title || file.name.replace(/\.[^.]+$/, '');
      if (usage) {
        newSess.usage = {
          inputTokens: usage.inputTokens || 0,
          outputTokens: usage.outputTokens || 0,
          thoughtTokens: usage.thoughtTokens || 0,
          cachedTokens: usage.cachedTokens || 0,
          requests: 1
        };
      }

      for (const ch of data.chapters || []) {
        const chObj = {
          id: 'ch_' + Math.random().toString(36).slice(2, 8),
          title: ch.title || '章節內容',
          startSec: ch.start_seconds || 0,
          languages: ch.detected_languages || ['廣東話'],
          segments: []
        };
        let firstSegId = '';
        for (const seg of ch.segments || []) {
          const segId = 'seg_' + Math.random().toString(36).slice(2, 8);
          if (!firstSegId) firstSegId = segId;
          chObj.segments.push({
            id: segId,
            startSec: seg.start_seconds || ch.start_seconds || 0,
            endSec: 0,
            text: seg.transcript_paragraph || '',
            visualSummary: seg.visual_summary || '',
            thumbDataUrl: ''
          });
          newSess.durationSec = Math.max(newSess.durationSec, seg.start_seconds || 0);
        }
        newSess.chapters.push(chObj);

        for (const tk of ch.takeaways || []) {
          newSess.takeaways.push({
            id: 'tk_' + Math.random().toString(36).slice(2, 8),
            startSec: ch.start_seconds || 0,
            segmentId: firstSegId,
            tag: tk.tag || '重點',
            point: tk.point || '',
            detail: tk.detail || ''
          });
        }
      }

      newSess.glossary = data.glossary || [];
      newSess.review = data.review || null;

      state.session = newSess;
      $('session-title-input').value = newSess.title;
      $('session-timer').textContent = formatSec(newSess.durationSec);
      renderAll();
      persistCurrentSession();

      switchMainMode('live');
      if (newSess.review) {
        switchLeftSubtab('review');
      }
      showToast(`已完成「${newSess.title}」的影片分析與重點回顧！`);
      setSelectedUploadFile(null);
    } catch (err) {
      const banner = $('upload-result-banner');
      banner.textContent = `分析失敗：${err.message}`;
      banner.className = 'alert-banner error';
      banner.classList.remove('hidden');
    } finally {
      $('btn-analyze-file').disabled = false;
      $('btn-clear-file').disabled = false;
      $('upload-progress').classList.add('hidden');
    }
  }

  // =========================================================================
  // Markdown Export & Clipboard
  // =========================================================================

  function buildMarkdownDocument() {
    const s = state.session;
    const lines = [];
    lines.push(`# ${s.title || '粵聽筆記學習紀錄'}`);
    lines.push(`> 建立時間：${new Date(s.createdAt).toLocaleString('zh-HK')} ｜ 整理風格：繁體書面語\n`);

    if (s.review) {
      lines.push('## 核心摘要');
      lines.push(s.review.executive_summary + '\n');

      if (s.review.key_chapters && s.review.key_chapters.length) {
        lines.push('## 重點回顧');
        for (const c of s.review.key_chapters) {
          lines.push(`### ${c.title}`);
          lines.push(c.summary);
          for (const b of c.bullets || []) {
            lines.push(`- ${b}`);
          }
          lines.push('');
        }
      }

      if (s.review.action_items && s.review.action_items.length) {
        lines.push('## 行動項目');
        for (const a of s.review.action_items) {
          lines.push(`- [ ] ${a}`);
        }
        lines.push('');
      }
    } else if (s.takeaways.length) {
      lines.push('## 即時重點摘要');
      for (const tk of s.takeaways) {
        lines.push(`- **[${tk.tag} · ${formatSec(tk.startSec)}]** ${tk.point}${tk.detail ? ' — ' + tk.detail : ''}`);
      }
      lines.push('');
    }

    if (s.glossary.length) {
      lines.push('## 名詞速解');
      for (const g of s.glossary) {
        lines.push(`- **${g.term}**：${g.explanation}`);
      }
      lines.push('');
    }

    lines.push('## 分段逐字稿');
    for (const ch of s.chapters) {
      lines.push(`### [${formatSec(ch.startSec)}] ${ch.title}`);
      for (const seg of ch.segments) {
        lines.push(`**[${formatSec(seg.startSec)}]** ${seg.text}`);
        if (seg.visualSummary) {
          lines.push(`> 畫面內容：${seg.visualSummary}`);
        }
        lines.push('');
      }
    }

    if (s.review && s.review.review_questions && s.review.review_questions.length) {
      lines.push('## 自我複習問答');
      s.review.review_questions.forEach((q, idx) => {
        lines.push(`${idx + 1}. **${q.question}**\n   - 參考答案：${q.answer}`);
      });
    }

    return lines.join('\n');
  }

  async function handleCopyMarkdown() {
    const md = buildMarkdownDocument();
    try {
      await navigator.clipboard.writeText(md);
      showToast('已複製完整 Markdown 筆記至剪貼簿！');
    } catch (_) {
      showToast('複製失敗，請改用「匯出 .md」下載檔案');
    }
  }

  function handleExportMarkdown() {
    const md = buildMarkdownDocument();
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (state.session.title || 'cantoflow-notes').replace(/[\\/:*?"<>|]/g, '_');
    a.href = url;
    a.download = `${safeName}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已下載 ${safeName}.md`);
  }

  // =========================================================================
  // Interactive Realistic HK Cantonese + English Demo Mode (No API Key Needed)
  // =========================================================================

  function renderSlideGraphic(title, bullets, badgeText) {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#0F766E';
    ctx.fillRect(0, 0, 640, 8);
    ctx.fillStyle = 'rgba(204, 251, 241, 0.14)';
    ctx.fillRect(36, 36, 175, 28);
    ctx.fillStyle = '#5EEAD4';
    ctx.font = '600 14px sans-serif';
    ctx.fillText(badgeText, 48, 55);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 26px sans-serif';
    ctx.fillText(title, 36, 112);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '400 17px sans-serif';
    bullets.forEach((b, i) => {
      ctx.fillText('•  ' + b, 42, 165 + i * 44);
    });

    ctx.fillStyle = '#64748B';
    ctx.font = '400 12px sans-serif';
    ctx.fillText('Zoom 共享投影片模擬截圖 · CantoFlow 視覺監看', 36, 334);
    return c.toDataURL('image/jpeg', 0.8);
  }

  const DEMO_REVIEW_DATA = {
    executive_summary: '本節 Zoom 課程講解企業導入 RAG（Retrieval-Augmented Generation）系統的核心架構與成本控制策略。講師指出在真實商業場景中，與其直接對大型語言模型進行高成本的 Fine-tuning，更應優先建立向量檢索知識庫，並配合短片示範了香港客服系統處理廣東話混合英文查詢的實際流程。',
    key_chapters: [
      {
        title: '為何企業優先選擇 RAG 而非 Fine-tuning',
        summary: '比較兩種 AI 客製化路線在更新速度、幻覺控制與維護成本上的差異。',
        bullets: [
          'RAG 讓模型先查閱最新內部文件再作答，大幅降低胡亂編造（Hallucination）的風險。',
          '公司政策或價目表更新時，只需更新知識庫，無需重新訓練模型。'
        ]
      },
      {
        title: '短片示範：三語客服 RAG 工作流程',
        summary: '課堂中播放的 2 分鐘示範短片，呈現用戶以廣東話夾雜英文提問後的檢索與回應步驟。',
        bullets: [
          '系統先將查詢轉換為語意向量（Embedding），於 Vector DB 找出最相關的三段政策條文。',
          'Prompt 強制要求回答附上來源頁碼，確保合規與可追溯性。'
        ]
      }
    ],
    action_items: [
      '下週三課前閱讀講師上傳的 Chunking Strategy 參考文章。',
      '準備 5 條自己工作領域常見的中英夾雜問題，供下節課實作測試。'
    ],
    review_questions: [
      {
        question: '當公司每週都會更新產品價格表時，為何 RAG 比 Fine-tuning 更合適？',
        answer: '因為 RAG 只需即時替換知識庫文件即可反映最新價格，不需耗時及高昂費用重新微調模型權重。'
      },
      {
        question: '示範短片中如何解決 AI 回答難以查證的問題？',
        answer: '透過在檢索階段保留文件來源 metadata，並於系統提示詞要求 AI 在答案旁標註引用頁碼。'
      }
    ]
  };

  function stopDemoIfRunning() {
    state.demoTimers.forEach((t) => clearTimeout(t));
    state.demoTimers = [];
    state.isDemoRunning = false;
  }

  function runDemoSimulation() {
    if (state.capture) {
      showToast('請先停止目前的實時監看再執行示範');
      return;
    }
    stopDemoIfRunning();
    switchMainMode('live');
    switchLeftSubtab('takeaways');

    state.isDemoRunning = true;
    state.session = createEmptySession();
    state.session.id = 'demo_' + Date.now();
    state.session.title = '【示範】企業 AI 與 RAG 實戰課（廣東話＋英文）';
    $('session-title-input').value = state.session.title;
    renderAll();

    setStatus('demo', '示範播放中');
    showLiveAlert('目前為免 API Key 示範模式：模擬老師以廣東話夾雜英文在 Zoom 上課並播放示範短片，AI 自動轉為流暢繁體書面語。', 'info');

    const slide1 = renderSlideGraphic(
      'RAG vs Fine-tuning 企業落地比較',
      [
        '知識更新速度：RAG 即時更新 vs Fine-tuning 需重訓',
        '幻覺控制：RAG 附上引用來源，易於審計',
        '初期成本：RAG 門檻低，適合中小企快速驗證'
      ],
      'SLIDE 04 · ZOOM 畫面'
    );

    const slide2 = renderSlideGraphic(
      '示範短片：三語客服查詢流程',
      [
        '1. 客戶提問（粵語＋英文產品代號）',
        '2. Embedding 語意檢索 Top-3 內部條文',
        '3. 生成清晰繁體書面語回覆並附出處頁碼'
      ],
      'VIDEO CLIP · 01:12'
    );

    const steps = [
      {
        delay: 400,
        sec: 25,
        chunk: { startSec: 0, endSec: 25, frames: [{ dataUrl: slide1 }] },
        result: {
          is_silence: false,
          detected_languages: ['廣東話', '英文'],
          is_new_topic: true,
          topic_title: '為何企業優先選擇 RAG 而非 Fine-tuning',
          transcript_paragraph: '大家好，今天這節課我們討論許多香港企業導入 AI 時最常遇到的抉擇：究竟應該選擇 RAG，還是直接對模型進行 Fine-tuning？簡單來說，如果你的公司資料每星期都會變動，例如價目表、條款或內部指引，直接做 Fine-tuning 不但成本高，而且資料一更新就必須重新訓練；相反，採用 RAG 架構就像讓 AI 在回答前先翻閱最新的參考書，既能確保資訊準確，也能大幅減少模型胡亂編造的情況。',
          visual_summary: '投影片第 4 頁列出 RAG 與 Fine-tuning 在知識更新速度、幻覺控制與初期成本三方面的對比表格。',
          live_takeaways: [
            { tag: '重點', point: '資料頻繁變動的商業場景，應優先採用 RAG 而非 Fine-tuning', detail: 'RAG 只需更新外部知識庫文件即可生效，無需重訓模型。' },
            { tag: '畫面內容', point: '投影片對比了更新速度、幻覺控制與初期成本三項核心指標' }
          ],
          glossary: [
            { term: 'RAG (Retrieval-Augmented Generation)', explanation: '檢索增強生成：讓 AI 先從指定資料庫搜尋相關內容，再根據真實資料整理回答的技術。' },
            { term: 'Fine-tuning', explanation: '模型微調：使用特定資料集額外訓練模型參數，適合固定風格或特定任務，但不利於頻繁更新事實。' }
          ]
        }
      },
      {
        delay: 2800,
        sec: 55,
        chunk: { startSec: 25, endSec: 55, frames: [{ dataUrl: slide2 }] },
        result: {
          is_silence: false,
          detected_languages: ['廣東話', '普通話', '英文'],
          is_new_topic: true,
          topic_title: '短片示範：三語客服 RAG 運作流程',
          transcript_paragraph: '接下來我會在 Zoom 裡播放一段兩分鐘的實戰示範短片，讓大家看看實際系統如何運作。在影片中，一位客戶用廣東話夾雜英文型號查詢保固條款，系統會先透過 Embedding 把問題轉成語意向量，再到 Vector Database 找出最貼近的三段條文，最後才交由語言模型整合成禮貌清晰的書面語回覆，並且在每句重點後方標示參考手冊的頁碼，方便客服同事即時核對。',
          visual_summary: 'Zoom 畫面正在播放系統示範短片，展示輸入三語提問後，右側自動檢索出 3 份 PDF 政策片段並高亮引用頁碼的過程。',
          live_takeaways: [
            { tag: '畫面內容', point: '短片展示了三語提問 → 語意向量檢索 Top-3 條文 → 附頁碼回覆的完整流程' },
            { tag: '例子', point: '即使查詢混雜廣東話口語與英文型號，語意檢索仍能準確配對內部政策文件' }
          ],
          glossary: [
            { term: 'Embedding（語意向量）', explanation: '將文字轉換為一組代表語意的數字向量，使系統能按「意思相近」而非單純關鍵字搜尋資料。' }
          ]
        }
      },
      {
        delay: 5200,
        sec: 85,
        chunk: { startSec: 55, endSec: 85, frames: [] },
        result: {
          is_silence: false,
          detected_languages: ['廣東話', '英文'],
          is_new_topic: false,
          topic_title: '短片示範：三語客服 RAG 運作流程',
          transcript_paragraph: '提醒大家下星期三上課前，請先閱讀我放在課程資料夾裡關於 Chunking Strategy 的文章，並且每個人準備五條自己日常工作最常碰到的中英夾雜問題，下節課我們會直接在課堂上實作測試，看看哪種分段方式檢索效果最好。',
          visual_summary: '',
          live_takeaways: [
            { tag: '行動項目', point: '下週三課前閱讀 Chunking Strategy 文章，並準備 5 條工作常見中英夾雜問題供實作測試' }
          ],
          glossary: [
            { term: 'Chunking Strategy', explanation: '文件切分策略：決定把長文件切成多長、如何分段存進資料庫，會直接影響 AI 搜尋的精準度。' }
          ]
        }
      }
    ];

    const demoUsages = [
      { inputTokens: 1680, outputTokens: 420, thoughtTokens: 35 },
      { inputTokens: 1920, outputTokens: 450, thoughtTokens: 40 },
      { inputTokens: 1580, outputTokens: 310, thoughtTokens: 25 }
    ];

    steps.forEach((step, idx) => {
      const t = setTimeout(() => {
        $('session-timer').textContent = formatSec(step.sec);
        recordUsage(demoUsages[idx]);
        mergeLiveChunkResult(step.result, step.chunk);
        if (idx === steps.length - 1) {
          state.isDemoRunning = false;
          setStatus('idle', '示範完成');
          showToast('示範完成！可點擊右上角 HK$ 計數器查看 Token 明細，或按「生成重點回顧」');
        }
      }, step.delay);
      state.demoTimers.push(t);
    });
  }

  // =========================================================================
  // Navigation, Modals, and Event Binding
  // =========================================================================

  function switchMainMode(mode) {
    ['live', 'upload', 'history'].forEach((m) => {
      $(`tab-${m}`).classList.toggle('active', m === mode);
      $(`tab-${m}`).setAttribute('aria-selected', String(m === mode));
      $(`view-${m}`).classList.toggle('hidden', m !== mode);
      $(`view-${m}`).classList.toggle('active', m === mode);
    });
  }

  function switchLeftSubtab(tab) {
    ['takeaways', 'glossary', 'review'].forEach((t) => {
      $(`subtab-${t}`).classList.toggle('active', t === tab);
      $(`panel-${t}`).classList.toggle('hidden', t !== tab);
    });
  }

  function switchMobilePane(pane) {
    document.querySelectorAll('.mobile-pane-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-pane') === pane);
    });
    $('pane-insights').classList.toggle('active-mobile-pane', pane === 'insights');
    $('pane-transcript').classList.toggle('active-mobile-pane', pane === 'transcript');
  }

  function openSettingsModal() {
    $('input-api-key').value = state.settings.apiKey || '';
    $('select-model').value = state.settings.model || 'gemini-3.5-flash-lite';
    $('input-custom-model').value = state.settings.customModel || '';
    $('input-custom-model').classList.toggle('hidden', state.settings.model !== 'custom');
    $('select-interval').value = String(state.settings.intervalSec || 45);
    $('select-frame-width').value = String(state.settings.maxFrameWidth || 768);
    $('select-thinking-level').value = state.settings.thinkingLevel || 'minimal';
    $('select-primary-lang').value = state.settings.primaryLang || 'cantonese-mix';
    $('select-writing-style').value = state.settings.writingStyle || 'formal-tc';
    $('input-domain-glossary').value = state.settings.domainGlossary || '';
    $('api-test-result').classList.add('hidden');
    $('settings-modal').classList.remove('hidden');
  }

  function openLightbox(src, caption) {
    $('lightbox-img').src = src;
    $('lightbox-caption').textContent = caption;
    $('lightbox-modal').classList.remove('hidden');
  }

  function bindEvents() {
    // Token & HKD usage popover toggle
    $('btn-usage-pill').addEventListener('click', (e) => {
      e.stopPropagation();
      renderUsage();
      $('usage-popover').classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      const pop = $('usage-popover');
      if (!pop.classList.contains('hidden') && !pop.contains(e.target) && e.target !== $('btn-usage-pill')) {
        pop.classList.add('hidden');
      }
    });

    // Top mode tabs
    document.querySelectorAll('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMainMode(btn.getAttribute('data-mode')));
    });

    // Left sub-tabs
    document.querySelectorAll('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchLeftSubtab(btn.getAttribute('data-subtab')));
    });

    // Mobile pane switcher
    document.querySelectorAll('.mobile-pane-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMobilePane(btn.getAttribute('data-pane')));
    });

    // Title input
    $('session-title-input').addEventListener('input', (e) => {
      state.session.title = e.target.value;
      persistCurrentSession();
    });

    // Vision & auto-finish toggles
    $('toggle-vision').addEventListener('change', (e) => {
      if (state.capture) state.capture.setVisionEnabled(e.target.checked);
    });
    $('toggle-auto-finish').addEventListener('change', (e) => {
      if (state.capture) state.capture.setAutoFinishEnabled(e.target.checked);
    });

    // Live control buttons
    $('btn-start-live').addEventListener('click', handleStartLiveClick);
    $('btn-pause-live').addEventListener('click', () => {
      if (!state.capture) return;
      if (state.capture.isPaused) {
        state.capture.resume();
        $('btn-pause-live').textContent = '暫停';
        setStatus('recording', '監看錄音中');
      } else {
        state.capture.pause();
        $('btn-pause-live').textContent = '繼續';
        setStatus('paused', '已暫停');
      }
    });
    $('btn-stop-live').addEventListener('click', stopRealCapture);

    // Monitor card controls
    $('btn-toggle-preview').addEventListener('click', () => setPreviewExpanded(!state.previewExpanded));
    $('btn-snap-now').addEventListener('click', () => {
      if (!state.capture) return;
      const frame = state.capture.captureFrame('手動截圖', true);
      showToast(frame ? '已擷取目前畫面，將納入下一段 AI 分析' : '目前尚未有可擷取的畫面');
    });
    $('btn-flush-now').addEventListener('click', () => {
      if (!state.capture) return;
      state.capture.flushChunk(true);
      showToast('正在立即整理目前已錄製的內容...');
    });

    // Review, search, export, new session, demo
    $('btn-generate-review').addEventListener('click', handleGenerateReview);
    $('transcript-search').addEventListener('input', renderTranscript);
    $('btn-copy-md').addEventListener('click', handleCopyMarkdown);
    $('btn-export-md').addEventListener('click', handleExportMarkdown);
    $('btn-new-session').addEventListener('click', () => {
      if (state.capture) {
        showToast('請先停止目前的實時監看再建立新筆記');
        return;
      }
      stopDemoIfRunning();
      state.session = createEmptySession();
      $('session-title-input').value = '';
      $('session-timer').textContent = '00:00';
      showLiveAlert('');
      renderAll();
      showToast('已建立空白新筆記');
    });
    $('btn-demo').addEventListener('click', runDemoSimulation);
    $('btn-empty-demo').addEventListener('click', runDemoSimulation);

    // Settings modal
    $('btn-settings').addEventListener('click', openSettingsModal);
    $('btn-close-settings').addEventListener('click', () => $('settings-modal').classList.add('hidden'));
    $('settings-modal').addEventListener('click', (e) => {
      if (e.target === $('settings-modal')) $('settings-modal').classList.add('hidden');
    });
    $('btn-toggle-key-vis').addEventListener('click', () => {
      const inp = $('input-api-key');
      const isPwd = inp.type === 'password';
      inp.type = isPwd ? 'text' : 'password';
      $('btn-toggle-key-vis').textContent = isPwd ? '隱藏' : '顯示';
    });
    $('select-model').addEventListener('change', (e) => {
      $('input-custom-model').classList.toggle('hidden', e.target.value !== 'custom');
    });
    $('btn-save-settings').addEventListener('click', () => {
      state.settings.apiKey = $('input-api-key').value.trim();
      state.settings.model = $('select-model').value;
      state.settings.customModel = $('input-custom-model').value.trim();
      state.settings.intervalSec = Number($('select-interval').value) || 45;
      state.settings.maxFrameWidth = Number($('select-frame-width').value) || 768;
      state.settings.thinkingLevel = $('select-thinking-level').value || 'minimal';
      state.settings.primaryLang = $('select-primary-lang').value;
      state.settings.writingStyle = $('select-writing-style').value;
      state.settings.domainGlossary = $('input-domain-glossary').value.trim();
      saveSettingsToStorage();
      if (state.capture) {
        state.capture.setIntervalSec(state.settings.intervalSec);
        state.capture.setMaxFrameWidth(state.settings.maxFrameWidth);
      }
      updateApiDot();
      renderUsage();
      $('settings-modal').classList.add('hidden');
      showToast('設定與省費優化已儲存');
    });
    $('btn-test-api').addEventListener('click', async () => {
      const resBox = $('api-test-result');
      const key = $('input-api-key').value.trim();
      const selModel = $('select-model').value;
      const model = selModel === 'custom' ? ($('input-custom-model').value.trim() || 'gemini-3.5-flash-lite') : selModel;
      resBox.className = 'api-test-result';
      resBox.textContent = '正在測試與 Gemini API 連線...';
      resBox.classList.remove('hidden');
      try {
        const res = await window.CantoFlowGemini.testApiConnection({ apiKey: key, model });
        resBox.className = 'api-test-result ok';
        resBox.textContent = `✓ ${res.message || '連線成功！'}`;
      } catch (err) {
        resBox.className = 'api-test-result err';
        resBox.textContent = `✕ 連線失敗：${err.message}`;
      }
    });

    // Capture guide modal
    $('btn-close-guide').addEventListener('click', () => $('capture-guide-modal').classList.add('hidden'));
    $('btn-cancel-guide').addEventListener('click', () => $('capture-guide-modal').classList.add('hidden'));
    $('btn-confirm-capture').addEventListener('click', () => {
      if ($('skip-guide-checkbox').checked) {
        state.settings.skipGuide = true;
        saveSettingsToStorage();
      }
      startRealCapture();
    });

    // Lightbox modal
    $('btn-close-lightbox').addEventListener('click', () => $('lightbox-modal').classList.add('hidden'));
    $('lightbox-modal').addEventListener('click', (e) => {
      if (e.target === $('lightbox-modal')) $('lightbox-modal').classList.add('hidden');
    });

    // Upload dropzone
    const dropzone = $('dropzone');
    const fileInput = $('file-input');
    dropzone.addEventListener('click', () => fileInput.click());
    dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        setSelectedUploadFile(e.dataTransfer.files[0]);
      }
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        setSelectedUploadFile(e.target.files[0]);
        fileInput.value = '';
      }
    });
    $('btn-clear-file').addEventListener('click', () => setSelectedUploadFile(null));
    $('btn-analyze-file').addEventListener('click', handleAnalyzeUpload);

    // Dismiss alert banner
    $('btn-dismiss-alert').addEventListener('click', () => showLiveAlert(''));

    // Clear history
    $('btn-clear-history').addEventListener('click', () => {
      if (!state.history.length) return;
      state.history = [];
      try { localStorage.removeItem(STORAGE_HISTORY_KEY); } catch (_) {}
      renderHistoryList();
      showToast('已清空所有歷史筆記');
    });
  }

  function applyLeftPaneWidth(pct) {
    const clamped = Math.min(78, Math.max(25, Math.round(pct * 10) / 10));
    const grid = $('workspace-grid');
    if (grid) {
      grid.style.setProperty('--left-pane-width', `${clamped}%`);
    }
    return clamped;
  }

  function initSplitResizer() {
    const grid = $('workspace-grid');
    const resizer = $('split-resizer');
    if (!grid || !resizer) return;

    applyLeftPaneWidth(Number(state.settings.leftPanePct) || 54);

    let isDragging = false;

    const updateFromClientX = (clientX) => {
      const rect = grid.getBoundingClientRect();
      if (!rect.width) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      const clamped = applyLeftPaneWidth(pct);
      state.settings.leftPanePct = clamped;
    };

    resizer.addEventListener('pointerdown', (e) => {
      if (window.innerWidth <= 900) return;
      isDragging = true;
      resizer.classList.add('dragging');
      grid.classList.add('resizing');
      try { resizer.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });

    resizer.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      updateFromClientX(e.clientX);
    });

    const endDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      resizer.classList.remove('dragging');
      grid.classList.remove('resizing');
      try { resizer.releasePointerCapture(e.pointerId); } catch (_) {}
      saveSettingsToStorage();
    };

    resizer.addEventListener('pointerup', endDrag);
    resizer.addEventListener('pointercancel', endDrag);

    resizer.addEventListener('dblclick', () => {
      state.settings.leftPanePct = applyLeftPaneWidth(54);
      saveSettingsToStorage();
      showToast('已重設左右版面比例（左 54% / 右 46%）');
    });
  }

  function init() {
    bindEvents();
    initSplitResizer();
    updateApiDot();
    renderAll();
    renderHistoryList();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
