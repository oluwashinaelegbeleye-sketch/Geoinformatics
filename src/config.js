require('dotenv').config();

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

module.exports = {
  botName: 'Survey and Geoinformatics Tutor',

  groq: {
    key: process.env.GROQ_API_KEY || '',
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
    reasoningEffort: process.env.GROQ_REASONING_EFFORT || 'medium',
  },
  gemini: {
    key: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  },
  openrouter: {
    key: process.env.OPENROUTER_API_KEY || '',
    model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
  },

  pairingNumber: (process.env.PAIRING_NUMBER || '').replace(/\D/g, ''),
  allowGroups: String(process.env.ALLOW_GROUPS || 'false').toLowerCase() === 'true',
  authDir: process.env.AUTH_DIR || './auth',

  port: num(process.env.PORT, 3000),
  dashboardToken: process.env.DASHBOARD_TOKEN || '',

  historyLimit: num(process.env.HISTORY_LIMIT, 12),
  cooldownMs: num(process.env.COOLDOWN_MS, 2500),
  timeoutMs: num(process.env.AI_TIMEOUT_MS, 60000),
};
