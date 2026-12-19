/**
 * CantoFlow — Unified Multi-Provider AI & STT Engine
 * Supports:
 *  - Google Gemini (native multimodal audio + vision + video)
 *  - OpenAI (audio/transcriptions + chat/completions with vision)
 *  - OpenRouter (chat/completions with vision + configurable STT)
 *  - Anthropic Claude (direct browser CORS Messages API + configurable STT)
 *  - Custom OpenAI-Compatible API (DeepSeek, Groq, Qwen, Kimi, Ollama, LM Studio, etc.)
 *  - Pluggable Speech-to-Text (Groq Whisper, OpenAI Transcribe/Whisper, Custom Whisper endpoint)
 */

(function (global) {
  'use strict';

  const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const GEMINI_UPLOAD_BASE = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
  const USD_TO_HKD = 7.78;

  const PROVIDER_PRESETS = {
    gemini: {
      id: 'gemini',
      name: 'Google Gemini（原生聲＋畫）',
      shortName: 'Gemini',
      needsStt: false,
      defaultBaseUrl: GEMINI_API_BASE,
      defaultModel: 'gemini-3.5-flash-lite',
      keyUrl: 'https://aistudio.google.com/apikey',
      keyPlaceholder: 'AIzaSy...',
      supportsVision: true,
      models: [
        { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（推薦：性價比高、廣東話與畫面準）' },
        { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash（進階旗艦 Flash：高難度課程）' },
        { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite（輕量省費）' }
      ]
    },
    openai: {
      id: 'openai',
      name: 'OpenAI 官方（GPT ＋ 內建 Whisper）',
      shortName: 'OpenAI',
      needsStt: true,
      canReuseKeyForStt: true,
      defaultBaseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4.1-mini',
      keyUrl: 'https://platform.openai.com/api-keys',
      keyPlaceholder: 'sk-...',
      supportsVision: true,
      models: [
        { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini（推薦：速度快、繁體書面語與看圖極佳）' },
        { id: 'gpt-4o-mini', label: 'gpt-4o-mini（超低價平衡）' },
        { id: 'gpt-4.1', label: 'gpt-4.1（高階旗艦）' },
        { id: 'gpt-4o', label: 'gpt-4o（經典多模態）' }
      ]
    },
    openrouter: {
      id: 'openrouter',
      name: 'OpenRouter（一組 Key 任選多模型）',
      shortName: 'OpenRouter',
      needsStt: true,
      canReuseKeyForStt: false,
      defaultBaseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'openai/gpt-4.1-mini',
      keyUrl: 'https://openrouter.ai/keys',
      keyPlaceholder: 'sk-or-v1-...',
      supportsVision: true,
      models: [
        { id: 'openai/gpt-4.1-mini', label: 'openai/gpt-4.1-mini（推薦：快速平價＋看投影片＋繁體書面語佳）' },
        { id: 'anthropic/claude-sonnet-4', label: 'anthropic/claude-sonnet-4（繁體文筆最細緻＋看圖）' },
        { id: 'google/gemini-2.5-flash', label: 'google/gemini-2.5-flash（多模態高性價比）' },
        { id: 'deepseek/deepseek-chat-v3-0324', label: 'deepseek/deepseek-chat-v3（超省錢文字整理）' },
        { id: 'qwen/qwen2.5-vl-72b-instruct', label: 'qwen/qwen2.5-vl-72b-instruct（中文＋看圖）' }
      ]
    },
    anthropic: {
      id: 'anthropic',
      name: 'Anthropic Claude（官方 API）',
      shortName: 'Claude',
      needsStt: true,
      canReuseKeyForStt: false,
      defaultBaseUrl: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-sonnet-4-5',
      keyUrl: 'https://console.anthropic.com/settings/keys',
      keyPlaceholder: 'sk-ant-...',
      supportsVision: true,
      models: [
        { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5（推薦：繁體中文與投影片理解頂尖）' },
        { id: 'claude-haiku-4-5', label: 'claude-haiku-4-5（極速低價）' },
        { id: 'claude-3-7-sonnet-latest', label: 'claude-3-7-sonnet-latest' }
      ]
    },
    'openai-compatible': {
      id: 'openai-compatible',
      name: '自訂 OpenAI 相容端點（DeepSeek / Groq / Qwen / Ollama）',
      shortName: '自訂 API',
      needsStt: true,
      canReuseKeyForStt: false,
      defaultBaseUrl: 'https://api.deepseek.com/v1',
      defaultModel: 'deepseek-chat',
      keyUrl: '',
      keyPlaceholder: '輸入 API Key（本機 Ollama 可留空）',
      supportsVision: false,
      models: [
        { id: 'deepseek-chat', label: 'deepseek-chat（DeepSeek）' },
        { id: 'llama-3.3-70b-versatile', label: 'llama-3.3-70b-versatile（Groq）' },
        { id: 'qwen-plus', label: 'qwen-plus（阿里雲 DashScope）' },
        { id: 'qwen2.5:14b', label: 'qwen2.5:14b（本機 Ollama）' }
      ]
    }
  };

  const STT_PRESETS = {
    'same-openai': {
      id: 'same-openai',
      name: '共用上方 OpenAI API Key（gpt-4o-mini-transcribe）',
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o-mini-transcribe',
      costPerMinUsd: 0.003
    },
    groq: {
      id: 'groq',
      name: 'Groq Whisper（推薦：whisper-large-v3-turbo，極速＋免費額度）',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: 'whisper-large-v3-turbo',
      keyUrl: 'https://console.groq.com/keys',
      keyPlaceholder: 'gsk_...',
      costPerMinUsd: 0.00067
    },
    openai: {
      id: 'openai',
      name: 'OpenAI Audio（gpt-4o-mini-transcribe / whisper-1）',
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: 'gpt-4o-mini-transcribe',
      keyUrl: 'https://platform.openai.com/api-keys',
      keyPlaceholder: 'sk-...',
      costPerMinUsd: 0.003
    },
    custom: {
      id: 'custom',
      name: '自訂 Whisper 相容端點（/audio/transcriptions）',
      baseUrl: 'http://localhost:8000/v1',
      defaultModel: 'whisper-1',
      keyPlaceholder: '選填 API Key',
      costPerMinUsd: 0
    }
  };

  // Approximate paid-tier USD pricing per 1M tokens for live HKD cost estimation
  const MODEL_PRICING = {
    'gemini-3.5-flash-lite': { input: 0.30, output: 2.50, cached: 0.03, label: 'Gemini 3.5 Flash-Lite' },
    'gemini-3.8-flash': { input: 0.75, output: 3.75, cached: 0.075, label: 'Gemini 3.8 Flash' },
    'gemini-3.6-flash': { input: 0.75, output: 3.75, cached: 0.075, label: 'Gemini 3.6 Flash' },
    'gemini-3.1-flash-lite': { input: 0.25, output: 1.50, cached: 0.025, label: 'Gemini 3.1 Flash-Lite' },
    'gpt-4.1-mini': { input: 0.40, output: 1.60, cached: 0.10, label: 'GPT-4.1 mini' },
    'gpt-4.1': { input: 2.00, output: 8.00, cached: 0.50, label: 'GPT-4.1' },
    'gpt-4o-mini': { input: 0.15, output: 0.60, cached: 0.075, label: 'GPT-4o mini' },
    'gpt-4o': { input: 2.50, output: 10.00, cached: 1.25, label: 'GPT-4o' },
    'claude-sonnet-4-5': { input: 3.00, output: 15.00, cached: 0.30, label: 'Claude Sonnet 4.5' },
    'claude-haiku-4-5': { input: 1.00, output: 5.00, cached: 0.10, label: 'Claude Haiku 4.5' },
    'anthropic/claude-sonnet-4': { input: 3.00, output: 15.00, cached: 0.30, label: 'Claude Sonnet 4' },
    'deepseek-chat': { input: 0.27, output: 1.10, cached: 0.07, label: 'DeepSeek Chat' }
  };

  function getModelPricing(model, provider = 'gemini') {
    if (MODEL_PRICING[model]) return MODEL_PRICING[model];
    const m = String(model || '').toLowerCase();
    if (m.includes('3.8-flash') || m.includes('3.6-flash')) return MODEL_PRICING['gemini-3.8-flash'];
    if (m.includes('3.1-flash-lite')) return MODEL_PRICING['gemini-3.1-flash-lite'];
    if (m.includes('3.5-flash-lite') || m.includes('gemini-2.5-flash')) return MODEL_PRICING['gemini-3.5-flash-lite'];
    if (m.includes('gpt-4.1-mini')) return MODEL_PRICING['gpt-4.1-mini'];
    if (m.includes('gpt-4.1')) return MODEL_PRICING['gpt-4.1'];
    if (m.includes('gpt-4o-mini')) return MODEL_PRICING['gpt-4o-mini'];
    if (m.includes('gpt-4o')) return MODEL_PRICING['gpt-4o'];
    if (m.includes('claude') && m.includes('haiku')) return MODEL_PRICING['claude-haiku-4-5'];
    if (m.includes('claude')) return MODEL_PRICING['claude-sonnet-4-5'];
    if (m.includes('deepseek')) return MODEL_PRICING['deepseek-chat'];
    if (provider === 'openai-compatible' && (m.includes(':') || m.includes('ollama'))) {
      return { input: 0, output: 0, cached: 0, label: model || '本機模型' };
    }
    return { input: 0.30, output: 2.00, cached: 0.03, label: model || '自訂模型', isEstimate: true };
  }

  function estimateCost(usage, model, provider = 'gemini') {
    const p = getModelPricing(model, provider);
    const cached = Math.max(0, Number(usage.cachedTokens || 0));
    const regularInput = Math.max(0, Number(usage.inputTokens || 0) - cached);
    const billableOutput = Math.max(0, Number(usage.outputTokens || 0)) + Math.max(0, Number(usage.thoughtTokens || 0));
    const sttUsd = Number(usage.sttUsd || 0);

    const usd =
      (regularInput / 1e6) * p.input +
      (cached / 1e6) * p.cached +
      (billableOutput / 1e6) * p.output +
      sttUsd;

    return {
      usd,
      hkd: usd * USD_TO_HKD,
      pricing: p
    };
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function cleanMimeType(mime, fallback = 'audio/webm') {
    if (!mime) return fallback;
    return mime.split(';')[0].trim() || fallback;
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = () => reject(new Error('讀取音訊或檔案資料失敗'));
      reader.readAsDataURL(blob);
    });
  }

  function safeParseJson(text) {
    const raw = String(text || '').trim();
    try {
      return JSON.parse(raw);
    } catch (_) {
      const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (match) return JSON.parse(match[1].trim());
      const firstBrace = raw.indexOf('{');
      const lastBrace = raw.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        return JSON.parse(raw.slice(firstBrace, lastBrace + 1));
      }
      throw new Error('AI 回傳格式解析失敗，請確認所選模型支援 JSON 輸出。');
    }
  }

  function buildLanguageRules(primaryLang, writingStyle, domainGlossary) {
    const langFocus = {
      'cantonese-mix': '音訊以香港廣東話（粵語）為主力，並會夾雜普通話及英文（包括香港課堂／職場常見的中英夾雜表達與英文專有名詞）。',
      'mandarin-mix': '音訊以普通話為主力，並會夾雜廣東話及英文專業詞彙。',
      'english-mix': '音訊以英文為主力，並會夾雜廣東話及普通話討論。'
    }[primaryLang] || '音訊以廣東話為主力，夾雜普通話與英文。';

    const styleRule = {
      'formal-tc': '【書寫風格】逐字稿與所有重點必須嚴格統一整理為「流暢、自然的香港繁體中文書面語」。請務必將粵語口語字詞（如「係、唔、嘅、啲、咗、喺、佢、咁、同埋、依家、嗰啲、咩、喇、仲未、點解」）完全改寫成對應的規範書面語（如「是、不、的、些、了、在、他、這樣、以及、現在、那些、什麼、還未、為什麼」），禁止在逐字稿中保留粵語口語助詞；同時完整保留講者的意思、例子與語氣重點，並確保每個句子語意完整、妥善加上句號，不中途截斷；英文專有名詞、縮寫或投影片術語請直接保留英文。',
      'cantonese-transcript': '【書寫風格】逐字稿保留廣東話口語原味（含英文專有名詞）；即時重點、名詞解釋與回顧用清晰繁體書面語。',
      'original-lang': '【書寫風格】逐字稿忠實按原講者語言記錄；重點摘要使用繁體書面語。'
    }[writingStyle] || '逐字稿與重點均統一整理為流暢繁體中文書面語。';

    const glossaryNote = domainGlossary && domainGlossary.trim()
      ? `\n【課程／會議背景與詞彙提示】${domainGlossary.trim()}`
      : '';

    return `${langFocus}\n${styleRule}${glossaryNote}`;
  }

  // =========================================================================
  // Low-Level Transport Adapters: Gemini / OpenAI-Compatible / Anthropic / STT
  // =========================================================================

  function isGemini3OrNewer(model) {
    const m = String(model || '').toLowerCase();
    return m.includes('gemini-3') || m.includes('gemini-4');
  }

  async function callGeminiApi({ apiKey, model, contents, systemInstruction, responseSchema, thinkingLevel = 'minimal' }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('尚未設定 Gemini API Key，請先在右上角「設定」填入。');
    }

    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
    const generationConfig = { responseMimeType: 'application/json' };

    if (isGemini3OrNewer(model)) {
      if (thinkingLevel) {
        generationConfig.thinkingConfig = { thinkingLevel: String(thinkingLevel).toUpperCase() };
      }
    } else if (String(model).includes('2.5')) {
      generationConfig.temperature = 0.2;
      if (thinkingLevel === 'minimal') generationConfig.thinkingConfig = { thinkingBudget: 0 };
    } else {
      generationConfig.temperature = 0.2;
    }

    if (responseSchema) generationConfig.responseSchema = responseSchema;

    const body = { contents, generationConfig };
    if (systemInstruction) body.systemInstruction = { parts: [{ text: systemInstruction }] };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      let msg = `Gemini API 錯誤 (${res.status})`;
      try { const j = await res.json(); if (j.error?.message) msg = j.error.message; } catch (_) {}
      throw new Error(msg);
    }

    const raw = await res.json();
    const parts = raw.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('\n');
    const u = raw.usageMetadata || {};
    return {
      data: safeParseJson(text),
      usage: {
        inputTokens: Number(u.promptTokenCount || 0),
        outputTokens: Number(u.candidatesTokenCount || 0),
        thoughtTokens: Number(u.thoughtsTokenCount || 0),
        cachedTokens: Number(u.cachedContentTokenCount || 0)
      }
    };
  }

  async function callOpenAICompatibleChat({
    baseUrl,
    apiKey,
    model,
    systemInstruction,
    userText,
    frames = [],
    supportsVision = true,
    isOpenRouter = false
  }) {
    const cleanBase = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const url = `${cleanBase}/chat/completions`;

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey && apiKey.trim()) {
      headers['Authorization'] = `Bearer ${apiKey.trim()}`;
    }
    if (isOpenRouter) {
      headers['HTTP-Referer'] = window.location.origin || 'https://takai19000622-web.github.io/cantoflow-notes/';
      headers['X-Title'] = 'BanDuShuTong';
    }

    let userContent;
    if (supportsVision && frames.length > 0) {
      userContent = [{ type: 'text', text: userText }];
      for (const f of frames) {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: f.dataUrl || `data:${f.mimeType || 'image/jpeg'};base64,${f.base64}`,
            detail: 'low'
          }
        });
      }
    } else {
      userContent = userText;
    }

    const body = {
      model,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: userContent }
      ],
      temperature: 0.2
    };

    // Request JSON mode on providers that reliably support it
    if (cleanBase.includes('openai.com') || cleanBase.includes('deepseek.com') || cleanBase.includes('groq.com')) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      let msg = `API 錯誤 (${res.status})`;
      try {
        const j = await res.json();
        if (j.error?.message) msg = j.error.message;
        else if (typeof j.error === 'string') msg = j.error;
      } catch (_) {}
      throw new Error(msg);
    }

    const raw = await res.json();
    const content = raw.choices?.[0]?.message?.content;
    const text = Array.isArray(content)
      ? content.map((c) => c.text || '').join('\n')
      : String(content || '');
    const u = raw.usage || {};

    return {
      data: safeParseJson(text),
      usage: {
        inputTokens: Number(u.prompt_tokens || 0),
        outputTokens: Number(u.completion_tokens || 0),
        thoughtTokens: Number(u.completion_tokens_details?.reasoning_tokens || 0),
        cachedTokens: Number(u.prompt_tokens_details?.cached_tokens || 0)
      }
    };
  }

  async function callAnthropicApi({
    baseUrl,
    apiKey,
    model,
    systemInstruction,
    userText,
    frames = []
  }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('尚未設定 Anthropic Claude API Key，請先在右上角「設定」填入。');
    }
    const cleanBase = String(baseUrl || 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    const url = `${cleanBase}/messages`;

    const content = [];
    for (const f of frames) {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: f.mimeType || 'image/jpeg',
          data: f.base64
        }
      });
    }
    content.push({ type: 'text', text: userText });

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.2,
        system: systemInstruction,
        messages: [{ role: 'user', content }]
      })
    });

    if (!res.ok) {
      let msg = `Anthropic API 錯誤 (${res.status})`;
      try { const j = await res.json(); if (j.error?.message) msg = j.error.message; } catch (_) {}
      throw new Error(msg);
    }

    const raw = await res.json();
    const text = (raw.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const u = raw.usage || {};
    return {
      data: safeParseJson(text),
      usage: {
        inputTokens: Number(u.input_tokens || 0),
        outputTokens: Number(u.output_tokens || 0),
        thoughtTokens: 0,
        cachedTokens: Number(u.cache_read_input_tokens || 0)
      }
    };
  }

  /**
   * Speech-to-Text via OpenAI / Groq / Custom Whisper-compatible /audio/transcriptions endpoint.
   */
  async function transcribeAudioViaStt({ audioBlob, audioMimeType, durationSec = 45, sttConfig, domainGlossary = '' }) {
    if (!audioBlob) return { text: '', sttUsd: 0 };

    const baseUrl = String(sttConfig.baseUrl || '').replace(/\/+$/, '');
    const apiKey = String(sttConfig.apiKey || '').trim();
    const model = String(sttConfig.model || 'whisper-large-v3-turbo').trim();

    if (!baseUrl) {
      throw new Error('請先在「設定」中配置語音轉文字（STT）服務（例如 Groq Whisper 或 OpenAI），或改用原生支援音訊的 Gemini。');
    }
    if (!apiKey && !baseUrl.includes('localhost') && !baseUrl.includes('127.0.0.1')) {
      throw new Error(`尚未填入語音轉文字（STT）的 API Key（目前設定：${sttConfig.providerLabel || baseUrl}）。`);
    }

    const mime = cleanMimeType(audioMimeType || audioBlob.type, 'audio/webm');
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('mpeg') ? 'mp3' : mime.includes('wav') ? 'wav' : mime.includes('ogg') ? 'ogg' : 'webm';
    const file = audioBlob instanceof File ? audioBlob : new File([audioBlob], `chunk.${ext}`, { type: mime });

    const form = new FormData();
    form.append('file', file);
    form.append('model', model);
    form.append('response_format', 'json');
    const promptHint = [
      '香港廣東話、普通話、英文三語混合課堂與會議，請以繁體中文與英文原詞精準轉錄。',
      domainGlossary ? domainGlossary.slice(0, 180) : ''
    ].filter(Boolean).join(' ');
    form.append('prompt', promptHint);

    const headers = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form
    });

    if (!res.ok) {
      let msg = `語音轉文字（STT）錯誤 (${res.status})`;
      try { const j = await res.json(); if (j.error?.message) msg = j.error.message; } catch (_) {}
      throw new Error(msg);
    }

    const raw = await res.json();
    const costPerMin = Number(sttConfig.costPerMinUsd || 0);
    const sttUsd = (Math.max(1, durationSec) / 60) * costPerMin;
    return {
      text: String(raw.text || '').trim(),
      sttUsd
    };
  }

  // =========================================================================
  // Unified Dispatcher for Text + Vision JSON Calls
  // =========================================================================

  async function callTextOrVisionJson({ providerConfig, systemInstruction, userText, frames = [], responseSchema, thinkingLevel = 'minimal' }) {
    const p = providerConfig.provider;
    if (p === 'gemini') {
      const parts = [{ text: userText }];
      for (const f of frames) {
        parts.push({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.base64 } });
      }
      return callGeminiApi({
        apiKey: providerConfig.apiKey,
        model: providerConfig.model,
        systemInstruction,
        contents: [{ role: 'user', parts }],
        responseSchema,
        thinkingLevel
      });
    }

    if (p === 'anthropic') {
      return callAnthropicApi({
        baseUrl: providerConfig.baseUrl,
        apiKey: providerConfig.apiKey,
        model: providerConfig.model,
        systemInstruction,
        userText,
        frames: providerConfig.supportsVision !== false ? frames : []
      });
    }

    // OpenAI / OpenRouter / Custom OpenAI-Compatible (with automatic text-only fallback if model rejects images)
    const useVision = providerConfig.supportsVision !== false && frames.length > 0;
    try {
      return await callOpenAICompatibleChat({
        baseUrl: providerConfig.baseUrl,
        apiKey: providerConfig.apiKey,
        model: providerConfig.model,
        systemInstruction,
        userText,
        frames: useVision ? frames : [],
        supportsVision: useVision,
        isOpenRouter: p === 'openrouter'
      });
    } catch (err) {
      const msg = String(err && err.message || '').toLowerCase();
      if (useVision && (msg.includes('image') || msg.includes('vision') || msg.includes('multimodal') || msg.includes('content'))) {
        return await callOpenAICompatibleChat({
          baseUrl: providerConfig.baseUrl,
          apiKey: providerConfig.apiKey,
          model: providerConfig.model,
          systemInstruction,
          userText,
          frames: [],
          supportsVision: false,
          isOpenRouter: p === 'openrouter'
        });
      }
      throw err;
    }
  }

  // =========================================================================
  // Public High-Level API Methods
  // =========================================================================

  async function verifySttEndpoint(sttConfig) {
    if (!sttConfig || !sttConfig.baseUrl) return { checked: false, ok: false, note: '未設定 STT 端點' };
    const cleanBase = String(sttConfig.baseUrl).replace(/\/+$/, '');
    const apiKey = String(sttConfig.apiKey || '').trim();
    const isLocal = cleanBase.includes('localhost') || cleanBase.includes('127.0.0.1');
    if (!apiKey && !isLocal) {
      return { checked: false, ok: false, note: '尚未填寫下方 STT 金鑰，開始監看 Zoom 前請記得補上' };
    }
    try {
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      const res = await fetch(`${cleanBase}/models`, { method: 'GET', headers });
      if (!res.ok) {
        return { checked: true, ok: false, note: `STT 金鑰驗證失敗（HTTP ${res.status}），請檢查 Groq／STT API Key` };
      }
      return { checked: true, ok: true, note: `STT（${sttConfig.model}）金鑰亦驗證通過！` };
    } catch (_) {
      return { checked: true, ok: true, note: `已配置 STT（${sttConfig.model}）` };
    }
  }

  async function testConnection({ providerConfig, sttConfig }) {
    const { data, usage } = await callTextOrVisionJson({
      providerConfig,
      thinkingLevel: 'minimal',
      systemInstruction: '你是一個連線測試助手，只輸出純 JSON。',
      userText: '請回覆 JSON：{"ok": true, "message": "主模型連線成功！"}',
      responseSchema: {
        type: 'OBJECT',
        properties: { ok: { type: 'BOOLEAN' }, message: { type: 'STRING' } },
        required: ['ok', 'message']
      }
    });

    let extra = '';
    if (providerConfig.provider !== 'gemini') {
      const sttCheck = await verifySttEndpoint(sttConfig);
      if (sttCheck.checked && !sttCheck.ok) {
        throw new Error(`主模型連線成功，但 ${sttCheck.note}`);
      }
      extra = sttCheck.note ? ` ${sttCheck.note}` : '';
    }

    return {
      ok: true,
      message: `${data.message || '連線成功！'}${extra}`,
      usage
    };
  }

  async function analyzeLiveChunk({
    providerConfig,
    sttConfig,
    audioBlob,
    audioMimeType,
    frames = [],
    startSec = 0,
    endSec = 45,
    audioDurationSec = null,
    recentContext = '',
    currentChapterTitle = '',
    primaryLang = 'cantonese-mix',
    writingStyle = 'formal-tc',
    domainGlossary = '',
    thinkingLevel = 'minimal'
  }) {
    const langRules = buildLanguageRules(primaryLang, writingStyle, domainGlossary);

    const jsonShapeReminder = `請嚴格只輸出一個有效 JSON 物件，欄位如下（不可省略任何欄位）：
{
  "is_silence": false,
  "detected_languages": ["廣東話", "英文"],
  "is_new_topic": false,
  "topic_title": "本段主題小標題（6-16字）",
  "transcript_paragraph": "整理後的完整流暢逐字稿段落",
  "visual_summary": "若畫面有新投影片／短片資訊用1-2句摘要，否則空字串",
  "live_takeaways": [{"tag": "重點|畫面內容|定義|例子|行動項目", "point": "核心重點", "detail": "補充說明"}],
  "glossary": [{"term": "術語或英文縮寫", "explanation": "一句話白話解釋"}]
}`;

    const systemInstruction = `你是「伴讀書童」，專精香港廣東話、普通話及英文三語課堂與會議的即時學習助手。
${langRules}
守則：
1. 結合語音內容與畫面截圖（Zoom 投影片、短片字幕、圖表、白板），利用畫面校正專有名詞；若有新增畫面重點，用 1-2 句寫入 visual_summary，否則回傳 ""。
2. 依話題轉換決定 is_new_topic 與精簡 topic_title（6-16字）；延續同一話題則沿用原主題。
3. live_takeaways 提煉 1-3 條重點（精簡不廢話），tag 僅限：重點、畫面內容、定義、例子、行動項目。
4. glossary 僅在出現專業術語或英文縮寫時提供 1 句白話解釋，無則回傳 []。
5. 若純靜音／雜音且畫面無新內容，回傳 is_silence: true。
${providerConfig.provider !== 'gemini' ? '\n' + jsonShapeReminder : ''}`;

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        is_silence: { type: 'BOOLEAN' },
        detected_languages: { type: 'ARRAY', items: { type: 'STRING' } },
        is_new_topic: { type: 'BOOLEAN' },
        topic_title: { type: 'STRING' },
        transcript_paragraph: { type: 'STRING' },
        visual_summary: { type: 'STRING' },
        live_takeaways: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              tag: { type: 'STRING', enum: ['重點', '畫面內容', '定義', '例子', '行動項目'] },
              point: { type: 'STRING' },
              detail: { type: 'STRING' }
            },
            required: ['tag', 'point']
          }
        },
        glossary: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              term: { type: 'STRING' },
              explanation: { type: 'STRING' }
            },
            required: ['term', 'explanation']
          }
        }
      },
      required: [
        'is_silence', 'detected_languages', 'is_new_topic', 'topic_title',
        'transcript_paragraph', 'visual_summary', 'live_takeaways', 'glossary'
      ]
    };

    // PATH A: Native Gemini multimodal audio + images in a single request
    if (providerConfig.provider === 'gemini') {
      const parts = [];
      const contextLines = [
        `時間：${formatSec(startSec)} - ${formatSec(endSec)}`,
        currentChapterTitle ? `目前主題：${currentChapterTitle}` : '課程開端',
        recentContext ? `前段銜接：\n${recentContext}` : '',
        frames.length ? `附上 ${frames.length} 張畫面截圖：` : ''
      ].filter(Boolean).join('\n');

      parts.push({ text: contextLines });
      for (const f of frames) {
        parts.push({ inlineData: { mimeType: f.mimeType || 'image/jpeg', data: f.base64 } });
      }
      if (audioBlob) {
        const audioBase64 = await blobToBase64(audioBlob);
        parts.push({
          inlineData: {
            mimeType: cleanMimeType(audioMimeType || audioBlob.type, 'audio/webm'),
            data: audioBase64
          }
        });
      }
      parts.push({ text: '輸出本時段結構化 JSON。' });

      return callGeminiApi({
        apiKey: providerConfig.apiKey,
        model: providerConfig.model,
        systemInstruction,
        contents: [{ role: 'user', parts }],
        responseSchema,
        thinkingLevel
      });
    }

    // PATH B: Non-Gemini providers (OpenAI / OpenRouter / Claude / Custom) -> STT + Vision/Text LLM
    let rawSpeech = '';
    let sttUsd = 0;

    if (audioBlob) {
      const actualDur = audioDurationSec != null ? audioDurationSec : ((endSec || 45) - (startSec || 0));
      const sttRes = await transcribeAudioViaStt({
        audioBlob,
        audioMimeType,
        durationSec: Math.max(5, actualDur),
        sttConfig,
        domainGlossary
      });
      rawSpeech = sttRes.text;
      sttUsd = sttRes.sttUsd;
    }

    // Short-circuit if pure silence & no new frames
    if (!rawSpeech && frames.length === 0) {
      return {
        data: { is_silence: true, detected_languages: [], is_new_topic: false, topic_title: '', transcript_paragraph: '', visual_summary: '', live_takeaways: [], glossary: [] },
        usage: { inputTokens: 0, outputTokens: 0, thoughtTokens: 0, cachedTokens: 0, sttUsd }
      };
    }

    const userText = [
      `時間：${formatSec(startSec)} - ${formatSec(endSec)}`,
      currentChapterTitle ? `目前主題：${currentChapterTitle}` : '課程開端',
      recentContext ? `前段銜接：\n${recentContext}` : '',
      rawSpeech ? `本時段原始語音辨識文字（可能包含廣東話口語、同音錯字或斷句不順，請結合上下文與畫面修正並改寫為規範繁體書面語）：\n「${rawSpeech}」` : '本時段無語音，請僅根據畫面截圖整理重點（若無新內容請設 is_silence: true）。',
      '請輸出符合規範的純 JSON 結果。'
    ].filter(Boolean).join('\n\n');

    const res = await callTextOrVisionJson({
      providerConfig,
      systemInstruction,
      userText,
      frames,
      responseSchema,
      thinkingLevel
    });
    res.usage.sttUsd = sttUsd;
    return res;
  }

  async function generateSessionReview({ providerConfig, sessionTitle, chapters = [], glossary = [] }) {
    const compiled = chapters.map((ch, idx) => {
      const body = ch.segments.map((seg) => {
        const visual = seg.visualSummary ? `\n[畫面] ${seg.visualSummary}` : '';
        return `[${formatSec(seg.startSec)}] ${seg.text}${visual}`;
      }).join('\n');
      return `## ${idx + 1}. ${ch.title}\n${body}`;
    }).join('\n\n');

    const jsonShapeReminder = `請只輸出一個有效 JSON 物件：
{
  "executive_summary": "3-5 句全場核心摘要",
  "key_chapters": [{"title": "章節名稱", "summary": "章節簡介", "bullets": ["重點1", "重點2"]}],
  "action_items": ["待辦或功課（若無則 []）"],
  "review_questions": [{"question": "複習提問", "answer": "精準解答"}]
}`;

    const systemInstruction = `你是專業的學習與會議筆記專家。請將整場分段逐字稿與畫面紀錄整理成「完整繁體書面語重點回顧」，保留必要英文專有名詞，精簡清晰。${providerConfig.provider !== 'gemini' ? '\n' + jsonShapeReminder : ''}`;

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        executive_summary: { type: 'STRING' },
        key_chapters: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              summary: { type: 'STRING' },
              bullets: { type: 'ARRAY', items: { type: 'STRING' } }
            },
            required: ['title', 'summary', 'bullets']
          }
        },
        action_items: { type: 'ARRAY', items: { type: 'STRING' } },
        review_questions: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              question: { type: 'STRING' },
              answer: { type: 'STRING' }
            },
            required: ['question', 'answer']
          }
        }
      },
      required: ['executive_summary', 'key_chapters', 'action_items', 'review_questions']
    };

    const userText = `標題：${sessionTitle || '未命名課堂／會議'}\n\n${compiled}\n\n${glossary.length ? '詞彙：' + glossary.map((g) => g.term).join('、') : ''}\n\n請生成完整回顧 JSON（含 3-5 題自我複習問答）。`;

    return callTextOrVisionJson({
      providerConfig,
      systemInstruction,
      userText,
      frames: [],
      responseSchema,
      thinkingLevel: 'low'
    });
  }

  async function uploadToGeminiFileApi({ apiKey, file, onProgress }) {
    const mimeType = cleanMimeType(file.type, file.name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg');
    onProgress && onProgress('正在初始化檔案上傳...');
    const startRes = await fetch(`${GEMINI_UPLOAD_BASE}?key=${encodeURIComponent(apiKey.trim())}`, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(file.size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ file: { display_name: file.name } })
    });

    if (!startRes.ok) throw new Error(`初始化上傳失敗 (${startRes.status})，請檢查 API Key 權限。`);
    const uploadUrl = startRes.headers.get('X-Goog-Upload-URL');
    if (!uploadUrl) throw new Error('無法取得 Gemini 上傳通道位址。');

    onProgress && onProgress(`正在上傳影片／音訊（${(file.size / 1024 / 1024).toFixed(1)} MB）...`);
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Length': String(file.size),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize'
      },
      body: file
    });
    if (!uploadRes.ok) throw new Error(`檔案上傳失敗 (${uploadRes.status})`);

    const uploadJson = await uploadRes.json();
    let fileInfo = uploadJson.file || uploadJson;

    let attempts = 0;
    while (fileInfo.state === 'PROCESSING' && attempts < 60) {
      onProgress && onProgress('Gemini 正在解碼影片畫面與三語音軌，請稍候...');
      await new Promise((r) => setTimeout(r, 2500));
      const pollRes = await fetch(`${GEMINI_API_BASE}/${fileInfo.name}?key=${encodeURIComponent(apiKey.trim())}`);
      if (pollRes.ok) fileInfo = await pollRes.json();
      attempts += 1;
    }
    if (fileInfo.state === 'FAILED') throw new Error('Gemini 無法處理此影片格式，請改用標準 MP4 或 M4A。');
    return fileInfo;
  }

  async function analyzeUploadedFile({
    providerConfig,
    sttConfig,
    file,
    contextHint = '',
    videoFps = 0.5,
    primaryLang = 'cantonese-mix',
    writingStyle = 'formal-tc',
    domainGlossary = '',
    onProgress
  }) {
    const langRules = buildLanguageRules(primaryLang, writingStyle, [domainGlossary, contextHint].filter(Boolean).join('；'));
    const mimeType = cleanMimeType(file.type, file.name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg');
    const isVideo = mimeType.startsWith('video/');

    const responseSchema = {
      type: 'OBJECT',
      properties: {
        suggested_title: { type: 'STRING' },
        chapters: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              start_seconds: { type: 'NUMBER' },
              detected_languages: { type: 'ARRAY', items: { type: 'STRING' } },
              segments: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    start_seconds: { type: 'NUMBER' },
                    transcript_paragraph: { type: 'STRING' },
                    visual_summary: { type: 'STRING' }
                  },
                  required: ['start_seconds', 'transcript_paragraph']
                }
              },
              takeaways: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    tag: { type: 'STRING', enum: ['重點', '畫面內容', '定義', '例子', '行動項目'] },
                    point: { type: 'STRING' },
                    detail: { type: 'STRING' }
                  },
                  required: ['tag', 'point']
                }
              }
            },
            required: ['title', 'start_seconds', 'segments', 'takeaways']
          }
        },
        glossary: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: { term: { type: 'STRING' }, explanation: { type: 'STRING' } },
            required: ['term', 'explanation']
          }
        },
        review: {
          type: 'OBJECT',
          properties: {
            executive_summary: { type: 'STRING' },
            key_chapters: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  summary: { type: 'STRING' },
                  bullets: { type: 'ARRAY', items: { type: 'STRING' } }
                },
                required: ['title', 'summary', 'bullets']
              }
            },
            action_items: { type: 'ARRAY', items: { type: 'STRING' } },
            review_questions: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: { question: { type: 'STRING' }, answer: { type: 'STRING' } },
                required: ['question', 'answer']
              }
            }
          },
          required: ['executive_summary', 'key_chapters', 'action_items', 'review_questions']
        }
      },
      required: ['suggested_title', 'chapters', 'glossary', 'review']
    };

    // PATH A: Gemini native video/audio analysis
    if (providerConfig.provider === 'gemini') {
      let mediaPart;
      const INLINE_LIMIT = 18 * 1024 * 1024;
      if (file.size <= INLINE_LIMIT) {
        onProgress && onProgress('正在讀取檔案並交由 Gemini 觀看與聆聽...');
        const b64 = await blobToBase64(file);
        mediaPart = { inlineData: { mimeType, data: b64 } };
      } else {
        const uploaded = await uploadToGeminiFileApi({ apiKey: providerConfig.apiKey, file, onProgress });
        mediaPart = { fileData: { mimeType: uploaded.mimeType || mimeType, fileUri: uploaded.uri } };
      }
      if (isVideo && videoFps && Number(videoFps) > 0 && Number(videoFps) !== 1) {
        mediaPart.videoMetadata = { fps: Number(videoFps) };
      }

      onProgress && onProgress('AI 正在完整觀看短片／聽取錄音，並製作分段逐字稿與重點回顧...');
      const systemInstruction = `你是「伴讀書童」，負責代替用戶完整觀看教學短片、Zoom 錄影檔或聆聽錄音，產出按主題分段的繁體書面語逐字稿與學習回顧。\n${langRules}`;

      return callGeminiApi({
        apiKey: providerConfig.apiKey,
        model: providerConfig.model,
        systemInstruction,
        contents: [{ role: 'user', parts: [mediaPart, { text: '請完整分析以上短片／錄影檔的聲音與畫面，並輸出分段逐字稿、即時重點、名詞解釋與完整重點回顧。' }] }],
        responseSchema,
        thinkingLevel: 'low'
      });
    }

    // PATH B: Non-Gemini providers -> Whisper STT (up to 25MB audio/video) + Main LLM synthesis
    if (file.size > 25 * 1024 * 1024) {
      throw new Error('Whisper 語音端點單檔上限為 25MB。分析大型 MP4 錄影檔建議切回 Google Gemini，或改用「即時 Zoom 監看」模式播放處理！');
    }

    onProgress && onProgress(`正在以 ${sttConfig.model || 'Whisper'} 進行三語語音轉錄...`);
    const sttRes = await transcribeAudioViaStt({
      audioBlob: file,
      audioMimeType: mimeType,
      durationSec: Math.max(60, Math.round(file.size / 16000)),
      sttConfig,
      domainGlossary: [domainGlossary, contextHint].filter(Boolean).join('；')
    });

    if (!sttRes.text) {
      throw new Error('未從檔案中辨識出語音內容。');
    }

    onProgress && onProgress(`正在交由 ${providerConfig.model} 整理分段繁體書面語逐字稿與重點回顧...`);
    const jsonShapeReminder = `請嚴格只輸出一個有效 JSON 物件：{suggested_title, chapters:[{title,start_seconds,detected_languages,segments:[{start_seconds,transcript_paragraph,visual_summary}],takeaways:[{tag,point,detail}]}], glossary:[{term,explanation}], review:{executive_summary,key_chapters:[{title,summary,bullets}],action_items,review_questions:[{question,answer}]}}`;
    const systemInstruction = `你是「伴讀書童」，請將整段語音辨識文字按主題分段整理為流暢繁體書面語逐字稿、即時重點、名詞速解與完整重點回顧。\n${langRules}\n${jsonShapeReminder}`;

    const res = await callTextOrVisionJson({
      providerConfig,
      systemInstruction,
      userText: `檔名：${file.name}\n\n完整原始轉錄文字：\n${sttRes.text}\n\n請輸出完整 JSON 結構。`,
      frames: [],
      responseSchema,
      thinkingLevel: 'low'
    });
    res.usage.sttUsd = sttRes.sttUsd;
    return res;
  }

  // Export under both CantoFlowAI and CantoFlowGemini (backward compatibility)
  const api = {
    PROVIDER_PRESETS,
    STT_PRESETS,
    MODEL_PRICING,
    getModelPricing,
    estimateCost,
    testConnection,
    analyzeLiveChunk,
    generateSessionReview,
    analyzeUploadedFile,
    formatSec
  };

  global.CantoFlowAI = api;
  global.CantoFlowGemini = api;
})(window);
