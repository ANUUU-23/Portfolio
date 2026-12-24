// =====================================================================
// Portfolio admin panel
// The site is static (GitHub Pages), so changes are saved by committing
// config.json to the GitHub repo through the GitHub API. The GitHub token
// is what protects the panel: without one that can write to the repo,
// nothing can be changed.
// =====================================================================
const OWNER = "ANUUU-23";
const REPO = "Portfolio";
const BRANCH = "main";
const CONFIG_PATH = "config.json";
const BUNDLED_CV = "assets/Anusree-Anirudhan-CV.pdf";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const TOKEN_KEY = "portfolio_admin_token";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || "";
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
  toast._t = setTimeout(() => t.classList.remove("show"), 3200);
};

const b64encode = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
};
const b64decode = (b64) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

const fmtDate = (iso) => {
  if (!iso) return "–";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const timeAgo = (iso) => {
  const s = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d} day${d > 1 ? "s" : ""} ago`;
  return fmtDate(iso);
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function gh(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (!res.ok) {
    let msg = `GitHub error ${res.status}`;
    try { msg = (await res.json()).message || msg; } catch {}
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

// ---------------------------------------------------------------- Google Drive link parsing
// Turns a Drive/Docs share link into a URL that downloads the file directly.
function parseDriveLink(input) {
  let url;
  try { url = new URL(input.trim()); } catch { return { error: "That doesn't look like a link." }; }
  if (!/(^|\.)google\.com$/.test(url.hostname)) return { error: "Please paste a Google Drive link." };
  if (/\/folders\//.test(url.pathname)) return { error: "That's a folder link. Open the CV file itself and copy its link." };

  // Google Docs → export as PDF
  let m = url.pathname.match(/\/document\/d\/([\w-]{10,})/);
  if (m && url.hostname === "docs.google.com") {
    return { id: m[1], kind: "Google Doc (exported as PDF)", download: `https://docs.google.com/document/d/${m[1]}/export?format=pdf` };
  }

  // Uploaded files (PDF etc.)
  m = url.pathname.match(/\/file\/d\/([\w-]{10,})/);
  const id = m ? m[1] : url.searchParams.get("id");
  if (id && /^[\w-]{10,}$/.test(id)) {
    return { id, kind: "Drive file", download: `https://drive.google.com/uc?export=download&id=${id}` };
  }
  return { error: "Couldn't find a file ID in that link. Use Share → Copy link in Google Drive." };
}

// ---------------------------------------------------------------- auth
// The GitHub token is stored in the repo as admin-key.json, encrypted with
// AES-GCM using a key derived from the admin password (PBKDF2-SHA256).
// Signing in = decrypting it with the password. The password itself is
// never stored anywhere.
const KEY_PATH = "admin-key.json";
const ITERATIONS = 600000;

const bytesToB64 = (bytes) => { let s = ""; bytes.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
  );
}

async function lockToken(t, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(t));
  return {
    v: 1, kdf: "PBKDF2-SHA256", iterations: ITERATIONS,
    salt: bytesToB64(salt), iv: bytesToB64(iv), data: bytesToB64(new Uint8Array(data)),
    updatedAt: new Date().toISOString(),
  };
}

async function unlockToken(blob, password) {
  const key = await deriveKey(password, b64ToBytes(blob.salt), blob.iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(blob.iv) }, key, b64ToBytes(blob.data));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("Wrong password.");
  }
}

// Fresh copy from GitHub first (public repo, no token needed), then the copy served with the site.
async function fetchLockedKey() {
  try {
    const r = await fetch(`${API}/contents/${KEY_PATH}?ref=${BRANCH}`, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
    if (r.ok) return JSON.parse(b64decode((await r.json()).content));
  } catch {}
  try {
    const r = await fetch(KEY_PATH, { cache: "no-store" });
    if (r.ok) return await r.json();
  } catch {}
  return null;
}

async function checkToken(t) {
  token = t;
  const repo = await gh("");
  if (!repo.permissions || !repo.permissions.push) {
    throw new Error("This token can't write to the Portfolio repo. Give it Contents: Read and write.");
  }
  return repo;
}

const showPane = (name) => {
  $("#passwordPane").classList.toggle("hidden", name !== "password");
  $("#setupPane").classList.toggle("hidden", name !== "setup");
  $(name === "setup" ? "#setupPassword" : "#passwordInput").focus();
};
$("#showSetup").addEventListener("click", () => showPane("setup"));
$("#showLogin").addEventListener("click", () => showPane("password"));

$$("[data-eye]").forEach((b) =>
  b.addEventListener("click", () => {
    const i = document.getElementById(b.dataset.eye);
    i.type = i.type === "password" ? "text" : "password";
  })
);

function signOut() {
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
  token = "";
  $("#appView").classList.add("hidden");
  $("#loginView").classList.remove("hidden");
  $("#passwordInput").value = "";
  showPane("password");
}

const busy = (btn, on, label) => { btn.classList.toggle("loading", on); btn.textContent = label; };
const noCrypto = () => !(window.crypto && crypto.subtle);
const CRYPTO_MSG = "Open the admin panel over https:// or http://127.0.0.1 so the browser allows encryption.";

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#loginBtn");
  const errEl = $("#loginError");
  errEl.textContent = "";
  if (noCrypto()) { errEl.textContent = CRYPTO_MSG; return; }
  busy(btn, true, "Checking…");
  try {
    const blob = await fetchLockedKey();
    if (!blob) {
      showPane("setup");
      $("#setupError").textContent = "Admin access isn't set up yet. Do the one-time setup below.";
      return;
    }
    const t = await unlockToken(blob, $("#passwordInput").value);
    let repo;
    try {
      repo = await checkToken(t);
    } catch (err) {
      if (err.status === 401) throw new Error("Password is right, but the saved GitHub token has expired. Use “reset access” below with a new token.");
      throw err;
    }
    ($("#rememberMe").checked ? localStorage : sessionStorage).setItem(TOKEN_KEY, t);
    await openDashboard(repo);
  } catch (err) {
    token = "";
    errEl.textContent = err.message;
  } finally {
    busy(btn, false, "Sign in");
  }
});

$("#setupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#setupBtn");
  const errEl = $("#setupError");
  errEl.textContent = "";
  const pw = $("#setupPassword").value;
  if (pw !== $("#setupPassword2").value) { errEl.textContent = "The two passwords don't match."; return; }
  if (noCrypto()) { errEl.textContent = CRYPTO_MSG; return; }
  busy(btn, true, "Setting up…");
  try {
    let repo;
    try {
      repo = await checkToken($("#tokenInput").value.trim());
    } catch (err) {
      if (err.status === 401) throw new Error("GitHub didn't accept that token. Check that you copied it fully.");
      if (err.status === 404) throw new Error("That token can't see ANUUU-23/Portfolio. Select that repo when creating it.");
      throw err;
    }
    const blob = await lockToken(token, pw);
    let sha;
    try { sha = (await gh(`/contents/${KEY_PATH}?ref=${BRANCH}`)).sha; } catch (err) { if (err.status !== 404) throw err; }
    await gh(`/contents/${KEY_PATH}`, {
      method: "PUT",
      body: JSON.stringify({
        message: "Set up admin access (password-locked key)",
        content: b64encode(JSON.stringify(blob, null, 2) + "\n"),
        branch: BRANCH,
        ...(sha ? { sha } : {}),
      }),
    });
    sessionStorage.setItem(TOKEN_KEY, token);
    $("#setupForm").reset();
    await openDashboard(repo);
    toast("✓ Admin access set up. From now on, sign in with just your password.");
  } catch (err) {
    token = "";
    errEl.textContent = err.message;
  } finally {
    busy(btn, false, "Save & set up");
  }
});

$("#logoutBtn").addEventListener("click", signOut);

// ---------------------------------------------------------------- dashboard
async function openDashboard(repo) {
  $("#loginView").classList.add("hidden");
  $("#appView").classList.remove("hidden");

  $("#avatar").src = repo.owner.avatar_url;
  $("#userName").textContent = repo.owner.login;
  $("#statRepo").textContent = repo.private ? "Private" : "Public";
  const h = new Date().getHours();
  $("#greeting").textContent = `${h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"}, Anusree 👋`;

  await Promise.all([loadConfig(), loadActivity()]);
}

async function loadConfig() {
  try {
    const file = await gh(`/contents/${CONFIG_PATH}?ref=${BRANCH}`);
    config = JSON.parse(b64decode(file.content));
    configSha = file.sha;
  } catch (err) {
    if (err.status !== 404) throw err;
    config = { cv: { url: BUNDLED_CV, source: "local", driveLink: "", updatedAt: null } };
    configSha = null;
  }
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
    if (err.status === 409) {
      await loadConfig(); // someone changed it meanwhile: reload so the next save works
      throw new Error("The config changed on GitHub since this page loaded. It has been reloaded; try again.");
    }
    throw err;
  }
  renderCv();
  loadActivity();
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
  const save = $("#driveSave");
  const test = $("#driveTest");
  parsedDrive = null;
  hint.className = "hint";
  if (!v) {
    hint.textContent = "";
  } else {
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
  save.disabled = !parsedDrive;
  test.classList.toggle("disabled", !parsedDrive);
  test.href = parsedDrive ? parsedDrive.download : "#";
}
$("#driveInput").addEventListener("input", validateDrive);

$("#driveSave").addEventListener("click", async () => {
  if (!parsedDrive) return;
  const btn = $("#driveSave");
  btn.classList.add("loading");
  btn.textContent = "Publishing…";
  try {
    const newConfig = {
      ...config,
      cv: {
        url: parsedDrive.download,
        source: "drive",
        driveLink: $("#driveInput").value.trim(),
        updatedAt: new Date().toISOString(),
      },
    };
    await saveConfig(newConfig, "Update CV link from admin panel");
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

// Sidebar highlight
$$(".side-nav a").forEach((a) =>
  a.addEventListener("click", () => {
    $$(".side-nav a").forEach((x) => x.classList.remove("active"));
    a.classList.add("active");
  })
);

// ---------------------------------------------------------------- boot
(async () => {
  if (!token) return;
  try {
    await openDashboard(await checkToken(token));
  } catch {
    signOut();
  }
})();
