// Structured JSON logging — one pino instance; LOG_LEVEL env (default info).
// Every record gets {time, level, msg, module, ...fields}; import { log } and
// use log.child({module:'x'}) or log.info({module:'x', ...}, 'msg').
import pino from 'pino';

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'bridgeguard' },
});
