/**
 * ラブカ流行語大賞。ラブカラボとは別のページ。
 * 閲覧は誰でも可。投稿と取り消しは Google ログイン（Firestore buzzwordNominations）。
 */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  getDoc,
  setDoc,
  deleteDoc,
} from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

if (location.hostname === "127.0.0.1") {
  location.replace(location.href.replace("127.0.0.1", "localhost"));
}

const firebaseConfig = {
  apiKey: "AIzaSyA3Hvs131VBdhZ05fJe8yzAS1M-KMUa95c",
  authDomain: "loveca-labo.firebaseapp.com",
  projectId: "loveca-labo",
  storageBucket: "loveca-labo.firebasestorage.app",
  messagingSenderId: "298830141228",
  appId: "1:298830141228:web:c4a342bec466f361017e89",
};

const COLLECTION = "buzzwordNominations";
const AWARD_YEAR = 2026;
const LIST_LIMIT = 80;
const PER_USER_MAX = 8;
const PHRASE_MAX = 30;
const READING_MAX = 40;
const MEANING_MAX = 200;
const SOURCE_MAX = 80;
const AUTHOR_MAX = 20;
const OWNER_NAME_MAX = 40;
const DRAFT_KEY = "loveca_buzzword_draft_v1";

const CATEGORIES = [
  { id: "card", label: "カード・デッキ" },
  { id: "play", label: "プレイ用語" },
  { id: "event", label: "大会・環境" },
  { id: "cast", label: "実況・配信" },
  { id: "community", label: "コミュニティ" },
];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

let entries = [];
let listFilter = "all";
let listQuery = "";
let posting = false;
let allowDuplicate = false;
let draftTimer = 0;
let currentUser = null;

function $(id) {
  return document.getElementById(id);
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

function categoryLabel(id) {
  const hit = CATEGORIES.find(function (c) {
    return c.id === id;
  });
  return hit ? hit.label : "その他";
}

function summarizeUser(user) {
  if (!user || user.isAnonymous) return null;
  const providers = user.providerData || [];
  const google = providers.some(function (p) {
    return p && p.providerId === "google.com";
  });
  if (!google && providers.length) return null;
  return {
    uid: user.uid,
    displayName: user.displayName || "",
    email: user.email || "",
  };
}

function displayName() {
  if (!currentUser) return "";
  return clip(currentUser.displayName || (currentUser.email || "").split("@")[0], OWNER_NAME_MAX);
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
    return "いまは投稿を表示・保存できません。時間をおいて、もう一度お試しください。";
  }
  if (code === "auth/unauthorized-domain") {
    return "このサイトのドメインでは Google ログインが許可されていません。";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "";
  if (code === "unavailable" || /network|offline/i.test(msg)) {
    return "通信できませんでした。接続を確認して、もう一度お試しください。";
  }
  return msg;
}

function toast(text) {
  const el = $("toast");
  if (!el || !text) return;
  el.textContent = text;
  el.hidden = false;
  window.clearTimeout(toast._t);
  toast._t = window.setTimeout(function () {
    el.hidden = true;
  }, 2800);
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
  if (text && $("buzz-empty")) $("buzz-empty").hidden = true;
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
  if ($("buzz-phrase-count")) $("buzz-phrase-count").textContent = Math.min(phrase.length, PHRASE_MAX) + "/" + PHRASE_MAX;
  if ($("buzz-meaning-count")) $("buzz-meaning-count").textContent = Math.min(meaning.length, MEANING_MAX) + "/" + MEANING_MAX;
}

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(readForm()));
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
  if (CATEGORIES.some(function (c) { return c.id === raw.category; })) {
    const radio = document.querySelector('input[name="buzz-category"][value="' + raw.category + '"]');
    if (radio) radio.checked = true;
  }
  updateCounts();
}

function clearPostedFields() {
  ["buzz-phrase", "buzz-reading", "buzz-meaning", "buzz-source"].forEach(function (id) {
    if ($(id)) $(id).value = "";
  });
  allowDuplicate = false;
  syncSubmitLabel();
  updateCounts();
  saveDraft();
}

function duplicateCount(phrase) {
  const key = normPhrase(phrase);
  if (!key) return 0;
  return entries.filter(function (entry) {
    return entry.year === AWARD_YEAR && normPhrase(entry.phrase) === key;
  }).length;
}

function syncSubmitLabel() {
  const btn = $("btn-buzz-submit");
  if (!btn) return;
  btn.disabled = posting;
  btn.textContent = posting ? "投稿しています…" : allowDuplicate ? "同じ語でも投稿する" : "投稿する";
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
  const category = CATEGORIES.some(function (c) { return c.id === raw.category; }) ? raw.category : "community";
  return {
    id: String(id),
    year: typeof raw.year === "number" ? raw.year : AWARD_YEAR,
    phrase,
    reading: clip(raw.reading, READING_MAX),
    category,
    meaning,
    source: clip(raw.source, SOURCE_MAX),
    authorName: clip(raw.authorName, AUTHOR_MAX) || "ななし",
    ownerUid: String(raw.ownerUid || ""),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
  };
}

async function listNominations() {
  const col = collection(db, COLLECTION);
  let snap;
  try {
    snap = await getDocs(query(col, orderBy("createdAt", "desc"), limit(LIST_LIMIT)));
  } catch (err) {
    const msg = err && err.message ? String(err.message) : "";
    if (/index|failed-precondition/i.test(msg)) snap = await getDocs(col);
    else throw err;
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
  let snap;
  try {
    snap = await getDocs(query(collection(db, COLLECTION), where("ownerUid", "==", uid)));
  } catch (_) {
    snap = await getDocs(collection(db, COLLECTION));
  }
  let n = 0;
  snap.forEach(function (docSnap) {
    const data = docSnap.data() || {};
    if (String(data.ownerUid || "") === uid && Number(data.year) === AWARD_YEAR) n += 1;
  });
  return n;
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

function matchesQuery(entry, q) {
  if (!q) return true;
  return [entry.phrase, entry.reading, entry.meaning, entry.source, entry.authorName]
    .join("\n")
    .normalize("NFKC")
    .toLowerCase()
    .indexOf(q) >= 0;
}

function renderList() {
  const host = $("buzz-list");
  const empty = $("buzz-empty");
  const summary = $("buzz-summary");
  if (!host) return;
  const q = listQuery.normalize("NFKC").trim().toLowerCase();
  const uid = currentUser ? currentUser.uid : "";
  const shown = entries.filter(function (entry) {
    if (listFilter !== "all" && entry.category !== listFilter) return false;
    return matchesQuery(entry, q);
  });
  host.replaceChildren();
  if (summary) {
    summary.textContent = entries.length + " 件の投稿" + (shown.length !== entries.length ? "（表示 " + shown.length + " 件）" : "");
  }
  shown.forEach(function (entry) {
    const card = document.createElement("article");
    card.className = "card";
    const head = document.createElement("div");
    head.className = "card-head";
    const pill = document.createElement("span");
    pill.className = "pill";
    pill.textContent = categoryLabel(entry.category);
    const time = document.createElement("time");
    time.className = "when";
    time.dateTime = entry.createdAt || "";
    time.textContent = formatWhen(entry.createdAt);
    head.append(pill, time);
    const phrase = document.createElement("h3");
    phrase.className = "phrase";
    phrase.textContent = entry.phrase;
    card.append(head, phrase);
    if (entry.reading) {
      const reading = document.createElement("p");
      reading.className = "reading";
      reading.textContent = entry.reading;
      card.append(reading);
    }
    const meaning = document.createElement("p");
    meaning.className = "meaning";
    meaning.textContent = entry.meaning;
    card.append(meaning);
    if (entry.source) {
      const source = document.createElement("p");
      source.className = "source";
      source.textContent = "きっかけ: " + entry.source;
      card.append(source);
    }
    const foot = document.createElement("div");
    foot.className = "card-foot";
    const by = document.createElement("span");
    by.textContent = entry.authorName || "ななし";
    foot.append(by);
    if (uid && entry.ownerUid === uid) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn sm secondary";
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

function syncAuthUi() {
  const signed = !!currentUser;
  const name = $("account-name");
  const signin = $("btn-signin");
  const signout = $("btn-signout");
  if (name) {
    name.textContent = signed ? displayName() || "ログイン中" : "";
    name.hidden = !signed;
  }
  if (signin) signin.hidden = signed;
  if (signout) signout.hidden = !signed;
  const author = $("buzz-author");
  if (signed && author && !author.value.trim() && author.dataset.touched !== "1") {
    const n = displayName();
    if (n) author.value = clip(n, AUTHOR_MAX);
  }
  renderList();
}

async function ensureGoogleUser() {
  if (currentUser) return currentUser;
  await signIn();
  if (!currentUser) throw new Error("Google ログインが必要です。");
  return currentUser;
}

async function signIn() {
  if (location.protocol === "file:") {
    setFormStatus("このページはファイルを直接開くと投稿できません。http で開いてください。", "warn");
    return;
  }
  try {
    const cred = await signInWithPopup(auth, provider);
    currentUser = summarizeUser(cred && cred.user);
    syncAuthUi();
    if (currentUser) toast("ログインしました");
  } catch (err) {
    const code = err && err.code ? String(err.code) : "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
    if (code === "auth/unauthorized-domain" || code === "auth/operation-not-supported-in-this-environment") {
      setFormStatus(formatError(err), "warn");
      return;
    }
    try {
      await signInWithRedirect(auth, provider);
    } catch (redirectErr) {
      setFormStatus(formatError(redirectErr), "warn");
    }
  }
}

async function publishNomination(form) {
  const user = await ensureGoogleUser();
  const owned = await countMine(user.uid);
  if (owned >= PER_USER_MAX) {
    throw new Error("1人あたり " + PER_USER_MAX + " 件までです。いらない投稿を取り消してから、もう一度どうぞ。");
  }
  const author = form.authorName || clip(displayName(), AUTHOR_MAX) || "ななし";
  const now = new Date().toISOString();
  const id = "bw-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const payload = {
    v: 1,
    year: AWARD_YEAR,
    phrase: form.phrase,
    reading: form.reading,
    category: form.category,
    meaning: form.meaning,
    source: form.source,
    authorName: clip(author, AUTHOR_MAX) || "ななし",
    ownerUid: user.uid,
    ownerName: clip(displayName(), OWNER_NAME_MAX),
    createdAt: now,
  };
  await setDoc(doc(db, COLLECTION, id), payload);
  return normalizeDoc(payload, id);
}

async function deleteNomination(id) {
  const user = await ensureGoogleUser();
  const ref = doc(db, COLLECTION, id);
  const snap = await getDoc(ref);
  if (!snap.exists()) throw new Error("投稿が見つかりません。");
  const data = snap.data() || {};
  if (String(data.ownerUid || "") !== user.uid) throw new Error("取り消せるのは、自分の投稿だけです。");
  await deleteDoc(ref);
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
    toast("流行語を投稿しました");
    renderList();
    if (window.matchMedia("(max-width: 959px)").matches) {
      $("buzz-list-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  } catch (err) {
    console.warn("[buzzword] publish failed:", err);
    setFormStatus(formatError(err) || "投稿できませんでした。", "warn");
  } finally {
    posting = false;
    syncSubmitLabel();
  }
}

function wire() {
  const form = $("buzz-form");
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
  document.body.addEventListener("click", function (ev) {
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
    if (!del) return;
    const id = del.getAttribute("data-buzz-delete");
    const phrase = del.closest(".card")?.querySelector(".phrase");
    const label = phrase ? phrase.textContent : "この投稿";
    if (!window.confirm("「" + label + "」の投稿を取り消しますか？")) return;
    del.disabled = true;
    deleteNomination(id)
      .then(function () {
        entries = entries.filter(function (entry) {
          return entry.id !== id;
        });
        renderList();
        toast("投稿を取り消しました");
      })
      .catch(function (err) {
        del.disabled = false;
        setListStatus(formatError(err) || "取り消せませんでした。");
      });
  });
  $("btn-buzz-refresh")?.addEventListener("click", refreshList);
  $("btn-signin")?.addEventListener("click", function () {
    saveDraft();
    signIn();
  });
  $("btn-signout")?.addEventListener("click", function () {
    signOut(auth).catch(function (err) {
      setFormStatus(formatError(err), "warn");
    });
  });
  $("buzz-search")?.addEventListener("input", function (ev) {
    listQuery = String((ev.target && ev.target.value) || "");
    renderList();
  });
  onAuthStateChanged(auth, function (user) {
    currentUser = summarizeUser(user);
    syncAuthUi();
  });
  getRedirectResult(auth).catch(function (err) {
    const text = formatError(err);
    if (text) setFormStatus(text, "warn");
  });
  refreshList();
}

wire();
