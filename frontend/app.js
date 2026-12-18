const $ = (id) => document.getElementById(id);

const openLogin = $("openLogin");
const userBox = $("userBox");
const modal = $("loginModal");
const form = $("loginForm");
const userId = $("userId");
const password = $("password");
const msg = $("msg");
const submitBtn = $("submitBtn");
const toast = $("toast");

/* ---------- Intro preloader ----------
   Counter climbs 0 -> 100 over at least MIN_MS, holding at 90 until the
   page (fonts, styles) has really loaded. Then the text slides out and the
   layers wipe upward. Plays once per tab session; click to skip. */
(function intro() {
  const el = $("intro");
  const root = document.documentElement;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (root.classList.contains("intro-seen") || reduced) {
    el.classList.add("gone");
    root.style.setProperty("--intro-end", ".3s");
    return;
  }
  sessionStorage.setItem("mcaIntroSeen", "1");

  const MIN_MS = 2800;
  const count = $("introCount");
  const bar = $("introBar");
  const start = performance.now();
  let loaded = document.readyState === "complete";
  let shown = 0;
  let finished = false;

  window.addEventListener("load", () => (loaded = true));
  // Two frames so the starting (hidden) position paints before sliding in.
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("is-in")));

  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  function render(value) {
    count.textContent = value;
    bar.style.transform = `scaleX(${value / 100})`;
  }

  function tick(now) {
    if (finished) return;
    const t = Math.min(1, (now - start) / MIN_MS);
    let target = Math.round(easeInOut(t) * 100);
    if (!loaded) target = Math.min(target, 90);
    if (target > shown) render((shown = target));
    if (shown >= 100) return setTimeout(exit, 450);
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  function exit() {
    if (finished) return;
    finished = true;
    render(100);
    el.classList.add("is-in", "is-out");
    // Menu starts popping in while the last layer lifts.
    const now = (document.timeline.currentTime || performance.now()) / 1000;
    root.style.setProperty("--intro-end", now + 1.1 + "s");
    setTimeout(() => el.classList.add("gone"), 2200);
  }

  el.addEventListener("click", exit);
})();

/* ---------- Logged-in state ---------- */
// The server keeps the session (HttpOnly cookie); the page only remembers who it said is logged in.
let me = null;
const onUserChange = []; // pages that redraw when someone logs in or out
function getUser() {
  return me;
}
function setUser(user) {
  me = user || null;
  renderUser();
  onUserChange.forEach((fn) => fn());
}
// May the logged-in user do this? e.g. can("user", "add"). The server checks again on every change.
function can(fn, action) {
  return !!(me && me.perms && me.perms[fn] && me.perms[fn][action]);
}
// Ask the server who is logged in (on load, and after it says the session ended).
async function refreshSession() {
  try {
    const data = await (await fetch("/api/session")).json();
    setUser(data.user);
  } catch {
    setUser(null);
  }
}
// Old versions kept the user in browser storage; that is no longer used.
localStorage.removeItem("mcaUser");
sessionStorage.removeItem("mcaUser");

function renderUser() {
  const user = getUser();
  openLogin.hidden = !!user;
  userBox.hidden = !user;
  $("greetName").textContent = user ? user.name : "there";
  $("kicker").textContent = user ? "✦ you're in" : "✦ welcome";
  if (user) {
    $("userName").textContent = user.name;
    $("avatar").textContent = user.name[0].toUpperCase();
  }
}

/* ---------- Toast ---------- */
let toastTimer;
function showToast(text) {
  toast.textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

/* ---------- Modal ---------- */
// note: optional line shown above the form, e.g. "Log in to add users."
function openModal(note) {
  if (note) setMessage(note, "error");
  modal.hidden = false;
  requestAnimationFrame(() => modal.classList.add("open"));
  document.body.style.overflow = "hidden";
  setTimeout(() => userId.focus(), 250);
}

function closeModal() {
  modal.classList.remove("open");
  document.body.style.overflow = "";
  setTimeout(() => {
    modal.hidden = true;
    form.reset();
    setMessage("");
    [userId, password].forEach((i) => i.classList.remove("invalid"));
    afterLogin = null;
  }, 300);
  openLogin.focus();
}

openLogin.addEventListener("click", () => {
  setSidebar(false); // on phones, close the slide-out menu first
  openModal();
});

// What to do once the user has logged in from a "please log in" prompt.
let afterLogin = null;
// Run action now if logged in; otherwise ask for login first, then run it.
function withLogin(note, action) {
  if (me) return action();
  afterLogin = action;
  openModal(note);
}
modal.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", closeModal));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !modal.hidden) closeModal();
});

/* ---------- Login form ---------- */
function setMessage(text, type) {
  msg.textContent = text;
  msg.className = "msg" + (type ? " " + type : "");
}

function shake() {
  form.classList.remove("shake");
  void form.offsetWidth; // restart animation
  form.classList.add("shake");
}

$("pwToggle").addEventListener("click", (e) => {
  const show = password.type === "password";
  password.type = show ? "text" : "password";
  e.currentTarget.textContent = show ? "hide" : "show";
  e.currentTarget.setAttribute("aria-label", show ? "Hide password" : "Show password");
});

[userId, password].forEach((input) =>
  input.addEventListener("input", () => {
    input.classList.remove("invalid");
    setMessage("");
  })
);

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  let problem = "";
  if (!userId.value.trim()) {
    userId.classList.add("invalid");
    problem = "Please enter your ID.";
  }
  if (!password.value) {
    password.classList.add("invalid");
    problem = problem || "Please enter your password.";
  }
  if (problem) {
    setMessage(problem, "error");
    shake();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.classList.add("loading");
  setMessage("");

  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: userId.value.trim(), password: password.value }),
    });
    const data = await res.json();

    if (data.ok) {
      setMessage(data.message, "success");
      const next = afterLogin;
      setTimeout(async () => {
        closeModal();
        await refreshSession(); // role and permissions come from the server
        showToast(data.message);
        if (next) setTimeout(next, 350);
      }, 600);
    } else {
      setMessage(data.message, "error");
      password.classList.add("invalid");
      shake();
    }
  } catch {
    setMessage("Can't reach the server. Check your connection.", "error");
    shake();
  } finally {
    submitBtn.disabled = false;
    submitBtn.classList.remove("loading");
  }
});

/* ---------- Log out ---------- */
$("logoutBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/logout", { method: "POST" });
  } catch {}
  setUser(null);
  showToast("Logged out. See you soon");
});

/* ---------- Sidebar tree ---------- */
const sidebar = $("sidebar");
const scrim = $("scrim");
const menuBtn = $("menuBtn");

document.querySelectorAll(".tree-toggle").forEach((btn) =>
  btn.addEventListener("click", () => {
    const open = btn.getAttribute("aria-expanded") === "true";
    btn.setAttribute("aria-expanded", String(!open));
  })
);

function setSidebar(open) {
  sidebar.classList.toggle("open", open);
  scrim.hidden = !open;
  menuBtn.setAttribute("aria-expanded", String(open));
}
menuBtn.addEventListener("click", () => setSidebar(!sidebar.classList.contains("open")));
scrim.addEventListener("click", () => setSidebar(false));

document.querySelectorAll("[data-path]").forEach((link) =>
  link.addEventListener("click", (e) => {
    e.preventDefault();
    document.querySelectorAll(".tree .active").forEach((el) => el.classList.remove("active"));
    link.classList.add("active");
    $("crumb").textContent = link.dataset.path;
    setSidebar(false);
    const view = VIEWS[link.dataset.path];
    if (view) showView(view);
    else showToast(`${link.dataset.path} is coming soon`);
  })
);

/* ---------- Views ---------- */
// Menu paths that have a real page. Anything else shows "coming soon".
const VIEWS = { "Asset Control / Inventory": "inventory", "Setting / User": "user", "Setting / Permission": "permission" };

function showView(name) {
  $("viewHome").hidden = name !== "home";
  $("viewInventory").hidden = name !== "inventory";
  $("viewUser").hidden = name !== "user";
  $("viewPermission").hidden = name !== "permission";
  history.replaceState(null, "", name === "home" ? location.pathname : `#${name}`);
  if (name === "inventory") inventory.open();
  if (name === "user") users.open();
  if (name === "permission") permissionPage.open();
}

// Public address of the site, for links in printed QR codes (set from /api/config).
let siteUrl = location.origin;
// The same site on https (from /api/config): the Scan button moves there, because browsers allow the camera only on https.
let secureUrl = "";

/* ---------- Inventory search ---------- */
const inventory = (() => {
  const form = $("invForm");
  const fields = { code: $("invCode"), name: $("invName"), location: $("invLocation") };
  const body = $("invBody");
  const meta = $("invMeta");
  const empty = $("invEmpty");
  let timer;
  let requestId = 0;
  let loadedOnce = false;
  let rows = [];
  let fillFromLink = false;

  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // Wrap the matched part of a value in <mark> (case-insensitive).
  function highlight(value, term) {
    const text = String(value);
    const i = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
    if (i < 0) return escapeHtml(text);
    return escapeHtml(text.slice(0, i)) + "<mark>" + escapeHtml(text.slice(i, i + term.length)) + "</mark>" + escapeHtml(text.slice(i + term.length));
  }

  // "2026-12-31" -> "December 31, 2026"
  const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  function longDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
    return m ? `${MONTHS[m[2] - 1]} ${Number(m[3])}, ${m[1]}` : "";
  }

  // "2026-12-18 14:05" -> "December 18, 2026 14:05"
  const longDateTime = (s) => (s ? `${longDate(s)} ${String(s).slice(11, 16)}`.trim() : "");

  // Count column: a ticked box once counted, otherwise a Count button.
  const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>';
  function countCell(it, r) {
    if (it.counted) {
      return `<span class="counted" title="Counted by ${escapeHtml(it.counted.by)} on ${escapeHtml(longDateTime(it.counted.at))}">${CHECK_SVG}Counted</span>
        <small class="counted-when">${escapeHtml(it.counted.by)} · ${escapeHtml(longDateTime(it.counted.at))}</small>`;
    }
    return `<button type="button" class="count-btn" data-count="${r}">${CHECK_SVG.replace("<path", '<path class="tick"')}Count</button>`;
  }

  async function countAsset(code) {
    const btn = [...body.querySelectorAll(".count-btn")].find((b) => rows[b.dataset.count]?.assetCode === code);
    if (btn) {
      btn.disabled = true;
      btn.lastChild.textContent = "Saving…";
    }
    try {
      const res = await fetch("/api/inventory/count", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const out = await res.json();
      if (out.needLogin) {
        setUser(null);
        return withLogin("Your session ended. Log in again to count.", () => countAsset(code));
      }
      if (!out.ok) throw new Error(out.message);
      showToast(out.added ? `${code} counted ✓` : `${code} was already counted by ${out.counted.by}`);
      if (navigator.vibrate) navigator.vibrate(60);
    } catch (err) {
      showToast(err.message || "Couldn't save the count. Is the server running?");
    }
    search(); // redraw with the new count state
  }

  const statusClass = (s) => String(s).toLowerCase().replace(/[^a-z]+/g, "-");

  async function search() {
    const terms = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value.trim()]));
    const id = ++requestId;
    meta.textContent = "Searching…";
    try {
      const res = await fetch("/api/inventory?" + new URLSearchParams(terms));
      const data = await res.json();
      if (id !== requestId) return; // a newer search has started
      if (!data.ok) throw new Error(data.message);

      $("invLocations").innerHTML = data.locations.map((l) => `<option value="${escapeHtml(l)}"></option>`).join("");
      body.innerHTML = data.items
        .map(
          (it, r) => `<tr style="--r:${Math.min(r, 20)}"${it.counted ? ' class="is-counted"' : ""}>
            <td class="code" data-label="Asset Code">${highlight(it.assetCode, terms.code)}</td>
            <td class="name" data-label="Product Name">${highlight(it.productName, terms.name)}</td>
            <td data-label="Model">${escapeHtml(it.category)}</td>
            <td data-label="Location">${highlight(it.location, terms.location)}</td>
            <td class="num" data-label="Qty">${escapeHtml(it.quantity)}</td>
            <td data-label="Status"><span class="status ${statusClass(it.status)}">${escapeHtml(it.status)}</span></td>
            <td class="date" data-label="Registration Date">${escapeHtml(longDate(it.regDate))}</td>
            <td class="count-cell" data-label="Count">${countCell(it, r)}</td>
            <td class="act"><button type="button" class="print-btn" data-row="${r}" title="Print asset label">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="6" y="14" width="12" height="7" rx="1"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>
              Print</button></td>
          </tr>`
        )
        .join("");
      rows = data.items;
      if (fillFromLink && data.items.length === 1 && data.items[0].assetCode.toLowerCase() === terms.code.toLowerCase()) {
        fields.name.value = data.items[0].productName;
        fields.location.value = data.items[0].location;
      }
      if (fillFromLink) body.querySelector("tr")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); // phone: bring the Count button into view
      fillFromLink = false;
      empty.hidden = data.count > 0;
      const filtered = Object.values(terms).some(Boolean);
      meta.innerHTML = (filtered
        ? `<b>${data.count}</b> of ${data.total} ${data.total === 1 ? "asset" : "assets"} match`
        : `Showing all <b>${data.total}</b> ${data.total === 1 ? "asset" : "assets"}`) +
        ` <span class="count-progress">· Counted <b>${data.counted}</b> / ${data.total}</span>`;
    } catch (err) {
      if (id !== requestId) return;
      body.innerHTML = "";
      empty.hidden = true;
      meta.textContent = "Couldn't load inventory: " + (err.message || "server not reachable");
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(timer);
    search();
  });
  // Search as you type, after a short pause.
  Object.values(fields).forEach((el) =>
    el.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(search, 250);
    })
  );
  function reset() {
    form.reset();
    search();
    fields.code.focus();
  }
  $("invReset").addEventListener("click", reset);
  $("invClear").addEventListener("click", reset);

  body.addEventListener("click", (e) => {
    const btn = e.target.closest(".print-btn");
    if (btn && rows[btn.dataset.row]) printAssetLabel(rows[btn.dataset.row]);
    const cnt = e.target.closest(".count-btn");
    if (cnt && rows[cnt.dataset.count]) {
      const code = rows[cnt.dataset.count].assetCode;
      withLogin("Log in to count assets.", () => countAsset(code));
    }
  });

  /* ----- Asset label printing (Code 128-B barcode) ----- */
  const C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112").split(" ");

  function barcodeSvg(text) {
    const vals = [104];
    for (const ch of String(text)) {
      const v = ch.charCodeAt(0) - 32;
      vals.push(v >= 0 && v < 95 ? v : 0); // characters outside Code 128-B print as space
    }
    vals.push(vals.reduce((sum, v, i) => sum + v * (i || 1), 0) % 103, 106);
    const quiet = 10;
    let x = quiet, bars = "";
    for (const v of vals) {
      [...C128[v]].forEach((w, i) => {
        if (i % 2 === 0) bars += `M${x} 0h${w}v1h-${w}z`;
        x += Number(w);
      });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + quiet} 1" preserveAspectRatio="none"><path d="${bars}" fill="#000"/></svg>`;
  }

  function printAssetLabel(it) {
    const rowsHtml = [
      ["Asset Code", it.assetCode],
      ["Product Name", it.productName],
      ["Model", it.category],
      ["Registration Date", longDate(it.regDate)],
      ["Location", it.location],
    ].map(([k, v]) => `<tr><th>${k}</th><td>${escapeHtml(v || "")}</td></tr>`).join("");
    const link = `${siteUrl}/#inventory?code=${encodeURIComponent(it.assetCode)}`;
    const qrSrc = `${location.origin}/api/qr?text=${encodeURIComponent(link)}`;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(it.assetCode)}</title><style>
      /* Label: 2.5in wide x 2in tall */
      @page { size: 2.5in 2in; margin: 0; }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body { width: 2.5in; height: 2in; overflow: hidden; }
      body { font-family: Calibri, "Segoe UI", Arial, sans-serif; color: #000; padding: 2.5mm;
             display: flex; flex-direction: column; gap: 2mm;
             -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .top { display: flex; gap: 2mm; align-items: center; flex: 1; min-height: 0; }
      .qr { width: 25mm; height: 25mm; flex: none; }
      .qr img { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
      table { flex: 1; min-width: 0; border-collapse: collapse; table-layout: fixed; font-size: 6.6pt; line-height: 1.2; }
      th { width: 15mm; text-align: left; font-weight: 400; vertical-align: top; }
      td { font-weight: 700; vertical-align: top; overflow-wrap: anywhere; }
      th, td { padding: .35mm 0; }
      .bar svg { width: 100%; height: 9mm; display: block; }
      .bar div { text-align: center; font: 8pt/1.2 Consolas, "Courier New", monospace; letter-spacing: .2em; }
    </style></head><body>
      <div class="top">
        <div class="qr"><img src="${qrSrc}" alt=""></div>
        <table>${rowsHtml}</table>
      </div>
      <div class="bar">${barcodeSvg(it.assetCode)}<div>${escapeHtml(it.assetCode)}</div></div>
    </body></html>`;

    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    frame.srcdoc = html;
    frame.onload = () => {
      const win = frame.contentWindow;
      const go = () => {
        win.focus();
        win.print();
        setTimeout(() => frame.remove(), 1000);
      };
      const imgs = [...win.document.images].filter((i) => !i.complete);
      let left = imgs.length;
      if (!left) return go();
      imgs.forEach((i) => (i.onload = i.onerror = () => --left || go()));
    };
    document.body.appendChild(frame);
  }

  return {
    open() {
      if (!loadedOnce) {
        loadedOnce = true;
        search();
      }
    },
    // From a scanned label: #inventory?code=E000046
    openLink(params) {
      loadedOnce = true;
      form.reset();
      fields.code.value = params.get("code") || "";
      fields.name.value = params.get("name") || "";
      fields.location.value = params.get("location") || "";
      fillFromLink = Boolean(fields.code.value);
      search();
    },
  };
})();

/* ---------- Users: search, add, update, delete ---------- */
const users = (() => {
  const form = $("usrForm");
  const fields = { id: $("usrSearchId"), name: $("usrSearchName"), role: $("usrSearchRole") };
  const body = $("usrBody");
  const meta = $("usrMeta");
  const empty = $("usrEmpty");
  const dlg = $("userModal");
  const editForm = $("userEditForm");
  const editMsg = $("userMsg");
  const saveBtn = $("userSave");
  const confirmDlg = $("confirmModal");
  let timer;
  let requestId = 0;
  let loadedOnce = false;
  let rows = [];          // users currently shown
  let editingId = null;   // null = adding a new user
  let pwMode = "none";    // "required" (add), "reset" (Admin editing someone else) or "none"
  let deletingId = null;
  let lastFocus = null;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function highlight(value, term) {
    const text = String(value ?? "");
    const i = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1;
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + term.length)) + "</mark>" + esc(text.slice(i + term.length));
  }
  const fillSelect = (sel, values, first) =>
    (sel.innerHTML = (first ? `<option value="">${first}</option>` : "") + values.map((v) => `<option>${esc(v)}</option>`).join(""));

  const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>';
  const ICON_DEL = '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

  async function search() {
    const terms = Object.fromEntries(Object.entries(fields).map(([k, el]) => [k, el.value.trim()]));
    const id = ++requestId;
    meta.textContent = "Searching…";
    try {
      const res = await fetch("/api/users?" + new URLSearchParams(terms));
      const data = await res.json();
      if (id !== requestId) return;
      if (!data.ok) throw new Error(data.message);

      if (fields.role.options.length <= 1) {
        fillSelect(fields.role, data.roles, "All roles");
        fillSelect(editForm.role, data.roles, "Choose…");
        fillSelect(editForm.status, data.statuses);
        fillSelect(editForm.department, data.departments, "Choose…");
      }
      rows = data.items;
      body.innerHTML = rows
        .map(
          (u, r) => `<tr style="--r:${Math.min(r, 20)}">
            <td class="code">${highlight(u.id, terms.id)}</td>
            <td class="name">${highlight(u.name, terms.name)}</td>
            <td>${esc(u.department) || "—"}</td>
            <td>${u.role ? `<span class="role ${esc(u.role.toLowerCase())}">${esc(u.role)}</span>` : "—"}</td>
            <td><span class="status ${esc(u.status.toLowerCase())}">${esc(u.status)}</span></td>
            <td class="act"><div class="row-actions">
              <button type="button" class="icon-btn" data-edit="${esc(u.id)}" aria-label="Edit ${esc(u.name)}" title="Edit">${ICON_EDIT}</button>
              <button type="button" class="icon-btn del" data-del="${esc(u.id)}" aria-label="Delete ${esc(u.name)}" title="Delete">${ICON_DEL}</button>
            </div></td>
          </tr>`
        )
        .join("");
      empty.hidden = data.count > 0;
      meta.innerHTML = Object.values(terms).some(Boolean)
        ? `<b>${data.count}</b> of ${data.total} ${data.total === 1 ? "user" : "users"} match`
        : `Showing all <b>${data.total}</b> ${data.total === 1 ? "user" : "users"}`;
    } catch (err) {
      if (id !== requestId) return;
      body.innerHTML = "";
      empty.hidden = true;
      meta.textContent = "Couldn't load users: " + (err.message || "server not reachable");
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(timer);
    search();
  });
  Object.values(fields).forEach((el) =>
    el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
      clearTimeout(timer);
      timer = setTimeout(search, 250);
    })
  );
  function reset() {
    form.reset();
    search();
    fields.id.focus();
  }
  $("usrReset").addEventListener("click", reset);
  $("usrClear").addEventListener("click", reset);

  /* Pop-ups */
  function openDialog(el) {
    lastFocus = document.activeElement;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add("open"));
    document.body.style.overflow = "hidden";
  }
  function closeDialog(el) {
    if (el === dlg) editForm.password.value = editForm.password2.value = ""; // never keep passwords around
    el.classList.remove("open");
    document.body.style.overflow = "";
    setTimeout(() => (el.hidden = true), 300);
    if (lastFocus) lastFocus.focus();
  }
  [dlg, confirmDlg].forEach((el) =>
    el.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => closeDialog(el)))
  );
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!confirmDlg.hidden) closeDialog(confirmDlg);
    else if (!dlg.hidden) closeDialog(dlg);
  });

  function setMsg(text, type) {
    editMsg.textContent = text;
    editMsg.className = "msg" + (type ? " " + type : "");
  }

  function openEditor(user) {
    editingId = user ? user.id : null;
    $("userModalTitle").textContent = user ? "Edit user" : "Add user";
    saveBtn.textContent = user ? "Save changes" : "Add user";
    editForm.reset();
    setMsg("");
    editForm.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    const u = user || { status: "Active" };
    ["id", "name", "department", "role", "status"].forEach((k) => (editForm[k].value = u[k] || ""));
    if (!editForm.status.value) editForm.status.value = "Active";
    pwMode = !user ? "required" : me && me.role === "Admin" && user.id.toLowerCase() !== me.id.toLowerCase() ? "reset" : "none";
    editForm.querySelectorAll(".pw-field").forEach((el) => (el.hidden = pwMode === "none"));
    $("pwLabel").textContent = pwMode === "reset" ? "New password" : "Password *";
    $("pw2Label").textContent = pwMode === "reset" ? "Confirm new password" : "Confirm password *";
    $("pwNote").textContent =
      pwMode === "reset"
        ? "Admin reset: leave empty to keep the current password. At least 6 characters."
        : "At least 6 characters.";
    openDialog(dlg);
    setTimeout(() => editForm[user ? "name" : "id"].focus(), 250);
  }

  // Log in first if needed, then check the right (Permission > User) before opening anything.
  const guard = (action, note, fn) =>
    withLogin(note, () => (can("user", action) ? fn() : showToast(`You don't have permission to ${action} users.`)));

  $("usrAdd").addEventListener("click", () => guard("add", "Log in to add users.", () => openEditor(null)));

  // The server said the session is gone (expired or server restarted): ask to log in again.
  function sessionEnded(el) {
    if (el) closeDialog(el);
    setUser(null);
    setTimeout(() => openModal("Your session ended. Please log in again."), 320);
  }

  body.addEventListener("click", (e) => {
    const edit = e.target.closest("[data-edit]");
    const del = e.target.closest("[data-del]");
    if (edit) {
      const u = rows.find((x) => x.id === edit.dataset.edit);
      return guard("edit", "Log in to edit users.", () => openEditor(u));
    }
    if (del) return guard("delete", "Log in to delete users.", () => askDelete(del.dataset.del));
  });

  function askDelete(id) {
    const u = rows.find((x) => x.id === id);
    if (!u) return;
    deletingId = u.id;
    $("confirmText").innerHTML = `<b>${esc(u.name || u.id)}</b> (${esc(u.id)}) will be removed. This can't be undone.`;
    openDialog(confirmDlg);
    setTimeout(() => $("confirmYes").focus(), 250);
  }

  editForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(editForm));
    // Quick checks here; the server checks everything again.
    const required = pwMode === "required" ? ["id", "name", "role", "password", "password2"] : ["id", "name", "role"];
    const missing = required.filter((k) => !String(data[k]).trim());
    editForm.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    missing.forEach((k) => editForm[k].classList.add("invalid"));
    let problem = missing.length ? "Please fill in the required fields." : "";
    if (!problem && pwMode !== "none" && (data.password || data.password2)) {
      if (data.password.length < 6) problem = "Password must be at least 6 characters.";
      else if (data.password !== data.password2) problem = "The two passwords don't match.";
      if (problem) editForm.password2.classList.add("invalid");
    }
    if (pwMode === "none") delete data.password;
    delete data.password2;
    if (problem) {
      setMsg(problem, "error");
      editForm.classList.remove("shake");
      void editForm.offsetWidth; // restart the shake animation
      editForm.classList.add("shake");
      return;
    }
    saveBtn.disabled = true;
    try {
      const res = await fetch(editingId ? "/api/users/" + encodeURIComponent(editingId) : "/api/users", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json();
      if (out.needLogin) return sessionEnded(dlg);
      if (!out.ok) throw new Error(out.message);
      closeDialog(dlg);
      showToast(out.message);
      search();
    } catch (err) {
      setMsg(err.message || "Couldn't save. Is the server running?", "error");
    } finally {
      saveBtn.disabled = false;
    }
  });
  editForm.addEventListener("animationend", () => editForm.classList.remove("shake"));

  $("confirmYes").addEventListener("click", async () => {
    try {
      const res = await fetch("/api/users/" + encodeURIComponent(deletingId), { method: "DELETE" });
      const out = await res.json();
      if (out.needLogin) return sessionEnded(confirmDlg);
      closeDialog(confirmDlg);
      showToast(out.message);
      search();
    } catch {
      closeDialog(confirmDlg);
      showToast("Couldn't delete. Is the server running?");
    }
  });

  return {
    open() {
      if (!loadedOnce) {
        loadedOnce = true;
        search();
      }
    },
  };
})();

/* ---------- Permission: who may Add / Edit / Delete on which function ---------- */
const permissionPage = (() => {
  const list = $("permList");
  const find = $("permFind");
  const bodyEl = $("permBody");
  const who = $("permWho");
  const note = $("permNote");
  const saveBtn = $("permSave");
  const undoBtn = $("permUndo");
  const updated = $("permUpdated");
  let data = null;      // { functions, actions, users }
  let selected = null;  // user ID shown on the right
  let draft = null;     // unsaved copy of the selected user's rights
  let isOpen = false;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const current = () => data && data.users.find((u) => u.id === selected);
  const dirty = () => {
    const u = current();
    return !!(u && draft && JSON.stringify(u.perms) !== JSON.stringify(draft));
  };
  // Admins always have every right; inactive users have none; otherwise needs Permission > Edit.
  const editable = (u) => u && u.role !== "Admin" && can("permission", "edit");

  function showLocked(locked) {
    $("permLocked").hidden = !locked;
    $("permLayout").hidden = locked;
  }

  async function load(keepSelection) {
    if (!me) {
      data = null;
      return showLocked(true);
    }
    showLocked(false);
    try {
      const res = await fetch("/api/permissions");
      const out = await res.json();
      if (out.needLogin) {
        setUser(null);
        return showLocked(true);
      }
      if (!out.ok) throw new Error(out.message);
      data = out;
      if (!keepSelection || !current()) selected = data.users.length ? data.users[0].id : null;
      draft = current() ? clone(current().perms) : null;
      renderList();
      renderPanel();
    } catch (err) {
      list.innerHTML = `<li class="perm-empty">Couldn't load: ${esc(err.message || "server not reachable")}</li>`;
    }
  }

  function renderList() {
    const term = find.value.trim().toLowerCase();
    const users = data.users.filter(
      (u) => !term || u.id.toLowerCase().includes(term) || u.name.toLowerCase().includes(term)
    );
    list.innerHTML = users.length
      ? users
          .map(
            (u) => `<li><button type="button" class="perm-user" data-id="${esc(u.id)}" aria-selected="${u.id === selected}">
              <span class="pu-avatar">${esc((u.name || u.id)[0].toUpperCase())}</span>
              <span class="pu-text"><span class="pu-name">${esc(u.name || u.id)}</span><span class="pu-id">${esc(u.id)}${u.department ? " · " + esc(u.department) : ""}</span></span>
              ${u.role ? `<span class="role ${esc(u.role.toLowerCase())}">${esc(u.role)}</span>` : ""}
              ${u.id === selected && dirty() ? '<span class="pu-dirty" title="Unsaved changes"></span>' : ""}
            </button></li>`
          )
          .join("")
      : '<li class="perm-empty">No users match.</li>';
  }

  function renderPanel() {
    const u = current();
    if (!u) {
      who.innerHTML = "<p class='perm-empty'>No users yet. Add one on the User page.</p>";
      bodyEl.innerHTML = "";
      note.textContent = "";
      updated.textContent = "";
      saveBtn.disabled = undoBtn.disabled = true;
      return;
    }
    const canChange = editable(u);
    who.innerHTML = `<div><h2>${esc(u.name || u.id)}</h2>
      <span class="pw-sub">ID ${esc(u.id)}${u.department ? " · " + esc(u.department) : ""} · ${esc(u.status)}</span></div>
      ${u.role ? `<span class="role ${esc(u.role.toLowerCase())}">${esc(u.role)}</span>` : ""}`;

    let group = "";
    bodyEl.innerHTML = data.functions
      .map((f) => {
        const cells = data.actions
          .map((a) => {
            if (!f.actions.includes(a)) return '<td class="c"><span class="na" title="Not used for this function">—</span></td>';
            const on = draft[f.key][a];
            return `<td class="c"><input type="checkbox" class="perm-check" data-fn="${f.key}" data-action="${a}"
              aria-label="${esc(f.label)}: ${a}" ${on ? "checked" : ""} ${canChange ? "" : "disabled"} /></td>`;
          })
          .join("");
        const all = f.actions.every((a) => draft[f.key][a]);
        const showGroup = f.group !== group;
        group = f.group;
        return `<tr><td><span class="fn-group">${showGroup ? esc(f.group) : "&nbsp;"}</span><span class="fn-name">${esc(f.label)}</span></td>${cells}
          <td class="c"><input type="checkbox" class="perm-check" data-all="${f.key}" aria-label="${esc(f.label)}: all"
            ${all ? "checked" : ""} ${canChange ? "" : "disabled"} /></td></tr>`;
      })
      .join("");

    if (u.role === "Admin") note.innerHTML = "<b>Admins can do everything.</b> To limit this person, change their role to User on the User page.";
    else if (u.status !== "Active") note.innerHTML = "<b>This user is Inactive</b> and can't log in, whatever is switched on here.";
    else if (!can("permission", "edit")) note.innerHTML = "You can see these permissions but not change them.";
    else note.innerHTML = "Switch on what this user may do. With everything off, they can only view.";
    updated.textContent = u.updated ? `Last changed by ${u.updated.by} · ${u.updated.date}` : "";
    const d = dirty();
    saveBtn.disabled = !d || !canChange;
    undoBtn.disabled = !d;
  }

  // Switching user with unsaved changes asks first.
  list.addEventListener("click", (e) => {
    const b = e.target.closest(".perm-user");
    if (!b || b.dataset.id === selected) return;
    if (dirty() && !confirm("You have unsaved changes. Discard them?")) return;
    selected = b.dataset.id;
    draft = clone(current().perms);
    renderList();
    renderPanel();
  });
  find.addEventListener("input", () => data && renderList());

  bodyEl.addEventListener("change", (e) => {
    const box = e.target;
    const f = data.functions.find((x) => x.key === (box.dataset.fn || box.dataset.all));
    if (!f) return;
    if (box.dataset.all) f.actions.forEach((a) => (draft[f.key][a] = box.checked));
    else draft[f.key][box.dataset.action] = box.checked;
    renderPanel();
    renderList();
  });

  undoBtn.addEventListener("click", () => {
    draft = clone(current().perms);
    renderPanel();
    renderList();
  });

  saveBtn.addEventListener("click", async () => {
    const u = current();
    if (!u) return;
    saveBtn.disabled = true;
    try {
      const res = await fetch("/api/permissions/" + encodeURIComponent(u.id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ perms: draft }),
      });
      const out = await res.json();
      if (out.needLogin) {
        setUser(null);
        return openModal("Your session ended. Please log in again.");
      }
      if (!out.ok) throw new Error(out.message);
      showToast(out.message);
      await load(true);
      if (me && u.id.toLowerCase() === me.id.toLowerCase()) refreshSession(); // my own rights changed
    } catch (err) {
      showToast(err.message || "Couldn't save. Is the server running?");
      renderPanel();
    }
  });

  $("permLogin").addEventListener("click", () => withLogin("Log in to see permissions.", () => {}));
  // Logging in or out changes what can be seen and changed here.
  onUserChange.push(() => isOpen && load(true));
  window.addEventListener("beforeunload", (e) => {
    if (isOpen && dirty()) e.preventDefault();
  });

  return {
    open() {
      isOpen = true;
      load(true);
    },
  };
})();

/* ---------- Change my password ---------- */
(() => {
  const dlg = $("myPwModal");
  const f = $("myPwForm");
  const msgEl = $("myPwMsg");
  const btn = $("myPwSave");
  const setMsg = (text, type) => {
    msgEl.textContent = text;
    msgEl.className = "msg" + (type ? " " + type : "");
  };
  function open() {
    f.reset();
    setMsg("");
    f.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    dlg.hidden = false;
    requestAnimationFrame(() => dlg.classList.add("open"));
    document.body.style.overflow = "hidden";
    setTimeout(() => f.current.focus(), 250);
  }
  function close() {
    dlg.classList.remove("open");
    document.body.style.overflow = "";
    setTimeout(() => {
      dlg.hidden = true;
      f.reset(); // don't keep passwords in the page
    }, 300);
    $("myPwBtn").focus();
  }
  $("myPwBtn").addEventListener("click", () => {
    setSidebar(false);
    open();
  });
  dlg.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", close));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !dlg.hidden) close();
  });
  f.addEventListener("input", (e) => e.target.classList.remove("invalid"));

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const current = f.current.value, next = f.next.value, next2 = f.next2.value;
    f.querySelectorAll(".invalid").forEach((el) => el.classList.remove("invalid"));
    let problem = "", field = null;
    if (!current) (problem = "Enter your current password."), (field = f.current);
    else if (next.length < 6) (problem = "New password must be at least 6 characters."), (field = f.next);
    else if (next !== next2) (problem = "The two new passwords don't match."), (field = f.next2);
    if (problem) {
      field.classList.add("invalid");
      field.focus();
      return setMsg(problem, "error");
    }
    btn.disabled = true;
    try {
      const res = await fetch("/api/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current, next }),
      });
      const out = await res.json();
      if (out.needLogin) {
        close();
        setUser(null);
        return setTimeout(() => openModal("Your session ended. Please log in again."), 320);
      }
      if (!out.ok) {
        if (out.field === "current") f.current.classList.add("invalid");
        return setMsg(out.message, "error");
      }
      close();
      showToast(out.message);
    } catch {
      setMsg("Can't reach the server. Check your connection.", "error");
    } finally {
      btn.disabled = false;
    }
  });
})();

/* ---------- Scan a label's QR code (Inventory > Scan) ---------- */
// Scan opens the live camera straight away and reads the QR as soon as it is in view.
// Browsers allow the camera only on https (or localhost): on a plain http address Scan moves
// to the https address (secureUrl) and opens the camera there. "Take photo" shows only if the camera can't start.
const scanner = (() => {
  const dlg = $("scanModal");
  const video = $("scanVideo");
  const view = $("scanView");
  const msg = $("scanMsg");
  const file = $("scanFile");
  const photoBtn = $("scanPhoto");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let stream = null;
  let timer = 0;
  let libReady = null;

  // jsQR (about 250 KB) loads only the first time someone scans.
  function loadLib() {
    if (window.jsQR) return Promise.resolve();
    libReady ??= new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = "/vendor/jsQR.js";
      s.onload = ok;
      s.onerror = () => {
        libReady = null;
        fail(new Error("Couldn't load the QR reader."));
      };
      document.head.appendChild(s);
    });
    return libReady;
  }

  // Read a QR code from an image or video frame, scaled down to keep it fast.
  function readQr(source, w, h) {
    const scale = Math.min(1, 900 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return window.jsQR(img.data, img.width, img.height, { inversionAttempts: "attemptBoth" });
  }

  // A label QR holds a link like http://host/#inventory?code=E000046; a plain asset code also works.
  function assetCodeFrom(text) {
    const t = String(text || "").trim();
    const hashAt = t.indexOf("#inventory");
    if (hashAt >= 0) {
      const query = t.slice(hashAt).split("?")[1] || "";
      return new URLSearchParams(query).get("code") || "";
    }
    return /^[A-Za-z0-9._\/-]{1,30}$/.test(t) ? t : "";
  }

  function found(text) {
    const code = assetCodeFrom(text);
    if (!code) {
      msg.textContent = "That QR code is not an asset label. Try again.";
      return false;
    }
    if (navigator.vibrate) navigator.vibrate(80);
    close();
    history.replaceState(null, "", "#inventory?code=" + encodeURIComponent(code));
    openFromHash();
    return true;
  }

  function stopCamera() {
    clearTimeout(timer);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
  }

  function cameraFailed(text) {
    stopCamera();
    view.hidden = true;
    photoBtn.hidden = false;
    msg.textContent = text;
  }

  async function startCamera() {
    if (!window.isSecureContext) return cameraFailed("The camera needs the https address of this site. Press Take photo instead.");
    if (!navigator.mediaDevices?.getUserMedia) return cameraFailed("This browser can't open the camera here. Press Take photo instead.");
    view.hidden = false;
    photoBtn.hidden = true;
    msg.textContent = "Starting camera…";
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (dlg.hidden) return stopCamera(); // closed while waiting for permission
      video.srcObject = stream;
      await video.play();
      msg.textContent = "Point the camera at the QR code on the label.";
      const tick = () => {
        if (!stream) return;
        if (video.readyState >= 2 && video.videoWidth) {
          const qr = readQr(video, video.videoWidth, video.videoHeight);
          if (qr && found(qr.data)) return;
        }
        timer = setTimeout(tick, 180);
      };
      tick();
    } catch (err) {
      cameraFailed(
        err.name === "NotAllowedError"
          ? "Camera permission was blocked. Allow the camera for this site in the browser settings, or press Take photo."
          : err.name === "NotFoundError"
            ? "No camera found on this device. Press Take photo instead."
            : "Camera not available (" + err.message + "). Press Take photo instead."
      );
    }
  }

  async function open() {
    // Plain http: go to the https address and open the camera there (no extra question).
    if (!window.isSecureContext && secureUrl && location.origin !== secureUrl) {
      location.href = secureUrl + "/#inventory?scan=1";
      return;
    }
    dlg.hidden = false;
    photoBtn.hidden = true;
    requestAnimationFrame(() => dlg.classList.add("open"));
    document.body.style.overflow = "hidden";
    msg.textContent = "Loading QR reader…";
    try {
      await loadLib();
    } catch (err) {
      msg.textContent = err.message;
      return;
    }
    startCamera();
  }

  function close() {
    stopCamera();
    dlg.classList.remove("open");
    document.body.style.overflow = "";
    setTimeout(() => (dlg.hidden = true), 300);
  }

  $("invScan").addEventListener("click", open);
  photoBtn.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const f = file.files[0];
    file.value = "";
    if (!f) return;
    msg.textContent = "Reading the photo…";
    try {
      await loadLib();
      const bmp = await createImageBitmap(f);
      const qr = readQr(bmp, bmp.width, bmp.height);
      if (!qr) msg.textContent = "No QR code found in the photo. Hold the phone closer and try again.";
      else found(qr.data);
    } catch {
      msg.textContent = "Couldn't read that photo. Try again.";
    }
  });
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !dlg.hidden) close();
  });

  return { open, close, assetCodeFrom };
})();

// Open a page directly when the URL ends in #inventory, #user or #permission.
const HASH_PATHS = { "#inventory": "Asset Control / Inventory", "#user": "Setting / User", "#permission": "Setting / Permission" };
function openFromHash() {
  const [page, query] = location.hash.split("?");
  if (!HASH_PATHS[page]) return;
  const params = new URLSearchParams(query || "");
  if (page === "#inventory" && params.has("code")) inventory.openLink(params);
  document.querySelector(`[data-path="${HASH_PATHS[page]}"]`).click();
  if (page === "#inventory" && params.get("scan") === "1") {
    history.replaceState(null, "", "#inventory"); // don't reopen the camera on refresh
    scanner.open();
  }
}
openFromHash();
window.addEventListener("hashchange", openFromHash);

/* ---------- Light / dark mode ---------- */
const themeSwitch = $("themeSwitch");
function applyTheme(theme) {
  const light = theme === "light";
  if (light) document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  themeSwitch.setAttribute("aria-checked", String(light));
}
themeSwitch.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  localStorage.setItem("mcaTheme", next);
  applyTheme(next);
});
applyTheme(localStorage.getItem("mcaTheme") || "light");

/* ---------- Home tiles: open the matching tree item ---------- */
document.querySelectorAll(".tile").forEach((tile) =>
  tile.addEventListener("click", (e) => {
    e.preventDefault();
    const link = document.querySelector(`.tree [data-path="${tile.dataset.go}"]`);
    if (!link) return;
    // Expand every collapsed parent group so the item is visible.
    for (let g = link.closest(".tree-children"); g; g = g.parentElement.closest(".tree-children")) {
      g.previousElementSibling.setAttribute("aria-expanded", "true");
    }
    link.click();
  })
);

renderUser();
refreshSession(); // the server says who is logged in (cookie session)

/* ---------- Environment tag (DEV / PROD) ---------- */
// Shows a small tag next to the breadcrumb on every environment except prod.
fetch("/api/config")
  .then((r) => r.json())
  .then(({ env, siteUrl: url, secureUrl: secure }) => {
    if (url) siteUrl = url.replace(/\/+$/, "");
    if (secure) secureUrl = secure.replace(/\/+$/, "");
    if (env === "dev") $("demoHint").hidden = false; // the demo login only works on dev
    if (!env || env === "prod") return;
    const tag = $("envTag");
    tag.textContent = env.toUpperCase();
    tag.title = `Running in the ${env} environment`;
    tag.hidden = false;
  })
  .catch(() => {});
