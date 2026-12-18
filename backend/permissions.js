// Permissions: who may Add / Edit / Delete on which function (screen).
// Stored in MCAInfoDB.dbo.tbMstPermission (one row per user per function).
// - Role Admin: may do everything (so the system can never be locked out).
// - Role User:  only what is switched on for them. No row = view only.
// - Inactive users, or users no longer in tbUser: nothing.
// Rights are read from the database on every check, so changes apply at once (no re-login needed).
const { sql, getPool } = require("./db");
const auth = require("./auth");

const APP_ENV = process.env.APP_ENV || "dev";

// The functions that can be controlled, and which actions make sense for each.
const FUNCTIONS = [
  { key: "inventory", label: "Inventory", group: "Asset Control", actions: ["add", "edit", "delete"] },
  { key: "user", label: "User", group: "Setting", actions: ["add", "edit", "delete"] },
  { key: "permission", label: "Permission", group: "Setting", actions: ["edit"] },
];
const ACTIONS = ["add", "edit", "delete"];
const COLUMN = { add: "CanAdd", edit: "CanEdit", delete: "CanDelete" };

const blank = (value) =>
  Object.fromEntries(FUNCTIONS.map((f) => [f.key, Object.fromEntries(ACTIONS.map((a) => [a, value && f.actions.includes(a)]))]));

// { role, perms: { inventory: { add, edit, delete }, ... } } for a logged-in user.
async function effective(user) {
  if (APP_ENV === "dev" && user.id === "demo") return { role: "Admin", perms: blank(true) }; // dev demo account
  const pool = await getPool();
  const r = await pool.request()
    .input("id", sql.NVarChar(32), user.id)
    .query(`SELECT Role, Status FROM dbo.tbUser WHERE UserId = @id;
            SELECT FunctionKey, CanAdd, CanEdit, CanDelete FROM dbo.tbMstPermission WHERE UserId = @id;`);
  const u = r.recordsets[0][0];
  if (!u || u.Status !== "Active") return { role: u ? u.Role : null, perms: blank(false) };
  if (u.Role === "Admin") return { role: "Admin", perms: blank(true) };
  const perms = blank(false);
  for (const row of r.recordsets[1]) {
    const f = FUNCTIONS.find((x) => x.key === row.FunctionKey);
    if (!f) continue;
    for (const a of f.actions) perms[f.key][a] = !!row[COLUMN[a]];
  }
  return { role: u.Role || "User", perms };
}

const VERB = { add: "add", edit: "edit", delete: "delete" };
const NOUN = { inventory: "assets", user: "users", permission: "permissions" };

// Use in a handler: `const me = await allow(req, res, sendJson, "user", "add"); if (!me) return;`
// Sends 401 (not logged in) or 403 (not allowed) itself and returns null.
async function allow(req, res, sendJson, fn, action) {
  const user = auth.requireUser(req, res, sendJson);
  if (!user) return null;
  const { perms } = await effective(user);
  if (!perms[fn] || !perms[fn][action]) {
    sendJson(res, 403, { ok: false, forbidden: true, message: `You don't have permission to ${VERB[action]} ${NOUN[fn]}.` });
    return null;
  }
  return user;
}

// GET /api/session: who is logged in, with their role and rights (for showing / hiding buttons).
async function handleSession(req, res, sendJson) {
  const user = auth.currentUser(req);
  if (!user) return sendJson(res, 200, { ok: true, user: null });
  try {
    const { role, perms } = await effective(user);
    sendJson(res, 200, { ok: true, user: { ...user, role, perms } });
  } catch (err) {
    console.error("[session]", err.message);
    sendJson(res, 200, { ok: true, user: { ...user, perms: blank(false) } });
  }
}

// GET /api/permissions        every user with their rights (logged-in users)
// PUT /api/permissions/:id    replace one user's rights  (needs Permission > Edit)
async function handlePermissions(req, res, sendJson, readBody) {
  const url = new URL(req.url, "http://localhost");
  const key = decodeURIComponent(url.pathname.slice("/api/permissions/".length));
  try {
    if (req.method === "GET") {
      if (!auth.requireUser(req, res, sendJson)) return;
      const pool = await getPool();
      const r = await pool.request().query(`
        SELECT UserId, Username, Department, Role, Status FROM dbo.tbUser ORDER BY UserId;
        SELECT UserId, FunctionKey, CanAdd, CanEdit, CanDelete, UpdateBy,
               CONVERT(varchar(16), UpdateDate, 120) AS UpdateDate FROM dbo.tbMstPermission;`);
      const rows = r.recordsets[1];
      const users = r.recordsets[0].map((u) => {
        const perms = blank(u.Role === "Admin" && u.Status === "Active");
        let updated = null;
        if (u.Role !== "Admin") {
          for (const row of rows.filter((x) => x.UserId.toLowerCase() === u.UserId.toLowerCase())) {
            const f = FUNCTIONS.find((x) => x.key === row.FunctionKey);
            if (!f) continue;
            for (const a of f.actions) perms[f.key][a] = !!row[COLUMN[a]];
            if (!updated || row.UpdateDate > updated.date) updated = { by: row.UpdateBy, date: row.UpdateDate };
          }
        }
        return { id: u.UserId, name: u.Username || "", department: u.Department || "", role: u.Role || "", status: u.Status, perms, updated };
      });
      return sendJson(res, 200, { ok: true, functions: FUNCTIONS, actions: ACTIONS, users });
    }

    if (req.method !== "PUT" || !key) return sendJson(res, 405, { ok: false, message: "Method not allowed." });
    const me = await allow(req, res, sendJson, "permission", "edit");
    if (!me) return;

    readBody(req, async (err, body) => {
      if (err) return sendJson(res, 400, { ok: false, message: err.message });
      const input = body && typeof body.perms === "object" ? body.perms : {};
      try {
        const pool = await getPool();
        const target = (await pool.request().input("id", sql.NVarChar(32), key)
          .query("SELECT UserId, Username, Role FROM dbo.tbUser WHERE UserId = @id")).recordset[0];
        if (!target) return sendJson(res, 404, { ok: false, message: "That user no longer exists." });
        if (target.Role === "Admin")
          return sendJson(res, 400, { ok: false, message: "Admins can always do everything. Change their role to User to limit them." });

        // Replace this user's rows in one go: all or nothing.
        const tx = new sql.Transaction(pool);
        await tx.begin();
        try {
          await new sql.Request(tx).input("id", sql.NVarChar(32), target.UserId)
            .query("DELETE FROM dbo.tbMstPermission WHERE UserId = @id");
          for (const f of FUNCTIONS) {
            const want = input[f.key] || {};
            const on = Object.fromEntries(ACTIONS.map((a) => [a, f.actions.includes(a) && want[a] === true]));
            if (!on.add && !on.edit && !on.delete) continue; // nothing allowed = no row (view only)
            await new sql.Request(tx)
              .input("id", sql.NVarChar(32), target.UserId)
              .input("fn", sql.VarChar(30), f.key)
              .input("a", sql.Bit, on.add)
              .input("e", sql.Bit, on.edit)
              .input("d", sql.Bit, on.delete)
              .input("by", sql.NVarChar(60), me.id)
              .query(`INSERT INTO dbo.tbMstPermission (UserId, FunctionKey, CanAdd, CanEdit, CanDelete, UpdateBy, UpdateDate)
                      VALUES (@id, @fn, @a, @e, @d, @by, GETDATE())`);
          }
          await tx.commit();
        } catch (e) {
          await tx.rollback().catch(() => {});
          throw e;
        }
        sendJson(res, 200, { ok: true, message: `Saved permissions for ${target.Username || target.UserId}.` });
      } catch (e) {
        console.error("[permissions]", e.message);
        sendJson(res, 500, { ok: false, message: "Couldn't save to the database." });
      }
    });
  } catch (err) {
    console.error("[permissions]", err.message);
    sendJson(res, 500, { ok: false, message: "Database not reachable. Check that SQL Server is running." });
  }
}

module.exports = { FUNCTIONS, ACTIONS, effective, allow, handleSession, handlePermissions };
