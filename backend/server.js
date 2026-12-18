const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

// Settings come from backend/.env.dev or backend/.env.prod (see package.json scripts).
const APP_ENV = process.env.APP_ENV || "dev";
const HOST = process.env.HOST || "localhost";
const PORT = Number(process.env.PORT) || 6002;
const SITE_URL = process.env.SITE_URL || `http://${HOST}:${PORT}`;
// Optional https address (phones only allow the camera on https). Off unless HTTPS_PORT and the certificate are set.
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 0;
const SECURE_URL = HTTPS_PORT ? process.env.SECURE_URL || `https://${HOST}:${HTTPS_PORT}` : "";
const PUBLIC_DIR = path.join(__dirname, "..", "frontend");
const auth = require("./auth");
const perms = require("./permissions");
const { hashPassword, verifyPassword } = require("./tools/hash-password");
const QRCode = require("qrcode");

// GET /api/qr?text=E000046 -> QR code as SVG (used by the printed asset label).
async function handleQr(req, res) {
  const text = new URL(req.url, "http://x").searchParams.get("text") || "";
  if (!text || text.length > 200) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("text is required (max 200 characters)");
  }
  try {
    const svg = await QRCode.toString(text, { type: "svg", margin: 0, errorCorrectionLevel: "M" });
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "max-age=3600" });
    res.end(svg);
  } catch {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Could not make QR code");
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

// Inventory: assets from dbo.tbMstAsset (database ASSET_DB, AccountingDB by default) on the same
// SQL Server as MCAInfoDB, read with the same Windows login. Search is open (no login needed).
// Every filled-in condition must match (AND); each is a "contains" search.
const ASSET_DB = process.env.ASSET_DB || "AccountingDB";
if (!/^[A-Za-z0-9_]+$/.test(ASSET_DB)) throw new Error("ASSET_DB must be a plain database name");
const ASSET_TABLE = `[${ASSET_DB}].dbo.tbMstAsset`;
const COUNT_TABLE = `[${ASSET_DB}].dbo.tbInventoryAsset`; // one row per counted asset

async function handleInventory(req, res) {
  const url = new URL(req.url, "http://localhost");
  const q = (name) => (url.searchParams.get(name) || "").trim();
  const code = q("code"), name = q("name"), location = q("location");
  try {
    const pool = await getPool();
    const r = await pool.request()
      .input("code", sql.NVarChar(40), code ? likeTerm(code) : null)
      .input("name", sql.NVarChar(210), name ? likeTerm(name) : null)
      .input("loc", sql.NVarChar(110), location ? likeTerm(location) : null)
      .query(`
        SELECT a.AssetCode, a.ProductName, a.Category, a.Location, a.Quantity, a.Status,
               CONVERT(char(10), a.RegDate, 23) AS RegDate,
               c.CountBy, CONVERT(char(16), c.CountDate, 120) AS CountDate
        FROM ${ASSET_TABLE} a
        LEFT JOIN ${COUNT_TABLE} c ON c.AssetCode = a.AssetCode
        WHERE (@code IS NULL OR a.AssetCode LIKE @code)
          AND (@name IS NULL OR a.ProductName LIKE @name)
          AND (@loc IS NULL OR a.Location LIKE @loc)
        ORDER BY a.AssetCode;
        SELECT COUNT(*) AS total, (SELECT COUNT(*) FROM ${COUNT_TABLE}) AS counted FROM ${ASSET_TABLE};
        SELECT DISTINCT Location FROM ${ASSET_TABLE} WHERE Location <> '' ORDER BY Location;`);
    const items = r.recordsets[0].map((a) => ({
      assetCode: a.AssetCode,
      productName: a.ProductName,
      category: a.Category || "",
      location: a.Location || "",
      quantity: a.Quantity,
      status: a.Status,
      regDate: a.RegDate || "",
      counted: a.CountDate ? { by: a.CountBy, at: a.CountDate } : null,
    }));
    sendJson(res, 200, {
      ok: true,
      total: r.recordsets[1][0].total,
      counted: r.recordsets[1][0].counted,
      count: items.length,
      locations: r.recordsets[2].map((x) => x.Location),
      items,
    });
  } catch (err) {
    console.error("[inventory]", err.message);
    sendJson(res, 500, { ok: false, message: "Asset database not reachable. Check that SQL Server is running." });
  }
}

// Users: MCAInfoDB.dbo.tbUser (SQL Server) with search / add / update / delete.
// The Add user form sends only ID, Name, Department, Role and Status; passwords are set separately.
const { sql, getPool } = require("./db");
const ROLES = ["User", "Admin"];
const STATUSES = ["Active", "Inactive"];
const DEPARTMENTS = ["ASSY", "MC", "PP", "QC", "PC", "Sale", "PE", "TD", "GA", "IT"];

function readBody(req, cb) {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > 1e5) req.destroy();
  });
  req.on("end", () => {
    try {
      cb(null, JSON.parse(raw || "{}"));
    } catch {
      cb(new Error("Invalid request body."));
    }
  });
}

// Password rule: 6 to 100 characters. Returns an error message, or "" when fine.
function passwordProblem(pw) {
  if (pw.length < 6) return "Password must be at least 6 characters.";
  if (pw.length > 100) return "Password is too long (100 characters max).";
  return "";
}

// Check and tidy a user sent by the browser. Returns { user } or { error }.
function cleanUser(data) {
  const s = (v) => String(v ?? "").trim();
  const user = {
    id: s(data.id),
    name: s(data.name),
    department: s(data.department),
    role: s(data.role),
    status: s(data.status) || "Active",
  };
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(user.id))
    return { error: "ID must be up to 32 letters, numbers, dots, dashes or underscores." };
  if (!user.name) return { error: "Name is required." };
  if (user.name.length > 80) return { error: "Name is too long (80 characters max)." };
  if (user.department && !DEPARTMENTS.includes(user.department)) return { error: "Choose a department from the list." };
  if (!ROLES.includes(user.role)) return { error: "Choose a role: User or Admin." };
  if (!STATUSES.includes(user.status)) return { error: "Choose a status." };
  return { user };
}


// Escape LIKE wildcards so a search for "a_b" matches the text "a_b".
const likeTerm = (s) => "%" + s.replace(/[\[%_]/g, (c) => "[" + c + "]") + "%";
const isDuplicate = (err) => [2627, 2601].includes(err && (err.number || (err.originalError && err.originalError.info && err.originalError.info.number)))
  || /UNIQUE KEY|duplicate key/i.test(String(err && err.message));

const toItem = (r) => ({
  id: r.UserId,
  name: r.Username || "",
  department: r.Department || "",
  role: r.Role || "",
  status: r.Status,
  hasPassword: !!r.HasPassword,
});

async function handleUsers(req, res) {
  // Searching is open. Add / edit / delete need a login AND the matching right on Permission > User.
  // The logged-in user is saved as RegBy / UpdateBy.
  let me = null;
  if (req.method !== "GET") {
    try {
      me = await perms.allow(req, res, sendJson, "user", { POST: "add", PUT: "edit", DELETE: "delete" }[req.method]);
    } catch (err) {
      console.error("[users]", err.message);
      return sendJson(res, 500, { ok: false, message: "Database not reachable. Check that SQL Server is running." });
    }
    if (!me) return;
  }
  const isMe = (id) => me && String(id).toLowerCase() === String(me.id).toLowerCase();
  const url = new URL(req.url, "http://localhost");
  const key = decodeURIComponent(url.pathname.slice("/api/users/".length)); // "" on the collection
  try {
    const pool = await getPool();

    if (req.method === "GET") {
      const q = (n) => (url.searchParams.get(n) || "").trim();
      const id = q("id"), name = q("name"), role = q("role");
      const r = await pool.request()
        .input("id", sql.NVarChar(40), id ? likeTerm(id) : null)
        .input("name", sql.NVarChar(100), name ? likeTerm(name) : null)
        .input("role", sql.NVarChar(20), role || null)
        .query(`
          SELECT UserId, Username, Department, Role, Status,
                 CASE WHEN PasswordHash IS NULL THEN 0 ELSE 1 END AS HasPassword
          FROM dbo.tbUser
          WHERE (@id IS NULL OR UserId LIKE @id)
            AND (@name IS NULL OR Username LIKE @name)
            AND (@role IS NULL OR Role = @role)
          ORDER BY UserId;
          SELECT COUNT(*) AS total FROM dbo.tbUser;`);
      const items = r.recordsets[0].map(toItem);
      return sendJson(res, 200, { ok: true, total: r.recordsets[1][0].total, count: items.length, roles: ROLES, statuses: STATUSES, departments: DEPARTMENTS, items });
    }

    if (req.method === "DELETE") {
      if (isMe(key)) return sendJson(res, 400, { ok: false, message: "You can't delete your own account." });
      const r = await pool.request()
        .input("key", sql.NVarChar(32), key)
        .query("DELETE FROM dbo.tbUser OUTPUT DELETED.Username, DELETED.UserId WHERE UserId = @key");
      if (!r.recordset.length) return sendJson(res, 404, { ok: false, message: "That user no longer exists." });
      const d = r.recordset[0];
      return sendJson(res, 200, { ok: true, message: `Deleted ${d.Username || d.UserId}.` });
    }
  } catch (err) {
    console.error("[users]", err.message);
    return sendJson(res, 500, { ok: false, message: "Database not reachable. Check that SQL Server is running." });
  }

  readBody(req, async (err, data) => {
    if (err) return sendJson(res, 400, { ok: false, message: err.message });
    const { user, error } = cleanUser(data);
    if (error) return sendJson(res, 400, { ok: false, message: error });
    const by = me.id;
    try {
      const pool = await getPool();
      const r = pool.request()
        .input("id", sql.NVarChar(32), user.id)
        .input("name", sql.NVarChar(80), user.name)
        .input("dept", sql.NVarChar(60), user.department || null)
        .input("role", sql.NVarChar(20), user.role)
        .input("status", sql.NVarChar(10), user.status)
        .input("by", sql.NVarChar(60), by);

      const password = String(data.password ?? "");

      if (req.method === "POST") {
        if (!password) return sendJson(res, 400, { ok: false, message: "Password is required." });
        const bad = passwordProblem(password);
        if (bad) return sendJson(res, 400, { ok: false, message: bad });
        await r.input("hash", sql.VarChar(200), hashPassword(password)).query(`
          INSERT INTO dbo.tbUser (UserId, Username, PasswordHash, Department, Role, Status, RegBy, RegDate, UpdateBy, UpdateDate)
          VALUES (@id, @name, @hash, @dept, @role, @status, @by, GETDATE(), @by, GETDATE())`);
        return sendJson(res, 201, { ok: true, message: `Added ${user.name}.`, user });
      }

      // PUT /api/users/:id: the ID itself can be changed if the new one is free.
      // Nobody can change their own role or status (no locking yourself out, no promoting yourself).
      if (isMe(key)) {
        const cur = (await pool.request().input("k", sql.NVarChar(32), key)
          .query("SELECT Role, Status FROM dbo.tbUser WHERE UserId = @k")).recordset[0];
        if (cur && (cur.Role !== user.role || cur.Status !== user.status))
          return sendJson(res, 400, { ok: false, message: "You can't change your own role or status. Ask another Admin." });
      }
      // A new password here is an Admin reset. Empty = keep the current password.
      let hash = null;
      if (password) {
        if (isMe(key))
          return sendJson(res, 400, { ok: false, message: "To change your own password, use Change password (it asks for your current one)." });
        if ((await perms.effective(me)).role !== "Admin")
          return sendJson(res, 403, { ok: false, forbidden: true, message: "Only an Admin can set another user's password." });
        const bad = passwordProblem(password);
        if (bad) return sendJson(res, 400, { ok: false, message: bad });
        hash = hashPassword(password);
      }
      const u = await r.input("key", sql.NVarChar(32), key).input("hash", sql.VarChar(200), hash).query(`
        UPDATE dbo.tbUser
        SET UserId = @id, Username = @name, Department = @dept, Role = @role, Status = @status,
            PasswordHash = ISNULL(@hash, PasswordHash),
            UpdateBy = @by, UpdateDate = GETDATE()
        WHERE UserId = @key`);
      if (!u.rowsAffected[0]) return sendJson(res, 404, { ok: false, message: "That user no longer exists." });
      if (hash) {
        // The old password no longer works anywhere: log that user out everywhere.
        auth.dropSessions(key);
        auth.dropSessions(user.id);
      }
      sendJson(res, 200, { ok: true, message: hash ? `Updated ${user.name} and set a new password.` : `Updated ${user.name}.`, user });
    } catch (e) {
      if (isDuplicate(e)) return sendJson(res, 409, { ok: false, message: `ID "${user.id}" is already taken.` });
      console.error("[users]", e.message);
      sendJson(res, 500, { ok: false, message: "Couldn't save to the database." });
    }
  });
}

// POST /api/inventory/count { code }: mark one asset as counted (login required).
// Inserts into tbInventoryAsset once; counting the same asset again just returns the first count.
function handleCount(req, res) {
  const me = auth.requireUser(req, res, sendJson);
  if (!me) return;
  readBody(req, async (err, body) => {
    if (err) return sendJson(res, 400, { ok: false, message: err.message });
    const code = String(body.code ?? "").trim();
    if (!code || code.length > 30) return sendJson(res, 400, { ok: false, message: "Asset code is required." });
    try {
      const pool = await getPool();
      const r = await pool.request()
        .input("code", sql.NVarChar(30), code)
        .input("by", sql.NVarChar(60), me.id)
        .query(`
          SET XACT_ABORT ON;
          BEGIN TRAN;
          DECLARE @added bit = 0;
          IF EXISTS (SELECT 1 FROM ${ASSET_TABLE} WHERE AssetCode = @code)
             AND NOT EXISTS (SELECT 1 FROM ${COUNT_TABLE} WITH (UPDLOCK, HOLDLOCK) WHERE AssetCode = @code)
          BEGIN
            INSERT INTO ${COUNT_TABLE} (AssetCode, ProductName, Model, Location, CountBy)
            SELECT AssetCode, ProductName, Category, Location, @by FROM ${ASSET_TABLE} WHERE AssetCode = @code;
            SET @added = 1;
          END
          COMMIT;
          SELECT a.AssetCode, @added AS added, c.CountBy, CONVERT(char(16), c.CountDate, 120) AS CountDate
          FROM ${ASSET_TABLE} a LEFT JOIN ${COUNT_TABLE} c ON c.AssetCode = a.AssetCode
          WHERE a.AssetCode = @code;`);
      const row = r.recordset[0];
      if (!row) return sendJson(res, 404, { ok: false, message: `Asset ${code} is not in the asset list.` });
      sendJson(res, row.added ? 201 : 200, {
        ok: true,
        added: Boolean(row.added),
        assetCode: row.AssetCode,
        counted: { by: row.CountBy, at: row.CountDate },
      });
    } catch (e) {
      console.error("[count]", e.message);
      sendJson(res, 500, { ok: false, message: "Couldn't save the count to the database." });
    }
  });
}

// POST /api/me/password { current, next }: the logged-in user changes their own password.
function handleMyPassword(req, res) {
  const me = auth.requireUser(req, res, sendJson);
  if (!me) return;
  readBody(req, async (err, body) => {
    if (err) return sendJson(res, 400, { ok: false, message: err.message });
    const current = String(body.current ?? "");
    const next = String(body.next ?? "");
    if (!current) return sendJson(res, 400, { ok: false, message: "Enter your current password." });
    const bad = passwordProblem(next);
    if (bad) return sendJson(res, 400, { ok: false, message: bad });
    if (next === current) return sendJson(res, 400, { ok: false, message: "The new password is the same as the current one." });
    try {
      const pool = await getPool();
      const row = (await pool.request().input("id", sql.NVarChar(32), me.id)
        .query("SELECT PasswordHash FROM dbo.tbUser WHERE UserId = @id")).recordset[0];
      if (!row) return sendJson(res, 400, { ok: false, message: "This account (the dev demo login) has no password stored in the database." });
      if (!row.PasswordHash || !verifyPassword(current, row.PasswordHash))
        return sendJson(res, 400, { ok: false, field: "current", message: "Your current password is not right." });
      await pool.request()
        .input("id", sql.NVarChar(32), me.id)
        .input("hash", sql.VarChar(200), hashPassword(next))
        .input("by", sql.NVarChar(60), me.id)
        .query("UPDATE dbo.tbUser SET PasswordHash = @hash, UpdateBy = @by, UpdateDate = GETDATE() WHERE UserId = @id");
      auth.dropSessions(me.id, req); // other open logins of this user end; this one stays
      sendJson(res, 200, { ok: true, message: "Your password has been changed." });
    } catch (e) {
      console.error("[password]", e.message);
      sendJson(res, 500, { ok: false, message: "Couldn't save to the database." });
    }
  });
}

// Browser libraries served straight from node_modules (no copies kept in frontend/).
const VENDOR = {
  "/vendor/jsQR.js": path.join(__dirname, "..", "node_modules", "jsqr", "dist", "jsQR.js"), // QR reader for the Scan button
};

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(req.url.split("?")[0]);
  if (VENDOR[urlPath]) {
    return fs.readFile(VENDOR[urlPath], (err, content) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end("Not found (run npm install)");
      }
      res.writeHead(200, { "Content-Type": MIME[".js"], "Cache-Control": "max-age=86400" });
      res.end(content);
    });
  }
  const safePath = path.normalize(urlPath === "/" ? "/index.html" : urlPath);
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const p = req.url.split("?")[0]; // path without the query string
  if (req.method === "POST" && p === "/api/login")
    return readBody(req, (err, body) => (err ? sendJson(res, 400, { ok: false, message: err.message }) : auth.handleLogin(req, res, sendJson, body)));
  if (req.method === "POST" && p === "/api/logout") return auth.handleLogout(req, res, sendJson);
  if (req.method === "POST" && p === "/api/me/password") return handleMyPassword(req, res);
  if (req.method === "GET" && p === "/api/session") return perms.handleSession(req, res, sendJson);
  if (["GET", "PUT"].includes(req.method) && (p === "/api/permissions" || p.startsWith("/api/permissions/")))
    return perms.handlePermissions(req, res, sendJson, readBody);
  if (req.method === "GET" && p === "/api/inventory") return handleInventory(req, res);
  if (req.method === "POST" && p === "/api/inventory/count") return handleCount(req, res);
  if (req.method === "GET" && p === "/api/config") return sendJson(res, 200, { ok: true, env: APP_ENV, siteUrl: SITE_URL, secureUrl: SECURE_URL });
  if (req.method === "GET" && p === "/api/qr") return handleQr(req, res);
  if (["GET", "POST"].includes(req.method) && p === "/api/users") return handleUsers(req, res);
  if (["PUT", "DELETE"].includes(req.method) && p.startsWith("/api/users/")) return handleUsers(req, res);
  if (req.method === "GET") return serveStatic(req, res);
  res.writeHead(405);
  res.end("Method not allowed");
});

server.on("error", (err) => {
  if (err.code === "EADDRNOTAVAIL")
    console.error(`[${APP_ENV}] This computer does not have the address ${HOST}. Run "${APP_ENV}" on the machine that owns it.`);
  else if (err.code === "EADDRINUSE")
    console.error(`[${APP_ENV}] Port ${PORT} is already in use on ${HOST}. Stop the other server first.`);
  else console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[${APP_ENV}] MCA site running at ${SITE_URL}  (listening on ${HOST}:${PORT})`);
});

// Same site on https, for the Scan button's live camera on phones.
if (HTTPS_PORT) {
  const fromRoot = (p) => path.resolve(__dirname, "..", p);
  let tls = null;
  try {
    tls = { key: fs.readFileSync(fromRoot(process.env.TLS_KEY)), cert: fs.readFileSync(fromRoot(process.env.TLS_CERT)) };
  } catch (err) {
    console.error(`[${APP_ENV}] https is off: can't read TLS_KEY / TLS_CERT (${err.message}).`);
  }
  if (tls) {
    const secure = https.createServer(tls, server.listeners("request")[0]);
    secure.on("error", (err) => console.error(`[${APP_ENV}] https on port ${HTTPS_PORT} failed: ${err.message}`));
    secure.listen(HTTPS_PORT, HOST, () => console.log(`[${APP_ENV}] https at ${SECURE_URL}  (listening on ${HOST}:${HTTPS_PORT})`));
  }
}
