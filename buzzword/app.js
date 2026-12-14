/**
 * ラブカ流行語大賞。ラブカラボとは別のページ。
 * 閲覧は誰でも可。公開投稿には票数のみ、所有情報と投票先は本人専用の文書に保存する。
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
  getDocs,
  getDoc,
  setDoc,
  updateDoc,
  runTransaction,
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

const COLLECTION = "buzzwordEntries";
const AWARD_DOC = "buzzwordAward";
const MEMBERS = "buzzwordMembers";
const AWARD_YEAR = 2026;
const PER_USER_MAX = 8;
const PHRASE_MAX = 30;
const READING_MAX = 40;
const MEANING_MAX = 200;
const SOURCE_MAX = 80;
const AUTHOR_MAX = 20;
const OWNER_NAME_MAX = 40;
const DRAFT_KEY = "loveca_buzzword_draft_v1";
const ENTRY_RETURN_KEY = "loveca_buzzword_open_entry_after_login";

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
let myBallots = new Map();
let ownedEntries = new Set();
let memberLoad = 0;
let phase = "collect";
let hostUid = "";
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

function showAuthError(text) {
  if ($("entry-dialog").open) setFormStatus(text, "warn");
  else toast(text);
}

function rememberEntryAfterLogin(open) {
  try {
    if (open) sessionStorage.setItem(ENTRY_RETURN_KEY, "1");
    else sessionStorage.removeItem(ENTRY_RETURN_KEY);
  } catch (_) {
    // The local draft still works when storage is available.
  }
}

function openEntry() {
  const dialog = $("entry-dialog");
  if (phase === "collect" && !dialog.open) dialog.showModal();
}

function closeEntry() {
  const dialog = $("entry-dialog");
  if (!dialog.open) return;
  saveDraft();
  dialog.close();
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
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    nominated: raw.nominated === true,
    collectVotes: Number.isSafeInteger(raw.collectVotes) ? raw.collectVotes : 0,
    finalVotes: Number.isSafeInteger(raw.finalVotes) ? raw.finalVotes : 0,
  };
}

function voteField(which) {
  return which === "collect" ? "collectVotes" : "finalVotes";
}

function scorePhase() {
  return phase === "collect" ? "collect" : "final";
}

function isHost() {
  return !!(currentUser && hostUid && currentUser.uid === hostUid);
}

async function listNominations() {
  const snap = await getDocs(collection(db, COLLECTION));
  const out = [];
  snap.forEach(function (docSnap) {
    const entry = normalizeDoc(docSnap.data(), docSnap.id);
    if (entry && entry.year === AWARD_YEAR) out.push(entry);
  });
  return out;
}

async function loadMember(uid) {
  const version = ++memberLoad;
  if (!uid) {
    ownedEntries = new Set();
    myBallots = new Map();
    return;
  }
  const [member, ballots] = await Promise.all([
    getDoc(doc(db, MEMBERS, uid)),
    getDocs(collection(db, MEMBERS, uid, "ballots")),
  ]);
  if (version !== memberLoad || currentUser?.uid !== uid) return;
  ownedEntries = new Set(member.data()?.entries || []);
  myBallots = new Map(ballots.docs.map(function (ballot) {
    return [ballot.id, ballot.data().entryId];
  }));
}

function ballotKey(which, entryId) {
  return which === "collect" ? "c_" + entryId : "f";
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

function rankedPool() {
  const field = voteField(scorePhase());
  const pool = entries.filter(function (entry) {
    return phase === "collect" || entry.nominated;
  });
  pool.sort(function (a, b) {
    const diff = b[field] - a[field];
    if (diff) return diff;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
  let lastScore = null;
  let lastRank = 0;
  pool.forEach(function (entry, index) {
    const score = entry[field];
    entry.rank = score === lastScore ? lastRank : index + 1;
    lastScore = score;
    lastRank = entry.rank;
  });
  return pool;
}

function renderList() {
  const host = $("buzz-list");
  const empty = $("buzz-empty");
  const summary = $("buzz-summary");
  if (!host) return;
  const q = listQuery.normalize("NFKC").trim().toLowerCase();
  const uid = currentUser ? currentUser.uid : "";
  const which = scorePhase();
  const pool = rankedPool();
  const status = $("buzz-list-status");
  const statusText = status && !status.hidden ? status.textContent || "" : "";
  const pending = statusText.includes("読み込んで");
  const failed = !!statusText && !entries.length && !pending;
  const shown = pool.filter(function (entry) {
    if (listFilter !== "all" && entry.category !== listFilter) return false;
    return matchesQuery(entry, q);
  });
  host.replaceChildren();
  if (summary) {
    const noun = phase === "collect" ? "投稿" : "ノミネート";
    summary.textContent = pending || failed ? "" :
      pool.length + " 件の" + noun + (shown.length !== pool.length ? "（表示 " + shown.length + " 件）" : "");
  }
  shown.forEach(function (entry) {
    const card = document.createElement("article");
    card.className = "card" + (entry.nominated ? " card--nominated" : "");
    const main = document.createElement("div");
    main.className = "card-main";
    const head = document.createElement("div");
    head.className = "card-head";
    const rank = document.createElement("span");
    rank.className = "rank" + (entry.rank <= 3 ? " rank--" + entry.rank : "");
    const rankNumber = document.createElement("span");
    rankNumber.setAttribute("aria-hidden", "true");
    rankNumber.textContent = String(entry.rank).padStart(2, "0");
    const rankText = document.createElement("span");
    rankText.className = "sr-only";
    rankText.textContent = entry.rank + "位";
    rank.append(rankNumber, rankText);
    const pill = document.createElement("span");
    pill.className = "pill";
    pill.textContent = categoryLabel(entry.category);
    const time = document.createElement("time");
    time.className = "when";
    time.dateTime = entry.createdAt || "";
    time.textContent = formatWhen(entry.createdAt);
    head.append(pill);
    if (entry.nominated) {
      const mark = document.createElement("span");
      mark.className = "nominated";
      mark.textContent = "ノミネート";
      head.append(mark);
    }
    const phrase = document.createElement("h3");
    phrase.className = "phrase";
    phrase.textContent = entry.phrase;
    main.append(head, phrase);
    if (entry.reading) {
      const reading = document.createElement("p");
      reading.className = "reading";
      reading.textContent = entry.reading;
      main.append(reading);
    }
    const meaning = document.createElement("p");
    meaning.className = "meaning";
    meaning.textContent = entry.meaning;
    main.append(meaning);
    if (entry.source) {
      const source = document.createElement("p");
      source.className = "source";
      source.textContent = "きっかけ: " + entry.source;
      main.append(source);
    }
    const count = entry[voteField(which)];
    const mine = uid && myBallots.get(ballotKey(which, entry.id)) === entry.id;
    const tally = document.createElement("span");
    tally.className = "vote-count";
    tally.textContent = count + "票";
    let vote = tally;
    if (phase === "result") {
      tally.classList.add("result-count");
    } else {
      vote = document.createElement("button");
      vote.type = "button";
      vote.className = "btn vote" + (mine ? " voted" : "");
      vote.dataset.buzzVote = entry.id;
      vote.setAttribute("aria-pressed", String(!!mine));
      const label = phase === "collect" ? (mine ? "推した" : "推す") : (mine ? "投票済" : "投票");
      vote.setAttribute("aria-label", entry.phrase + "：" + label + "、" + count + "票");
      vote.append(label, tally);
    }
    const foot = document.createElement("div");
    foot.className = "card-foot";
    const by = document.createElement("span");
    by.textContent = entry.authorName || "ななし";
    foot.append(by, time);
    const actions = document.createElement("div");
    actions.className = "card-actions";
    if (isHost() && phase !== "result") {
      const nom = document.createElement("button");
      nom.type = "button";
      nom.className = "btn sm secondary";
      nom.dataset.buzzNominate = entry.id;
      nom.textContent = entry.nominated ? "ノミネートを外す" : "ノミネートする";
      actions.append(nom);
    }
    if (uid && ownedEntries.has(entry.id) && phase === "collect") {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn sm secondary";
      del.dataset.buzzDelete = entry.id;
      del.textContent = "取り消す";
      actions.append(del);
    }
    main.append(foot);
    card.append(rank, main, vote);
    if (actions.childElementCount) card.append(actions);
    host.append(card);
  });
  if (empty) {
    const poolSize = pool.length;
    if (!poolSize && phase !== "collect") empty.textContent = "ノミネートはまだ発表されていません。";
    else if (!poolSize) empty.textContent = "まだ投稿はありません。流行語を投稿して、推したい語に票を入れてください。";
    else empty.textContent = "条件に合う作品はありません。";
    empty.hidden = shown.length > 0 || pending || failed;
  }
}

function syncPhaseUi() {
  document.body.dataset.phase = phase;
  document.querySelectorAll("[data-round]").forEach(function (step) {
    if (step.dataset.round === phase) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
  $("btn-open-entry").hidden = phase !== "collect";
  if (phase !== "collect") closeEntry();
  const heading = $("buzz-list-heading");
  if (heading) {
    heading.textContent = phase === "collect" ? "一次投票" : phase === "final" ? "ノミネート本投票" : "ランキング";
  }
  const banner = $("phase-banner");
  if (banner) {
    if (phase === "final") {
      banner.textContent = "ノミネート語に1人1票。締め切りまで変更できます。";
    } else if (phase === "result") {
      banner.textContent = "本投票は終了しました。得票順に発表します。";
    } else {
      banner.textContent = "今年のラブカを象徴する言葉に一票を。";
    }
  }
  const hostStatus = $("host-status");
  const claim = $("btn-claim-host");
  const tools = $("host-tools");
  const panel = $("host-panel");
  const hostMode = new URLSearchParams(location.search).get("host") === "1";
  if (panel) panel.hidden = !(hostMode || isHost());
  if (claim) claim.hidden = !!hostUid;
  if (tools) tools.hidden = !isHost();
  if (hostStatus) {
    const nominated = entries.filter(function (entry) {
      return entry.nominated;
    }).length;
    if (!hostUid) hostStatus.textContent = "まだ主催者はいません。SNSに出す前に、自分のアカウントで主催者にしてください。";
    else if (isHost()) hostStatus.textContent = "あなたが主催者です。ノミネート " + nominated + " 件。";
    else hostStatus.textContent = "主催者は設定済みです。";
  }
}

async function loadAward() {
  const snap = await getDoc(doc(db, AWARD_DOC, String(AWARD_YEAR)));
  if (!snap.exists()) {
    phase = "collect";
    hostUid = "";
    return;
  }
  const data = snap.data() || {};
  hostUid = String(data.hostUid || "");
  phase = data.phase === "final" || data.phase === "result" ? data.phase : "collect";
}

function refreshMember() {
  loadMember(currentUser?.uid).then(renderList).catch(function (err) {
    console.warn("[buzzword] personal list failed:", err);
  });
}

async function refreshList() {
  setListStatus("投稿を読み込んでいます…");
  try {
    await withTimeout(
      Promise.all([loadAward(), listNominations().then(function (list) { entries = list; })]),
      12000,
    );
    setListStatus("");
  } catch (err) {
    console.warn("[buzzword] list failed:", err);
    entries = [];
    setListStatus(formatError(err));
  }
  syncPhaseUi();
  renderList();
  if (currentUser) refreshMember();
}

async function castVote(entryId) {
  if (phase === "result") return;
  const which = scorePhase();
  const user = await ensureGoogleUser();
  if (phase !== which) throw new Error("投票段階が変わりました。一覧を更新してください。");
  const field = voteField(which);
  const key = ballotKey(which, entryId);
  const ballot = doc(db, MEMBERS, user.uid, "ballots", key);
  const target = doc(db, COLLECTION, entryId);
  const { previous, counts } = await runTransaction(db, async function (tx) {
    const [existing, entry] = await Promise.all([tx.get(ballot), tx.get(target)]);
    if (!entry.exists()) throw new Error("投稿が見つかりません。");
    const previous = existing.data()?.entryId;
    const oldRef = previous && previous !== entryId ? doc(db, COLLECTION, previous) : null;
    const oldEntry = oldRef ? await tx.get(oldRef) : null;
    const counts = [[entryId, entry.data()[field] + (previous === entryId ? -1 : 1)]];
    if (previous === entryId) {
      tx.delete(ballot);
    } else {
      tx.set(ballot, { entryId });
      if (oldEntry?.exists()) {
        const oldCount = oldEntry.data()[field] - 1;
        tx.update(oldRef, { [field]: oldCount });
        counts.push([previous, oldCount]);
      }
    }
    tx.update(target, { [field]: counts[0][1] });
    return { previous, counts };
  });
  counts.forEach(function ([id, count]) {
    const entry = entries.find(function (item) { return item.id === id; });
    if (entry) entry[field] = count;
  });
  if (currentUser?.uid === user.uid) {
    if (previous === entryId) myBallots.delete(key);
    else myBallots.set(key, entryId);
    refreshMember();
  }
  toast(previous === entryId ? "票を外しました" : previous ? "票を移しました" : which === "collect" ? "推しました" : "投票しました");
  renderList();
}

async function toggleNominated(entryId) {
  if (!isHost()) return;
  const entry = entries.find(function (item) { return item.id === entryId; });
  if (!entry) return;
  const next = !entry.nominated;
  await updateDoc(doc(db, COLLECTION, entryId), { nominated: next });
  entry.nominated = next;
  syncPhaseUi();
  renderList();
}

async function setAwardPhase(next) {
  const user = await ensureGoogleUser();
  if (!hostUid || hostUid !== user.uid) throw new Error("主催者だけが進められます。");
  if (next === "final" && !entries.some(function (entry) { return entry.nominated; })) {
    throw new Error("ノミネートが1件もありません。先に語を選んでください。");
  }
  const asks = {
    final: "選んだノミネートで本投票を始めます。一次投票は締め切ります。",
    result: "本投票を締め切って、いまの票でランキングを確定します。",
    collect: "一次投票に戻します。本投票の票は残ります。",
  };
  if (!window.confirm(asks[next] || "段階を変えます。")) return;
  await updateDoc(doc(db, AWARD_DOC, String(AWARD_YEAR)), {
    phase: next,
    updatedAt: new Date().toISOString(),
  });
  phase = next;
  syncPhaseUi();
  renderList();
  toast(next === "result" ? "ランキングを確定しました" : "段階を変えました");
}

async function claimHost() {
  const user = await ensureGoogleUser();
  const ref = doc(db, AWARD_DOC, String(AWARD_YEAR));
  const snap = await getDoc(ref);
  if (snap.exists()) {
    hostUid = String((snap.data() || {}).hostUid || "");
    syncPhaseUi();
    if (hostUid === user.uid) toast("すでに主催者です");
    else throw new Error("主催者は別のアカウントです。");
    return;
  }
  await setDoc(ref, {
    v: 1,
    year: AWARD_YEAR,
    phase: "collect",
    hostUid: user.uid,
    updatedAt: new Date().toISOString(),
  });
  hostUid = user.uid;
  phase = "collect";
  syncPhaseUi();
  toast("主催者にしました");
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
  syncPhaseUi();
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
    showAuthError("このページはファイルを直接開くと投稿できません。http で開いてください。");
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
      showAuthError(formatError(err));
      return;
    }
    try {
      rememberEntryAfterLogin($("entry-dialog").open);
      await signInWithRedirect(auth, provider);
    } catch (redirectErr) {
      rememberEntryAfterLogin(false);
      showAuthError(formatError(redirectErr));
    }
  }
}

async function publishNomination(form) {
  const user = await ensureGoogleUser();
  const author = form.authorName || clip(displayName(), AUTHOR_MAX) || "ななし";
  const now = new Date().toISOString();
  const id = "bw-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const payload = {
    v: 2,
    year: AWARD_YEAR,
    phrase: form.phrase,
    reading: form.reading,
    category: form.category,
    meaning: form.meaning,
    source: form.source,
    authorName: clip(author, AUTHOR_MAX) || "ななし",
    createdAt: now,
    nominated: false,
    collectVotes: 0,
    finalVotes: 0,
  };
  const member = doc(db, MEMBERS, user.uid);
  const next = await runTransaction(db, async function (tx) {
    const snapshot = await tx.get(member);
    const owned = snapshot.data()?.entries || [];
    if (owned.length >= PER_USER_MAX) {
      throw new Error("1人あたり " + PER_USER_MAX + " 件までです。いらない投稿を取り消してから、もう一度どうぞ。");
    }
    const updated = [...owned, id];
    tx.set(member, { entries: updated, lastEntry: id });
    tx.set(doc(db, COLLECTION, id), payload);
    return updated;
  });
  if (currentUser?.uid === user.uid) {
    ownedEntries = new Set(next);
    refreshMember();
  }
  return normalizeDoc(payload, id);
}

async function deleteNomination(id) {
  const user = await ensureGoogleUser();
  const ref = doc(db, COLLECTION, id);
  const member = doc(db, MEMBERS, user.uid);
  const next = await runTransaction(db, async function (tx) {
    const [post, snapshot] = await Promise.all([tx.get(ref), tx.get(member)]);
    if (!post.exists()) throw new Error("投稿が見つかりません。");
    const owned = snapshot.data()?.entries || [];
    if (!owned.includes(id)) throw new Error("取り消せるのは、自分の投稿だけです。");
    const updated = owned.filter(function (entryId) { return entryId !== id; });
    tx.set(member, { entries: updated, lastEntry: id });
    tx.delete(ref);
    return updated;
  });
  if (currentUser?.uid === user.uid) {
    ownedEntries = new Set(next);
    refreshMember();
  }
}

async function onSubmit(ev) {
  ev.preventDefault();
  if (posting || phase !== "collect") return;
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
    if ($("entry-dialog").open) {
      listQuery = "";
      $("buzz-search").value = "";
      selectFilter("all");
      closeEntry();
    }
    renderList();
    toast("流行語を投稿しました");
  } catch (err) {
    console.warn("[buzzword] publish failed:", err);
    setFormStatus(formatError(err) || "投稿できませんでした。", "warn");
  } finally {
    posting = false;
    syncSubmitLabel();
  }
}

function selectFilter(filter) {
  listFilter = filter;
  document.querySelectorAll("[data-buzz-filter]").forEach(function (btn) {
    btn.setAttribute("aria-pressed", String(btn.dataset.buzzFilter === filter));
  });
}

function wire() {
  const form = $("buzz-form");
  const dialog = $("entry-dialog");
  restoreDraft();
  updateCounts();
  syncSubmitLabel();
  $("btn-open-entry").addEventListener("click", openEntry);
  $("btn-close-entry").addEventListener("click", closeEntry);
  dialog.addEventListener("cancel", saveDraft);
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
    const voteBtn = t.closest("[data-buzz-vote]");
    if (voteBtn && !voteBtn.disabled) {
      voteBtn.disabled = true;
      castVote(voteBtn.getAttribute("data-buzz-vote"))
        .catch(function (err) {
          setListStatus(formatError(err) || "投票できませんでした。");
          renderList();
        });
      return;
    }
    const nomBtn = t.closest("[data-buzz-nominate]");
    if (nomBtn) {
      nomBtn.disabled = true;
      toggleNominated(nomBtn.getAttribute("data-buzz-nominate")).catch(function (err) {
        nomBtn.disabled = false;
        const status = $("host-status");
        if (status) status.textContent = formatError(err) || "ノミネートを変えられませんでした。";
      });
      return;
    }
    const filterBtn = t.closest("[data-buzz-filter]");
    if (filterBtn) {
      selectFilter(filterBtn.dataset.buzzFilter);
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
  $("btn-claim-host")?.addEventListener("click", function () {
    claimHost().catch(function (err) {
      const status = $("host-status");
      if (status) status.textContent = formatError(err) || "主催者にできませんでした。";
    });
  });
  [
    ["btn-phase-final", "final"],
    ["btn-phase-result", "result"],
    ["btn-phase-collect", "collect"],
  ].forEach(function (pair) {
    $(pair[0])?.addEventListener("click", function () {
      setAwardPhase(pair[1]).catch(function (err) {
        const status = $("host-status");
        if (status) status.textContent = formatError(err) || "段階を変えられませんでした。";
      });
    });
  });
  $("btn-signin")?.addEventListener("click", function () {
    saveDraft();
    signIn();
  });
  $("btn-signout")?.addEventListener("click", function () {
    signOut(auth).catch(function (err) {
      showAuthError(formatError(err));
    });
  });
  $("buzz-search")?.addEventListener("input", function (ev) {
    listQuery = String((ev.target && ev.target.value) || "");
    renderList();
  });
  onAuthStateChanged(auth, function (user) {
    if (currentUser?.uid !== user?.uid) {
      ownedEntries = new Set();
      myBallots = new Map();
    }
    currentUser = summarizeUser(user);
    syncAuthUi();
    refreshMember();
  });
  const listing = refreshList();
  try {
    if (sessionStorage.getItem(ENTRY_RETURN_KEY)) {
      rememberEntryAfterLogin(false);
      listing.then(openEntry);
    }
  } catch (_) {
    // Storage can be disabled; the posting button remains available.
  }
  getRedirectResult(auth).catch(function (err) {
    const text = formatError(err);
    if (text) showAuthError(text);
  });
}

wire();
