/**
 * ラブカ流行語大賞の投稿フォーム。
 * 閲覧は誰でも可。投稿と取り消しは Google ログイン必須（Firestore `buzzwordNominations`）。
 */
import { showBuzzwordView, showDeckBuilderView, getActiveAppView } from "./viewNav.js";
import {
  getCloudFirestore,
  getCurrentCloudUser,
  isGoogleCloudUser,
  isGuestCloudUser,
  isCloudSyncAvailable,
  initCloudAuthIfConfigured,
  signInWithGoogle,
  onCloudUserChange,
} from "./cloudAuth.js";
import { getPlayerDisplayName } from "./playerProfile.js";
import { showToast } from "./ui.js";

const COLLECTION = "buzzwordNominations";
const DOC_VERSION = 1;
const AWARD_YEAR = 2026;
const LIST_LIMIT = 80;
const PER_USER_MAX = 8;
const PHRASE_MAX = 30;
const READING_MAX = 40;
const MEANING_MAX = 200;
const SOURCE_MAX = 80;
const AUTHOR_MAX = 20;
const OWNER_NAME_MAX = 40;
const DRAFT_KEY = "llocg_buzzword_draft_v1";

const CATEGORIES = [
  { id: "card", label: "カード・デッキ" },
  { id: "play", label: "プレイ用語" },
  { id: "event", label: "大会・環境" },
  { id: "cast", label: "実況・配信" },
  { id: "community", label: "コミュニティ" },
];

/** @type {Array<Record<string, any>>} */
let entries = [];
let listFilter = "all";
let listQuery = "";
let posting = false;
let allowDuplicate = false;
let draftTimer = 0;

function $(id) {
  return document.getElementById(id);
}

function categoryLabel(id) {
  const hit = CATEGORIES.find(function (c) {
    return c.id === id;
  });
  return hit ? hit.label : "その他";
}

function clip(raw, max) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, max);
}

function normPhrase(raw) {
  return clip(raw, PHRASE_MAX).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function fs() {
  const h = getCloudFirestore();
  if (!h) throw new Error("Firebase を初期化できませんでした。通信環境を確認して、もう一度開いてください。");
  return h;
}

async function ensureCloud() {
  if (isCloudSyncAvailable()) return true;
  try {
    await initCloudAuthIfConfigured();
  } catch (err) {
    console.warn("[buzzword] initCloudAuthIfConfigured failed:", err);
  }
  return isCloudSyncAvailable();
}

async function ensureGoogleUser() {
  if (!(await ensureCloud())) {
    throw new Error("通信の準備ができませんでした。ネットワークを確認して、もう一度お試しください。");
  }
  if (isGoogleCloudUser()) return getCurrentCloudUser();
  if (isGuestCloudUser()) {
    throw new Error("投稿には Google ログインが必要です。ゲストのままでは投稿できません。");
  }
  const user = await signInWithGoogle();
  if (!user || isGuestCloudUser()) throw new Error("Google ログインが完了しませんでした。");
  return user;
}

function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function formatError(err) {
  const code = err && err.code ? String(err.code) : "";
  const msg = err && err.message ? String(err.message) : String(err || "不明なエラー");
  if (code === "permission-denied" || /permission/i.test(msg)) {
    return "投稿を受け付けられませんでした。Google でログインしているか、時間をおいて再度お試しください。";
  }
  if (code === "unavailable" || /network|offline/i.test(msg)) {
    return "通信できませんでした。接続を確認して、もう一度お試しください。";
  }
  return msg;
}

function setFormStatus(text, kind) {
  const el = $("buzz-form-status");
  if (!el) return;
  el.textContent = text || "";
  el.dataset.kind = kind || "";
  el.hidden = !text;
}

function setListStatus(text) {
  const el = $("buzz-list-status");
  if (!el) return;
  el.textContent = text || "";
  el.hidden = !text;
  if (text) {
    const empty = $("buzz-empty");
    if (empty) empty.hidden = true;
  }
}

function selectedCategory() {
  const picked = document.querySelector('input[name="buzz-category"]:checked');
  const id = picked ? String(picked.value || "") : "";
  return CATEGORIES.some(function (c) {
    return c.id === id;
  })
    ? id
    : "play";
}

function readForm() {
  return {
    phrase: clip(($("buzz-phrase") && $("buzz-phrase").value) || "", PHRASE_MAX),
    reading: clip(($("buzz-reading") && $("buzz-reading").value) || "", READING_MAX),
    category: selectedCategory(),
    meaning: clip(($("buzz-meaning") && $("buzz-meaning").value) || "", MEANING_MAX),
    source: clip(($("buzz-source") && $("buzz-source").value) || "", SOURCE_MAX),
    authorName: clip(($("buzz-author") && $("buzz-author").value) || "", AUTHOR_MAX),
    agree: !!($("buzz-agree") && $("buzz-agree").checked),
  };
}

function updateCounts() {
  const phrase = ($("buzz-phrase") && $("buzz-phrase").value) || "";
  const meaning = ($("buzz-meaning") && $("buzz-meaning").value) || "";
  const phraseCount = $("buzz-phrase-count");
  const meaningCount = $("buzz-meaning-count");
  if (phraseCount) phraseCount.textContent = Math.min(phrase.length, PHRASE_MAX) + "/" + PHRASE_MAX;
  if (meaningCount) meaningCount.textContent = Math.min(meaning.length, MEANING_MAX) + "/" + MEANING_MAX;
}

function saveDraft() {
  try {
    const data = readForm();
    localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  } catch (_) {
    /* noop */
  }
}

function scheduleDraft() {
  window.clearTimeout(draftTimer);
  draftTimer = window.setTimeout(saveDraft, 200);
}

function restoreDraft() {
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
  } catch (_) {
    raw = null;
  }
  if (!raw || typeof raw !== "object") return;
  const phrase = $("buzz-phrase");
  const reading = $("buzz-reading");
  const meaning = $("buzz-meaning");
  const source = $("buzz-source");
  const author = $("buzz-author");
  const agree = $("buzz-agree");
  if (phrase && !phrase.value) phrase.value = clip(raw.phrase, PHRASE_MAX);
  if (reading && !reading.value) reading.value = clip(raw.reading, READING_MAX);
  if (meaning && !meaning.value) meaning.value = clip(raw.meaning, MEANING_MAX);
  if (source && !source.value) source.value = clip(raw.source, SOURCE_MAX);
  if (author && !author.value && raw.authorName) {
    author.value = clip(raw.authorName, AUTHOR_MAX);
    author.dataset.touched = "1";
  }
  if (agree && raw.agree) agree.checked = true;
  if (
    CATEGORIES.some(function (c) {
      return c.id === raw.category;
    })
  ) {
    const radio = document.querySelector('input[name="buzz-category"][value="' + raw.category + '"]');
    if (radio) radio.checked = true;
  }
  updateCounts();
}

function clearPostedFields() {
  const phrase = $("buzz-phrase");
  const reading = $("buzz-reading");
  const meaning = $("buzz-meaning");
  const source = $("buzz-source");
  if (phrase) phrase.value = "";
  if (reading) reading.value = "";
  if (meaning) meaning.value = "";
  if (source) source.value = "";
  allowDuplicate = false;
  syncSubmitLabel();
  updateCounts();
  saveDraft();
}

function duplicateCount(phrase) {
  const key = normPhrase(phrase);
  if (!key) return 0;
  let n = 0;
  entries.forEach(function (entry) {
    if (entry.year === AWARD_YEAR && normPhrase(entry.phrase) === key) n += 1;
  });
  return n;
}

function syncSubmitLabel() {
  const btn = $("btn-buzz-submit");
  if (!btn) return;
  if (posting) {
    btn.textContent = "投稿しています…";
    btn.disabled = true;
    return;
  }
  btn.disabled = false;
  btn.textContent = allowDuplicate ? "同じ語でも投稿する" : "投稿する";
}

function validate(form) {
  if (!form.phrase) return "流行語を入力してください。";
  if (!form.meaning) return "どんな意味で使われているか書いてください。";
  if (!form.agree) return "公開への同意にチェックを入れてください。";
  if (!allowDuplicate) {
    const n = duplicateCount(form.phrase);
    if (n > 0) {
      allowDuplicate = true;
      syncSubmitLabel();
      return "同じ流行語がすでに " + n + " 件あります。別の解説で残す場合は、もう一度投稿を押してください。";
    }
  }
  return "";
}

function normalizeDoc(raw, id) {
  if (!raw || typeof raw !== "object") return null;
  const phrase = clip(raw.phrase, PHRASE_MAX);
  const meaning = clip(raw.meaning, MEANING_MAX);
  if (!phrase || !meaning) return null;
  const category = CATEGORIES.some(function (c) {
    return c.id === raw.category;
  })
    ? raw.category
    : "community";
  return {
    id: String(id),
    v: typeof raw.v === "number" ? raw.v : DOC_VERSION,
    year: typeof raw.year === "number" ? raw.year : AWARD_YEAR,
    phrase,
    reading: clip(raw.reading, READING_MAX),
    category,
    meaning,
    source: clip(raw.source, SOURCE_MAX),
    authorName: clip(raw.authorName, AUTHOR_MAX) || "ななし",
    ownerUid: String(raw.ownerUid || ""),
    ownerName: clip(raw.ownerName, OWNER_NAME_MAX),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
  };
}

async function listNominations() {
  await ensureCloud();
  const { db, api } = fs();
  const col = api.collection(db, COLLECTION);
  let snap;
  try {
    if (typeof api.query === "function" && typeof api.orderBy === "function" && typeof api.limit === "function") {
      const q = api.query(col, api.orderBy("createdAt", "desc"), api.limit(LIST_LIMIT));
      snap = await api.getDocs(q);
    } else {
      snap = await api.getDocs(col);
    }
  } catch (err) {
    const msg = err && err.message ? String(err.message) : String(err || "");
    if (/index|failed-precondition/i.test(msg) && typeof api.getDocs === "function") {
      snap = await api.getDocs(col);
    } else {
      throw new Error(formatError(err));
    }
  }
  const out = [];
  snap.forEach(function (docSnap) {
    const entry = normalizeDoc(docSnap.data(), docSnap.id);
    if (entry && entry.year === AWARD_YEAR) out.push(entry);
  });
  out.sort(function (a, b) {
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
  return out.slice(0, LIST_LIMIT);
}

async function countMine(uid) {
  const { db, api } = fs();
  const col = api.collection(db, COLLECTION);
  let snap;
  try {
    if (typeof api.query === "function" && typeof api.where === "function") {
      snap = await api.getDocs(api.query(col, api.where("ownerUid", "==", uid)));
    } else {
      snap = await api.getDocs(col);
    }
  } catch (_) {
    snap = await api.getDocs(col);
  }
  let n = 0;
  snap.forEach(function (docSnap) {
    const data = docSnap.data() || {};
    if (String(data.ownerUid || "") === uid && Number(data.year) === AWARD_YEAR) n += 1;
  });
  return n;
}

function newId() {
  return "bw-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

async function publishNomination(form) {
  const user = await ensureGoogleUser();
  if (!user) throw new Error("Google ログインが必要です。");
  const owned = await countMine(user.uid);
  if (owned >= PER_USER_MAX) {
    throw new Error("1人あたり " + PER_USER_MAX + " 件までです。いらない投稿を取り消してから、もう一度どうぞ。");
  }
  const author = form.authorName || clip(getPlayerDisplayName() || user.displayName || "", AUTHOR_MAX) || "ななし";
  const now = new Date().toISOString();
  const doc = {
    v: DOC_VERSION,
    year: AWARD_YEAR,
    phrase: form.phrase,
    reading: form.reading,
    category: form.category,
    meaning: form.meaning,
    source: form.source,
    authorName: clip(author, AUTHOR_MAX) || "ななし",
    ownerUid: user.uid,
    ownerName: clip(getPlayerDisplayName() || user.displayName || "", OWNER_NAME_MAX),
    createdAt: now,
  };
  const { db, api } = fs();
  const id = newId();
  try {
    await api.setDoc(api.doc(db, COLLECTION, id), doc);
  } catch (err) {
    throw new Error(formatError(err));
  }
  return normalizeDoc(doc, id);
}

async function deleteNomination(id) {
  const user = await ensureGoogleUser();
  if (!user) throw new Error("Google ログインが必要です。");
  const docId = String(id || "").trim();
  if (!docId) throw new Error("投稿が見つかりません。");
  const { db, api } = fs();
  const ref = api.doc(db, COLLECTION, docId);
  let snap;
  try {
    snap = await api.getDoc(ref);
  } catch (err) {
    throw new Error(formatError(err));
  }
  if (!snap.exists()) throw new Error("投稿が見つかりません。");
  const data = snap.data() || {};
  if (String(data.ownerUid || "") !== user.uid) throw new Error("取り消せるのは、自分の投稿だけです。");
  try {
    await api.deleteDoc(ref);
  } catch (err) {
    throw new Error(formatError(err));
  }
}

function matchesQuery(entry, q) {
  if (!q) return true;
  const blob = [entry.phrase, entry.reading, entry.meaning, entry.source, entry.authorName]
    .join("\n")
    .normalize("NFKC")
    .toLowerCase();
  return blob.indexOf(q) >= 0;
}

function renderList() {
  const host = $("buzz-list");
  const empty = $("buzz-empty");
  const summary = $("buzz-summary");
  if (!host) return;
  const q = listQuery.normalize("NFKC").trim().toLowerCase();
  const uid = (getCurrentCloudUser() && getCurrentCloudUser().uid) || "";
  const shown = entries.filter(function (entry) {
    if (listFilter !== "all" && entry.category !== listFilter) return false;
    return matchesQuery(entry, q);
  });
  host.replaceChildren();
  if (summary) {
    summary.textContent =
      entries.length + " 件の投稿" + (shown.length !== entries.length ? "（表示 " + shown.length + " 件）" : "");
  }
  shown.forEach(function (entry) {
    const card = document.createElement("article");
    card.className = "buzz-card";
    const head = document.createElement("div");
    head.className = "buzz-card__head";
    const pill = document.createElement("span");
    pill.className = "buzz-pill";
    pill.textContent = categoryLabel(entry.category);
    const time = document.createElement("time");
    time.className = "buzz-card__time";
    time.dateTime = entry.createdAt || "";
    time.textContent = formatWhen(entry.createdAt);
    head.append(pill, time);

    const phrase = document.createElement("h3");
    phrase.className = "buzz-card__phrase";
    phrase.textContent = entry.phrase;

    card.append(head, phrase);
    if (entry.reading) {
      const reading = document.createElement("p");
      reading.className = "buzz-card__reading";
      reading.textContent = entry.reading;
      card.append(reading);
    }
    const meaning = document.createElement("p");
    meaning.className = "buzz-card__meaning";
    meaning.textContent = entry.meaning;
    card.append(meaning);
    if (entry.source) {
      const source = document.createElement("p");
      source.className = "buzz-card__source";
      source.textContent = "きっかけ: " + entry.source;
      card.append(source);
    }
    const foot = document.createElement("div");
    foot.className = "buzz-card__foot";
    const by = document.createElement("span");
    by.textContent = entry.authorName || "ななし";
    foot.append(by);
    if (uid && entry.ownerUid === uid) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn sm secondary buzz-card__delete";
      del.dataset.buzzDelete = entry.id;
      del.textContent = "取り消す";
      foot.append(del);
    }
    card.append(foot);
    host.append(card);
  });
  const status = $("buzz-list-status");
  const statusText = status && !status.hidden ? status.textContent || "" : "";
  const pending = statusText.indexOf("読み込んで") >= 0;
  const failed = !!statusText && entries.length === 0 && !pending;
  if (empty) {
    empty.textContent = entries.length
      ? "条件に合う投稿はありません。"
      : "まだ投稿はありません。フォームから最初の一言をどうぞ。";
    empty.hidden = shown.length > 0 || pending || failed;
  }
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    const timer = window.setTimeout(function () {
      reject(new Error("通信がタイムアウトしました。更新を押して、もう一度お試しください。"));
    }, ms);
    promise.then(
      function (value) {
        window.clearTimeout(timer);
        resolve(value);
      },
      function (err) {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function refreshList() {
  setListStatus("投稿を読み込んでいます…");
  try {
    entries = await withTimeout(listNominations(), 12000);
    setListStatus("");
  } catch (err) {
    console.warn("[buzzword] list failed:", err);
    entries = [];
    setListStatus(formatError(err));
  }
  renderList();
}

function syncAuth() {
  const notice = $("buzz-signin-notice");
  const signed = isGoogleCloudUser();
  if (notice) notice.hidden = signed;
  const author = $("buzz-author");
  if (author && !author.value.trim() && author.dataset.touched !== "1") {
    const name = getPlayerDisplayName();
    if (name) author.value = clip(name, AUTHOR_MAX);
  }
  renderList();
}

function setBuzzwordHash(on) {
  try {
    const url = new URL(location.href);
    if (on) {
      if (url.hash === "#buzzword") return;
      history.replaceState({}, "", url.pathname + url.search + "#buzzword");
      return;
    }
    if (url.hash === "#buzzword") history.replaceState({}, "", url.pathname + url.search);
  } catch (_) {
    /* noop */
  }
}

async function onSubmit(ev) {
  ev.preventDefault();
  if (posting) return;
  saveDraft();
  const form = readForm();
  const message = validate(form);
  if (message) {
    setFormStatus(message, "warn");
    return;
  }
  posting = true;
  syncSubmitLabel();
  setFormStatus("");
  try {
    const saved = await publishNomination(form);
    if (saved) entries.unshift(saved);
    clearPostedFields();
    setFormStatus("投稿しました。一覧に出ています。", "ok");
    showToast("流行語を投稿しました");
    renderList();
    const list = $("buzz-list-panel");
    if (list && window.matchMedia("(max-width: 959px)").matches) {
      list.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (err) {
    console.warn("[buzzword] publish failed:", err);
    setFormStatus(err && err.message ? String(err.message) : "投稿できませんでした。", "warn");
  } finally {
    posting = false;
    syncSubmitLabel();
  }
}

function onRootClick(ev) {
  const t = ev.target;
  if (!t || !t.closest) return;
  const filterBtn = t.closest("[data-buzz-filter]");
  if (filterBtn) {
    listFilter = String(filterBtn.getAttribute("data-buzz-filter") || "all");
    document.querySelectorAll("[data-buzz-filter]").forEach(function (btn) {
      const on = btn.getAttribute("data-buzz-filter") === listFilter;
      btn.classList.toggle("primary", on);
      btn.classList.toggle("secondary", !on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
    renderList();
    return;
  }
  const del = t.closest("[data-buzz-delete]");
  if (del) {
    const id = del.getAttribute("data-buzz-delete");
    const card = del.closest(".buzz-card");
    const phrase = card && card.querySelector(".buzz-card__phrase");
    const label = phrase ? phrase.textContent : "この投稿";
    if (!window.confirm("「" + label + "」の投稿を取り消しますか？")) return;
    del.disabled = true;
    deleteNomination(id)
      .then(function () {
        entries = entries.filter(function (entry) {
          return entry.id !== id;
        });
        renderList();
        showToast("投稿を取り消しました");
      })
      .catch(function (err) {
        del.disabled = false;
        setListStatus(err && err.message ? String(err.message) : "取り消せませんでした。");
      });
  }
}

function onHashChange() {
  const on = location.hash === "#buzzword";
  const active = getActiveAppView() === "buzzword";
  if (on && !active) showBuzzwordView();
  else if (!on && active) showDeckBuilderView();
}

export function openBuzzwordAward() {
  showBuzzwordView();
}

export function initBuzzwordAward() {
  const root = $("view-buzzword");
  const form = $("buzz-form");
  if (!root || !form || root.dataset.wired === "1") return;
  root.dataset.wired = "1";
  restoreDraft();
  updateCounts();
  syncSubmitLabel();
  form.addEventListener("submit", onSubmit);
  form.addEventListener("input", function (ev) {
    const target = ev.target;
    if (target && target.id === "buzz-author") target.dataset.touched = "1";
    if (target && target.id === "buzz-phrase") {
      allowDuplicate = false;
      syncSubmitLabel();
    }
    updateCounts();
    scheduleDraft();
    if (!posting) setFormStatus("");
  });
  form.addEventListener("change", function () {
    scheduleDraft();
    if (!posting) setFormStatus("");
  });
  root.addEventListener("click", onRootClick);
  $("btn-buzz-back")?.addEventListener("click", function () {
    setBuzzwordHash(false);
    showDeckBuilderView();
  });
  $("btn-buzz-refresh")?.addEventListener("click", function () {
    refreshList();
  });
  $("btn-buzz-signin")?.addEventListener("click", function () {
    saveDraft();
    signInWithGoogle().catch(function (err) {
      setFormStatus(err && err.message ? String(err.message) : "ログインできませんでした。", "warn");
    });
  });
  $("buzz-search")?.addEventListener("input", function (ev) {
    listQuery = String((ev.target && ev.target.value) || "");
    renderList();
  });
  window.addEventListener("llocg:viewchange", function (ev) {
    const view = ev && ev.detail ? ev.detail.view : "";
    if (view !== "buzzword") return;
    setBuzzwordHash(true);
    refreshList();
  });
  window.addEventListener("hashchange", onHashChange);
  onCloudUserChange(syncAuth);
}
