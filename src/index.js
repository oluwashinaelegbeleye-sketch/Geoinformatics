const fs = require('fs');
const path = require('path');
const qrcode = require('qrcode-terminal');
const baileys = require('@whiskeysockets/baileys');

const makeWASocket = baileys.default;
const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = baileys;

const config = require('./config');
const state = require('./state');
const { logger, baileysLogger } = require('./logger');
const ai = require('./ai');
const { startDashboard } = require('./dashboard');
const { SYSTEM_PROMPT, ASSIGNMENT_SYSTEM_PROMPT, SCOPE_REFUSAL } = require('./prompt');
const { buildPdf, buildDocx, extractTitle, safeFileName } = require('./documents');

/* ---------- In-memory state ---------- */
const histories = new Map(); // jid -> [{role, content}]
const lastSeen = new Map(); // jid -> timestamp (cooldown)
const busy = new Set(); // jids currently being processed

const HELP_TEXT = `*${config.botName}*

I am your tutor for *Surveying and Geoinformatics*. Ask me anything about levelling, traversing, GNSS, GIS, remote sensing, photogrammetry, cartography, geodesy and more.

*Commands*
- */assignment <topic or question>*: get a PDF assignment
- */assignment docx <topic or question>*: get a Word (.docx) assignment
- */quiz <topic>*: 5 practice questions on a topic
- */clear*: reset our conversation
- */help*: show this menu

_Example:_ /assignment pdf Explain closed traverse computation and Bowditch adjustment`;

/* ---------- Helpers ---------- */
function getText(msg) {
  let m = msg.message;
  if (!m) return '';
  // unwrap ephemeral / view-once / document-with-caption containers
  m = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.documentWithCaptionMessage?.message || m;
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

function splitMessage(text, max = 3500) {
  if (text.length <= max) return [text];
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(' ', max);
    if (cut <= 0) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function pushHistory(jid, role, content) {
  const h = histories.get(jid) || [];
  h.push({ role, content });
  while (h.length > config.historyLimit) h.shift();
  histories.set(jid, h);
}

async function reply(sock, jid, text, quoted) {
  const parts = splitMessage(text);
  for (let i = 0; i < parts.length; i++) {
    await sock.sendMessage(jid, { text: parts[i] }, i === 0 && quoted ? { quoted } : undefined);
  }
}

// Empties the auth folder (not the folder itself, since it may be a Docker volume mount)
function clearAuth() {
  try {
    for (const f of fs.readdirSync(config.authDir)) {
      fs.rmSync(path.join(config.authDir, f), { recursive: true, force: true });
    }
  } catch (err) {
    logger.warn({ err: err.message }, 'Could not clear auth folder');
  }
}

/* ---------- Command handlers ---------- */
async function handleTutorChat(sock, jid, text, msg) {
  const history = histories.get(jid) || [];
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...history, { role: 'user', content: text }];
  const { text: answer } = await ai.chat(messages, { maxTokens: 1400 });
  pushHistory(jid, 'user', text);
  pushHistory(jid, 'assistant', answer);
  await reply(sock, jid, answer, msg);
}

async function handleQuiz(sock, jid, topic, msg) {
  if (!topic) return reply(sock, jid, 'Usage: */quiz <topic>*\nExample: /quiz differential levelling', msg);
  const prompt =
    `Create a 5-question practice quiz on this Survey/Geoinformatics topic: "${topic}". ` +
    'Mix short conceptual and calculation questions, number them 1 to 5, and do NOT show answers. ' +
    'End with: "Send me your answers and I will mark them."';
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: prompt }];
  const { text: quiz } = await ai.chat(messages, { maxTokens: 900 });
  pushHistory(jid, 'user', `Quiz me on ${topic}`);
  pushHistory(jid, 'assistant', quiz);
  await reply(sock, jid, quiz, msg);
}

async function handleAssignment(sock, jid, args, msg) {
  let format = 'pdf';
  const first = (args.split(/\s+/)[0] || '').toLowerCase();
  if (['pdf', 'docx', 'doc', 'word'].includes(first)) {
    format = first === 'pdf' ? 'pdf' : 'docx';
    args = args.slice(first.length).trim();
  }
  if (!args) {
    return reply(
      sock,
      jid,
      'Usage: */assignment [pdf|docx] <topic or question>*\n\nExample:\n/assignment pdf Explain GNSS positioning errors and how to reduce them',
      msg
    );
  }

  await reply(sock, jid, `Preparing your ${format === 'pdf' ? 'PDF' : 'Word'} assignment. This can take up to a minute...`);

  const messages = [
    { role: 'system', content: ASSIGNMENT_SYSTEM_PROMPT },
    { role: 'user', content: `Write the assignment for the following:\n\n${args}` },
  ];
  const { text: md } = await ai.chat(messages, { maxTokens: 4000, temperature: 0.3 });

  if (md.trim().startsWith('OFF_TOPIC')) return reply(sock, jid, SCOPE_REFUSAL, msg);

  const title = extractTitle(md, 'Survey and Geoinformatics Assignment');
  const base = safeFileName(title);

  let buffer, mimetype, fileName;
  if (format === 'pdf') {
    buffer = await buildPdf(md, title, config.botName);
    mimetype = 'application/pdf';
    fileName = `${base}.pdf`;
  } else {
    buffer = await buildDocx(md, title, config.botName);
    mimetype = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    fileName = `${base}.docx`;
  }

  await sock.sendMessage(
    jid,
    {
      document: buffer,
      mimetype,
      fileName,
      caption: `Here is your assignment: *${title}*\n\nPlease read it, understand it and put it in your own words. Verify the references before submitting.`,
    },
    { quoted: msg }
  );
  pushHistory(jid, 'user', `Assignment request: ${args}`);
  pushHistory(jid, 'assistant', `I generated an assignment document titled "${title}".`);
}

/* ---------- Main message handler ---------- */
async function handleMessage(sock, msg) {
  const jid = msg.key.remoteJid;
  const text = getText(msg);

  if (!text) {
    return reply(sock, jid, 'I can only read text messages for now. Please type your Survey or Geoinformatics question.', msg);
  }

  const now = Date.now();
  if (now - (lastSeen.get(jid) || 0) < config.cooldownMs) return;
  lastSeen.set(jid, now);

  if (busy.has(jid)) {
    return reply(sock, jid, 'Still working on your previous request. Please wait a moment.', msg);
  }
  busy.add(jid);

  try {
    await sock.readMessages([msg.key]);
    await sock.sendPresenceUpdate('composing', jid);

    const cmdMatch = text.match(/^[\/!]([a-zA-Z]+)\s*([\s\S]*)$/);
    if (cmdMatch) {
      const cmd = cmdMatch[1].toLowerCase();
      const args = cmdMatch[2].trim();
      if (['help', 'menu', 'start'].includes(cmd)) return await reply(sock, jid, HELP_TEXT, msg);
      if (['clear', 'reset', 'new'].includes(cmd)) {
        histories.delete(jid);
        return await reply(sock, jid, 'Conversation cleared. What would you like to study next?', msg);
      }
      if (['assignment', 'assign'].includes(cmd)) return await handleAssignment(sock, jid, args, msg);
      if (cmd === 'quiz') return await handleQuiz(sock, jid, args, msg);
      return await reply(sock, jid, 'Unknown command. Send */help* to see what I can do.', msg);
    }

    await handleTutorChat(sock, jid, text, msg);
  } catch (err) {
    logger.error({ err: err.message }, 'Failed to handle message');
    await reply(sock, jid, 'Sorry, I could not process that right now. Please try again in a moment.', msg).catch(() => {});
  } finally {
    busy.delete(jid);
    sock.sendPresenceUpdate('paused', jid).catch(() => {});
  }
}

/* ---------- WhatsApp connection ---------- */
async function start() {
  state.status = 'starting';

  const { state: authState, saveCreds } = await useMultiFileAuthState(config.authDir);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: authState,
    logger: baileysLogger,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  let pairingRequestedAt = 0;
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      state.status = 'waiting_qr';

      if (config.pairingNumber) {
        // Pairing-code mode: request a code (and refresh it if it is older than 2 minutes)
        if (Date.now() - pairingRequestedAt > 120000) {
          pairingRequestedAt = Date.now();
          try {
            const code = await sock.requestPairingCode(config.pairingNumber);
            state.pairingCode = code;
            logger.info(`PAIRING CODE: ${code}  (WhatsApp > Linked devices > Link with phone number)`);
          } catch (err) {
            logger.error({ err: err.message }, 'Could not request pairing code');
          }
        }
      } else {
        // QR mode: publish the QR to the dashboard and the terminal
        state.qr = qr;
        logger.info('Scan the QR code on the dashboard, or in the terminal below:');
        qrcode.generate(qr, { small: true });
      }
    }

    if (connection === 'open') {
      state.status = 'connected';
      state.qr = null;
      state.pairingCode = null;
      state.user = sock.user?.id ? sock.user.id.split(':')[0].split('@')[0] : null;
      logger.info(`${config.botName} is online.`);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      state.qr = null;
      state.pairingCode = null;

      if (code === DisconnectReason.loggedOut) {
        // Unlinked from the phone: wipe the old session and show a fresh QR on the dashboard
        logger.warn('Logged out from WhatsApp. Clearing the session so you can link again.');
        state.user = null;
        state.status = 'starting';
        clearAuth();
        setTimeout(start, 2000);
        return;
      }

      state.status = 'disconnected';
      logger.warn({ code }, 'Connection closed, reconnecting...');
      setTimeout(start, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      try {
        if (!msg.message || msg.key.fromMe) continue;
        const jid = msg.key.remoteJid;
        if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) continue;
        if (jid.endsWith('@g.us') && !config.allowGroups) continue;
        await handleMessage(sock, msg);
      } catch (err) {
        logger.error({ err: err.message }, 'Unhandled message error');
      }
    }
  });
}

process.on('unhandledRejection', (err) => logger.error({ err: String(err) }, 'unhandledRejection'));
process.on('uncaughtException', (err) => logger.error({ err: String(err) }, 'uncaughtException'));

startDashboard();
start();
