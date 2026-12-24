// Loopback only. The default transport never reads credentials or uses the network.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { localAssets } from './assets.mjs';

export function database(sqlite) {
  function prepare(sql, params = []) {
    const stmt = sqlite.prepare(sql);
    const execute = () =>
      stmt.columns().length ? { results: stmt.all(...params) } : { success: true, meta: stmt.run(...params) };
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => stmt.get(...params) ?? null,
      all: async () => execute(),
      run: async () => execute(),
      execute,
    };
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map((s) => s.execute());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

export async function pages(origin, file, realMail = null) {
  if (file !== ':memory:' && !fs.existsSync(file)) fs.closeSync(fs.openSync(file, 'wx', 0o600));
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE IF NOT EXISTS versions(name TEXT PRIMARY KEY)');
  for (const name of fs.readdirSync('site/migrations').sort()) {
    if (!name.endsWith('.sql') || db.prepare('SELECT 1 FROM versions WHERE name=?').get(name)) continue;
    db.exec('BEGIN');
    db.exec(fs.readFileSync('site/migrations/' + name, 'utf8'));
    db.prepare('INSERT INTO versions VALUES(?)').run(name);
    db.exec('COMMIT');
  }
  db.exec('CREATE TABLE IF NOT EXISTS lab_keys(id TEXT PRIMARY KEY, value TEXT)');
  function key(id) {
    db.prepare('INSERT OR IGNORE INTO lab_keys VALUES(?,?)').run(id, randomBytes(32).toString('hex'));
    return db.prepare('SELECT value FROM lab_keys WHERE id=?').get(id).value;
  }
  const inbox = realMail ? null : [];
  const env = {
    ASSETS: localAssets,
    DB: database(db),
    SYNC_ALLOWED_ORIGINS: origin,
    SYNC_LOOKUP_SECRET: key('lookup'),
    SYNC_JWT_SECRET: key('sign'),
    ...(realMail ?? {
      MAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'mock',
      MAIL_REQUEST: async (url, options) => {
        if (url !== 'https://api.brevo.com/v3/smtp/email') throw Error('Unexpected mail transport');
        const { to, subject, textContent, attachment } = JSON.parse(options.body);
        inbox.unshift({ address: to[0].email, subject, text: textContent, png: attachment?.[0].content });
        inbox.length = Math.min(12, inbox.length);
        return Response.json({ messageId: 'mock' }, { status: 201 });
      },
    }),
  };
  const routes = new Map();
  for (const route of [
    'passport/create',
    'passport/recover',
    'passport/recover/verify',
    'passport/redeem',
    'passport/profile',
    'passport/manage',
    'passport/refresh',
    'passport/send-code',
    'sync',
    'telemetry',
  ]) {
    const suffix = ['sync', 'passport/recover'].includes(route) ? '/index' : '';
    routes.set('/api/' + route, await import('../../site/functions/api/' + route + suffix + '.js'));
  }
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const reject = (status) => {
      res.statusCode = status;
      res.end();
    };
    try {
      if (
        (req.headers.origin && req.headers.origin !== origin) ||
        (req.method !== 'GET' && req.headers.origin !== origin)
      )
        return reject(403);
      if (inbox && req.url === '/api/mock-inbox' && req.method === 'POST') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify(inbox));
      }
      const handler = routes.get(req.url)?.['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()];
      if (!handler) return reject(404);
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 1024 * 1024) return reject(413);
        chunks.push(chunk);
      }
      const request = new Request(origin + req.url, {
        method: req.method,
        headers: req.headers,
        body: size ? Buffer.concat(chunks) : undefined,
      });
      const response = await handler({ request, env });
      res
        .writeHead(response.status, Object.fromEntries(response.headers))
        .end(Buffer.from(await response.arrayBuffer()));
    } catch {
      reject(500);
    }
  };
}
