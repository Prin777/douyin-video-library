const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, createHash, scryptSync, timingSafeEqual } = require('node:crypto');

const day = 86400;
const deviceAge = 365 * day;
const token = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
const passwordHash = (password, salt = randomBytes(16).toString('hex')) =>
  salt + ':' + scryptSync(password, salt, 64).toString('hex');

function matches(password, hash) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const stored = hash || dummyHash;
  return timingSafeEqual(Buffer.from(stored), Buffer.from(passwordHash(password, stored.split(':')[0]))) && !!hash;
}

const dummyHash = passwordHash(token());

async function openAuth() {
  const origin = new URL(process.env.AUTH_ORIGIN);
  if (origin.protocol !== 'https:' && !(
    origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  )) throw new Error('AUTH_ORIGIN 必须使用 HTTPS（本机测试除外）');
  const lanOrigin = process.env.AUTH_LAN_ORIGIN ? new URL(process.env.AUTH_LAN_ORIGIN) : null;
  if (lanOrigin && (lanOrigin.protocol !== 'http:' || lanOrigin.href !== lanOrigin.origin + '/' ||
    !/^(10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)$/.test(lanOrigin.hostname))) {
    throw new Error('AUTH_LAN_ORIGIN 必须是私有 IPv4 的 HTTP 源地址');
  }
  const publicHttpOrigin = process.env.AUTH_PUBLIC_HTTP_ORIGIN ? new URL(process.env.AUTH_PUBLIC_HTTP_ORIGIN) : null;
  if (publicHttpOrigin && (publicHttpOrigin.protocol !== 'http:' ||
    publicHttpOrigin.href !== publicHttpOrigin.origin + '/' || !publicHttpOrigin.port ||
    publicHttpOrigin.hostname !== origin.hostname || publicHttpOrigin.host === lanOrigin?.host)) {
    throw new Error('AUTH_PUBLIC_HTTP_ORIGIN 必须使用与 AUTH_ORIGIN 相同的主机名，并指定独立的 HTTP 端口');
  }
  if (publicHttpOrigin && publicHttpOrigin.host === origin.host) {
    throw new Error('公网 HTTP 和 HTTPS 入口必须使用不同的端口');
  }
  const webAge = Number(process.env.WEB_SESSION_SECONDS || day);
  if (!Number.isSafeInteger(webAge) || webAge < 1 || webAge >= deviceAge) throw new Error('WEB_SESSION_SECONDS 无效');
  const file = path.resolve(process.env.AUTH_FILE || '.auth/state.json');
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  let state;
  let pending = Promise.resolve();

  function save(change) {
    const next = pending.then(async () => {
      const draft = JSON.parse(JSON.stringify(state));
      const result = change(draft);
      if (result === false) return false;
      const temporary = file + '.tmp';
      await fs.writeFile(temporary, JSON.stringify(draft), { mode: 0o600 });
      await fs.rename(temporary, file);
      state = draft;
      return result;
    });
    pending = next.catch(() => {});
    return next;
  }

  try {
    state = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const password = process.env.ADMIN_PASSWORD || '123456';
    if (password.length < 6 || password.length > 256) {
      throw new Error('ADMIN_PASSWORD 必须为 6 到 256 个字符');
    }
    state = { admin: passwordHash(password), users: [], roles: [], devices: {} };
    await save(() => {});
  }

  const sessions = new Map();
  const attempts = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
    for (const [key, attempt] of attempts) if (attempt.until <= now) attempts.delete(key);
  }, 60000);
  cleanup.unref();

  const primary = { origin: origin.origin, secure: origin.protocol === 'https:',
    cookieName: origin.protocol === 'https:' ? '__Host-video_session' : 'video_session' };
  const lan = lanOrigin && { origin: lanOrigin.origin, secure: false, cookieName: 'video_lan_session' };

  const publicHttp = publicHttpOrigin &&
    { origin: publicHttpOrigin.origin, secure: false, cookieName: 'video_public_http_session' };

  function accessFor(req) {
    if (lan && req.headers.host === lanOrigin.host) return lan;
    if (publicHttp && req.headers.host === publicHttpOrigin.host) return publicHttp;
    return primary;
  }

  function cookie(res, access, value, age) {
    res.setHeader('Set-Cookie', `${access.cookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${access.secure ? '; Secure' : ''}`);
  }

  function account(name) {
    if (name === 'admin') return { name, admin: true, password: state.admin };
    return state.users.find(user => user.name === name);
  }

  function identify(req, res) {
    const access = accessFor(req);
    const { cookieName } = access;
    const value = (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    if (!/^[a-f0-9]{64}$/.test(value || '')) return;
    const key = digest(value);
    const device = access.secure && state.devices[key];
    const session = device || sessions.get(key);
    if (!session || (!device && (session.access !== access || session.expires <= Date.now()))) return;
    const user = account(session.name);
    if (!user) return;
    if (device) cookie(res, access, value, deviceAge);
    const authors = state.roles.find(role => role.name === user.role)?.authors || [];
    return { key, device, user, access, allows: author => user.admin || authors.includes(author) };
  }

  async function login(req, res, body) {
    // Keyed by account and globally, so proxy headers cannot bypass the limit.
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
    const user = account(name);
    const now = Date.now();
    for (const [key, limit] of [[user?.name || 'unknown', 10], ['*', 80]]) {
      const previous = attempts.get(key);
      const attempt = previous?.until > now ? previous : { until: now + 600000, count: 0 };
      if (attempt.count >= limit) return 429;
      attempt.count++;
      attempts.set(key, attempt);
    }
    if (!matches(body.password, user?.password)) return 401;
    attempts.delete(user.name);
    const value = token();
    const key = digest(value);
    const access = accessFor(req);
    const persistent = body.device === true && access.secure && /^VideoLibraryAndroid\//.test(req.headers['user-agent']?.split(' ').at(-1) || '');
    if (persistent) {
      const issued = await save(draft => {
        const currentPassword = user.admin ? draft.admin : draft.users.find(item => item.name === name)?.password;
        if (currentPassword !== user.password) return false;
        draft.devices[key] = { name };
        return true;
      });
      if (!issued) return 401;
    } else {
      sessions.set(key, { name, access, expires: now + webAge * 1000 });
    }
    cookie(res, access, value, persistent ? deviceAge : webAge);
    return 200;
  }

  async function logout(res, identity) {
    if (identity.device) await save(draft => { delete draft.devices[identity.key]; });
    else sessions.delete(identity.key);
    cookie(res, identity.access, '', 0);
  }

  async function configure(body) {
    const { action } = body;
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : '';
    if (!/^[\p{L}\p{N}_-]{1,40}$/u.test(name) || name === 'admin') return false;
    const result = await save(draft => {
      if (action === 'role' && Array.isArray(body.authors) &&
        body.authors.every(author => typeof author === 'string')) {
        if (body.createOnly === true && draft.roles.some(role => role.name === name)) return false;
        draft.roles = draft.roles.filter(role => role.name !== name);
        draft.roles.push({ name, authors: [...new Set(body.authors)] });
        return true;
      }
      if (action === 'user' && draft.roles.some(role => role.name === body.role)) {
        const existing = draft.users.find(user => user.name === name);
        const password = body.password;
        if (existing && password === '') {
          existing.role = body.role;
          return true;
        }
        if (typeof password !== 'string' || password.length < 12 || password.length > 256) return false;
        draft.users = draft.users.filter(user => user.name !== name);
        draft.users.push({ name, role: body.role, password: passwordHash(password) });
        revokeDevices(draft, name);
        return true;
      }
      if (action === 'remove' || action === 'revoke') {
        if (action === 'remove') draft.users = draft.users.filter(user => user.name !== name);
        revokeDevices(draft, name);
        return true;
      }
      return false;
    });
    return result;
  }

  function revokeDevices(draft, name) {
    for (const [key, device] of Object.entries(draft.devices)) if (device.name === name) delete draft.devices[key];
    for (const [key, session] of sessions) if (session.name === name) sessions.delete(key);
  }

  function updateDownloadAuthor(name, url, onlyIfMissing = false) {
    return save(draft => {
      const authors = draft.downloadAuthors || [];
      if (onlyIfMissing && authors.some(author => author.name === name)) return false;
      draft.downloadAuthors = authors.filter(author => author.name !== name);
      if (url) draft.downloadAuthors.push({ name, url });
      return true;
    });
  }

  return {
    downloadAuthors: () => state.downloadAuthors || [], updateDownloadAuthor,
    expectedOrigin: req => accessFor(req).origin, identify, login, logout, configure,
    config: () => ({ roles: state.roles, users: state.users.map(({ name, role }) => ({ name, role })) }),
  };
}

module.exports = openAuth;
