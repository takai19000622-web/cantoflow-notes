/**
 * CantoFlow — Gemini Multimodal Trilingual Engine (Token-Optimized)
 * Supports Gemini 3.5 Flash-Lite, 3.8 Flash, 3.1 Flash-Lite, and 2.5 Flash-Lite
 * with minimal thinking level, usageMetadata tracking, HKD cost estimation,
 * and configurable FPS for uploaded Zoom recordings/short videos.
 */

(function (global) {
  'use strict';

  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
  const UPLOAD_BASE = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
  const USD_TO_HKD = 7.78;

  // Paid-tier standard pricing per 1M tokens in USD (Dec 2026)
  const MODEL_PRICING = {
    'gemini-3.5-flash-lite': { input: 0.30, output: 2.50, cached: 0.03, label: 'Gemini 3.5 Flash-Lite' },
    'gemini-3.8-flash': { input: 0.75, output: 3.75, cached: 0.075, label: 'Gemini 3.8 Flash' },
    'gemini-3.6-flash': { input: 0.75, output: 3.75, cached: 0.075, label: 'Gemini 3.6 Flash' },
    'gemini-3.1-flash-lite': { input: 0.25, output: 1.50, cached: 0.025, label: 'Gemini 3.1 Flash-Lite' },
    'gemini-2.5-flash-lite': { input: 0.10, output: 0.40, cached: 0.01, label: 'Gemini 2.5 Flash-Lite' },
    'gemini-2.5-flash': { input: 0.30, output: 2.50, cached: 0.03, label: 'Gemini 2.5 Flash (路由至 3.5 Flash-Lite)' }
  };

  function getModelPricing(model) {
    if (MODEL_PRICING[model]) return MODEL_PRICING[model];
    const m = String(model || '').toLowerCase();
    if (m.includes('3.8-flash') || m.includes('3.6-flash')) return MODEL_PRICING['gemini-3.8-flash'];
    if (m.includes('3.1-flash-lite')) return MODEL_PRICING['gemini-3.1-flash-lite'];
    if (m.includes('2.5-flash-lite')) return MODEL_PRICING['gemini-2.5-flash-lite'];
    return MODEL_PRICING['gemini-3.5-flash-lite'];
  }

  function estimateCost(usage, model) {
    const p = getModelPricing(model);
    const cached = Math.max(0, Number(usage.cachedTokens || 0));
    const regularInput = Math.max(0, Number(usage.inputTokens || 0) - cached);
    // Gemini bills both visible output tokens and thinking tokens at the output token rate
    const billableOutput = Math.max(0, Number(usage.outputTokens || 0)) + Math.max(0, Number(usage.thoughtTokens || 0));

    const usd =
      (regularInput / 1e6) * p.input +
      (cached / 1e6) * p.cached +
      (billableOutput / 1e6) * p.output;

    return {
      usd,
      hkd: usd * USD_TO_HKD,
      pricing: p
    };
  }

  function extractUsage(apiResponse) {
    const u = (apiResponse && apiResponse.usageMetadata) || {};
    return {
      inputTokens: Number(u.promptTokenCount || 0),
      outputTokens: Number(u.candidatesTokenCount || 0),
      thoughtTokens: Number(u.thoughtsTokenCount || 0),
      cachedTokens: Number(u.cachedContentTokenCount || 0),
      totalTokens: Number(u.totalTokenCount || 0)
    };
  }

  function isGemini3OrNewer(model) {
    const m = String(model || '').toLowerCase();
    return m.includes('gemini-3') || m.includes('gemini-4');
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

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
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
      throw new Error('AI 回傳格式解析失敗，請重試。');
    }
  }

  async function callGenerateContent({
    apiKey,
    model,
    contents,
    systemInstruction,
    responseSchema,
    thinkingLevel = 'minimal'
  }) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('尚未設定 Gemini API Key，請先點擊右上角「設定」填入你的金鑰。');
    }

    const url = `${API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
    const generationConfig = {
      responseMimeType: 'application/json'
    };

    // Gemini 3.x uses thinkingLevel (and deprecates custom temperature); legacy 2.5 uses thinkingBudget
    if (isGemini3OrNewer(model)) {
      if (thinkingLevel) {
        generationConfig.thinkingConfig = {
          thinkingLevel: String(thinkingLevel).toUpperCase()
        };
      }
    } else if (String(model).includes('2.5')) {
      generationConfig.temperature = 0.2;
      if (thinkingLevel === 'minimal') {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }
    } else {
      generationConfig.temperature = 0.2;
    }

    if (responseSchema) {
      generationConfig.responseSchema = responseSchema;
    }

    const body = { contents, generationConfig };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      let msg = `Gemini API 錯誤 (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson.error && errJson.error.message) {
          msg = errJson.error.message;
        }
      } catch (_) {}
      throw new Error(msg);
    }

    const raw = await res.json();
    const candidate = raw.candidates && raw.candidates[0];
    if (!candidate || !candidate.content || !candidate.content.parts) {
      throw new Error('Gemini 沒有回傳內容，可能音訊過短或被安全過濾。');
    }

    // Filter out any thought parts and parse the final JSON output part
    const textPart = candidate.content.parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n');

    return {
      data: safeParseJson(textPart),
      usage: extractUsage(raw)
    };
  }

  async function testApiConnection({ apiKey, model }) {
    const { data, usage } = await callGenerateContent({
      apiKey,
      model,
      thinkingLevel: 'minimal',
      contents: [{ role: 'user', parts: [{ text: '請以 JSON 回覆 {"ok": true, "message": "連線成功，已準備好處理廣東話、普通話與英文。"}' }] }],
      responseSchema: {
        type: 'OBJECT',
        properties: {
          ok: { type: 'BOOLEAN' },
          message: { type: 'STRING' }
        },
        required: ['ok', 'message']
      }
    });
    return { ...data, usage };
  }

  async function analyzeLiveChunk({
    apiKey,
    model,
    audioBlob,
    audioMimeType,
    frames = [],
    startSec = 0,
    endSec = 45,
    recentContext = '',
    currentChapterTitle = '',
    primaryLang = 'cantonese-mix',
    writingStyle = 'formal-tc',
    domainGlossary = '',
    thinkingLevel = 'minimal'
  }) {
    const langRules = buildLanguageRules(primaryLang, writingStyle, domainGlossary);

    const systemInstruction = `你是「粵聽筆記 CantoFlow」，專精香港廣東話、普通話及英文三語課堂與會議的即時學習助手。
${langRules}
守則：
1. 結合音訊與畫面截圖（Zoom 投影片、短片字幕、圖表、白板），利用畫面校正專有名詞；若有新增畫面重點，用 1-2 句寫入 visual_summary，否則回傳 ""。
2. 依話題轉換決定 is_new_topic 與精簡 topic_title（6-16字）；延續同一話題則沿用原主題。
3. live_takeaways 提煉 1-3 條重點（精簡不廢話），標記 tag（重點、畫面內容、定義、例子、行動項目）。
4. glossary 僅在出現專業術語或英文縮寫時提供 1 句白話解釋，無則回傳 []。
5. 若純靜音／雜音且畫面無新內容，回傳 is_silence: true。`;

    const parts = [];
    const contextLines = [
      `時間：${formatSec(startSec)} - ${formatSec(endSec)}`,
      currentChapterTitle ? `目前主題：${currentChapterTitle}` : '課程開端',
      recentContext ? `前段銜接：\n${recentContext}` : '',
      frames.length ? `附上 ${frames.length} 張畫面截圖：` : ''
    ].filter(Boolean).join('\n');

    parts.push({ text: contextLines });

    for (const f of frames) {
      parts.push({
        inlineData: {
          mimeType: f.mimeType || 'image/jpeg',
          data: f.base64
        }
      });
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
        'is_silence',
        'detected_languages',
        'is_new_topic',
        'topic_title',
        'transcript_paragraph',
        'visual_summary',
        'live_takeaways',
        'glossary'
      ]
    };

    return callGenerateContent({
      apiKey,
      model,
      systemInstruction,
      contents: [{ role: 'user', parts }],
      responseSchema,
      thinkingLevel
    });
  }

  async function generateSessionReview({
    apiKey,
    model,
    sessionTitle,
    chapters = [],
    glossary = []
  }) {
    const compiled = chapters.map((ch, idx) => {
      const body = ch.segments.map((seg) => {
        const visual = seg.visualSummary ? `\n[畫面] ${seg.visualSummary}` : '';
        return `[${formatSec(seg.startSec)}] ${seg.text}${visual}`;
      }).join('\n');
      return `## ${idx + 1}. ${ch.title}\n${body}`;
    }).join('\n\n');

    const systemInstruction = '你是專業的學習與會議筆記專家。請將整場分段逐字稿與畫面紀錄整理成「完整繁體書面語重點回顧」，保留必要英文專有名詞，精簡清晰。';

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

    const userPrompt = `標題：${sessionTitle || '未命名課堂／會議'}\n\n${compiled}\n\n${glossary.length ? '詞彙：' + glossary.map((g) => g.term).join('、') : ''}\n\n請生成完整回顧 JSON（含 3-5 題自我複習問答）。`;

    return callGenerateContent({
      apiKey,
      model,
      systemInstruction,
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      responseSchema,
      thinkingLevel: 'low'
    });
  }

  async function uploadToGeminiFileApi({ apiKey, file, onProgress }) {
    const mimeType = cleanMimeType(file.type, file.name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg');
    onProgress && onProgress('正在初始化檔案上傳...');
    const startRes = await fetch(`${UPLOAD_BASE}?key=${encodeURIComponent(apiKey.trim())}`, {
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
      const pollRes = await fetch(`${API_BASE}/${fileInfo.name}?key=${encodeURIComponent(apiKey.trim())}`);
      if (pollRes.ok) fileInfo = await pollRes.json();
      attempts += 1;
    }
    if (fileInfo.state === 'FAILED') throw new Error('Gemini 無法處理此影片格式，請改用標準 MP4 或 M4A。');
    return fileInfo;
  }

  async function analyzeUploadedFile({
    apiKey,
    model,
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

    let mediaPart;
    const INLINE_LIMIT = 18 * 1024 * 1024;
    if (file.size <= INLINE_LIMIT) {
      onProgress && onProgress('正在讀取檔案並交由 Gemini 觀看與聆聽...');
      const b64 = await blobToBase64(file);
      mediaPart = { inlineData: { mimeType, data: b64 } };
    } else {
      const uploaded = await uploadToGeminiFileApi({ apiKey, file, onProgress });
      mediaPart = { fileData: { mimeType: uploaded.mimeType || mimeType, fileUri: uploaded.uri } };
    }

    // Apply lower FPS sampling on videos (default 0.5 FPS = 50% fewer video tokens for lectures/slides!)
    if (isVideo && videoFps && Number(videoFps) > 0 && Number(videoFps) !== 1) {
      mediaPart.videoMetadata = { fps: Number(videoFps) };
    }

    onProgress && onProgress('AI 正在完整觀看短片／聽取錄音，並製作分段逐字稿與重點回顧...');

    const systemInstruction = `你是「粵聽筆記 CantoFlow」，負責代替用戶完整觀看教學短片、Zoom 錄影檔或聆聽錄音，產出按主題分段的繁體書面語逐字稿與學習回顧。
${langRules}
請結合畫面文字、投影片、圖表與講者解說：
1. 依主題分章節（chapters），包含時間戳、語言、分段逐字稿（segments，含畫面摘要 visual_summary）及重點（takeaways）。
2. 提取專業詞彙至 glossary。
3. 在 review 產出核心摘要、章節重點、行動項目與 3-5 題自我複習問答。`;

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
            properties: {
              term: { type: 'STRING' },
              explanation: { type: 'STRING' }
            },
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
                properties: {
                  question: { type: 'STRING' },
                  answer: { type: 'STRING' }
                },
                required: ['question', 'answer']
              }
            }
          },
          required: ['executive_summary', 'key_chapters', 'action_items', 'review_questions']
        }
      },
      required: ['suggested_title', 'chapters', 'glossary', 'review']
    };

    return callGenerateContent({
      apiKey,
      model,
      systemInstruction,
      contents: [
        {
          role: 'user',
          parts: [
            mediaPart,
            { text: '請完整分析以上短片／錄影檔的聲音與畫面，並輸出分段逐字稿、即時重點、名詞解釋與完整重點回顧。' }
          ]
        }
      ],
      responseSchema,
      thinkingLevel: 'low'
    });
  }

  global.CantoFlowGemini = {
    MODEL_PRICING,
    getModelPricing,
    estimateCost,
    testApiConnection,
    analyzeLiveChunk,
    generateSessionReview,
    analyzeUploadedFile,
    formatSec
  };
})(window);
