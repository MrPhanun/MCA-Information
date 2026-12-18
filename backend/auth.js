// Login sessions.
// - POST /api/login checks the ID and password against MCAInfoDB.dbo.tbUser (Active users with a password).
//   In dev only, the demo account (demo / vibes123) also works, so a fresh database never locks you out.
// - A successful login gets a random session ID in an HttpOnly cookie (page scripts cannot read it).
// - requireUser() is what protects add / edit / delete: no valid session, no change.
// Sessions live in memory: restarting the server logs everyone out.
const crypto = require("crypto");
const { sql, getPool } = require("./db");
const { verifyPassword } = require("./tools/hash-password");

const APP_ENV = process.env.APP_ENV || "dev";
const DEMO_USER = { id: "demo", password: "vibes123", name: "Demo", role: "Admin" };
const COOKIE = "mca_sid";
const SESSION_MS = 8 * 60 * 60 * 1000; // 8 hours
// Wrong passwords allowed per address before a pause. LOGIN_MAX_FAILS=0 turns the pause off (dev).
const MAX_FAILS = process.env.LOGIN_MAX_FAILS === undefined ? 5 : Number(process.env.LOGIN_MAX_FAILS);
const LOCK_MS = 5 * 60 * 1000;          // ...before a 5-minute pause

const sessions = new Map(); // sid -> { id, name, role, expires }
const failures = new Map(); // client address -> { count, until }

function readCookie(req, name) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

// The logged-in user for this request, or null.
function currentUser(req) {
  const sid = readCookie(req, COOKIE);
  const s = sid && sessions.get(sid);
  if (!s) return null;
  if (s.expires < Date.now()) {
    sessions.delete(sid);
    return null;
  }
  s.expires = Date.now() + SESSION_MS; // sliding expiry while in use
  return { id: s.id, name: s.name, role: s.role };
}

// Use in a handler: `const user = requireUser(req, res, sendJson); if (!user) return;`
function requireUser(req, res, sendJson) {
  const user = currentUser(req);
  if (!user) sendJson(res, 401, { ok: false, needLogin: true, message: "Please log in to make changes." });
  return user;
}

function cookieHeader(sid, maxAgeSec) {
  return `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}`;
}

// Look the user up in tbUser. Returns { id, name, role } or null.
async function checkDbUser(id, password) {
  const pool = await getPool();
  const r = await pool.request()
    .input("id", sql.NVarChar(32), id)
    .query(`SELECT UserId, Username, Role, PasswordHash FROM dbo.tbUser
            WHERE UserId = @id AND Status = N'Active' AND PasswordHash IS NOT NULL`);
  const row = r.recordset[0];
  if (!row || !verifyPassword(password, row.PasswordHash)) return null;
  return { id: row.UserId, name: row.Username || row.UserId, role: row.Role || "User" };
}

function handleLogin(req, res, sendJson, body) {
  const ip = req.socket.remoteAddress || "?";
  const f = failures.get(ip);
  if (MAX_FAILS > 0 && f && f.until > Date.now()) {
    const mins = Math.ceil((f.until - Date.now()) / 60000);
    return sendJson(res, 429, { ok: false, message: `Too many wrong tries. Wait ${mins} minute${mins > 1 ? "s" : ""} and try again.` });
  }

  const id = String(body.id || "").trim();
  const password = String(body.password || "");
  if (!id || !password) return sendJson(res, 400, { ok: false, message: "ID and password are required." });

  (async () => {
    let user = null;
    if (APP_ENV === "dev" && id.toLowerCase() === DEMO_USER.id && password === DEMO_USER.password) {
      user = { id: DEMO_USER.id, name: DEMO_USER.name, role: DEMO_USER.role };
    } else {
      user = await checkDbUser(id, password);
    }

    if (!user) {
      // Count wrong tries within 15 minutes; the 5th one starts the pause.
      const now = Date.now();
      const fresh = !f || f.until || now - f.first > 15 * 60 * 1000;
      const rec = fresh ? { count: 0, first: now, until: 0 } : f;
      rec.count += 1;
      if (MAX_FAILS > 0 && rec.count >= MAX_FAILS) rec.until = now + LOCK_MS;
      failures.set(ip, rec);
      return sendJson(res, 401, { ok: false, message: "Wrong ID or password. Try again." });
    }

    failures.delete(ip);
    const sid = crypto.randomBytes(32).toString("hex");
    sessions.set(sid, { ...user, expires: Date.now() + SESSION_MS });
    res.setHeader("Set-Cookie", cookieHeader(sid, SESSION_MS / 1000));
    sendJson(res, 200, { ok: true, message: `Welcome back, ${user.name}!`, ...user });
  })().catch((err) => {
    console.error("[login]", err.message);
    sendJson(res, 500, { ok: false, message: "Can't check your login right now (database not reachable)." });
  });
}

function handleLogout(req, res, sendJson) {
  const sid = readCookie(req, COOKIE);
  if (sid) sessions.delete(sid);
  res.setHeader("Set-Cookie", cookieHeader("", 0));
  sendJson(res, 200, { ok: true, message: "Logged out. See you soon" });
}

// Drop expired sessions now and then.
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) if (s.expires < now) sessions.delete(sid);
  for (const [ip, f] of failures) if (f.until ? f.until < now : now - f.first > 15 * 60 * 1000) failures.delete(ip);
}, 10 * 60 * 1000).unref();

// End every login of this user (after their password was changed or reset),
// except the session making the request, if given (so changing your own password keeps you logged in).
function dropSessions(userId, exceptReq) {
  const keep = exceptReq ? readCookie(exceptReq, COOKIE) : "";
  const id = String(userId).toLowerCase();
  for (const [sid, s] of sessions) if (sid !== keep && String(s.id).toLowerCase() === id) sessions.delete(sid);
}

module.exports = { currentUser, requireUser, handleLogin, handleLogout, dropSessions };
