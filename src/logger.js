const pino = require('pino');

const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
// Baileys is very chatty, so keep its logger quiet
const baileysLogger = pino({ level: 'warn' });

module.exports = { logger, baileysLogger };
