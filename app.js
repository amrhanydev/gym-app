// نظام إدارة الجيم — نواة التطبيق
// يعمل مباشرة مع Supabase REST + Auth بدون أي مكتبات خارجية.
const SUPABASE_URL = "https://pzmmmitmcyqocspnuoan.supabase.co";
const API_KEY = "sb_publishable_FqtwiYOhGAUv2nMoAqMdUQ_PV586_oQ";

// التطبيق الأندرويد (Capacitor) ولا متصفح؟
const NATIVE = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
const PushNative = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications) || null;
const S = { token: null, refresh: null, user: null, gym: null, profile: null };

const $ = (s) => document.querySelector(s);
const el = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

function save() { localStorage.setItem("gym_session", JSON.stringify({ token: S.token, refresh: S.refresh, user: S.user || null })); }
function load() { try { const s = JSON.parse(localStorage.getItem("gym_session") || "{}"); S.token = s.token || null; S.refresh = s.refresh || null; S.user = s.user || null; } catch (e) { } }

async function auth(path, body) {
  const r = await fetch(SUPABASE_URL + "/auth/v1/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: API_KEY },
    body: JSON.stringify(body || {})
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || ("HTTP " + r.status));
  return j;
}

async function signIn(email, password) {
  const j = await auth("token?grant_type=password", { email, password });
  S.token = j.access_token; S.refresh = j.refresh_token; S.user = j.user;
  save();
}

// بيحوّل اسم الدخول أو الموبايل للعنوان الحقيقي للحساب
async function resolveLogin(identifier) {
  const id = (identifier || "").trim();
  if (!id || id.indexOf("@") >= 0) return id;
  const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/resolve_login", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: API_KEY, Authorization: "Bearer " + API_KEY },
    body: JSON.stringify({ p_identifier: id })
  });
  if (!r.ok) return null;
  const email = await r.json().catch(() => null);
  return typeof email === "string" ? email : null;
}

async function refreshSession() {
  if (!S.refresh) throw new Error("no session");
  const j = await auth("token?grant_type=refresh_token", { refresh_token: S.refresh });
  S.token = j.access_token; S.refresh = j.refresh_token || S.refresh; S.user = j.user;
  save();
}

function apiHeaders(prefer) {
  return {
    apikey: API_KEY,
    Authorization: "Bearer " + S.token,
    "Content-Type": "application/json",
    Prefer: prefer || "return=representation"
  };
}

// ---------- طابور العمل بدون نت ----------
const OUTBOX_KEY = "gym_outbox";

function outbox() { try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]"); } catch (e) { return []; } }
function outboxSave(q) { localStorage.setItem(OUTBOX_KEY, JSON.stringify(q)); renderOfflinePill(); }

function renderOfflinePill() {
  const pill = $("#offline-pill");
  if (!pill) return;
  const n = outbox().length;
  const off = (typeof navigator !== "undefined" && navigator.onLine === false);
  if (!n && !off) { pill.classList.add("hidden"); pill.textContent = ""; return; }
  pill.classList.remove("hidden");
  pill.textContent = off ? ("بدون نت" + (n ? " — " + n + " عملية في الانتظار" : " — بتشوف آخر بيانات محفوظة")) : (n + " عملية في الانتظار");
  pill.title = "العمليات هتترفع لوحدها أول ما النت يرجع";
}

// كاش قراءة بسيط: آخر نتيجة لكل استعلام تتخزن وتُستخدم لو النت قطع
const CACHE_PREFIX = "cache:";
function cacheGet(path) { try { const v = localStorage.getItem(CACHE_PREFIX + path); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function cachePut(path, data) { try { localStorage.setItem(CACHE_PREFIX + path, JSON.stringify(data)); } catch (e) { /* المساحة مليانة */ } }

function queueWrite(path, opts) {
  const q = outbox();
  q.push({ path, method: (opts.method || "POST").toUpperCase(), body: opts.body || null, at: Date.now() });
  outboxSave(q);
  const rows = Array.isArray(opts.body) ? opts.body : (opts.body ? [opts.body] : null);
  return rows;
}

let FLUSHING = false;
async function flushOutbox() {
  if (FLUSHING) return;
  const q = outbox();
  if (!q.length) { renderOfflinePill(); return; }
  FLUSHING = true;
  let ok = 0;
  try {
    while (outbox().length) {
      const op = outbox()[0];
      const r = await fetch(SUPABASE_URL + "/rest/v1/" + op.path, {
        method: op.method, headers: apiHeaders(), body: op.body ? JSON.stringify(op.body) : undefined
      });
      if (r.ok || r.status === 409 || r.status === 201) {
        const rest = outbox().slice(1);
        outboxSave(rest);
        ok++;
      } else {
        const t = await r.text().catch(() => "");
        if (r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 408) {
          // العملية مرفوضة من السيرفر: تتشال عشان ما تقفلش الطابور
          outboxSave(outbox().slice(1));
          toast("اترفضت عملية من الطابور: " + t.slice(0, 90), "bad");
          continue;
        }
        break;
      }
    }
  } catch (e) { /* لسه مفيش نت */ }
  FLUSHING = false;
  renderOfflinePill();
  if (ok) {
    toast("تم رفع " + ok + " عملية كانت في الانتظار", "ok");
    if (typeof loadMembers === "function") loadMembers();
    if (typeof loadPayments === "function") loadPayments();
    if (typeof loadStats === "function") loadStats();
  }
}

async function api(path, opts = {}, retry = true) {
  const method = (opts.method || "GET").toUpperCase();
  const isWrite = method !== "GET";
  let r;
  try {
    r = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
      method,
      headers: apiHeaders(opts.prefer),
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch (netErr) {
    if (isWrite && method === "POST") {
      const rows = queueWrite(path, opts);
      toast("مفيش نت — العملية اتسجلت وهتترفع لوحدها", "warn");
      return rows;
    }
    if (!isWrite) {
      const hit = cacheGet(path);
      if (hit !== null) { renderOfflinePill(); return hit; }
    }
    throw netErr;
  }
  if (r.status === 401 && retry && S.refresh) { await refreshSession(); return api(path, opts, false); }
  const txt = await r.text();
  const data = txt ? JSON.parse(txt) : null;
  if (!r.ok) throw new Error((data && (data.message || data.hint || data.details)) || ("HTTP " + r.status));
  if (!isWrite) cachePut(path, data);
  return data;
}

// ---------- البحث الذكي: تطبيع الحروف العربية ----------
function normalizeAr(s) {
  return (s || "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const pad = (n, w) => String(n).padStart(w, "0");
// تاريخ اليوم بتوقيت الجهاز (مش UTC) — مهم لتسجيل الحضور بعد نص الليل
function localToday() { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2); }
function addDays(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2); }
function newId() { return crypto.randomUUID(); }

// ترقيم على الجهاز: بادئة الجهاز + تسلسل محلي
function deviceCode() {
  let c = localStorage.getItem("gym_device");
  if (!c) { c = "A"; localStorage.setItem("gym_device", c); }
  return c;
}
// يقترح رقماً بدون استهلاكه؛ لا يُحفظ العدّاد إلا بعد نجاح الحفظ
function peekNumber(kind, prefix) {
  const n = parseInt(localStorage.getItem("seq_" + kind) || "0", 10) + 1;
  return { n, value: prefix + "-" + deviceCode() + "-" + pad(n, 6) };
}
function commitNumber(kind, n) {
  const cur = parseInt(localStorage.getItem("seq_" + kind) || "0", 10);
  if (n > cur) localStorage.setItem("seq_" + kind, String(n));
}


async function signUp(email, password) {
  const j = await auth("signup", { email, password });
  if (j.access_token) { S.token = j.access_token; S.refresh = j.refresh_token; S.user = j.user; save(); return true; }
  throw new Error("تم إنشاء الحساب لكن يحتاج تأكيد البريد");
}

// ---------- واجهة ----------
function toast(msg, kind) {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast show " + (kind || "");
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.className = "toast"; }, 3800);
}

const VIEWS = {
  members: ["الأعضاء", "أعضاء الجيم واشتراكاتهم"],
  subs: ["اشتراك", "تسجيل اشتراك جديد لعضو"],
  attendance: ["حضور", "تسجيل دخول الأعضاء بالباركود"],
  payments: ["مدفوعات", "تحصيل الاشتراكات وإصدار الإيصالات"],
  alerts: ["تنبيهات", "اللي اشتراكه خلص ولسه عليه فلوس"],
  notifs: ["إشعارات", "رسائل الجيم وتنبيهات الحضور والدفع"],
  settings: ["الإعدادات", "الأسعار وبياناتك وكلمة السر"]
};

function show(view) {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  $("#view-" + view).classList.remove("hidden");
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const meta = VIEWS[view];
  if (meta) { $("#view-title").textContent = meta[0]; $("#view-sub").textContent = meta[1]; }
  if (view === "members") { loadMembers(); loadStats(); }
  if (view === "settings") loadSettings();
  if (view === "subs") prepareSub();
  if (view === "attendance") prepareAttendance();
  if (view === "payments") { loadPayments(); setPayPanel(false); }
  if (view === "alerts") loadAlerts();
  if (view === "notifs") { loadNotifs(); loadRenewals(); askNotificationsOnce(); }
}

async function boot() {
  load();
  renderOfflinePill();
  window.addEventListener("online", () => { toast("النت رجع — جارٍ رفع العمليات", "ok"); flushOutbox(); });
  window.addEventListener("offline", () => { renderOfflinePill(); });
  setTimeout(() => flushOutbox(), 1500);
  if (!S.token) { $("#login").classList.remove("hidden"); return; }
  try { await loadProfile(); enterApp(); return; }
  catch (e) {
    if (/ملف مستخدم/.test(e.message || "")) {
      const mm = await loadMemberSelf().catch(() => null);
      if (mm) { await enterMemberMode(mm); return; }
      showSetup(); return;
    }
  }
  try { await refreshSession(); await loadProfile(); enterApp(); return; }
  catch (e2) {
    S.token = null; S.refresh = null; S.user = null;
    localStorage.removeItem("gym_session");
    $("#login").classList.remove("hidden");
  }
}

async function loadProfile() {
  if (!S.user || !S.user.id) {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", { headers: { apikey: API_KEY, Authorization: "Bearer " + S.token } });
    if (!r.ok) throw new Error("انتهت الجلسة");
    S.user = await r.json();
    save();
  }
  const rows = await api("profiles?select=id,gym_id,full_name,role,must_change_password&id=eq." + S.user.id);
  if (!rows || !rows.length) throw new Error("لا يوجد ملف مستخدم");
  S.profile = rows[0];
  S.gym = rows[0].gym_id;
  try {
    const g = await api("gyms?select=brand_id&id=eq." + S.gym);
    if (g.length && g[0].brand_id) {
      const b = await api("brands?select=gym_name&id=eq." + g[0].brand_id);
      S.gymName = (b[0] && b[0].gym_name) || "";
    }
    const bn = $("#brand-name");
    if (bn && S.gymName) bn.textContent = S.gymName;
  } catch (e) { /* اسم الجيم تحسيني */ }
  const nm = rows[0].full_name || "";
  const ini = nm.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "م";
  $("#who").textContent = nm;
  try {
    const perms = await api("profile_permissions?select=permission,allowed&profile_id=eq." + S.profile.id);
    S.perms = {};
    (perms || []).forEach((x) => { S.perms[x.permission] = x.allowed; });
  } catch (e) { S.perms = {}; }
  await ensurePlans();
  if ($("#who-2")) $("#who-2").textContent = (S.user && S.user.email) || nm;
  document.querySelectorAll("#user-avatar, #user-avatar-2").forEach((e) => { e.textContent = ini; });
}

function enterApp() {
  $("#login").classList.add("hidden");
  $("#app").classList.remove("hidden");
  show("members");
  nativePushBoot();
  refreshNotifBadge();
  rpc("notify_due_reminders", { p_gym: S.gym }).then(() => refreshNotifBadge()).catch(() => {});
  if (S.profile && S.profile.must_change_password) {
    $("#must-change").classList.remove("hidden");
  }
}

// ---------- الأعضاء ----------
function initialsOf(name) {
  return (name || "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("") || "؟";
}
function avatarColor(name) {
  let h = 0; for (const ch of (name || "")) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return "linear-gradient(160deg, hsl(" + h + " 60% 58%), hsl(" + ((h + 30) % 360) + " 62% 42%))";
}
function emptyState(title, hint) {
  const d = el("div", "empty");
  const ic = el("span", "empty-ico");
  ic.innerHTML = '<svg><use href="#i-inbox"></use></svg>';
  d.appendChild(ic);
  d.appendChild(el("strong", null, title));
  d.appendChild(el("span", null, hint || ""));
  return d;
}
function memberPill(m, sub, today, week) {
  if (m.status === "banned") return el("span", "pill bad", "موقوف");
  if (!sub) return el("span", "pill off", "بدون اشتراك");
  if (sub.end_date < today) return el("span", "pill bad", "منتهي");
  if (sub.end_date <= week) return el("span", "pill warn", "ينتهي قريب");
  return el("span", "pill ok", "نشط");
}
function markPicked(name) {
  const c = $("#sub-member-chip");
  if (!c) return;
  c.textContent = name ? ("العضو المختار: " + name) : "اختار عضو من شاشة الأعضاء الأول";
  c.classList.toggle("on", !!name);
}
let MEM_FILTER = "all";
let MEM_CACHE = null;

function bindMemberFilters() {
  const box = $("#m-filters");
  if (!box || box.dataset.bound === "1") return;
  box.dataset.bound = "1";
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    MEM_FILTER = b.dataset.f || "all";
    box.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
    renderMembers();
  });
}

async function loadMembers(q) {
  bindMemberFilters();
  loadGuests();
  const box = $("#members-list");
  box.innerHTML = "";
  let path = "members?select=id,member_no,barcode_value,full_name,name_en,phone,status,photo_path&gym_id=eq." + S.gym + "&deleted_at=is.null&order=created_at.desc&limit=50";
  if (q) path += "&or=(search_name.ilike.*" + encodeURIComponent(normalizeAr(q)) + "*,name_en.ilike.*" + encodeURIComponent(q) + "*,phone.ilike.*" + encodeURIComponent(q) + "*,barcode_value.ilike.*" + encodeURIComponent(q) + "*)";
  try {
    const res = await Promise.all([
      api(path),
      api("subscriptions?select=member_id,status,end_date&gym_id=eq." + S.gym + "&status=eq.active").catch(() => [])
    ]);
    const rows = res[0] || [];
    const byMember = {};
    (res[1] || []).forEach((x) => { byMember[x.member_id] = x; });
    MEM_CACHE = { rows: rows, byMember: byMember, q: q || "" };
    renderMembers();
  } catch (e) { box.appendChild(emptyState("تعذر تحميل الأعضاء", e.message)); }
}

function renderMembers() {
  const box = $("#members-list");
  if (!box) return;
  box.innerHTML = "";
  if (!MEM_CACHE) return;
  const rows = MEM_CACHE.rows;
  const byMember = MEM_CACHE.byMember;
  const q = MEM_CACHE.q;
  const today = localToday();
  const week = addDays(7);
  const filtered = rows.filter((m) => {
    const sub = byMember[m.id];
    if (MEM_FILTER === "active") return !!sub && sub.end_date >= today && m.status !== "banned";
    if (MEM_FILTER === "soon") return !!sub && sub.end_date >= today && sub.end_date <= week;
    if (MEM_FILTER === "expired") return !!sub && sub.end_date < today;
    if (MEM_FILTER === "none") return !sub;
    return true;
  });
  if (!rows.length) {
    box.appendChild(q ? emptyState("مفيش نتايج للبحث", "جرّب اسم تاني أو رقم موبايل.") : emptyState("مفيش أعضاء لسه", "أضف أول عضو من الفورم اللي تحت."));
    return;
  }
  if (!filtered.length) {
    box.appendChild(emptyState("مفيش أعضاء في الفلتر ده", "جرّب فلتر تاني."));
    return;
  }
  filtered.forEach((m) => {
    const row = el("div", "row");
    const av = el("span", "avatar", initialsOf(m.full_name));
    av.style.background = avatarColor(m.full_name);
    paintAvatar(av, m.full_name, m.photo_path);
    row.appendChild(av);
    const who = el("div", "who");
    who.appendChild(el("span", "name", m.full_name));
    who.appendChild(el("span", "meta", (m.name_en ? m.name_en + " · " : "") + m.phone + " · " + m.member_no));
    row.appendChild(who);
    row.appendChild(el("div", "member-barcode", m.barcode_value || ""));
    row.appendChild(memberPill(m, byMember[m.id], today, week));
    const b = el("button", "btn ghost sm", "اشتراك");
    b.onclick = (ev) => { ev.stopPropagation(); $("#sub-member").value = m.id; markPicked(m.full_name); show("subs"); };
    row.appendChild(b);
    row.classList.add("clickable");
    row.onclick = () => openMemberEdit(m);
    box.appendChild(row);
  });
}

async function addMember(e) {
  e.preventDefault();
  const name = $("#m-name").value.trim();
  const phone = $("#m-phone").value.trim();
  if (!name || !phone) return toast("الاسم والموبايل مطلوبان", "bad");
  const id = newId();
  const num = peekNumber("member", "M");
  const bar = peekNumber("barcode", "GYM");
  const body = [{
    id, gym_id: S.gym, member_no: num.value, barcode_value: bar.value,
    full_name: name, name_en: ($("#m-name-en") && $("#m-name-en").value.trim()) || null,
    search_name: normalizeAr(name), phone, status: "active", joined_at: localToday()
  }];
  try {
    await api("members", { method: "POST", body });
    commitNumber("member", num.n);
    commitNumber("barcode", bar.n);
    $("#m-name").value = ""; $("#m-phone").value = "";
    if ($("#m-name-en")) $("#m-name-en").value = "";
    toast("تم إضافة العضو " + body[0].member_no, "ok");
    audit("members", "insert", id, "إضافة عضو", { member_no: body[0].member_no });
    loadMembers();
  } catch (err) { toast("لم يُحفظ: " + err.message, "bad"); }
}

// ---------- أنواع الاشتراك ----------

// ---------- إنشاء اشتراك ----------
const PLAN_DEFAULTS = { monthly: 50000, sessions: 5000 };

async function ensurePlans() {
  try {
    let plans = await api("membership_plans?select=id,name,kind,price&gym_id=eq." + S.gym + "&deleted_at=is.null&order=created_at");
    const has = (k) => plans.find((p) => p.kind === k);
    const make = [];
    if (!has("monthly")) make.push({ id: newId(), gym_id: S.gym, name: "اشتراك شهري", kind: "monthly", price: PLAN_DEFAULTS.monthly, session_count: null, duration_days: 30, is_active: true });
    if (!has("sessions")) make.push({ id: newId(), gym_id: S.gym, name: "اشتراك بالحصص", kind: "sessions", price: PLAN_DEFAULTS.sessions, session_count: null, duration_days: 90, is_active: true });
    if (make.length) {
      await api("membership_plans", { method: "POST", body: make });
      plans = await api("membership_plans?select=id,name,kind,price&gym_id=eq." + S.gym + "&deleted_at=is.null&order=created_at");
    }
    S.plans = plans;
  } catch (e) { S.plans = S.plans || []; }
  return S.plans || [];
}

async function prepareSub() {
  const plans = await ensurePlans();
  const m = plans.find((p) => p.kind === "monthly");
  const sp = plans.find((p) => p.kind === "sessions");
  if ($("#opt-monthly")) $("#opt-monthly").textContent = m ? egp(m.price) : "—";
  if ($("#opt-session")) $("#opt-session").textContent = sp ? egp(sp.price) + " / الحصة" : "—";
  document.querySelectorAll('input[name="sub-kind"]').forEach((r) => { r.checked = r.value === "monthly"; });
  updateSubCalc();
}

function subChoice() {
  const r = document.querySelector('input[name="sub-kind"]:checked');
  const kind = r ? r.value : "monthly";
  const plan = (S.plans || []).find((p) => p.kind === kind);
  return { kind, plan };
}

function subDiscountPct() {
  return Math.min(100, Math.max(0, parseFloat(($("#sub-disc") && $("#sub-disc").value) || "0")));
}

function updateSubCalc() {
  const box = $("#sub-calc");
  if (!box) return;
  const { kind, plan } = subChoice();
  const sessWrap = $("#sess-wrap");
  if (sessWrap) sessWrap.classList.toggle("hidden", kind !== "sessions");
  if (!plan) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  let base;
  if (kind === "sessions") {
    const n = Math.max(1, parseInt(($("#sub-sessions") && $("#sub-sessions").value) || "1", 10));
    base = (plan.price || 0) * n;
    $("#calc-price").textContent = egp(plan.price) + " × " + n + " حصة = " + egp(base);
  } else {
    base = plan.price || 0;
    $("#calc-price").textContent = egp(base);
  }
  const disc = Math.round(base * subDiscountPct() / 100);
  $("#calc-total").textContent = egp(base - disc) + (disc > 0 ? " (خصم " + egp(disc) + ")" : "");
}


// حالة فلوس العضو: المتبقي، والمتأخر، وهل اشتراكه خلص
async function memberFin(memberId) {
  const subs = await api("subscriptions?select=id,total_due,status,end_date&gym_id=eq." + S.gym + "&member_id=eq." + memberId + "&deleted_at=is.null").catch(() => []);
  const pays = await api("payments?select=amount,status&gym_id=eq." + S.gym + "&member_id=eq." + memberId + "&status=eq.posted").catch(() => []);
  const due = (subs || []).reduce((a, x) => a + (x.total_due || 0), 0);
  const paid = (pays || []).reduce((a, x) => a + (x.amount || 0), 0);
  const balance = Math.max(0, due - paid);
  const today = localToday();
  const ends = (subs || []).filter((x) => x.status === "active").map((x) => x.end_date).sort();
  const lastEnd = ends.length ? ends[ends.length - 1] : null;
  const ended = !lastEnd || lastEnd < today;
  return { due, paid, balance, lastEnd, ended, endedWithBalance: ended && balance > 0 };
}

async function loadAlerts() {
  const box = $("#alerts-list");
  if (!box) return;
  box.innerHTML = "";
  if ($("#alert-total")) $("#alert-total").textContent = "—";
  try {
    const mems = await api("members?select=id,full_name,name_en,member_no,phone&gym_id=eq." + S.gym + "&deleted_at=is.null&order=created_at.desc&limit=500");
    if (!mems.length) { box.appendChild(emptyState("مفيش متأخرات", "كل اللي اشتراكه خلص سدّد اللي عليه.")); return; }
    const subs = await api("subscriptions?select=id,member_id,total_due,status,end_date&gym_id=eq." + S.gym + "&deleted_at=is.null");
    const pays = await api("payments?select=amount,member_id,status&gym_id=eq." + S.gym + "&status=eq.posted");
    const today = localToday();
    const rows = [];
    mems.forEach((m) => {
      const ms = subs.filter((x) => x.member_id === m.id);
      if (!ms.length) return;
      const due = ms.reduce((a, x) => a + (x.total_due || 0), 0);
      const paid = pays.filter((p) => p.member_id === m.id).reduce((a, p) => a + (p.amount || 0), 0);
      const balance = due - paid;
      if (balance <= 0) return;
      const ends = ms.filter((x) => x.status === "active").map((x) => x.end_date).sort();
      const lastEnd = ends.length ? ends[ends.length - 1] : null;
      if (lastEnd && lastEnd >= today) return; // لسه مشترك — مش من أهل الشاشة دي
      rows.push({ m, balance, due, lastEnd });
    });
    rows.sort((a, b) => b.balance - a.balance);
    const total = rows.reduce((a, r) => a + r.balance, 0);
    if ($("#alert-total")) $("#alert-total").textContent = egp(total);
    if (!rows.length) { box.appendChild(emptyState("مفيش متأخرات", "كل اللي اشتراكه خلص سدّد اللي عليه.")); return; }
    rows.forEach((r) => {
      const row = el("div", "row");
      const av = el("span", "avatar", initialsOf(r.m.full_name));
      av.style.background = avatarColor(r.m.full_name);
      row.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", r.m.full_name));
      who.appendChild(el("span", "meta", r.m.phone + " · " + r.m.member_no));
      row.appendChild(who);
      row.appendChild(el("div", "member-barcode", r.lastEnd ? ("انتهى " + r.lastEnd) : "بدون اشتراك"));
      row.appendChild(el("span", "pill bad", egp(r.balance) + " من " + egp(r.due)));
      const b = el("button", "btn ghost sm", "تحصيل");
      b.onclick = (ev) => { ev.stopPropagation(); openPayMember(r.m); show("payments"); };
      row.appendChild(b);
      box.appendChild(row);
    });
  } catch (e) { box.appendChild(emptyState("تعذر تحميل التنبيهات", e.message)); }
}

async function createSub(e) {
  e.preventDefault();
  const memberId = $("#sub-member").value.trim();
  if (!memberId) return toast("اختار عضو من شاشة الأعضاء الأول", "bad");
  const { kind, plan } = subChoice();
  if (!plan) return toast("الأسعار مش متظبطة — افتح الإعدادات", "bad");
  let count = null;
  let base = plan.price || 0;
  if (kind === "sessions") {
    count = Math.max(1, parseInt(($("#sub-sessions") && $("#sub-sessions").value) || "1", 10));
    base = base * count;
  }
  const fin = await memberFin(memberId);
  if (fin.endedWithBalance) return toast("فترته خلصت وعليه " + egp(fin.balance) + " من " + egp(fin.due) + " — لازم يسدد قبل اشتراك جديد", "bad");
  if (kind === "monthly") {
    const running = await api("subscriptions?select=id,end_date&gym_id=eq." + S.gym + "&member_id=eq." + memberId + "&kind=eq.monthly&status=eq.active&deleted_at=is.null&end_date=gte." + localToday() + "&order=end_date.desc&limit=1").catch(() => []);
    if (running && running.length) {
      return toast("عنده اشتراك شهري ساري لحد " + running[0].end_date + " — مينفعش اشتراك شهري تاني قبل كده", "bad");
    }
  }
  const mode = ($("#sub-mode") && $("#sub-mode").value) || "paid";
  const disc = Math.round(base * subDiscountPct() / 100);
  const end = new Date();
  if (kind === "monthly") end.setMonth(end.getMonth() + 1); else end.setDate(end.getDate() + 90);
  const endStr = end.getFullYear() + "-" + pad(end.getMonth() + 1, 2) + "-" + pad(end.getDate(), 2);
  const body = [{
    id: newId(), gym_id: S.gym, member_id: memberId, plan_id: plan.id, kind,
    start_date: localToday(), end_date: endStr,
    sessions_total: kind === "sessions" ? count : null,
    price: base, discount: disc, total_due: base - disc, status: "active"
  }];
  try {
    await api("subscriptions", { method: "POST", body });
    if (mode === "credit") {
      toast("تم إنشاء اشتراك آجل — الباقي " + egp(body[0].total_due) + " يتسدد في أي وقت خلال الشهر", "ok");
    } else {
      toast("تم إنشاء الاشتراك — بدأ من الآن", "ok");
    }
    audit("subscriptions", "insert", body[0].id, "إنشاء اشتراك", { kind, total_due: body[0].total_due, mode });
    $("#sub-member").value = "";
    markPicked(null);
    loadStats();
  } catch (err) { toast("لم يُنشأ: " + err.message, "bad"); }
}// ---------- الحضور ----------
async function prepareAttendance() {
  const out = $("#att-result");
  out.className = "result";
  out.innerHTML = "";
}
function setResult(kind, text) {
  const out = $("#att-result");
  const icon = kind === "ok" ? "i-check" : kind === "warn" ? "i-clock" : kind === "bad" ? "i-alert" : "i-search";
  out.className = "result " + kind;
  out.innerHTML = '<svg class="res-ico"><use href="#' + icon + '"></use></svg>';
  const sp = document.createElement("span");
  sp.textContent = text;
  out.appendChild(sp);
}

async function countRows(path) {
  const r = await fetch(SUPABASE_URL + "/rest/v1/" + path, {
    headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, Prefer: "count=exact", Range: "0-0" }
  });
  const cr = r.headers.get("content-range");
  if (!r.ok || !cr) return null;
  const n = parseInt(cr.split("/")[1], 10);
  return isNaN(n) ? null : n;
}

async function loadStats() {
  try {
    const today = localToday();
    const res = await Promise.all([
      countRows("attendance?select=id&gym_id=eq." + S.gym + "&local_date=eq." + today + "&status=eq.allowed"),
      api("payments?select=amount&gym_id=eq." + S.gym + "&status=eq.posted&paid_at=gte." + today + "T00:00:00"),
      countRows("subscriptions?select=id&gym_id=eq." + S.gym + "&status=eq.active&end_date=gte." + today + "&end_date=lte." + addDays(7))
    ]);
    const money = (res[1] || []).reduce((a, r) => a + (r.amount || 0), 0);
    const put = (sel, v) => { const e = $(sel); if (e) e.textContent = v; };
    put("#stat-in", res[0] == null ? "—" : res[0].toLocaleString("en-US"));
    put("#stat-rev", egp(money));
    put("#stat-exp", res[2] == null ? "—" : res[2].toLocaleString("en-US"));
  } catch (e) { /* الإحصائيات تحسينية: لو فشلت الشاشة تكمل عادي */ }
}

async function logAttendance(member, subscription, status, reason) {
  const row = {
    id: newId(), gym_id: S.gym, member_id: member.id,
    subscription_id: subscription ? subscription.id : null,
    check_in_at: new Date().toISOString(), local_date: localToday(),
    method: "manual", status, staff_id: S.profile.id
  };
  if (reason) row.deny_reason = reason;
  return api("attendance", { method: "POST", body: [row] });
}

async function checkIn(code) {
  setResult("neutral", "جارٍ الفحص…");
  try {
    const m = await api("members?select=id,full_name,status&gym_id=eq." + S.gym + "&barcode_value=eq." + encodeURIComponent(code) + "&deleted_at=is.null");
    if (!m.length) { setResult("bad", "لا يوجد عضو بهذا الباركود"); return; }
    const member = m[0];
    const subs = await api("subscriptions?select=id,kind,end_date,sessions_total,status&member_id=eq." + member.id + "&status=eq.active&order=start_date.desc&limit=1");
    const today = localToday();
    if (!subs.length) {
      setResult("bad", member.full_name + ": لا يوجد اشتراك");
      await logAttendance(member, null, "denied", "no_subscription");
      return;
    }
    const sub = subs[0];
    const used = await api("attendance?select=id&subscription_id=eq." + sub.id + "&status=eq.allowed");
    const left = sub.kind === "sessions" ? (sub.sessions_total || 0) - used.length : null;
    if (member.status === "banned") {
      setResult("bad", member.full_name + ": العضو موقوف. راجع المدير");
      await logAttendance(member, sub, "denied", "banned");
      return;
    }
    const fin = await memberFin(member.id);
    if (sub.end_date < today) {
      setResult("bad", fin.balance > 0
        ? (member.full_name + ": الاشتراك انتهى وعليه " + egp(fin.balance) + " من " + egp(fin.due) + " — يتسدد الأول")
        : (member.full_name + ": الاشتراك انتهى في " + sub.end_date));
      await logAttendance(member, sub, "denied", "expired");
      return;
    }
    if (left !== null && left <= 0) {
      setResult("bad", member.full_name + ": انتهت حصصه");
      await logAttendance(member, sub, "denied", "no_sessions");
      return;
    }
    try {
      await logAttendance(member, sub, "allowed", null);
      audit("attendance", "insert", member.id, "تسجيل حضور", { member: member.full_name });
      setResult("ok", member.full_name + ": تم تسجيل الحضور" + (left !== null ? " — متبقي " + (left - 1) + " حصة" : ""));
      loadStats();
    } catch (e2) {
      if (e2.message.includes("attendance_one_per_day")) {
        setResult("warn", "حضوره مسجل اليوم بالفعل");
        try { await logAttendance(member, sub, "denied", "already_today"); } catch (e3) { /* مرفوض مرتين مش مشكلة */ }
      } else { throw e2; }
    }
  } catch (e) {
    setResult("bad", "خطأ: " + e.message);
  }
}


// تسجيل عامل الخدمة (تثبيت كتطبيق + عمل بلا إنترنت للملفات)
if (!NATIVE && "serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

// تهيئة أول جيم عند أول دخول
function showSetup() {
  $("#login").classList.remove("hidden");
  const f = $("#setup-form");
  if (!f) return;
  f.classList.remove("hidden");
  const em = (S.user && S.user.email) || $("#l-email").value.trim();
  if (em && $("#st-owner") && !$("#st-owner").value) $("#st-owner").value = em.split("@")[0];
  if ($("#st-gym")) $("#st-gym").focus();
}

async function bootstrap(gymName, ownerName) {
  const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/bootstrap_gym", {
    method: "POST",
    headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "application/json" },
    body: JSON.stringify({ p_gym_name: gymName, p_owner_name: ownerName })
  });
  if (!r.ok) throw new Error((await r.text()) || "bootstrap failed");
  return r.json();
}

// ---------- الأحداث ----------
document.addEventListener("DOMContentLoaded", () => {
  const sf = $("#signup-form");
  if (sf) sf.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await signUp($("#s-email").value.trim(), $("#s-pass").value);
      const gymField = $("#s-gym");
      const g = (gymField && gymField.value.trim()) || "جيم";
      await bootstrap(g, $("#s-email").value.trim());
      await loadProfile(); enterApp();
    } catch (err) { $("#login-err").textContent = "تعذر الإنشاء: " + err.message; }
  });
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const ident = $("#l-email").value.trim();
    try {
      const email = await resolveLogin(ident);
      if (!email) { $("#login-err").textContent = "مفيش حساب باسم الدخول أو الرقم ده. اسأل صاحب الجيم عن اسم الدخول بتاعك."; return; }
      await signIn(email, $("#l-pass").value);
      await loadProfile(); enterApp();
    }
    catch (err) {
      if (S.token && /ملف مستخدم/.test(err.message || "")) {
        const mm = await loadMemberSelf().catch(() => null);
        if (mm) { $("#login-err").textContent = ""; await enterMemberMode(mm); return; }
        $("#login-err").textContent = ""; showSetup(); return;
      }
      $("#login-err").textContent = "تعذر الدخول: " + err.message;
    }
  });
  const stf = $("#setup-form");
  if (stf) stf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const gym = $("#st-gym").value.trim();
    const owner = $("#st-owner").value.trim() || ((S.user && S.user.email) || "").split("@")[0] || "صاحب الجيم";
    if (!gym) return;
    $("#st-msg").textContent = "جارٍ التهيئة…";
    try {
      await bootstrap(gym, owner);
      await loadProfile();
      $("#st-msg").textContent = "";
      stf.classList.add("hidden");
      enterApp();
    } catch (err) { $("#st-msg").textContent = "تعذرت التهيئة: " + err.message; }
  });
  document.querySelectorAll("nav button").forEach((b) => b.onclick = () => show(b.dataset.view));
  $("#add-member").addEventListener("submit", addMember);
  $("#sub-form").addEventListener("submit", createSub);
  $("#att-form").addEventListener("submit", (e) => { e.preventDefault(); checkIn($("#att-code").value.trim()); $("#att-code").value = ""; });
  $("#m-search").addEventListener("input", (e) => loadMembers(e.target.value.trim()));
  $("#sub-disc").addEventListener("input", updateSubCalc);
  document.querySelectorAll(".js-logout").forEach((b) => { b.onclick = () => { localStorage.removeItem("gym_session"); location.reload(); }; });
  const rb = document.getElementById("offline-retry");
  if (rb) rb.onclick = retryConnection;
  startApp();
});

// ==================== المدفوعات ====================
const METHODS = { cash: "كاش", wallet: "محفظة إلكترونية", bank: "تحويل بنكي", cheque: "شيك" };
let PAY = { member: null, sub: null, paid: 0, plan: null, installments: [] };

function egp(n) { return ((n || 0) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " ج"; }
function methodLabel(m) { return METHODS[m] || m; }
function fmtDate(s) { return s || ""; }

function setPayPanel(on) {
  $("#pay-panel").classList.toggle("hidden", !on);
  if (!on) $("#pay-results").innerHTML = "";
}

async function searchPayMembers(q) {
  const box = $("#pay-results");
  if (!q || q.trim().length < 2) { box.innerHTML = ""; box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  box.innerHTML = "";
  try {
    const rows = await api("members?select=id,member_no,barcode_value,full_name,phone&gym_id=eq." + S.gym + "&deleted_at=is.null&or=(search_name.ilike.*" + encodeURIComponent(normalizeAr(q)) + "*,phone.ilike.*" + encodeURIComponent(q) + "*,barcode_value.ilike.*" + encodeURIComponent(q) + "*)&limit=8");
    if (!rows.length) { box.appendChild(emptyState("مفيش عضو بالاسم ده", "جرّب رقم الموبايل أو الباركود.")); return; }
    rows.forEach((m) => {
      const row = el("div", "row");
      const av = el("span", "avatar", initialsOf(m.full_name));
      av.style.background = avatarColor(m.full_name);
      row.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", m.full_name));
      who.appendChild(el("span", "meta", (m.name_en ? m.name_en + " · " : "") + m.phone + " · " + m.member_no));
      row.appendChild(who);
      row.appendChild(el("span", "pill off", "تحصيل"));
      row.onclick = () => openPayMember(m);
      row.style.cursor = "pointer";
      box.appendChild(row);
    });
  } catch (e) { box.appendChild(emptyState("تعذر البحث", e.message)); }
}

async function openPayMember(m) {
  PAY.member = m;
  $("#pay-results").innerHTML = "";
  $("#pay-results").classList.add("hidden");
  setPayPanel(true);
  $("#pay-name").textContent = m.full_name;
  $("#pay-sub").textContent = m.phone + " · " + m.member_no;
  $("#pay-amount").value = "";
  $("#pay-note").value = "";
  $("#pay-msg").textContent = "";
  try {
    const subs = await api("subscriptions?select=id,kind,total_due,start_date,end_date,sessions_total&member_id=eq." + m.id + "&status=eq.active&order=start_date.desc&limit=1");
    PAY.sub = subs.length ? subs[0] : null;
    PAY.paid = 0;
    PAY.plan = null;
    PAY.installments = [];
    if (!PAY.sub) {
      $("#pay-total").textContent = "—"; $("#pay-paid").textContent = "—"; $("#pay-left").textContent = "—";
      $("#pay-msg").textContent = "العضو مالوش اشتراك نشط — لازم تسجل اشتراك الأول من شاشة اشتراك.";
      $("#pay-amount").disabled = true;
      return;
    }
    $("#pay-amount").disabled = false;
    const pays = await api("payments?select=id,amount,receipt_no,paid_at,method,status&member_id=eq." + m.id + "&subscription_id=eq." + PAY.sub.id + "&status=eq.posted");
    PAY.paid = pays.reduce((a, p) => a + (p.amount || 0), 0);
    const left = Math.max(0, (PAY.sub.total_due || 0) - PAY.paid);
    $("#pay-total").textContent = egp(PAY.sub.total_due);
    $("#pay-paid").textContent = egp(PAY.paid);
    $("#pay-left").textContent = egp(left);
    $("#pay-amount").value = (left / 100) || "";
    $("#pay-sub-info").textContent = "اشتراك " + (PAY.sub.kind === "sessions" ? (PAY.sub.sessions_total + " حصة") : "شهري") + " · ينتهي " + PAY.sub.end_date;

    PAY.plan = null;
    PAY.installments = [];
  } catch (e) {
    $("#pay-msg").textContent = "خطأ: " + e.message;
  }
}

async function nextReceiptNo() {
  const d = new Date();
  const stamp = String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1, 2) + pad(d.getDate(), 2);
  const n = parseInt(localStorage.getItem("seq_receipt") || "0", 10) + 1;
  return { n, no: "R-" + stamp + "-" + pad(n, 4) };
}

async function collectPayment(e) {
  e.preventDefault();
  if (!PAY.member || !PAY.sub) return;
  const amount = Math.round(parseFloat($("#pay-amount").value || "0") * 100);
  const method = $("#pay-method").value;
  const note = $("#pay-note").value.trim();
  if (!amount || amount <= 0) { $("#pay-msg").textContent = "اكتب مبلغ صحيح"; return; }
  const rc = await nextReceiptNo();
  const row = {
    id: newId(), gym_id: S.gym, receipt_no: rc.no, member_id: PAY.member.id,
    subscription_id: PAY.sub.id, amount, method, paid_at: new Date().toISOString(),
    staff_id: S.profile.id, status: "posted"
  };
  if (note) row.notes = note;
  $("#pay-msg").textContent = "جارٍ التحصيل…";
  try {
    await api("payments", { method: "POST", body: [row] });
    commitNumber("receipt", rc.n);
    audit("payments", "insert", row.id, "تحصيل", { receipt_no: rc.no, amount });
    const left = Math.max(0, (PAY.sub.total_due || 0) - PAY.paid - amount);
    $("#pay-msg").textContent = "";
    showReceipt({ no: rc.no, amount, method, left, note });
    await openPayMember(PAY.member);
    loadPayments();
    loadStats();
  } catch (err) {
    $("#pay-msg").textContent = "لم يُسجّل: " + err.message;
  }
}

async function allocateToInstallments() { return; }

async function makePlan() { return; }

function showReceipt(p) {
  const box = $("#receipt-body");
  box.innerHTML = "";
  const head = el("div", "rc-head");
  head.appendChild(el("div", "rc-brand", (S.gymName || "إيصال تحصيل")));
  head.appendChild(el("div", "rc-sub", "إيصال تحصيل"));
  head.appendChild(el("div", "rc-no", p.no));
  box.appendChild(head);
  const nm = p.guest ? p.guest.name : (PAY.member ? PAY.member.full_name : "—");
  const ph = p.guest ? (p.guest.phone || "—") : (PAY.member ? PAY.member.phone : "—");
  const lines = [
    [p.guest ? "الزائر" : "العضو", nm],
    ["الموبايل", ph],
    ["التاريخ", new Date().toLocaleString("ar-EG", { dateStyle: "medium", timeStyle: "short" })],
    ["طريقة الدفع", methodLabel(p.method)],
    ["المبلغ المدفوع", egp(p.amount)]
  ];
  if (p.left != null) lines.push(["المتبقي على الاشتراك", egp(p.left)]);
  const tbl = el("div", "rc-lines");
  lines.forEach(([k, v]) => {
    const r = el("div", "rc-line");
    r.appendChild(el("span", "rc-k", k));
    r.appendChild(el("span", "rc-v", v));
    tbl.appendChild(r);
  });
  box.appendChild(tbl);
  if (p.note) box.appendChild(el("p", "rc-note", p.note));
  box.appendChild(el("p", "rc-foot", "شكرًا لاشتراكك" + (S.gymName ? " — " + S.gymName : "")));
  $("#receipt").classList.remove("hidden");
}

let PAY_RANGE = "all";

function bindPayFilters() {
  const box = $("#pay-filters");
  if (!box || box.dataset.bound === "1") return;
  box.dataset.bound = "1";
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    PAY_RANGE = b.dataset.r || "all";
    box.querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
    loadPayments();
  });
}

async function loadPayments() {
  bindPayFilters();
  const box = $("#pay-list");
  box.innerHTML = "";
  let range = "";
  if (PAY_RANGE === "today") range = "&paid_at=gte." + localToday() + "T00:00:00";
  else if (PAY_RANGE === "week") range = "&paid_at=gte." + addDays(-6) + "T00:00:00";
  else if (PAY_RANGE === "month") range = "&paid_at=gte." + localToday().slice(0, 7) + "-01T00:00:00";
  const limit = PAY_RANGE === "all" ? 20 : 100;
  try {
    const rows = await api("payments?select=id,receipt_no,amount,method,paid_at,member_id,subscription_id,status&gym_id=eq." + S.gym + range + "&order=paid_at.desc&limit=" + limit);
    if (!rows.length) { box.appendChild(emptyState("مفيش مدفوعات لسه", "ابحث عن عضو فوق وسجّل أول تحصيل.")); return; }
    const ids = [...new Set(rows.map((r) => r.member_id).filter(Boolean))];
    const mem = ids.length ? await api("members?select=id,full_name,phone&id=in.(" + ids.join(",") + ")") : [];
    const nameOf = {}; mem.forEach((m) => { nameOf[m.id] = m.full_name; });
    const subIds = [...new Set(rows.map((r) => r.subscription_id).filter(Boolean))];
    const gsubs = subIds.length ? await api("subscriptions?select=id,guest_name,guest_phone&id=in.(" + subIds.join(",") + ")").catch(() => []) : [];
    const guestOf = {}; (gsubs || []).forEach((x) => { if (x.guest_name) guestOf[x.id] = { name: x.guest_name, phone: x.guest_phone }; });
    rows.forEach((p) => {
      const g = p.member_id ? null : (guestOf[p.subscription_id] || { name: "زائر", phone: null });
      const label = p.member_id ? (nameOf[p.member_id] || "عضو") : g.name;
      const row = el("div", "row");
      const av = el("span", "avatar", initialsOf(label || "؟"));
      av.style.background = avatarColor(label || "x");
      row.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", label));
      const pd = p.paid_at ? new Date(p.paid_at) : null;
      const pds = pd ? pd.getFullYear() + "-" + pad(pd.getMonth() + 1, 2) + "-" + pad(pd.getDate(), 2) : "";
      who.appendChild(el("span", "meta", p.receipt_no + " · " + methodLabel(p.method) + " · " + pds + (p.member_id ? "" : " · جوكر")));
      row.appendChild(who);
      row.appendChild(el("span", "price", egp(p.amount)));
      const b = el("button", "btn ghost sm", "إيصال");
      b.onclick = async () => {
        if (g) { PAY.member = null; showReceipt({ no: p.receipt_no, amount: p.amount, method: p.method, left: null, guest: g }); return; }
        const m = await api("members?select=id,full_name,phone&id=eq." + p.member_id);
        if (m.length) { PAY.member = m[0]; showReceipt({ no: p.receipt_no, amount: p.amount, method: p.method, left: null }); }
      };
      row.appendChild(b);
      box.appendChild(row);
    });
  } catch (e) { box.appendChild(emptyState("تعذر تحميل المدفوعات", e.message)); }
}

// ==================== الجوكر (زائر) ====================
function guestPlan() {
  const kind = ($("#g-kind") && $("#g-kind").value) || "monthly";
  const plan = (S.plans || []).find((p) => p.kind === kind);
  const count = kind === "sessions" ? Math.max(1, parseInt(($("#g-sessions") && $("#g-sessions").value) || "1", 10)) : null;
  const price = plan ? (kind === "sessions" ? (plan.price || 0) * count : (plan.price || 0)) : 0;
  return { kind, plan, count, price };
}

function guestCalc() {
  const { kind, plan, count, price } = guestPlan();
  const w = $("#g-sess-wrap");
  if (w) w.classList.toggle("hidden", kind !== "sessions");
  if ($("#g-price")) $("#g-price").textContent = kind === "sessions" && plan ? egp(plan.price) + " × " + count + " حصة" : egp(price);
  if ($("#g-total")) $("#g-total").textContent = plan ? egp(price) : "ظبط الأسعار من الإعدادات";
}

async function openGuest() {
  await ensurePlans();
  if ($("#g-msg")) $("#g-msg").textContent = "";
  if ($("#g-name")) $("#g-name").value = "";
  if ($("#g-phone")) $("#g-phone").value = "";
  if ($("#g-kind")) $("#g-kind").value = "monthly";
  if ($("#g-sessions")) $("#g-sessions").value = "1";
  if ($("#g-method")) $("#g-method").value = "cash";
  guestCalc();
  $("#guest").classList.remove("hidden");
  if ($("#g-name")) $("#g-name").focus();
}

async function createGuest(e) {
  e.preventDefault();
  const name = $("#g-name").value.trim();
  if (!name) { $("#g-msg").textContent = "اكتب اسم الزائر"; return; }
  const { kind, plan, count, price } = guestPlan();
  if (!plan || !price) { $("#g-msg").textContent = "الأسعار مش متظبطة — افتح الإعدادات"; return; }
  const method = $("#g-method").value;
  const end = new Date();
  if (kind === "monthly") end.setMonth(end.getMonth() + 1); else end.setDate(end.getDate() + 90);
  const endStr = end.getFullYear() + "-" + pad(end.getMonth() + 1, 2) + "-" + pad(end.getDate(), 2);
  const subId = newId();
  const subRow = {
    id: subId, gym_id: S.gym, member_id: null, guest_name: name,
    guest_phone: ($("#g-phone").value.trim() || null),
    plan_id: plan.id, kind, start_date: localToday(), end_date: endStr,
    sessions_total: kind === "sessions" ? count : null,
    price, discount: 0, total_due: price, status: "active",
    created_by: S.profile ? S.profile.id : null
  };
  $("#g-msg").textContent = "جارٍ التحصيل…";
  try {
    await api("subscriptions", { method: "POST", body: [subRow] });
  } catch (err) {
    $("#g-msg").textContent = "لم يُسجّل الاشتراك: " + err.message;
    return;
  }
  const rc = await nextReceiptNo();
  const payRow = {
    id: newId(), gym_id: S.gym, receipt_no: rc.no, member_id: null,
    subscription_id: subId, amount: price, method, paid_at: new Date().toISOString(),
    staff_id: S.profile ? S.profile.id : null, status: "posted"
  };
  try {
    await api("payments", { method: "POST", body: [payRow] });
  } catch (err) {
    await api("subscriptions?id=eq." + subId, { method: "DELETE" }).catch(() => {});
    $("#g-msg").textContent = "الدفع لم يُسجّل فما اتعملش اشتراك: " + err.message;
    return;
  }
  commitNumber("receipt", rc.n);
  try {
    await api("attendance", {
      method: "POST",
      body: [{
        id: newId(), gym_id: S.gym, member_id: null, subscription_id: subId,
        check_in_at: new Date().toISOString(), local_date: localToday(),
        method: "manual", status: "allowed", staff_id: S.profile ? S.profile.id : null
      }]
    });
  } catch (e2) { /* الحضور تحسيني */ }
  audit("subscriptions", "insert", subId, "جوكر زائر", { guest: name, amount: price, kind });
  $("#g-msg").textContent = "";
  $("#guest").classList.add("hidden");
  PAY.member = null;
  showReceipt({ no: rc.no, amount: price, method, left: 0, guest: { name, phone: subRow.guest_phone } });
  toast("تم تحصيل " + egp(price) + " وبدء اشتراك الزائر", "ok");
  loadGuests(); loadStats(); loadPayments();
}

async function loadGuests() {
  const panel = $("#guests-panel");
  if (!panel) return;
  const box = $("#guests-list");
  try {
    const rows = await api("subscriptions?select=id,guest_name,guest_phone,kind,end_date,sessions_total,total_due,start_date&gym_id=eq." + S.gym + "&member_id=is.null&deleted_at=is.null&status=eq.active&order=created_at.desc&limit=20");
    if (!rows.length) { panel.classList.add("hidden"); box.innerHTML = ""; return; }
    const today = localToday();
    const ids = rows.map((r) => r.id);
    const att = await api("attendance?select=subscription_id&status=eq.allowed&subscription_id=in.(" + ids.join(",") + ")").catch(() => []);
    const used = {};
    (att || []).forEach((a) => { used[a.subscription_id] = (used[a.subscription_id] || 0) + 1; });
    box.innerHTML = "";
    rows.forEach((g) => {
      const row = el("div", "row");
      const av = el("span", "avatar", initialsOf(g.guest_name));
      av.style.background = avatarColor(g.guest_name || "x");
      row.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", g.guest_name));
      const left = g.kind === "sessions" ? ((g.sessions_total || 0) - (used[g.id] || 0)) + " حصة متبقية" : "شهري حتى " + g.end_date;
      who.appendChild(el("span", "meta", (g.guest_phone ? g.guest_phone + " · " : "") + left));
      row.appendChild(who);
      row.appendChild(el("div", "member-barcode", "زائر"));
      row.appendChild(el("span", "pill " + (g.end_date < today ? "bad" : "ok"), g.end_date < today ? "منتهي" : "زائر"));
      const b = el("button", "btn ghost sm", "حضور");
      b.onclick = (ev) => { ev.stopPropagation(); guestCheckIn(g, used[g.id] || 0); };
      row.appendChild(b);
      panel.classList.remove("hidden");
      box.appendChild(row);
    });
  } catch (e) { panel.classList.add("hidden"); }
}

async function guestCheckIn(sub, used) {
  if (sub.end_date < localToday()) return toast("اشتراك الزائر انتهى", "bad");
  if (sub.kind === "sessions" && used >= (sub.sessions_total || 0)) return toast("انتهت حصص الزائر", "bad");
  try {
    const dup = await api("attendance?select=id&subscription_id=eq." + sub.id + "&local_date=eq." + localToday() + "&status=eq.allowed");
    if (dup && dup.length) return toast("حضوره مسجل النهاردة", "warn");
    await api("attendance", {
      method: "POST",
      body: [{
        id: newId(), gym_id: S.gym, member_id: null, subscription_id: sub.id,
        check_in_at: new Date().toISOString(), local_date: localToday(),
        method: "manual", status: "allowed", staff_id: S.profile ? S.profile.id : null
      }]
    });
    toast("تم تسجيل حضور " + sub.guest_name, "ok");
    audit("attendance", "insert", sub.id, "حضور زائر", { guest: sub.guest_name });
    loadGuests(); loadStats();
  } catch (e) {
    if ((e.message || "").includes("attendance_one_per_day")) return toast("حضوره مسجل النهاردة", "warn");
    toast("تعذر: " + e.message, "bad");
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const s = $("#pay-search");
  if (s) {
    let t;
    s.addEventListener("input", (e) => { clearTimeout(t); const v = e.target.value; t = setTimeout(() => searchPayMembers(v), 250); });
  }
  if ($("#pay-form")) $("#pay-form").addEventListener("submit", collectPayment);
  if ($("#pay-plan-btn")) { const pb = $("#pay-plan-btn"); if (pb) { pb.classList.add("hidden"); pb.addEventListener("click", makePlan); } }
  if ($("#receipt-close")) $("#receipt-close").addEventListener("click", () => $("#receipt").classList.add("hidden"));
  if ($("#guest-open")) $("#guest-open").addEventListener("click", openGuest);
  if ($("#g-cancel")) $("#g-cancel").addEventListener("click", () => $("#guest").classList.add("hidden"));
  if ($("#sub-mode")) $("#sub-mode").addEventListener("change", () => {
    const w = $("#sub-inst-wrap");
    if (w) w.classList.toggle("hidden", $("#sub-mode").value !== "credit");
  });
  if ($("#guest-form")) $("#guest-form").addEventListener("submit", createGuest);
  ["#g-kind", "#g-sessions"].forEach((sel) => { const f = $(sel); if (f) { f.addEventListener("change", guestCalc); f.addEventListener("input", guestCalc); } });
  if ($("#receipt-print")) $("#receipt-print").addEventListener("click", () => window.print());
});

// ==================== صور الأعضاء ====================
const PHOTO_CACHE = {};

async function compressImage(file, max) {
  const img = await new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("الصورة مش مقروءة"));
    i.src = URL.createObjectURL(file);
  });
  const lim = max || 700;
  const scale = Math.min(1, lim / Math.max(img.width || lim, img.height || lim));
  const w = Math.max(1, Math.round((img.width || lim) * scale));
  const h = Math.max(1, Math.round((img.height || lim) * scale));
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
  URL.revokeObjectURL(img.src);
  return blob;
}

async function uploadMemberPhoto(member, file) {
  const blob = await compressImage(file, 700);
  if (!blob) throw new Error("تعذر تجهيز الصورة");
  const path = S.gym + "/" + member.id + ".jpg";
  const r = await fetch(SUPABASE_URL + "/storage/v1/object/member-photos/" + path, {
    method: "POST",
    headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "image/jpeg", "x-upsert": "true", "cache-control": "3600" },
    body: blob
  });
  if (!r.ok) throw new Error((await r.text()).slice(0, 140) || ("HTTP " + r.status));
  await api("members?id=eq." + member.id, { method: "PATCH", body: { photo_path: path } });
  delete PHOTO_CACHE[path];
  return path;
}

async function photoUrl(path) {
  if (!path) return null;
  const hit = PHOTO_CACHE[path];
  if (hit) return hit;
  try {
    const r = await fetch(SUPABASE_URL + "/storage/v1/object/authenticated/member-photos/" + path, {
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token }
    });
    if (!r.ok) return null;
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    PHOTO_CACHE[path] = url;
    return url;
  } catch (e) { return null; }
}

async function photoDataUrl(path) {
  if (!path) return null;
  try {
    const r = await fetch(SUPABASE_URL + "/storage/v1/object/authenticated/member-photos/" + path, {
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token }
    });
    if (!r.ok) return null;
    const blob = await r.blob();
    return await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => res(null);
      fr.readAsDataURL(blob);
    });
  } catch (e) { return null; }
}

async function paintAvatar(spanEl, name, photoPath) {
  if (!spanEl) return;
  spanEl.textContent = initialsOf(name);
  spanEl.style.background = avatarColor(name);
  if (!photoPath) return;
  const url = await photoUrl(photoPath);
  if (!url) return;
  const img = document.createElement("img");
  img.src = url;
  img.alt = name || "";
  spanEl.textContent = "";
  spanEl.appendChild(img);
}

async function setMemberPhoto(file) {
  if (!EDIT_MEMBER) return;
  const msg = $("#me-photo-msg");
  msg.textContent = "جارٍ رفع الصورة…";
  try {
    const path = await uploadMemberPhoto(EDIT_MEMBER, file);
    EDIT_MEMBER.photo_path = path;
    msg.textContent = "تم حفظ الصورة";
    renderEditPhoto();
    renderMemberCard();
    loadMembers();
    audit("members", "update", EDIT_MEMBER.id, "تحديث صورة العضو", {});
  } catch (e) { msg.textContent = "مش اترفعت: " + e.message; }
}

async function renderEditPhoto() {
  const wrap = $("#me-photo-wrap");
  if (!wrap) return;
  wrap.innerHTML = "";
  const path = EDIT_MEMBER && EDIT_MEMBER.photo_path;
  const url = path ? await photoUrl(path) : null;
  if (url) {
    const img = document.createElement("img");
    img.src = url;
    img.alt = EDIT_MEMBER.full_name || "";
    wrap.appendChild(img);
    if ($("#me-photo-del")) $("#me-photo-del").classList.remove("hidden");
  } else {
    const ph = el("span", "photo-ph", initialsOf(EDIT_MEMBER ? EDIT_MEMBER.full_name : ""));
    wrap.appendChild(ph);
    if ($("#me-photo-del")) $("#me-photo-del").classList.add("hidden");
  }
}

async function removeMemberPhoto() {
  if (!EDIT_MEMBER) return;
  try {
    await fetch(SUPABASE_URL + "/storage/v1/object/member-photos/" + EDIT_MEMBER.photo_path, {
      method: "DELETE", headers: { apikey: API_KEY, Authorization: "Bearer " + S.token }
    });
  } catch (e) { /* الملف ممكن يكون مش موجود */ }
  try {
    await api("members?id=eq." + EDIT_MEMBER.id, { method: "PATCH", body: { photo_path: null } });
    EDIT_MEMBER.photo_path = null;
    if ($("#me-photo-msg")) $("#me-photo-msg").textContent = "الصورة اتشالت";
    renderEditPhoto();
    loadMembers();
  } catch (e) { if ($("#me-photo-msg")) $("#me-photo-msg").textContent = "مش اتشالت: " + e.message; }
}

// ==================== حساب العضو وشاشته ====================
let MV = null;

function memberEmail(phone) {
  return String(phone || "").replace(/\D/g, "") + "@member.gym.local";
}

async function createMemberAccount() {
  if (!EDIT_MEMBER) return;
  const msg = $("#me-acct-msg");
  const pass = ($("#me-acct-pass") && $("#me-acct-pass").value) || "";
  if (pass.length < 8) { msg.textContent = "كلمة السر المؤقتة ٨ حروف على الأقل"; return; }
  const phone = String(EDIT_MEMBER.phone || "").replace(/\D/g, "");
  if (phone.length < 8) { msg.textContent = "رقم الموبايل مش مظبوط — عدّله الأول"; return; }
  const email = memberEmail(phone);
  msg.textContent = "جارٍ إنشاء الحساب…";
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/signup", {
      method: "POST",
      headers: { apikey: API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: pass })
    });
    const j = await r.json().catch(() => ({}));
    let uid = j && (j.id || (j.user && j.user.id));
    if (!uid) {
      msg.textContent = "الحساب مش اتعمل: " + ((j && (j.msg || j.message || j.error_description)) || ("HTTP " + r.status));
      return;
    }
    await api("members?id=eq." + EDIT_MEMBER.id, { method: "PATCH", body: { auth_user_id: uid, must_change_password: true } });
    EDIT_MEMBER.auth_user_id = uid;
    msg.textContent = "تم. العضو يدخل برقم موبايله " + phone + " وكلمة السر المؤقتة، وهيتطلب يغيّرها أول دخول.";
    audit("members", "update", EDIT_MEMBER.id, "إنشاء حساب عضو", { phone });
    if ($("#me-acct-pass")) $("#me-acct-pass").value = "";
    refreshAcctState();
  } catch (err) { msg.textContent = "الحساب مش اتعمل: " + err.message; }
}

function refreshAcctState() {
  const st = $("#me-acct-state");
  if (!st) return;
  if (EDIT_MEMBER && EDIT_MEMBER.auth_user_id) {
    st.textContent = "فيه حساب — بيدخل برقم موبايله " + (EDIT_MEMBER.phone || "") + " (لو نسي كلمة السر، عيّن واحدة جديدة من هنا).";
    if ($("#me-acct-create")) $("#me-acct-create").textContent = "تعيين كلمة سر مؤقتة جديدة";
  } else {
    st.textContent = "لسه مفيش حساب — العضو بيدخل برقم موبايله.";
    if ($("#me-acct-create")) $("#me-acct-create").textContent = "إنشاء حساب للعضو";
  }
}

async function loadMemberSelf() {
  if (!S.user || !S.user.id) return null;
  const rows = await api("members?select=id,gym_id,full_name,name_en,member_no,phone,barcode_value,status,must_change_password,auth_user_id,photo_path&auth_user_id=eq." + S.user.id + "&deleted_at=is.null").catch(() => []);
  return rows && rows.length ? rows[0] : null;
}

async function enterMemberMode(m) {
  MV = m;
  S.member = m;
  S.gym = m.gym_id;
  $("#login").classList.add("hidden");
  $("#app").classList.add("hidden");
  $("#member-app").classList.remove("hidden");
  nativePushBoot();
  loadMemberTgLink();
  $("#mv-name").textContent = m.full_name || "—";
  $("#mv-no").textContent = (m.member_no || "") + (m.phone ? " · " + m.phone : "");
  const av = $("#mv-avatar");
  av.textContent = initialsOf(m.full_name);
  av.style.background = avatarColor(m.full_name);
  paintAvatar(av, m.full_name, m.photo_path);
  const pill = $("#mv-pill");
  pill.textContent = m.status === "banned" ? "موقوف" : "عضو";
  pill.className = "pill " + (m.status === "banned" ? "bad" : "ok");
  drawBarcode("#mv-barcode", m.barcode_value, { height: 70, width: 2.2 });
  $("#mv-barcode-val").textContent = m.barcode_value || "";
  if (m.must_change_password) $("#mv-pass").classList.remove("hidden");
  try {
    const subs = await api("subscriptions?select=id,kind,end_date,sessions_total,status&member_id=eq." + m.id + "&order=start_date.desc&limit=10");
    const today = localToday();
    const active = (subs || []).find((x) => x.status === "active" && x.end_date >= today);
    if (!active) {
      $("#mv-plan").textContent = "منتهي";
      $("#mv-left").textContent = "—";
    } else if (active.kind === "sessions") {
      const used = await api("attendance?select=id&subscription_id=eq." + active.id + "&status=eq.allowed").catch(() => []);
      $("#mv-plan").textContent = "حصص";
      $("#mv-left").textContent = Math.max(0, (active.sessions_total || 0) - (used || []).length) + " حصة";
    } else {
      const d = new Date(active.end_date + "T00:00:00");
      const left = Math.max(0, Math.ceil((d - new Date()) / 86400000));
      $("#mv-plan").textContent = "شهري";
      $("#mv-left").textContent = left + " يوم";
    }
    const fin = await memberFin(m.id);
    $("#mv-balance").textContent = egp(fin.balance);
  } catch (e) { /* تفاصيل الاشتراك تحسينية */ }
  loadMemberNotifs();
  renderRenewal();
}

async function memberChangePass(e) {
  e.preventDefault();
  const p1 = $("#mvp-pass").value, p2 = $("#mvp-pass2").value;
  if (p1.length < 8) { $("#mvp-msg").textContent = "٨ حروف على الأقل"; return; }
  if (p1 !== p2) { $("#mvp-msg").textContent = "كلمتين السر مش متطابقين"; return; }
  $("#mvp-msg").textContent = "جارٍ الحفظ…";
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
      method: "PUT",
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "application/json" },
      body: JSON.stringify({ password: p1 })
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); $("#mvp-msg").textContent = "مش اتحفظت: " + (j.msg || j.message || r.status); return; }
    if (MV) { await api("members?id=eq." + MV.id, { method: "PATCH", body: { must_change_password: false } }).catch(() => {}); MV.must_change_password = false; }
    $("#mv-pass").classList.add("hidden");
    toast("تم تغيير كلمة السر", "ok");
  } catch (err) { $("#mvp-msg").textContent = "مش اتحفظت: " + err.message; }
}

async function openFullBarcode() {
  if (!MV) return;
  drawBarcode("#mv-barcode-big", MV.barcode_value, { height: 200, width: 3.2, margin: 0 });
  $("#mv-barcode-big-val").textContent = MV.barcode_value || "";
  $("#mv-fullscreen").classList.remove("hidden");
  try {
    if (navigator.wakeLock && navigator.wakeLock.request) {
      MV.wake = await navigator.wakeLock.request("screen");
    } else {
      toast("المتصفح ده مش بيدعم تثبيت الشاشة — ممكن الشاشة تطفي", "warn");
    }
  } catch (e) { toast("الشاشة ممكن تطفي — المتصفح رفض تثبيتها", "warn"); }
}

function closeFullBarcode() {
  if (MV && MV.wake) { try { MV.wake.release(); } catch (e) { } MV.wake = null; }
  $("#mv-fullscreen").classList.add("hidden");
}

// ==================== كشف الحساب ====================
let STMT_MEMBER = null;

const SUB_ST_AR = { active: "نشط", expired: "منتهي", cancelled: "ملغي", frozen: "مجمد", replaced: "مستبدل" };

function stmtTable(head, rows) {
  const t = el("table", "stmt-tbl");
  const hr = el("tr");
  head.forEach((h) => hr.appendChild(el("th", null, h)));
  t.appendChild(hr);
  rows.forEach((r) => {
    const tr = el("tr");
    r.forEach((c) => tr.appendChild(el("td", null, c)));
    t.appendChild(tr);
  });
  return t;
}

async function openStatement(m) {
  STMT_MEMBER = m;
  const box = $("#stmt-body");
  box.innerHTML = "";
  const head = el("div", "stmt-head");
  const left = el("div");
  left.appendChild(el("div", "stmt-title", "كشف حساب عضو"));
  left.appendChild(el("div", "stmt-brand", S.gymName || ""));
  head.appendChild(left);
  const right = el("div");
  const dline = el("div", null, "التاريخ: ");
  const dspan = el("span", null, localToday());
  dspan.setAttribute("dir", "ltr");
  dline.appendChild(dspan);
  right.appendChild(dline);
  head.appendChild(right);
  box.appendChild(head);
  box.appendChild(el("p", null, "جارٍ التحميل…"));
  $("#statement").classList.remove("hidden");
  try {
    const subs = await api("subscriptions?select=id,kind,start_date,end_date,sessions_total,price,discount,total_due,status&gym_id=eq." + S.gym + "&member_id=eq." + m.id + "&order=start_date.desc");
    const pays = await api("payments?select=receipt_no,amount,method,paid_at,status&gym_id=eq." + S.gym + "&member_id=eq." + m.id + "&order=paid_at.desc");
    const subIds = (subs || []).map((x) => x.id);
    const posted = (pays || []).filter((p) => p.status === "posted").reduce((a, p) => a + (p.amount || 0), 0);
    const due = (subs || []).reduce((a, x) => a + (x.total_due || 0), 0);
    box.innerHTML = "";
    box.appendChild(head);
    const meta = el("div", "stmt-meta");
    [["الاسم", m.full_name], ["الاسم بالإنجليزي", m.name_en || "—"], ["رقم العضو", m.member_no || "—"], ["الموبايل", m.phone || "—"]].forEach(([k, v]) => {
      const d = el("div");
      d.appendChild(el("span", null, k + ": "));
      d.appendChild(document.createTextNode(v));
      meta.appendChild(d);
    });
    box.appendChild(meta);

    const sec1 = el("div", "stmt-sec");
    sec1.appendChild(el("h4", null, "الاشتراكات"));
    sec1.appendChild(stmtTable(["النوع", "من", "إلى", "الحصص", "السعر", "الخصم", "الإجمالي", "الحالة"],
      (subs || []).length ? subs.map((x) => [x.kind === "monthly" ? "شهري" : "حصص", x.start_date, x.end_date, x.sessions_total || "—", egp(x.price), egp(x.discount), egp(x.total_due), SUB_ST_AR[x.status] || x.status]) : [["لا يوجد", "", "", "", "", "", "", ""]]));
    box.appendChild(sec1);

    const sec2 = el("div", "stmt-sec");
    sec2.appendChild(el("h4", null, "المدفوعات"));
    sec2.appendChild(stmtTable(["الإيصال", "التاريخ", "الطريقة", "المبلغ", "الحالة"],
      (pays || []).length ? pays.map((p) => { const d = new Date(p.paid_at); return [p.receipt_no, d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2), methodLabel(p.method), egp(p.amount), p.status === "posted" ? "مسدد" : "ملغي"]; }) : [["لا يوجد", "", "", "", ""]]));
    box.appendChild(sec2);

    const sum = el("div", "stmt-sum");
    [["إجمالي المستحق", egp(due)], ["إجمالي المدفوع", egp(posted)], ["المتبقي", egp(Math.max(0, due - posted))]].forEach(([k, v]) => {
      const d = el("div");
      d.appendChild(el("span", null, k));
      d.appendChild(el("strong", null, v));
      sum.appendChild(d);
    });
    box.appendChild(sum);
  } catch (e) {
    box.appendChild(el("p", "err", "تعذر تحميل كشف الحساب: " + e.message));
  }
}

function printStatement() {
  document.body.classList.add("printing-stmt");
  window.print();
  setTimeout(() => document.body.classList.remove("printing-stmt"), 1500);
}

// ==================== تعديل العضو ====================
let EDIT_MEMBER = null;

function openMemberEdit(m) {
  EDIT_MEMBER = m;
  if ($("#me-photo-msg")) $("#me-photo-msg").textContent = "";
  renderEditPhoto();
  m.sub_end = null;
  api("subscriptions?select=end_date&member_id=eq." + m.id + "&status=eq.active&order=end_date.desc&limit=1")
    .then((rows) => { if (rows && rows.length) { m.sub_end = rows[0].end_date; renderMemberCard(); } else { renderMemberCard(); } })
    .catch(() => renderMemberCard());
  renderMemberCard();
  if ($("#me-acct-msg")) $("#me-acct-msg").textContent = "";
  if ($("#me-acct-pass")) $("#me-acct-pass").value = "";
  setTimeout(refreshAcctState, 0);
  $("#me-sub").textContent = m.member_no + " · " + m.barcode_value;
  $("#me-name").value = m.full_name || "";
  $("#me-name-en").value = m.name_en || "";
  $("#me-phone").value = m.phone || "";
  renderBarcode(m.barcode_value);
  $("#member-edit").classList.remove("hidden");
  setTimeout(() => $("#me-name").focus(), 60);
}

async function saveMemberEdit(e) {
  e.preventDefault();
  if (!EDIT_MEMBER) return;
  const name = $("#me-name").value.trim();
  const nameEn = $("#me-name-en").value.trim();
  const phone = $("#me-phone").value.trim();
  if (!name || !phone) { toast("الاسم والموبايل مطلوبين", "bad"); return; }
  try {
    await api("members?id=eq." + EDIT_MEMBER.id, {
      method: "PATCH",
      body: { full_name: name, name_en: nameEn || null, search_name: normalizeAr(name), phone }
    });
    $("#member-edit").classList.add("hidden");
    toast("تم تحديث بيانات العضو", "ok");
    audit("members", "update", EDIT_MEMBER.id, "تعديل عضو", { full_name: name });
    loadMembers($("#m-search").value.trim());
  } catch (err) { toast("لم يتم الحفظ: " + err.message, "bad"); }
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("#member-edit-form")) $("#member-edit-form").addEventListener("submit", saveMemberEdit);
  if ($("#me-cancel")) $("#me-cancel").addEventListener("click", () => $("#member-edit").classList.add("hidden"));
  if ($("#me-acct-create")) $("#me-acct-create").addEventListener("click", createMemberAccount);
  if ($("#me-photo-file")) $("#me-photo-file").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) setMemberPhoto(f); e.target.value = ""; });
  if ($("#me-photo-del")) $("#me-photo-del").addEventListener("click", removeMemberPhoto);
  if ($("#mv-full")) $("#mv-full").addEventListener("click", openFullBarcode);
  if ($("#mv-fs-close")) $("#mv-fs-close").addEventListener("click", closeFullBarcode);
  if ($("#mv-pass-form")) $("#mv-pass-form").addEventListener("submit", memberChangePass);
  if ($("#me-stmt")) $("#me-stmt").addEventListener("click", () => { $("#member-edit").classList.add("hidden"); if (EDIT_MEMBER) openStatement(EDIT_MEMBER); });
  if ($("#stmt-close")) $("#stmt-close").addEventListener("click", () => $("#statement").classList.add("hidden"));
  if ($("#stmt-print")) $("#stmt-print").addEventListener("click", printStatement);
});

// ==================== الإعدادات ====================
// ---------- تليجرام (اختياري): القناة شغالة بس لو فيه توكن بوت ----------
async function fnCall(name, body, token) {
  const r = await fetch(SUPABASE_URL + "/functions/v1/" + name, {
    method: "POST",
    headers: { apikey: API_KEY, Authorization: "Bearer " + (token || API_KEY), "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = { raw: txt }; }
  if (!r.ok) throw new Error((j && (j.error || j.detail)) || ("HTTP " + r.status));
  return j;
}

async function loadTg() {
  const t = $("#tg-token"), u = $("#tg-username"), m = $("#tg-msg"), b = $("#tg-save");
  if (!t) return;
  if (b) b.onclick = saveTg;
  try {
    const rows = await api("gym_channels?select=tg_bot_token,tg_bot_username&gym_id=eq." + S.gym + "&limit=1");
    const row = rows[0] || {};
    t.value = row.tg_bot_token || "";
    u.value = row.tg_bot_username || "";
    if (m) m.textContent = row.tg_bot_token ? "تليجرام شغال — الرسائل بتتبعت للعضو اللي ربط البوت." : "تليجرام مقفول — مفيش أي رسائل بتتبعت.";
  } catch (e) {
    if (m) m.textContent = "مش قادر أقرأ إعدادات تليجرام: " + e.message;
  }
}

async function saveTg() {
  const t = $("#tg-token").value.trim();
  const u = $("#tg-username").value.trim().replace(/^@/, "");
  const m = $("#tg-msg");
  if (m) m.textContent = "جارٍ الحفظ…";
  try {
    await api("gym_channels?on_conflict=gym_id", {
      method: "POST",
      body: { gym_id: S.gym, tg_bot_token: t || null, tg_bot_username: u || null },
      prefer: "resolution=merge-duplicates,return=minimal"
    });
    if (t) {
      try {
        const r = await fnCall("channels", { action: "setup" }, S.token);
        if (m) m.textContent = "تم الحفظ — تليجرام شغال" + (r && r.username ? " (@ " + r.username + ")" : "");
      } catch (e2) {
        if (m) m.textContent = "الإعدادات اتحفظت، بس ضبط الويب هوك فشل: " + e2.message;
      }
    } else if (m) {
      m.textContent = "تم الحفظ — تليجرام مقفول";
    }
  } catch (e) {
    if (m) m.textContent = "لم يتم الحفظ: " + e.message;
  }
}

// رابط ربط تليجرام للعضو (بيظهر بس لو الجيم مفعّل بوت)
async function loadMemberTgLink() {
  const a = $("#mv-tg");
  if (!a) return;
  a.classList.add("hidden");
  try {
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/gym_tg_link", {
      method: "POST",
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "application/json" },
      body: "{}"
    });
    if (!r.ok) return;
    const u = await r.json();
    if (typeof u !== "string" || !u) return;
    a.href = "https://t.me/" + u + "?start=" + encodeURIComponent((MV && MV.member_no) || "");
    a.classList.remove("hidden");
  } catch (e) { /* تليجرام مش متظبط */ }
}

async function loadSettings() {
  loadWallets();
  loadTg();
  const plans = await ensurePlans();
  const m = plans.find((p) => p.kind === "monthly");
  const sp = plans.find((p) => p.kind === "sessions");
  if (m) $("#set-monthly").value = (m.price / 100);
  if (sp) $("#set-session").value = (sp.price / 100);
  if (S.profile) $("#set-name").value = S.profile.full_name || "";
  ["#prices-msg", "#profile-msg", "#pass-msg"].forEach((sel) => { const e = $(sel); if (e) e.textContent = ""; });
  const passCard = $("#pass-form");
  if (passCard) passCard.classList.toggle("hidden", !hasPerm("password.self"));
  loadStaff();
  loadAudit();
}

async function savePrices(e) {
  e.preventDefault();
  const monthly = Math.round(parseFloat($("#set-monthly").value || "0") * 100);
  const perSession = Math.round(parseFloat($("#set-session").value || "0") * 100);
  $("#prices-msg").textContent = "";
  try {
    const plans = await ensurePlans();
    const pm = plans.find((p) => p.kind === "monthly");
    const ps = plans.find((p) => p.kind === "sessions");
    if (pm) await api("membership_plans?id=eq." + pm.id, { method: "PATCH", body: { price: monthly } });
    if (ps) await api("membership_plans?id=eq." + ps.id, { method: "PATCH", body: { price: perSession } });
    S.plans = null;
    await ensurePlans();
    $("#prices-msg").textContent = "تم حفظ الأسعار";
  } catch (err) { $("#prices-msg").textContent = "لم يتم الحفظ: " + err.message; }
}

async function saveProfileName(e) {
  e.preventDefault();
  const name = $("#set-name").value.trim();
  if (!name) return;
  $("#profile-msg").textContent = "";
  try {
    await api("profiles?id=eq." + S.profile.id, { method: "PATCH", body: { full_name: name } });
    S.profile.full_name = name;
    $("#who").textContent = name;
    $("#profile-msg").textContent = "تم حفظ الاسم";
  } catch (err) { $("#profile-msg").textContent = "لم يتم الحفظ: " + err.message; }
}

async function changePassword(e) {
  e.preventDefault();
  const a = $("#set-pass").value;
  const b = $("#set-pass2").value;
  if (a.length < 8) { $("#pass-msg").textContent = "كلمة السر لازم ٨ حروف على الأقل"; return; }
  if (a !== b) { $("#pass-msg").textContent = "كلمتين السر مش متطابقين"; return; }
  $("#pass-msg").textContent = "جارٍ التغيير…";
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
      method: "PUT",
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "application/json" },
      body: JSON.stringify({ password: a })
    });
    if (r.ok) {
      $("#pass-msg").textContent = "تم تغيير كلمة السر";
      $("#set-pass").value = ""; $("#set-pass2").value = "";
    } else {
      const j = await r.json().catch(() => ({}));
      $("#pass-msg").textContent = "لم يتم التغيير: " + (j.msg || j.error_description || r.status);
    }
  } catch (err) { $("#pass-msg").textContent = "لم يتم التغيير: " + err.message; }
}

const ROLE_AR = { owner: "مالك", admin: "مدير", receptionist: "استقبال", trainer: "مدرب" };

async function loadStaff() {
  const box = $("#staff-list");
  if (!box) return;
  box.innerHTML = "";
  try {
    const rows = await api("profiles?select=id,full_name,role,phone,username,must_change_password&gym_id=eq." + S.gym + "&id=neq." + S.profile.id);
    if (!rows.length) { box.appendChild(emptyState("مفيش موظفين لسه", "أنشئ حساب موظف من الفورم فوق، وبعدها حدد صلاحياته.")); return; }
    for (const p of rows) {
      const card = el("div", "staff-card");
      const head = el("div", "staff-head");
      const av = el("span", "avatar", initialsOf(p.full_name));
      av.style.background = avatarColor(p.full_name);
      head.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", p.full_name));
      who.appendChild(el("span", "meta", (ROLE_AR[p.role] || p.role) + (p.username ? " · اسم الدخول: " + p.username : "") + (p.phone ? " · " + p.phone : "")));
      head.appendChild(who);
      card.appendChild(head);
      let map = {};
      try {
        const perms = await api("profile_permissions?select=permission,allowed&profile_id=eq." + p.id);
        (perms || []).forEach((x) => { map[x.permission] = x.allowed; });
      } catch (e) { map = {}; }
      const grid = el("div", "perm-grid");
      PERMS.forEach(([key, label]) => {
        const lab = el("label", "perm-chip");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = map[key] === true;
        cb.onchange = () => savePerm(p, key, cb.checked);
        lab.appendChild(cb);
        lab.appendChild(el("span", null, label));
        grid.appendChild(lab);
      });
      card.appendChild(grid);
      box.appendChild(card);
    }
  } catch (e) { box.appendChild(emptyState("تعذر تحميل الموظفين", e.message)); }
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("#prices-form")) $("#prices-form").addEventListener("submit", savePrices);
  if ($("#profile-form")) $("#profile-form").addEventListener("submit", saveProfileName);
  if ($("#pass-form")) $("#pass-form").addEventListener("submit", changePassword);
  document.querySelectorAll('input[name="sub-kind"]').forEach((r) => r.addEventListener("change", updateSubCalc));
  if ($("#sub-sessions")) $("#sub-sessions").addEventListener("input", updateSubCalc);
});

// ==================== الموظفين والصلاحيات والسجل ====================
const PERMS = [
  ["members.edit", "إضافة وتعديل الأعضاء"],
  ["subscriptions.create", "إنشاء اشتراكات"],
  ["payments.collect", "تحصيل المدفوعات"],
  ["payments.void", "إلغاء دفعة"],
  ["attendance.record", "تسجيل الحضور"],
  ["money.view", "رؤية المبالغ والتقارير"],
  ["password.self", "تغيير كلمة سره"]
];

function isOwner() { return S.profile && S.profile.role === "owner"; }
function hasPerm(p) { return isOwner() || (S.perms && S.perms[p] === true); }

async function audit(table, op, rowId, action, extra) {
  try {
    await api("audit_log", {
      method: "POST",
      body: [{
        gym_id: S.gym, table_name: table, row_id: rowId || null, op,
        changed_by: S.profile ? S.profile.id : null,
        diff: Object.assign({ action }, extra || {})
      }]
    });
  } catch (e) { /* السجل تحسيني */ }
}

async function createEmployee(e) {
  e.preventDefault();
  const name = $("#emp-name").value.trim();
  const phone = $("#emp-phone").value.trim();
  const user = ($("#emp-user") && $("#emp-user").value.trim()) || "";
  const password = $("#emp-pass").value;
  if (!name || !phone || password.length < 8) { $("#emp-msg").textContent = "الاسم والموبايل وكلمة سر ٨ حروف مطلوبين"; return; }
  if (!user) { $("#emp-msg").textContent = "اكتب اسم دخول للموظف"; return; }
  if (!/^[\w.\-]+$/.test(user)) { $("#emp-msg").textContent = "اسم الدخول بحروف إنجليزي وأرقام ونقطة وشرطة بس"; return; }
  $("#emp-msg").textContent = "جارٍ إنشاء الحساب…";
  try {
    const r = await fetch(SUPABASE_URL + "/functions/v1/create-employee", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: API_KEY, Authorization: "Bearer " + S.token },
      body: JSON.stringify({ name, phone, password })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { $("#emp-msg").textContent = "لم يتم الإنشاء: " + (j.error || r.status); return; }
    if (j.id) {
      try {
        await api("profiles?id=eq." + j.id, { method: "PATCH", body: { username: user, phone } });
      } catch (e2) {
        $("#emp-msg").textContent = "اتعمل الحساب لكن اسم الدخول ما اتسجلش (" + e2.message + ") — جرّب اسم دخول تاني.";
        loadStaff(); return;
      }
    }
    $("#emp-msg").textContent = "تم إنشاء الحساب. يدخل باسم الدخول: " + user + " (أو رقمه) وكلمة السر المؤقتة اللي كتبتها.";
    $("#emp-name").value = ""; $("#emp-phone").value = ""; $("#emp-pass").value = ""; if ($("#emp-user")) $("#emp-user").value = "";
    loadStaff(); loadAudit();
  } catch (err) { $("#emp-msg").textContent = "لم يتم الإنشاء: " + err.message; }
}


async function savePerm(profile, permission, allowed) {
  try {
    await api("profile_permissions?on_conflict=profile_id,permission", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: [{ profile_id: profile.id, permission, allowed }]
    });
    audit("profile_permissions", "update", profile.id, "تعديل صلاحية", { permission, allowed });
    toast("تم تحديث الصلاحية", "ok");
  } catch (e) { toast("لم تُحفظ: " + e.message, "bad"); }
}

async function loadAudit() {
  const box = $("#audit-list");
  if (!box) return;
  box.innerHTML = "";
  try {
    const rows = await api("audit_log?select=id,table_name,op,changed_by,changed_at,diff&gym_id=eq." + S.gym + "&order=changed_at.desc&limit=12");
    if (!rows.length) { box.appendChild(emptyState("مفيش عمليات مسجلة", "كل حركة بتتعمل هتتسجل هنا باسم صاحبها.")); return; }
    const ids = [...new Set(rows.map((r) => r.changed_by).filter(Boolean))];
    let names = {};
    if (ids.length) {
      const profs = await api("profiles?select=id,full_name&id=in.(" + ids.join(",") + ")");
      profs.forEach((p) => { names[p.id] = p.full_name; });
    }
    rows.forEach((r) => {
      const row = el("div", "row");
      const av = el("span", "avatar", initialsOf(names[r.changed_by] || "؟"));
      av.style.background = avatarColor(names[r.changed_by] || "x");
      row.appendChild(av);
      const who = el("div", "who");
      who.appendChild(el("span", "name", (r.diff && r.diff.action) || r.op));
      who.appendChild(el("span", "meta", (names[r.changed_by] || "—") + " · " + (r.changed_at || "").slice(0, 16).replace("T", " ")));
      row.appendChild(who);
      box.appendChild(row);
    });
  } catch (e) { box.appendChild(emptyState("تعذر تحميل السجل", e.message)); }
}

async function mustChangePassword(e) {
  e.preventDefault();
  const a = $("#mc-pass").value, b = $("#mc-pass2").value;
  if (a.length < 8) { $("#mc-msg").textContent = "كلمة السر لازم ٨ حروف على الأقل"; return; }
  if (a !== b) { $("#mc-msg").textContent = "كلمتين السر مش متطابقين"; return; }
  $("#mc-msg").textContent = "جارٍ الحفظ…";
  try {
    const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
      method: "PUT",
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "application/json" },
      body: JSON.stringify({ password: a })
    });
    if (!r.ok) { $("#mc-msg").textContent = "لم يتم الحفظ"; return; }
    await api("profiles?id=eq." + S.profile.id, { method: "PATCH", body: { must_change_password: false } });
    S.profile.must_change_password = false;
    $("#must-change").classList.add("hidden");
    toast("تم تعيين كلمة السر", "ok");
  } catch (err) { $("#mc-msg").textContent = "لم يتم الحفظ: " + err.message; }
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("#emp-form")) $("#emp-form").addEventListener("submit", createEmployee);
  if ($("#must-change-form")) $("#must-change-form").addEventListener("submit", mustChangePassword);
});

// ==================== الباركود والكاميرا ====================
function drawBarcode(elOrSel, value, opts) {
  const svg = typeof elOrSel === "string" ? $(elOrSel) : elOrSel;
  if (!svg || typeof JsBarcode === "undefined") return;
  try {
    JsBarcode(svg, value || "0", Object.assign({ format: "CODE128", displayValue: false, height: 58, width: 2, margin: 0, lineColor: "#0F172A", background: "#FFFFFF" }, opts || {}));
  } catch (e) { /* الباركود تحسيني */ }
}

function renderBarcode(value) {
  drawBarcode("#me-barcode", value);
  if ($("#me-barcode-val")) $("#me-barcode-val").textContent = value || "";
}

async function renderMemberCard() {
  const m = EDIT_MEMBER;
  if (!m) return;
  if ($("#mc-brand")) $("#mc-brand").textContent = S.gymName || "بطاقة العضو";
  if ($("#mc-name")) $("#mc-name").textContent = m.full_name || "";
  if ($("#mc-name-en")) $("#mc-name-en").textContent = m.name_en || "";
  if ($("#mc-no")) $("#mc-no").textContent = m.member_no || "";
  if ($("#mc-barval")) $("#mc-barval").textContent = m.barcode_value || "";
  if ($("#mc-exp")) $("#mc-exp").textContent = m.sub_end ? ("ينتهي " + m.sub_end) : "بدون اشتراك";
  drawBarcode("#mc-barcode", m.barcode_value, { height: 40, width: 1.6, margin: 0 });
  const box = $("#mc-photo");
  if (box) {
    box.innerHTML = "";
    const url = m.photo_path ? await photoUrl(m.photo_path) : null;
    if (url) {
      const img = document.createElement("img");
      img.src = url; img.alt = m.full_name || "";
      box.appendChild(img);
    } else {
      box.appendChild(el("span", null, initialsOf(m.full_name)));
    }
  }
}

function cardHtml(m, photoSrc) {
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const svg = ($("#mc-barcode") && $("#mc-barcode").outerHTML) || "";
  return '<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>بطاقة العضو</title>' +
    '<style>' +
    '@page { size: 85.6mm 54mm; margin: 0; }' +
    'html,body{margin:0;padding:0;background:#fff}' +
    'body{font-family:"IBM Plex Sans Arabic",Tahoma,sans-serif}' +
    '.card{width:85.6mm;height:54mm;box-sizing:border-box;padding:4mm 4.5mm;border-radius:3mm;' +
    'background:linear-gradient(140deg,#312E81 0%,#4338CA 55%,#4F46E5 100%);color:#fff;' +
    'display:flex;flex-direction:column;justify-content:space-between;overflow:hidden}' +
    '.top{display:flex;align-items:center;justify-content:space-between;font-size:8pt;font-weight:700}' +
    '.top svg{width:5mm;height:5mm}' +
    '.body{display:flex;gap:3mm;align-items:center}' +
    '.photo{width:15mm;height:15mm;border-radius:2mm;overflow:hidden;background:rgba(255,255,255,.18);' +
    'display:flex;align-items:center;justify-content:center;font-size:12pt;font-weight:700;flex:none}' +
    '.photo img{width:100%;height:100%;object-fit:cover;display:block}' +
    '.name{font-size:10.5pt;font-weight:700;line-height:1.2}' +
    '.en{font-size:7pt;opacity:.85}' +
    '.no{font-size:7.5pt;opacity:.9;letter-spacing:.3px}' +
    '.bar{background:#fff;border-radius:1.6mm;padding:1mm 2mm;display:flex;align-items:center;justify-content:center}' +
    '.bar svg{width:100%;height:9mm}' +
    '.foot{display:flex;justify-content:space-between;font-size:6.5pt;opacity:.92;letter-spacing:.3px}' +
    '@media screen { body{display:flex;align-items:center;justify-content:center;min-height:100vh;background:#eef} .card{box-shadow:0 6px 18px rgba(0,0,0,.25)} }' +
    '</style></head><body>' +
    '<div class="card">' +
      '<div class="top"><span>' + esc(S.gymName || "بطاقة العضو") + '</span>' +
        '<svg viewBox="0 0 24 24" fill="none"><path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/></svg></div>' +
      '<div class="body">' +
        '<div class="photo">' + (photoSrc ? '<img src="' + photoSrc + '" alt="">' : esc(initialsOf(m.full_name))) + '</div>' +
        '<div><div class="name">' + esc(m.full_name) + '</div>' +
          '<div class="en">' + esc(m.name_en || "") + '</div>' +
          '<div class="no">' + esc(m.member_no || "") + '</div></div>' +
      '</div>' +
      '<div class="bar">' + svg + '</div>' +
      '<div class="foot"><span>' + esc(m.barcode_value || "") + '</span>' +
        '<span>' + (m.sub_end ? ("ينتهي " + esc(m.sub_end)) : "بدون اشتراك") + '</span></div>' +
    '</div></body></html>';
}

async function printMemberCard() {
  const m = EDIT_MEMBER;
  if (!m) return;
  await renderMemberCard();
  const photoSrc = m.photo_path ? await photoDataUrl(m.photo_path) : null;
  const w = window.open("", "_blank");
  if (!w) { toast("المتصفح منع فتح نافذة الطباعة", "bad"); return; }
  w.document.write(cardHtml(m, photoSrc));
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 400);
}

async function openScanner() {
  $("#scan").classList.remove("hidden");
  $("#scan-msg").textContent = "وجّه الكاميرا ناحية باركود العضو…";
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("المتصفح مش بيدعم الكاميرا");
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    S.scanStream = stream;
    const v = $("#scan-video");
    v.srcObject = stream;
    await v.play();
    if (!("BarcodeDetector" in window)) {
      $("#scan-msg").textContent = "المتصفح ده مش بيدعم قراءة الباركود بالكاميرا — اكتب الرقم يدوي.";
      return;
    }
    const det = new window.BarcodeDetector({ formats: ["code_128", "code_39", "ean_13", "qr_code"] });
    const tick = async () => {
      if (!S.scanStream) return;
      try {
        const codes = await det.detect(v);
        if (codes && codes.length && codes[0].rawValue) {
          const val = codes[0].rawValue;
          closeScanner();
          $("#att-code").value = val;
          $("#att-form").requestSubmit();
          return;
        }
      } catch (e) { /* تجاهل إطار فاشل */ }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  } catch (e) {
    const msg = (e && (e.name === "NotFoundError" || /device not found/i.test(e.message || "")))
      ? "مفيش كاميرا على الجهاز ده — اكتب الباركود في الخانة يدوي."
      : "تعذر فتح الكاميرا: " + (e.message || e.name);
    $("#scan-msg").textContent = msg;
  }
}

function closeScanner() {
  if (S.scanStream) { S.scanStream.getTracks().forEach((t) => t.stop()); S.scanStream = null; }
  const v = $("#scan-video");
  if (v) v.srcObject = null;
  $("#scan").classList.add("hidden");
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("#me-print")) $("#me-print").addEventListener("click", printMemberCard);
  if ($("#scan-open")) $("#scan-open").addEventListener("click", openScanner);
  if ($("#scan-close")) $("#scan-close").addEventListener("click", closeScanner);
});


// ==================== الإشعارات ====================
async function rpc(fn, body) { return api("rpc/" + fn, { method: "POST", body: body || {} }); }

const NOTIF_GLYPH = { attendance: "ح", payment: "د", subscription: "ش", member: "ع", manual: "ر", system: "ن" };

function notifWhen(ts) {
  const d = new Date(ts);
  const dd = d.getFullYear() + "-" + pad(d.getMonth() + 1, 2) + "-" + pad(d.getDate(), 2);
  const hm = pad(d.getHours(), 2) + ":" + pad(d.getMinutes(), 2);
  return dd === localToday() ? ("النهاردة " + hm) : (dd + " · " + hm);
}

function notifRow(n, onRead) {
  const row = el("div", "row");
  row.appendChild(el("span", "avatar", NOTIF_GLYPH[n.kind] || "ن"));
  const who = el("div", "who");
  who.appendChild(el("span", "name", n.title));
  if (n.body) who.appendChild(el("span", "meta", n.body));
  row.appendChild(who);
  row.appendChild(el("span", "meta", notifWhen(n.created_at)));
  if (!n.read_at) row.appendChild(el("span", "pill warn", "جديد"));
  row.style.cursor = "pointer";
  row.onclick = async () => {
    if (!n.read_at) {
      await api("notifications?id=eq." + n.id, { method: "PATCH", body: { read_at: new Date().toISOString() } }).catch(() => {});
      if (onRead) onRead();
    }
  };
  return row;
}

async function refreshNotifBadge() {
  const badge = $("#nav-badge");
  if (!badge || !S.gym) return;
  try {
    const rows = await api("notifications?select=id&gym_id=eq." + S.gym + "&audience=eq.owner&read_at=is.null&deleted_at=is.null&limit=99");
    const n = (rows || []).length;
    badge.textContent = n > 99 ? "99+" : String(n);
    badge.classList.toggle("hidden", n === 0);
  } catch (e) { /* تحسيني */ }
}

async function fillNotifMembers() {
  const sel = $("#notif-to");
  if (!sel || sel.dataset.filled === "1" || !S.gym) return;
  const mems = await api("members?select=id,full_name&gym_id=eq." + S.gym + "&deleted_at=is.null&status=eq.active&order=full_name.asc&limit=500").catch(() => []);
  (mems || []).forEach((m) => { const o = el("option", null, m.full_name); o.value = m.id; sel.appendChild(o); });
  sel.dataset.filled = "1";
}

async function sendNotif(e) {
  e.preventDefault();
  const to = $("#notif-to").value || null;
  const title = $("#notif-title").value.trim();
  const body = $("#notif-body").value.trim();
  if (!title) return;
  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true; btn.textContent = "بيتبعت…";
  try {
    const n = await rpc("send_gym_message", { p_member: to, p_title: title, p_body: body });
    toast("اتبعت لـ " + (n || 0) + " عضو", "ok");
    $("#notif-title").value = ""; $("#notif-body").value = "";
    loadNotifs();
  } catch (err) { toast("مش اتبعت: " + err.message, "bad"); }
  btn.disabled = false; btn.textContent = "إرسال";
}

async function loadNotifs() {
  const box = $("#notif-list");
  if (!box || !S.gym) return;
  box.innerHTML = "";
  const form = $("#notif-send");
  if (form && form.dataset.bound !== "1") { form.addEventListener("submit", sendNotif); form.dataset.bound = "1"; }
  const ra = $("#notif-read-all");
  if (ra && ra.dataset.bound !== "1") {
    ra.dataset.bound = "1";
    ra.onclick = async () => {
      await api("notifications?gym_id=eq." + S.gym + "&audience=eq.owner&read_at=is.null", { method: "PATCH", body: { read_at: new Date().toISOString() } }).catch(() => {});
      loadNotifs();
    };
  }
  fillNotifMembers();
  bindPushBtn();
  try {
    const rows = await api("notifications?select=id,title,body,kind,read_at,created_at&gym_id=eq." + S.gym + "&audience=eq.owner&deleted_at=is.null&order=created_at.desc&limit=100");
    if (!rows.length) { box.appendChild(emptyState("مفيش إشعارات", "أول ما يحصل حضور أو دفعة أو عضو جديد هتلاقيه هنا.")); refreshNotifBadge(); return; }
    rows.forEach((n) => box.appendChild(notifRow(n, () => { loadNotifs(); refreshNotifBadge(); })));
    refreshNotifBadge();
  } catch (e) {
    box.appendChild(emptyState("مش قادر أجيب الإشعارات", "اتأكد من النت وجرب تاني."));
  }
}

async function loadMemberNotifs() {
  const box = $("#mv-notifs");
  if (!box || !MV) return;
  box.innerHTML = "";
  bindPushBtn();
  try {
    const rows = await api("notifications?select=id,title,body,kind,read_at,created_at&member_id=eq." + MV.id + "&audience=eq.member&deleted_at=is.null&order=created_at.desc&limit=50");
    if (!rows.length) { box.appendChild(el("p", "muted small", "مفيش إشعارات لسه — أول ما تسجل حضور أو تدفع هتلاقيها هنا.")); return; }
    rows.forEach((n) => box.appendChild(notifRow(n, () => loadMemberNotifs())));
  } catch (e) {
    box.appendChild(el("p", "muted small", "مش قادر أجيب الإشعارات دلوقتي."));
  }
}


// ==================== إشعارات الموبايل (Web Push) ====================
const VAPID_PUBLIC = "BLwlkO9kxXX6wvKztU0ledEhryd3SFPyGG5dInbabJVyHo3XR2lCNR1wm0bRKP6XRnGMu8xmWdlgwJyNxkNlCC4";

function b64ToU8(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const s = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// ---------- الإشعارات في التطبيق (FCM) ----------
const PUSH_ASKED = "gym_push_asked";

async function nativePerm() {
  if (!PushNative) return "unavailable";
  try { const p = await PushNative.checkPermissions(); return (p && p.receive) || "prompt"; }
  catch (e) { return "prompt"; }
}

async function saveDeviceToken(token) {
  await rpc("register_device", { p_token: token, p_platform: "android" });
  localStorage.setItem("gym_fcm_token", token);
}

// نسجّل مستمعين مرة واحدة بس عند بدء التشغيل
let nativePushInit = false;
function initNativePush() {
  if (!PushNative || nativePushInit) return;
  nativePushInit = true;
  PushNative.addListener("registration", (t) => {
    const v = t && t.value;
    if (!v) return;
    saveDeviceToken(v).catch(() => {});
    paintPushBtn();
  }).catch(() => {});
  PushNative.addListener("registrationError", () => {}).catch(() => {});
  PushNative.addListener("pushNotificationReceived", () => {
    refreshNotifBadge();
    const nv = document.getElementById("view-notifs");
    if (nv && !nv.classList.contains("hidden")) loadNotifs();
    const mv = document.getElementById("mv-notifs");
    if (mv && !document.getElementById("member-app").classList.contains("hidden")) loadMemberNotifs();
  }).catch(() => {});
  PushNative.addListener("pushNotificationActionPerformed", () => {
    if (document.getElementById("member-app").classList.contains("hidden")) show("notifs");
  }).catch(() => {});
}

// ask=true يعرض إذن النظام؛ ask=false يسجّل التوكن لو الإذن ممنوح بالفعل
async function nativeSyncToken(ask) {
  if (!PushNative) return false;
  let perm = await nativePerm();
  if (perm !== "granted") {
    if (!ask) return false;
    try { const r = await PushNative.requestPermissions(); perm = (r && r.receive) || "denied"; }
    catch (e) { perm = "denied"; }
    if (perm !== "granted") return false;
  }
  try { await PushNative.register(); } catch (e) { return false; }
  return true;
}

// أول استخدام لشاشة الإشعارات: نسأل مرة واحدة في عمر التثبيت، وبعد كده أبدًا
async function askNotificationsOnce() {
  if (!NATIVE || !PushNative) return;
  if (localStorage.getItem(PUSH_ASKED) === "1") return;
  const perm = await nativePerm();
  localStorage.setItem(PUSH_ASKED, "1");
  if (perm === "granted") { await nativeSyncToken(false); paintPushBtn(); return; }
  if (perm === "denied") return;
  await nativeSyncToken(true);
  paintPushBtn();
}

// عند فتح التطبيق: مفيش أي طلب إذن، بس تحديث التوكن لو الإذن ممنوح
function nativePushBoot() {
  if (!NATIVE || !PushNative) return;
  initNativePush();
  const saved = localStorage.getItem("gym_fcm_token");
  if (saved) saveDeviceToken(saved).catch(() => {});
  nativePerm().then((p) => { if (p === "granted") nativeSyncToken(false).then(() => paintPushBtn()); });
}

async function pushStatus() {
  if (NATIVE) {
    const perm = await nativePerm();
    if (perm === "unavailable") return "unsupported";
    if (perm === "denied") return "denied";
    if (perm === "granted") return localStorage.getItem("gym_fcm_token") ? "native-on" : "native-off";
    return "native-off";
  }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return sub ? "on" : "off";
  } catch (e) { return "off"; }
}

function pushUnsupportedText() {
  const ua = navigator.userAgent || "";
  const iOS = /iPad|iPhone|iPod/.test(ua);
  const standalone = window.matchMedia && window.matchMedia("(display-mode: standalone)").matches;
  if (iOS && !standalone) return "على الآيفون: ضيف التطبيق للشاشة الرئيسية الأول، وبعدها الإشعارات تشتغل";
  if (location.protocol !== "https:" && location.hostname !== "localhost") return "الإشعارات محتاجة اتصال آمن (https)";
  return "المتصفح ده مش بيدعم الإشعارات — افتح بكرووم أو نزّل تطبيق الأندرويد";
}

async function paintPushBtn() {
  const st = await pushStatus();
  const label = st === "on" || st === "native-on" ? "الإشعارات شغالة على الجهاز ده"
    : st === "denied" ? (NATIVE ? "الإشعارات مقفولة من إعدادات الجهاز" : "الإشعارات مرفوضة من المتصفح")
    : st === "unsupported" ? (NATIVE ? "الإشعارات مش متاحة في النسخة دي" : pushUnsupportedText())
    : "تشغيل الإشعارات";
  ["#push-on", "#push-on-mv"].forEach((sel) => {
    const b = $(sel);
    if (!b) return;
    b.textContent = label;
    b.disabled = (st === "on" || st === "native-on" || st === "denied" || st === "unsupported");
  });
}

async function enablePush() {
  try {
    if (NATIVE) {
      if (!PushNative) { toast("الإشعارات مش متاحة في النسخة دي", "warn"); return; }
      localStorage.setItem(PUSH_ASKED, "1");
      const started = await nativeSyncToken(true);
      if (!started) {
        const perm = await nativePerm();
        toast(perm === "denied" ? "الإشعارات مقفولة — افتح إعدادات التطبيق واسمح بها" : "مش قدرت أشغل الإشعارات، جرّب تاني", "warn");
        paintPushBtn();
        return;
      }
      toast("تم تشغيل الإشعارات على الجهاز ده", "ok");
      setTimeout(paintPushBtn, 1500);
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
      toast(pushUnsupportedText(), "warn");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("الإشعارات مرفوضة — افتح إعدادات المتصفح واسمح بها", "warn"); paintPushBtn(); return; }
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) { await navigator.serviceWorker.register("./sw.js").catch(() => {}); }
    reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(VAPID_PUBLIC) });
    }
    const j = sub.toJSON();
    const row = {
      endpoint: j.endpoint,
      p256dh: j.keys.p256dh,
      auth_key: j.keys.auth,
      user_agent: (navigator.userAgent || "").slice(0, 180)
    };
    if (typeof MV !== "undefined" && MV) { row.gym_id = MV.gym_id; row.member_id = MV.id; }
    else { row.gym_id = S.gym; row.profile_id = S.user && S.user.id; }
    await api("push_subscriptions?on_conflict=endpoint", { method: "POST", body: row, prefer: "resolution=merge-duplicates,return=minimal" });
    toast("تم تشغيل الإشعارات على الجهاز ده", "ok");
    paintPushBtn();
  } catch (e) {
    toast("مش قدرت أشغل الإشعارات: " + (e.message || e), "bad");
    paintPushBtn();
  }
}

function bindPushBtn() {
  ["#push-on", "#push-on-mv"].forEach((sel) => {
    const b = $(sel);
    if (!b || b.dataset.bound === "1") return;
    b.dataset.bound = "1";
    b.onclick = enablePush;
  });
  paintPushBtn();
}


// ==================== التحميل وعدم الاتصال ====================
function showBoot(on) {
  const b = document.getElementById("boot");
  if (b) b.classList.toggle("hidden", !on);
}

function showOffline(on, hint) {
  const o = document.getElementById("offline");
  if (!o) return;
  o.classList.toggle("hidden", !on);
  if (hint != null) {
    const h = document.getElementById("offline-hint");
    if (h) h.textContent = hint;
  }
}

function looksOffline() {
  return (typeof navigator !== "undefined" && navigator.onLine === false);
}

async function startApp() {
  showOffline(false, "");
  if (looksOffline()) {
    showBoot(false);
    showOffline(true, "الجهاز مش متصل بالنت دلوقتي.");
    return;
  }
  showBoot(true);
  const started = Date.now();
  try {
    await boot();
  } catch (e) {
    showBoot(false);
    showOffline(true, looksOffline() ? "مفيش اتصال بالنت." : "مش قادر أوصل للسيرفر — جرّب تاني.");
    return;
  }
  const left = 450 - (Date.now() - started);
  if (left > 0) await new Promise((r) => setTimeout(r, left));
  showBoot(false);
}

async function retryConnection() {
  const btn = document.getElementById("offline-retry");
  if (btn) { btn.disabled = true; btn.textContent = "بنجرب…"; }
  try {
    if (looksOffline()) {
      showOffline(true, "لسه مفيش نت — جرّب تاني بعد شوية.");
      return;
    }
    await startApp();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "جرّب تاني"; }
  }
}

window.addEventListener("offline", () => {
  if (!document.getElementById("offline")) return;
  showOffline(true, "النت فصل. أول ما يرجع هيكمّل لوحده.");
});

window.addEventListener("online", () => {
  const o = document.getElementById("offline");
  if (o && !o.classList.contains("hidden")) retryConnection();
});


// ==================== محافظ التحويل وطلبات التجديد ====================
const WALLET_LABELS = { vodafone: "فودافون كاش", orange: "أورنج كاش", we: "WE Pay", instapay: "إنستا باي" };
const WALLET_KEYS = ["vodafone", "orange", "we", "instapay"];

async function loadWallets() {
  const btn = $("#wallets-save");
  if (btn && btn.dataset.bound !== "1") {
    btn.dataset.bound = "1";
    btn.onclick = saveWallets;
  }
  try {
    const rows = await api("gym_settings?select=wallets&gym_id=eq." + S.gym + "&limit=1");
    const w = (rows[0] && rows[0].wallets) || {};
    WALLET_KEYS.forEach((k) => { const e = $("#w-" + k); if (e) e.value = w[k] || ""; });
  } catch (e) { /* تحسيني */ }
}

async function saveWallets() {
  const wallets = {};
  WALLET_KEYS.forEach((k) => {
    const e = $("#w-" + k);
    const v = e ? e.value.trim() : "";
    if (v) wallets[k] = v;
  });
  try {
    await api("gym_settings?gym_id=eq." + S.gym, { method: "PATCH", body: { wallets: wallets } });
    toast("تم حفظ أرقام المحافظ", "ok");
  } catch (e) { toast("مش اتحفظ: " + e.message, "bad"); }
}

async function proofUrl(path) {
  if (!path) return null;
  try {
    const r = await fetch(SUPABASE_URL + "/storage/v1/object/authenticated/renewal-proofs/" + path, {
      headers: { apikey: API_KEY, Authorization: "Bearer " + S.token }
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return URL.createObjectURL(await r.blob());
  } catch (e) { toast("مش قادر أفتح صورة التحويل", "bad"); return null; }
}

async function loadRenewals() {
  const box = $("#rr-list");
  if (!box || !S.gym) return;
  box.innerHTML = "";
  try {
    const rows = await api("renewal_requests?select=id,member_id,wallet_kind,wallet_number,amount,proof_path,note,status,created_at,reject_reason&gym_id=eq." + S.gym + "&deleted_at=is.null&order=created_at.desc&limit=50");
    if (!rows.length) { box.appendChild(el("p", "muted small", "مفيش طلبات تجديد لسه.")); return; }
    const ids = [...new Set(rows.map((r) => r.member_id))];
    const mem = ids.length ? await api("members?select=id,full_name,phone&id=in.(" + ids.join(",") + ")").catch(() => []) : [];
    const nameOf = {}; (mem || []).forEach((m) => { nameOf[m.id] = m.full_name + " · " + m.phone; });
    rows.forEach((r) => {
      const row = el("div", "row");
      const who = el("div", "who");
      who.appendChild(el("span", "name", nameOf[r.member_id] || "عضو"));
      who.appendChild(el("span", "meta", (WALLET_LABELS[r.wallet_kind] || r.wallet_kind) + " · " + r.wallet_number + " · " + egp(r.amount) + " · " + notifWhen(r.created_at)));
      if (r.note) who.appendChild(el("span", "meta", "ملاحظة العضو: " + r.note));
      if (r.status === "rejected" && r.reject_reason) who.appendChild(el("span", "meta", "سبب الرفض: " + r.reject_reason));
      row.appendChild(who);
      if (r.proof_path) {
        const b = el("button", "btn ghost sm", "صورة التحويل");
        b.onclick = async (ev) => { ev.stopPropagation(); const u = await proofUrl(r.proof_path); if (u) window.open(u, "_blank"); };
        row.appendChild(b);
      }
      if (r.status === "pending") {
        const ok = el("button", "btn primary sm", "موافقة");
        ok.onclick = async (ev) => {
          ev.stopPropagation();
          ok.disabled = true; ok.textContent = "…";
          try {
            await rpc("review_renewal", { p_id: r.id, p_approve: true, p_reason: null });
            toast("تم التجديد وتسجيل الدفعة", "ok");
            loadRenewals(); refreshNotifBadge();
          } catch (e) { toast("مش قدرت: " + e.message, "bad"); ok.disabled = false; ok.textContent = "موافقة"; }
        };
        const no = el("button", "btn ghost sm", "رفض");
        no.onclick = async (ev) => {
          ev.stopPropagation();
          const why = window.prompt("سبب الرفض (اختياري)") || "";
          try {
            await rpc("review_renewal", { p_id: r.id, p_approve: false, p_reason: why });
            toast("اترفض", "warn");
            loadRenewals();
          } catch (e) { toast("مش قدرت: " + e.message, "bad"); }
        };
        row.appendChild(ok);
        row.appendChild(no);
      } else {
        row.appendChild(el("span", "pill " + (r.status === "approved" ? "ok" : "bad"), r.status === "approved" ? "تم" : "مرفوض"));
      }
      box.appendChild(row);
    });
  } catch (e) {
    box.appendChild(el("p", "muted small", "مش قادر أجيب الطلبات: " + e.message));
  }
}

async function uploadRenewalProof(file) {
  const blob = await compressImage(file, 1000);
  if (!blob) throw new Error("تعذر تجهيز الصورة");
  const path = MV.gym_id + "/" + MV.id + "/" + newId() + ".jpg";
  const r = await fetch(SUPABASE_URL + "/storage/v1/object/renewal-proofs/" + path, {
    method: "POST",
    headers: { apikey: API_KEY, Authorization: "Bearer " + S.token, "Content-Type": "image/jpeg", "cache-control": "3600" },
    body: blob
  });
  if (!r.ok) throw new Error((await r.text()).slice(0, 140) || ("HTTP " + r.status));
  return path;
}

async function renderRenewal() {
  const card = $("#mv-renew-card");
  const body = $("#mv-renew-body");
  const sub = $("#mv-renew-sub");
  if (!card || !body || !MV) return;
  card.classList.add("hidden");
  body.innerHTML = "";
  try {
    const pend = await api("renewal_requests?select=id&member_id=eq." + MV.id + "&status=eq.pending&deleted_at=is.null&limit=1").catch(() => []);
    if (pend && pend.length) {
      card.classList.remove("hidden");
      sub.textContent = "طلبك وصل ومستني موافقة الچيم.";
      return;
    }
    const subs = await api("subscriptions?select=id,end_date,status,kind&member_id=eq." + MV.id + "&status=eq.active&order=end_date.desc&limit=1").catch(() => []);
    const today = localToday();
    const active = (subs || []).find((x) => x.end_date >= today);
    if (active) { return; }  // لسه مشترك — مفيش داعي لكارت التجديد
    const opts = await rpc("member_renew_options", {}).catch(() => null);
    if (!opts) { return; }
    const plans = opts.plans || [];
    const wallets = opts.wallets || {};
    const avail = WALLET_KEYS.filter((k) => wallets[k]);
    if (!avail.length) { return; }  // الچيم لسه مضبطش أرقام
    card.classList.remove("hidden");
    sub.textContent = "اشتراكك انتهى. اختار الخطة والمحفظة، حوّل المبلغ، وارفع صورة التحويل.";

    const planSel = el("select");
    (plans || []).forEach((p) => {
      const o = el("option", null, p.name + " — " + egp(p.price));
      o.value = p.id;
      planSel.appendChild(o);
    });
    const walSel = el("select");
    avail.forEach((k) => { const o = el("option", null, WALLET_LABELS[k]); o.value = k; walSel.appendChild(o); });
    const numLine = el("p", "muted small");
    const paintNum = () => { numLine.textContent = "حوّل على: " + WALLET_LABELS[walSel.value] + " — " + (wallets[walSel.value] || ""); };
    walSel.onchange = paintNum;
    paintNum();

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/*";
    const noteInput = document.createElement("input");
    noteInput.placeholder = "ملاحظة (اختياري)";
    const send = el("button", "btn primary", "إرسال طلب التجديد");
    send.type = "button";
    send.onclick = async () => {
      if (!fileInput.files || !fileInput.files[0]) { toast("ارفع صورة التحويل الأول", "warn"); return; }
      send.disabled = true; send.textContent = "بيتبعت…";
      try {
        const path = await uploadRenewalProof(fileInput.files[0]);
        await rpc("member_request_renewal", { p_plan: planSel.value, p_wallet: walSel.value, p_proof: path, p_note: noteInput.value.trim() || null });
        toast("تم إرسال الطلب — مستني موافقة الچيم", "ok");
        renderRenewal();
        loadMemberNotifs();
      } catch (e) {
        toast("مش اتبعت: " + e.message, "bad");
        send.disabled = false; send.textContent = "إرسال طلب التجديد";
      }
    };

    const l1 = el("label", null, "الخطة"); l1.appendChild(planSel);
    const l2 = el("label", null, "المحفظة"); l2.appendChild(walSel);
    const l3 = el("label", null, "صورة التحويل"); l3.appendChild(fileInput);
    const l4 = el("label", null, "ملاحظة"); l4.appendChild(noteInput);
    body.appendChild(l1); body.appendChild(l2); body.appendChild(numLine);
    body.appendChild(l3); body.appendChild(l4); body.appendChild(send);
  } catch (e) { /* الكارت اختياري */ }
                                              }
