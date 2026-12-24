// Single-process loopback simulation. The account file must live outside Vite's root.
import { randomBytes, randomInt, createHash } from 'node:crypto';
import fs from 'node:fs';
const hex = (n) => randomBytes(n).toString('hex');
const digest = (s) => createHash('sha256').update(String(s)).digest('hex');
const hour = 3600000;
const check = (condition, reason = 'invalid') => {
  if (!condition) throw Error(reason);
};
export const dateAt = (time, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(time);
const address = (s) => {
  const email = String(s).trim().toLowerCase();
  check(email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email));
  return email;
};
function peers(devices, device) {
  const totals = {};
  for (const [key, days] of Object.entries(devices))
    if (key !== device)
      for (const [day, metrics] of Object.entries(days)) {
        const row = (totals[day] ??= {});
        for (const [k, n] of Object.entries(metrics)) {
          if (Array.isArray(n)) row[k] = n.map((v, i) => v + (row[k]?.[i] ?? 0));
          else row[k] = (row[k] ?? 0) + n;
        }
      }
  return totals;
}
export function createLab(file, clock = Date.now) {
  let db =
    file && fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file))
      : { offset: 0, users: [], mail: [], challenges: [], sessions: {} };
  return (op, body = {}, token = '') => {
    const data = structuredClone(db);
    const now = clock() + data.offset;
    const find = (email) => data.users.find((u) => u.email === email);
    const mail = (to, kind, extra = {}) => data.mail.unshift({ to, kind, time: now, ...extra });
    for (const u of data.users)
      if (u.pending && u.pending.at <= now) {
        if (!find(u.pending.email)) {
          u.email = u.pending.email;
          mail(u.email, 'changed');
        }
        delete u.pending;
      }
    const session = data.sessions[digest(token)];
    let user = data.users.find((u) => u.id === session?.id);
    const requireSession = () => check(user && session.device === body.device, 'expired');
    const revoke = () => {
      for (const [k, v] of Object.entries(data.sessions)) if (v.id === user.id) delete data.sessions[k];
    };
    const result = {};
    const signIn = (rotate = false) => {
      if (rotate) {
        revoke();
        const code = 'TG-' + hex(12).toUpperCase().match(/.{4}/g).join('-');
        user.secret = digest(code);
        result.code = code;
      }
      result.token = hex(32);
      data.sessions[digest(result.token)] = { id: user.id, device: body.device };
    };
    const verify = (kind, to, value) => {
      const i = data.challenges.findIndex(
        (c) =>
          c.kind === kind &&
          c.to === to &&
          c.device === body.device &&
          c.until > now &&
          c.code === value &&
          c.owner === (find(to)?.secret ?? null),
      );
      check(i >= 0, 'otp');
      data.challenges.splice(i, 1);
    };
    const { device } = body;
    check(/^[a-f0-9-]{36}$/.test(device));
    if (op === 'status') return { offset: data.offset };
    if (op === 'clock') {
      check([1, 24, 48].includes(body.hours));
      data.offset += body.hours * hour;
    } else if (op === 'mail') {
      result.mail = data.mail.slice(0, 60);
    } else if (op === 'send') {
      const kind = body.kind;
      check(['join', 'recover', 'old', 'new'].includes(kind));
      if (['old', 'new'].includes(kind)) requireSession();
      const to = kind === 'old' ? user.email : address(body.email);
      check(Boolean(find(to)) === ['old', 'recover'].includes(kind), 'email');
      const code = String(randomInt(100000, 1000000));
      data.challenges = data.challenges.filter(
        (c) => c.until > now && !(c.kind === kind && c.to === to && c.device === device),
      );
      data.challenges.push({ kind, to, device, code, until: now + 600000, owner: find(to)?.secret ?? null });
      mail(to, kind, { otp: code });
    } else if (op === 'logout') {
      delete data.sessions[digest(token)];
    } else {
      if (op === 'join') {
        const email = address(body.email);
        const name = String(body.name ?? '').trim();
        check(!find(email) && name.length && name.length <= 24 && typeof body.zone === 'string');
        verify(op, email, body.otp);
        const issued = dateAt(now, body.zone);
        const avatar = /^[a-z0-9-]+$/.test(body.avatar) ? body.avatar : 'classic-fresh-taenggeu';
        const card = { issued, avatar, name, id: hex(6) };
        user = { ...card, email, zone: body.zone, dates: [], unlocks: [], rewards: {}, devices: {} };
        data.users.push(user);
        signIn(true);
        mail(email, 'card', { card });
      } else if (op === 'recover') {
        user = find(address(body.email));
        check(user);
        verify(op, user.email, body.otp);
        delete user.pending;
        signIn(true);
      } else if (op === 'login') {
        user = data.users.find((u) => u.secret === digest(String(body.code).trim().toUpperCase()));
        check(user, 'badCode');
        signIn();
      } else {
        requireSession();
        if (op === 'change') {
          const email = address(body.email);
          check(!find(email), 'email');
          verify('new', email, body.otp);
          if (body.lost) {
            check(user.secret === digest(String(body.code).trim().toUpperCase()), 'badCode');
            check(!user.pending);
            user.pending = { email, at: now + 48 * hour };
            mail(user.email, 'waiting', user.pending);
          } else {
            verify('old', user.email, body.old);
            mail(user.email, 'changed');
            user.email = email;
            delete user.pending;
          }
        } else if (op === 'cancel') delete user.pending;
        else if (op === 'sync') {
          check(user.id === body.id, 'expired');
          for (const [id, t] of Object.entries(body.rewards ?? {}))
            if (Number.isSafeInteger(t)) user.rewards[id] ??= t;
          if (body.preferences) user.preferences = body.preferences;
          if (body.details) user.devices[device] = body.details;
          if (body.share) result.details = peers(user.devices, device);
          if (body.pull) result.preferences = user.preferences;
        } else check(op === 'visit');
      }
      const today = dateAt(now, user.zone);
      const days = new Set(user.dates);
      days.add(today);
      if (op === 'visit')
        for (const t of body.visits ?? []) {
          if (Number.isSafeInteger(t) && t <= now && dateAt(t, user.zone) >= user.issued)
            days.add(dateAt(t, user.zone));
        }
      user.dates = [...days].sort();
      result.fresh = [1, 3, 7, 30].filter((n) => days.size >= n && !user.unlocks.includes(n));
      user.unlocks.push(...result.fresh);
      const { secret, devices, preferences, ...profile } = user;
      result.profile = profile;
    }
    if (file) {
      fs.writeFileSync(file + '.new', JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(file + '.new', file);
    }
    db = data;
    return { ...result, offset: data.offset };
  };
}
