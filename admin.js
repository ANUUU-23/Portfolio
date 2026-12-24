// =====================================================================
// Portfolio admin panel
//
// Sign-in: password only. The code holds a salted PBKDF2 hash of the
// password, never the password itself.
//
// Publishing: the site is static (GitHub Pages), so a change goes live by
// committing config.json through the GitHub API. The GitHub token for that
// lives in admin-key.json, encrypted with the same password (AES-GCM).
// It is created once with `node tools/setup-admin-key.js`, never in the
// browser. Without it the panel still opens, but can't publish.
// =====================================================================
const OWNER = "ANUUU-23";
const REPO = "Portfolio";
const BRANCH = "main";
const CONFIG_PATH = "config.json";
const KEY_PATH = "admin-key.json";
const BUNDLED_CV = "assets/Anusree-Anirudhan-CV.pdf";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;

const PASSWORD_CHECK = {
  salt: "0DttSkbCKl9ZQP43MdrGeQ==",
  hash: "Ev9JwQS7BzjUmlasn47UQC/oiOS1zG3U34yt1Wrd5L0=",
  iterations: 600000,
};

const SESSION_KEY = "portfolio_admin_session"; // "1" when signed in
const TOKEN_KEY = "portfolio_admin_token";     // unlocked GitHub token, if any

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const store = () => (localStorage.getItem(SESSION_KEY) ? localStorage : sessionStorage);
let token = "";
let config = null;
let configSha = null;
let parsedDrive = null;

// ---------------------------------------------------------------- utils
const toast = (msg, isError = false) => {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.toggle("error", isError);
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 3600);
};

const bytesToB64 = (bytes) => { let s = ""; bytes.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
const b64ToBytes = (b64) => Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0));
const b64encode = (str) => bytesToB64(new TextEncoder().encode(str));
const b64decode = (b64) => new TextDecoder().decode(b64ToBytes(b64));

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–";
const timeAgo = (iso) => {
  const s = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d} day${d > 1 ? "s" : ""} ago`;
  return fmtDate(iso);
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// GitHub API. Reads work without a token because the repo is public.
async function gh(path, opts = {}) {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body) headers["Content-Type"] = "application/json";
  const res = await fetch(API + path, { cache: "no-store", ...opts, headers });
  if (!res.ok) {
    let msg = `GitHub error ${res.status}`;
    try { msg = (await res.json()).message || msg; } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

// ---------------------------------------------------------------- password + key
async function pbkdf2Bits(password, saltBytes, iterations) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" }, base, 256));
}

async function passwordIsCorrect(password) {
  const bits = await pbkdf2Bits(password, b64ToBytes(PASSWORD_CHECK.salt), PASSWORD_CHECK.iterations);
  return bytesToB64(bits) === PASSWORD_CHECK.hash;
}

async function unlockToken(blob, password) {
  const raw = await pbkdf2Bits(password, b64ToBytes(blob.salt), blob.iterations);
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(blob.iv) }, key, b64ToBytes(blob.data));
  return new TextDecoder().decode(plain);
}

async function fetchLockedKey() {
  try {
    const f = await gh(`/contents/${KEY_PATH}?ref=${BRANCH}`);
    return JSON.parse(b64decode(f.content));
  } catch {}
  try {
    const r = await fetch(KEY_PATH, { cache: "no-store" });
    if (r.ok) return await r.json();
  } catch {}
  return null;
}

// Returns true if publishing is available with this token.
async function tokenCanPublish(t) {
  const prev = token;
  token = t;
  try {
    const repo = await gh("");
    if (repo.permissions && repo.permissions.push) return true;
  } catch {}
  token = prev;
  return false;
}

// ---------------------------------------------------------------- sign in / out
$$("[data-eye]").forEach((b) =>
  b.addEventListener("click", () => {
    const i = document.getElementById(b.dataset.eye);
    i.type = i.type === "password" ? "text" : "password";
  })
);

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginBtn");
  const errEl = $("#loginError");
  errEl.textContent = "";
  if (!(window.crypto && crypto.subtle)) {
    errEl.textContent = "Open the admin panel over https:// or http://127.0.0.1.";
    return;
  }
  btn.classList.add("loading");
  btn.textContent = "Checking…";
  try {
    const pw = $("#passwordInput").value;
    if (!(await passwordIsCorrect(pw))) {
      errEl.textContent = "Wrong password.";
      return;
    }
    const s = $("#rememberMe").checked ? localStorage : sessionStorage;
    s.setItem(SESSION_KEY, "1");

    // Unlock publishing if the key has been set up; the panel opens either way.
    token = "";
    const blob = await fetchLockedKey();
    if (blob) {
      try {
        const t = await unlockToken(blob, pw);
        if (await tokenCanPublish(t)) s.setItem(TOKEN_KEY, t);
      } catch {}
    }
    $("#passwordInput").value = "";
    await openDashboard();
  } catch (err) {
    errEl.textContent = err.message;
  } finally {
    btn.classList.remove("loading");
    btn.textContent = "Sign in";
  }
});

function signOut() {
  [localStorage, sessionStorage].forEach((s) => { s.removeItem(SESSION_KEY); s.removeItem(TOKEN_KEY); });
  token = "";
  $("#appView").classList.add("hidden");
  $("#loginView").classList.remove("hidden");
  $("#passwordInput").focus();
}
$("#logoutBtn").addEventListener("click", signOut);

// ---------------------------------------------------------------- dashboard
async function openDashboard() {
  $("#loginView").classList.add("hidden");
  $("#appView").classList.remove("hidden");

  const h = new Date().getHours();
  $("#greeting").textContent = `${h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}, Anusree 👋`;
  $("#avatar").src = `https://github.com/${OWNER}.png?size=80`;
  $("#userName").textContent = OWNER;
  $("#statPublish").textContent = token ? "Connected" : "Not connected";
  $("#statPublish").style.color = token ? "var(--green)" : "var(--yellow)";

  await Promise.all([loadConfig(), loadActivity()]);
}

async function loadConfig() {
  config = null;
  configSha = null;
  try {
    const file = await gh(`/contents/${CONFIG_PATH}?ref=${BRANCH}`);
    config = JSON.parse(b64decode(file.content));
    configSha = file.sha;
  } catch {
    try {
      const r = await fetch(CONFIG_PATH, { cache: "no-store" });
      if (r.ok) config = await r.json();
    } catch {}
  }
  if (!config) config = { cv: { url: BUNDLED_CV, source: "local", driveLink: "", updatedAt: null } };
  renderCv();
}

function renderCv() {
  const cv = config.cv || {};
  const isDrive = cv.source === "drive";
  $("#statSource").textContent = isDrive ? "Google Drive" : "Bundled PDF";
  $("#statUpdated").textContent = fmtDate(cv.updatedAt);
  $("#cvPill").textContent = isDrive ? "GOOGLE DRIVE" : "BUNDLED";
  $("#cvPill").classList.toggle("drive", isDrive);
  $("#cvName").textContent = isDrive ? "CV from Google Drive" : "Anusree-Anirudhan-CV.pdf";
  const shown = isDrive ? cv.driveLink || cv.url : cv.url;
  $("#cvLink").textContent = shown;
  $("#cvLink").href = shown;
  $("#testCvBtn").href = cv.url;
  $("#resetCvBtn").classList.toggle("hidden", !isDrive);
}

async function loadActivity() {
  const list = $("#activityList");
  try {
    const commits = await gh(`/commits?sha=${BRANCH}&per_page=6`);
    if (commits[0]) $("#statDeploy").textContent = timeAgo(commits[0].commit.author.date);
    list.innerHTML = commits.length
      ? commits.map((c) => `
          <li><span class="dot"></span><div>
            <span class="msg">${esc(c.commit.message.split("\n")[0])}</span>
            <span class="when">${timeAgo(c.commit.author.date)} · ${esc(c.commit.author.name)}</span>
          </div></li>`).join("")
      : '<li class="muted">No changes yet.</li>';
  } catch {
    list.innerHTML = '<li class="muted">Couldn\'t load activity.</li>';
  }
}

async function saveConfig(newConfig, message) {
  if (!token) {
    throw new Error("Publishing to the live site isn't connected yet, so this change can't be saved.");
  }
  const body = {
    message,
    content: b64encode(JSON.stringify(newConfig, null, 2) + "\n"),
    branch: BRANCH,
    ...(configSha ? { sha: configSha } : {}),
  };
  try {
    const res = await gh(`/contents/${CONFIG_PATH}`, { method: "PUT", body: JSON.stringify(body) });
    configSha = res.content.sha;
    config = newConfig;
  } catch (err) {
    if (err.status === 409 || err.status === 422) {
      await loadConfig();
      throw new Error("The settings changed on GitHub since this page loaded. They've been reloaded; try again.");
    }
    if (err.status === 401) throw new Error("The saved GitHub key has expired, so publishing is off. It needs to be set up again.");
    throw err;
  }
  renderCv();
  loadActivity();
}

// ---------------------------------------------------------------- Google Drive link parsing
// Turns a Drive/Docs share link into a URL that downloads the file directly.
function parseDriveLink(input) {
  let url;
  try { url = new URL(input.trim()); } catch { return { error: "That doesn't look like a link." }; }
  if (!/(^|\.)google\.com$/.test(url.hostname)) return { error: "Please paste a Google Drive link." };
  if (/\/folders\//.test(url.pathname)) return { error: "That's a folder link. Open the CV file itself and copy its link." };

  let m = url.pathname.match(/\/document\/d\/([\w-]{10,})/);
  if (m && url.hostname === "docs.google.com") {
    return { id: m[1], kind: "Google Doc (exported as PDF)", download: `https://docs.google.com/document/d/${m[1]}/export?format=pdf` };
  }
  m = url.pathname.match(/\/file\/d\/([\w-]{10,})/);
  const id = m ? m[1] : url.searchParams.get("id");
  if (id && /^[\w-]{10,}$/.test(id)) {
    return { id, kind: "Drive file", download: `https://drive.google.com/uc?export=download&id=${id}` };
  }
  return { error: "Couldn't find a file ID in that link. Use Share → Copy link in Google Drive." };
}

// ---------------------------------------------------------------- Change CV modal
const modal = $("#cvModal");
const openModal = () => {
  modal.classList.remove("hidden");
  $("#driveInput").value = "";
  validateDrive();
  setTimeout(() => $("#driveInput").focus(), 50);
};
const closeModal = () => modal.classList.add("hidden");

$("#changeCvBtn").addEventListener("click", openModal);
$("#modalClose").addEventListener("click", closeModal);
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

function validateDrive() {
  const v = $("#driveInput").value.trim();
  const hint = $("#driveHint");
  parsedDrive = null;
  hint.className = "hint";
  hint.textContent = "";
  if (v) {
    const r = parseDriveLink(v);
    if (r.error) {
      hint.textContent = "✕ " + r.error;
      hint.classList.add("err");
    } else {
      parsedDrive = r;
      hint.textContent = `✓ ${r.kind} found (ID: ${r.id})`;
      hint.classList.add("ok");
    }
  }
  $("#driveSave").disabled = !parsedDrive;
  $("#driveTest").classList.toggle("disabled", !parsedDrive);
  $("#driveTest").href = parsedDrive ? parsedDrive.download : "#";
}
$("#driveInput").addEventListener("input", validateDrive);

$("#driveSave").addEventListener("click", async () => {
  if (!parsedDrive) return;
  const btn = $("#driveSave");
  btn.classList.add("loading");
  btn.textContent = "Publishing…";
  try {
    await saveConfig(
      {
        ...config,
        cv: { url: parsedDrive.download, source: "drive", driveLink: $("#driveInput").value.trim(), updatedAt: new Date().toISOString() },
      },
      "Update CV link from admin panel"
    );
    closeModal();
    toast("✓ CV updated. Your live site picks it up within a minute or two.");
  } catch (err) {
    toast("✕ " + err.message, true);
  } finally {
    btn.classList.remove("loading");
    btn.textContent = "Save & publish";
  }
});

$("#resetCvBtn").addEventListener("click", async () => {
  if (!confirm("Switch the Download CV button back to the PDF stored in the site?")) return;
  try {
    await saveConfig(
      { ...config, cv: { url: BUNDLED_CV, source: "local", driveLink: "", updatedAt: new Date().toISOString() } },
      "Use bundled CV PDF (admin panel)"
    );
    toast("✓ Switched back to the bundled PDF.");
  } catch (err) {
    toast("✕ " + err.message, true);
  }
});

$("#refreshBtn").addEventListener("click", async () => {
  await Promise.all([loadConfig(), loadActivity()]);
  toast("Refreshed");
});

$$(".side-nav a").forEach((a) =>
  a.addEventListener("click", () => {
    $$(".side-nav a").forEach((x) => x.classList.remove("active"));
    a.classList.add("active");
  })
);

// ---------------------------------------------------------------- boot
if (store().getItem(SESSION_KEY)) {
  token = store().getItem(TOKEN_KEY) || "";
  openDashboard();
}
