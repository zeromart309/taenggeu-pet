import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
function createD1Adapter(sqlite) {
  function makeStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...next) {
        return makeStatement(sql, next);
      },
      async first() {
        const stmt = sqlite.prepare(sql);
        return stmt.get(...params) ?? null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        return { results: stmt.all(...params) };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return { success: true, meta: info };
      },
    };
  }
  return {
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await (s.sql.trim().startsWith('SELECT') ? s.all() : s.run()));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

const sqlite = new DatabaseSync(process.argv[2] || ':memory:');
sqlite.exec('CREATE TABLE IF NOT EXISTS versions(name TEXT PRIMARY KEY)');
for (const file of fs.readdirSync('site/migrations').sort()) {
  if (!file.endsWith('.sql') || sqlite.prepare('SELECT 1 FROM versions WHERE name=?').get(file)) continue;
  sqlite.exec(fs.readFileSync(path.join('site/migrations', file), 'utf8'));
  sqlite.prepare('INSERT INTO versions VALUES(?)').run(file);
}
const env = {
  DB: createD1Adapter(sqlite),
  SYNC_ALLOWED_ORIGINS: 'http://127.0.0.1:18842',
  SYNC_LOOKUP_SECRET: process.env.LOCAL_LOOKUP || randomBytes(32).toString('hex'),
  SYNC_JWT_SECRET: process.env.LOCAL_SIGN || randomBytes(32).toString('hex'),
};
const routes = new Map();
for (const name of [
  'passport/create',
  'passport/redeem',
  'passport/profile',
  'passport/manage',
  'passport/refresh',
  'sync',
  'telemetry',
]) {
  routes.set(
    '/api/' + name,
    await import('../site/functions/api/' + (name === 'sync' ? 'sync/index' : name) + '.js'),
  );
}
http
  .createServer(async (req, res) => {
    try {
      const handler = routes.get(req.url)?.['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()];
      if (!handler) {
        res.writeHead(404).end();
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request('http://127.0.0.1:18841' + req.url, {
        method: req.method,
        headers: req.headers,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      const r = await handler({ request, env });
      console.log(req.method, req.url, r.status);
      res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.writeHead(500).end();
    }
  })
  .listen(18841, '127.0.0.1');
