// @ts-check
import { defineConfig } from 'astro/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createBooking } from './functions/_lib/create-booking.js';
import { appendBooking, readBookings } from './functions/_lib/local-store.js';

const HOUSES_PATH = fileURLToPath(new URL('./src/data/houses.json', import.meta.url));

/**
 * Подхватывает site/.env для локального запуска: Astro кладёт .env только в
 * import.meta.env, а серверной части (приём заявок, Telegram) нужен process.env.
 * Существующие переменные окружения имеют приоритет и не перезаписываются.
 */
try {
  const envPath = fileURLToPath(new URL('./.env', import.meta.url));
  const text = await readFile(envPath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!match) continue;
    const key = match[1];
    const value = match[2].replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
  console.log('[env] переменные из .env загружены');
} catch {
  /* .env нет — работаем на переменных окружения */
}
const MAX_BODY = 8 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Приём заявок на dev-сервере. В продакшене тот же контракт реализует
 * Cloudflare Pages Function (functions/api/booking.js): разница только в
 * хранилище — локальный файл против коммита в GitHub.
 */
function bookingDevApi() {
  return {
    name: 'little-yard-booking-api',
    configureServer(server) {
      server.middlewares.use('/api/booking', async (req, res) => {
        const send = (status, body) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(body));
        };

        if (req.method !== 'POST') {
          return send(405, { ok: false, errors: ['Используйте POST.'] });
        }

        try {
          const payload = JSON.parse((await readBody(req)) || '{}');
          const bookings = await readBookings();
          const houses = JSON.parse(await readFile(HOUSES_PATH, 'utf8')).houses;

          // SITE_URL задаёт публичный адрес для ссылок в уведомлениях: локально
          // Telegram не делает кликабельными ссылки на localhost.
          const origin = process.env.SITE_URL || 'http://' + (req.headers.host || 'localhost:4321');
          const result = await createBooking({ input: payload, bookings, houses, env: process.env, siteUrl: origin });
          if (!result.ok) return send(result.status, { ok: false, errors: result.errors });

          await appendBooking(result.booking);
          console.log(
            `[booking] ${result.booking.id} ${result.booking.house} ` +
              `${result.booking.checkin}→${result.booking.checkout}; telegram: ` +
              (result.telegram?.sent ? 'sent' : result.telegram?.reason)
          );

          return send(201, {
            ok: true,
            booking: {
              id: result.booking.id,
              checkin: result.booking.checkin,
              checkout: result.booking.checkout,
            },
            telegram: result.telegram,
          });
        } catch (error) {
          console.error('[booking] error', error);
          return send(500, { ok: false, errors: ['Не удалось сохранить заявку. Попробуйте позже.'] });
        }
      });
    },
  };
}


// Типограф: привязывает короткие предлоги и союзы к следующему слову
// неразрывным пробелом, чтобы «А» и «в» не висели в конце строки.
function typograph() {
  return {
    name: 'typograph',
    hooks: {
      'astro:build:done': async ({ dir, logger }) => {
        const { readdir, readFile, writeFile } = await import('node:fs/promises');
        const { fileURLToPath } = await import('node:url');
        const { join } = await import('node:path');

        const SHORT = /(^|[\s(«"„])(в|во|на|и|с|со|к|ко|у|о|об|обо|от|до|по|за|из|а|но|не|ни|же|ли|бы|что|как|при|для|или|то|при|над|под|без|через|между)(\s+)/gi;
        const UNITS = /(\d)\s+(₽|м²|км|мин|ч|Гбит\/с|м2|м)(\s|$|[.,;:!?)])/g;

        async function walk(path) {
          const entries = await readdir(path, { withFileTypes: true });
          const files = [];
          for (const entry of entries) {
            const full = join(path, entry.name);
            if (entry.isDirectory()) files.push(...(await walk(full)));
            else if (entry.name.endsWith('.html')) files.push(full);
          }
          return files;
        }

        let changed = 0;
        for (const file of await walk(fileURLToPath(dir))) {
          let html = await readFile(file, 'utf8');
          const protectedBlocks = [];
          html = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, (m) => {
            protectedBlocks.push(m);
            return `\u0000${protectedBlocks.length - 1}\u0000`;
          });

          const parts = html.split(/(<[^>]+>)/);
          for (let i = 0; i < parts.length; i++) {
            if (parts[i].startsWith('<')) continue;
            parts[i] = parts[i].replace(SHORT, '$1$2\u00A0').replace(UNITS, '$1\u00A0$2$3');
          }
          let result = parts.join('');
          result = result.replace(/\u0000(\d+)\u0000/g, (_, idx) => protectedBlocks[Number(idx)]);

          if (result !== html) {
            await writeFile(file, result, 'utf8');
            changed++;
          }
        }
        logger.info(`типограф: обработано файлов — ${changed}`);
      },
    },
  };
}

export default defineConfig({
  site: process.env.SITE_URL || 'https://little-yard.ru',
  integrations: [typograph()],
  build: {
    inlineStylesheets: 'auto',
  },
  vite: {
    plugins: [bookingDevApi()],
  },
});
