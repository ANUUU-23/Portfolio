// ===================== Helpers =====================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===================== Year =====================
$("#year").textContent = new Date().getFullYear();

// ===================== Admin entry: double-click the logo =====================
// The second click of a double-click has e.detail === 2. If the browser blocks
// the new tab, open the admin panel in this tab instead.
$("#logo").addEventListener("click", (e) => {
  if (e.detail < 2) return; // single click: normal scroll to top
  e.preventDefault();
  const win = window.open("admin.html", "_blank");
  if (!win) window.location.href = "admin.html";
});

// ===================== CV link from config.json (managed in admin panel) =====================
const isAllowedCvUrl = (u) =>
  typeof u === "string" &&
  (/^assets\/[\w.-]+\.pdf$/.test(u) ||
    /^https:\/\/(drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com)\//.test(u));

fetch("config.json", { cache: "no-store" })
  .then((r) => (r.ok ? r.json() : null))
  .then((cfg) => {
    const url = cfg && cfg.cv && cfg.cv.url;
    if (!isAllowedCvUrl(url)) return;
    const btn = $("#cvBtn");
    btn.href = url;
    // Google Drive sends the file as an attachment, so the browser downloads it
    // straight away without leaving the page.
    if (url.startsWith("https://")) btn.removeAttribute("download");
  })
  .catch(() => {}); // keep the bundled PDF if config can't be loaded

// ===================== Nav: scroll state, mobile menu, active link =====================
const nav = $("#nav");
const toggle = $("#navToggle");
const links = $("#navLinks");
const toTop = $("#toTop");

const onScroll = () => {
  const y = window.scrollY;
  nav.classList.toggle("scrolled", y > 20);
  toTop.classList.toggle("show", y > 600);
};
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

toggle.addEventListener("click", () => {
  const open = links.classList.toggle("open");
  toggle.classList.toggle("open", open);
  toggle.setAttribute("aria-expanded", String(open));
});
$$("#navLinks a").forEach((a) =>
  a.addEventListener("click", () => {
    links.classList.remove("open");
    toggle.classList.remove("open");
    toggle.setAttribute("aria-expanded", "false");
  })
);

toTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));

const sections = $$("main section[id]");
const navMap = new Map($$("#navLinks a").map((a) => [a.getAttribute("href").slice(1), a]));
const sectionObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        navMap.forEach((a) => a.classList.remove("active"));
        const a = navMap.get(e.target.id);
        if (a) a.classList.add("active");
      }
    });
  },
  { rootMargin: "-45% 0px -50% 0px" }
);
sections.forEach((s) => sectionObserver.observe(s));

// ===================== Reveal on scroll =====================
const revealObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) {
        e.target.classList.add("visible");
        revealObserver.unobserve(e.target);
      }
    });
  },
  { threshold: 0.12 }
);
$$(".reveal").forEach((el, i) => {
  el.style.transitionDelay = `${(i % 4) * 80}ms`;
  revealObserver.observe(el);
});

// ===================== Counters =====================
const countObserver = new IntersectionObserver(
  (entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      const el = e.target;
      const target = +el.dataset.count;
      const suffix = el.dataset.suffix || "";
      if (reduceMotion) { el.textContent = target + suffix; return; }
      const start = performance.now();
      const dur = 1200;
      const tick = (now) => {
        const p = Math.min((now - start) / dur, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = Math.round(target * eased) + (p === 1 ? suffix : "");
        if (p < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      countObserver.unobserve(el);
    });
  },
  { threshold: 0.5 }
);
$$(".stat-num").forEach((el) => countObserver.observe(el));

// ===================== Typed role =====================
const roles = [
  "QA Automation Engineer",
  "Regression Triage",
  "Root-Cause Analysis",
  "pytest Automation",
  "FX Trading Domain",
];
(async function typeRoles() {
  const el = $("#typed");
  if (reduceMotion) { el.textContent = roles[0]; return; }
  let i = 0;
  while (true) {
    const word = roles[i % roles.length];
    for (let c = 1; c <= word.length; c++) { el.textContent = word.slice(0, c); await sleep(60); }
    await sleep(1800);
    for (let c = word.length; c >= 0; c--) { el.textContent = word.slice(0, c); await sleep(30); }
    await sleep(300);
    i++;
  }
})();

// ===================== Terminal animation =====================
const script = [
  { t: "cmd", text: "pytest tests/regression -q --env=fx-uat" },
  { t: "out", html: '<span class="t-dim">collecting ... </span><span class="t-info">collected 248 items</span>', d: 400 },
  { t: "out", html: '<span class="t-pass">........................................</span><span class="t-fail">F</span><span class="t-pass">.........</span><span class="t-fail">F</span><span class="t-pass">....</span>', d: 700 },
  { t: "out", html: '<span class="t-fail">FAILED</span> test_pricing_broken_date', d: 250 },
  { t: "out", html: '<span class="t-fail">FAILED</span> test_order_fill_status', d: 250 },
  { t: "out", html: '<span class="t-dim">=====</span> <span class="t-fail">2 failed</span>, <span class="t-pass">246 passed</span> <span class="t-dim">=====</span>', d: 400 },
  { t: "cmd", text: "triage --rerun --gather-evidence", d: 500 },
  { t: "out", html: '<span class="t-info">›</span> checking backend logs, FIX traces ...', d: 500 },
  { t: "out", html: '<span class="t-warn">[RACE]</span>   order_fill_status → <span class="t-pass">fixed, MR raised</span>', d: 450 },
  { t: "out", html: '<span class="t-fail">[DEFECT]</span> pricing_broken_date → <span class="t-pass">Jira filed</span>', d: 450 },
  { t: "out", html: '<span class="t-pass">✔ triage complete · report sent</span>', d: 500 },
];

(async function runTerminal() {
  const term = $("#terminal");
  const prompt = '<span class="t-prompt">❯</span> ';
  const render = (lines, extra = "") => { term.innerHTML = lines.join("\n") + extra; };

  if (reduceMotion) {
    render(script.map((s) => (s.t === "cmd" ? prompt + `<span class="t-cmd">${s.text}</span>` : s.html)));
    return;
  }

  while (true) {
    const lines = [];
    for (const step of script) {
      await sleep(step.d || 300);
      if (step.t === "cmd") {
        for (let c = 1; c <= step.text.length; c++) {
          render(lines, (lines.length ? "\n" : "") + prompt + `<span class="t-cmd">${step.text.slice(0, c)}</span><span class="t-cursor"></span>`);
          await sleep(38);
        }
        lines.push(prompt + `<span class="t-cmd">${step.text}</span>`);
      } else {
        lines.push(step.html);
      }
      render(lines, '\n<span class="t-cursor"></span>');
    }
    await sleep(5000);
  }
})();

// ===================== Skill card spotlight =====================
$$(".skill-card").forEach((card) => {
  card.addEventListener("mousemove", (e) => {
    const r = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - r.left}px`);
    card.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
});

// ===================== Copy email =====================
const toast = $("#toast");
const showToast = (msg) => {
  toast.textContent = msg;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2000);
};
$("#copyEmail").addEventListener("click", async () => {
  const email = "anusreeanirudhan1@gmail.com";
  try {
    await navigator.clipboard.writeText(email);
    showToast("Email copied to clipboard ✓");
  } catch {
    showToast(email);
  }
});
