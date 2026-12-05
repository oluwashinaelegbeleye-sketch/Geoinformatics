const config = require('./config');
const { logger } = require('./logger');

async function fetchJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
    return JSON.parse(body);
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Groq and OpenRouter (OpenAI-compatible) ---------- */
async function callOpenAICompatible({ url, key, model, headers = {}, extraBody = {}, tokenBoost = 0 }, messages, opts) {
  const data = await fetchJson(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...headers,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature,
        // reasoning models spend part of this budget on thinking, so add headroom
        max_tokens: opts.maxTokens + tokenBoost,
        ...extraBody,
      }),
    },
    config.timeoutMs
  );
  const text = data?.choices?.[0]?.message?.content;
  if (!text || !text.trim()) throw new Error('Empty response');
  return text.trim();
}

/* ---------- Gemini ---------- */
async function callGemini(messages, opts) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');

  // Gemini needs alternating user/model turns, so merge consecutive same-role messages
  const contents = [];
  for (const m of messages.filter((x) => x.role !== 'system')) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += `\n\n${m.content}`;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (contents.length && contents[0].role !== 'user') contents.shift();

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.gemini.model}:generateContent`;
  const data = await fetchJson(
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.gemini.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: opts.temperature, maxOutputTokens: opts.maxTokens + 1500 },
      }),
    },
    config.timeoutMs
  );
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text.trim()) throw new Error('Empty response');
  return text.trim();
}

/* ---------- Provider chain: Groq -> Gemini -> OpenRouter ---------- */
function getProviders() {
  const providers = [];

  if (config.groq.key) {
    const isGptOss = /gpt-oss/i.test(config.groq.model);
    providers.push({
      name: `groq (${config.groq.model})`,
      run: (m, o) =>
        callOpenAICompatible(
          {
            url: 'https://api.groq.com/openai/v1/chat/completions',
            key: config.groq.key,
            model: config.groq.model,
            extraBody: isGptOss ? { reasoning_effort: config.groq.reasoningEffort } : {},
            tokenBoost: isGptOss ? 2500 : 0,
          },
          m,
          o
        ),
    });
  }

  if (config.gemini.key) {
    providers.push({ name: `gemini (${config.gemini.model})`, run: callGemini });
  }

  if (config.openrouter.key) {
    providers.push({
      name: `openrouter (${config.openrouter.model})`,
      run: (m, o) =>
        callOpenAICompatible(
          {
            url: 'https://openrouter.ai/api/v1/chat/completions',
            key: config.openrouter.key,
            model: config.openrouter.model,
            headers: { 'HTTP-Referer': 'https://github.com', 'X-Title': config.botName },
          },
          m,
          o
        ),
    });
  }
  return providers;
}

async function chat(messages, options = {}) {
  const opts = { temperature: 0.4, maxTokens: 1200, ...options };
  const providers = getProviders();
  if (!providers.length) throw new Error('No AI API keys configured. Check your .env file.');

  const errors = [];
  for (const p of providers) {
    try {
      const text = await p.run(messages, opts);
      logger.info({ provider: p.name }, 'AI reply generated');
      return { text, provider: p.name };
    } catch (err) {
      logger.warn({ provider: p.name, err: err.message }, 'Provider failed, trying next');
      errors.push(`${p.name}: ${err.message}`);
    }
  }
  throw new Error(`All AI providers failed. ${errors.join(' | ')}`);
}

module.exports = { chat };
