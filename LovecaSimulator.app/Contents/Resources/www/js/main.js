import {
  loadCardDatabase,
  prefetchDeckCardImagesFromMap,
  getCard,
  ensureCardAbilityPayloadLoaded,
} from "./cards.js";
import {
  STORAGE_PLAY_RESUME,
  STORAGE_DECK_PICK_SELECTED,
  STORAGE_OPENING_MULLIGAN_K,
  STORAGE_DECK_ODDS_OPENING_MULL_MODEL,
  STORAGE_BUILDER_UI_RESTORE_FLAG,
  STORAGE_PAGE_RELOAD_SNAPSHOT,
  STORAGE_PAGE_RELOAD_RESTORE_FLAG,
  STORAGE_VERSUS_ONLINE_SESSION,
  APP_MODULE_CACHE_BUST,
  STORAGE_PAGE_ZOOM,
} from "./config.js";
import {
  initVersusMode,
  teardownVersusModeSession,
  tryRestoreVersusOnlineSession,
  persistVersusOnlineSession,
  clearVersusOnlineSession,
  pauseVersusOnlineToLobby,
  markVersusSessionLobbyOnly,
  forgetVersusRoomPersistence,
  getRememberedVersusRoomCode,
} from "./versusMode.js";
import { normalizeDeckMapCounts } from "./deckLibrary.js";
import { initDeckBuilder, loadDeckBundleFromStorage } from "./deckbuilder.js";
import { initPublishedSampleRecipes, isSampleDevMode } from "./sampleDeckRecipes.js";
import { initDeckBrowsePage } from "./deckBrowsePage.js";
import { initBingoDerby } from "./bingoDerby.js";
import { initBuzzwordAward, openBuzzwordAward } from "./buzzwordAward.js";
import { initWeakestConference, openWeakestConference } from "./weakestConference.js";
import { initTierListMaker, openTierListMaker } from "./tierListMaker.js";
import { initPageVisibilityPause } from "./pageVisibility.js";
import { showAppView, showDeckBuilderView, showDeckBrowseView, showBingoView } from "./viewNav.js";
import { prefetchGameStatusArtBundledEarly } from "./gameStatusIcons.js";
import { showToast } from "./ui.js";

initPageVisibilityPause();

/** ソロ開始の非同期マウントが古いクリックで上書きされないようにする */
let soloPlayStartSeq = 0;

/** プレイ画面（約1.5万行）— 起動時に読み込まない（デッキ画面だけで固まるのを防ぐ） */
/** @type {Promise<typeof import('./simulator.js')>|null} */
let simulatorModulePromise = null;
/** @type {typeof import('./simulator.js') | null} */
let simulatorModuleCache = null;
function loadSimulatorModule() {
  if (!simulatorModulePromise) {
    simulatorModulePromise = Promise.all([
      ensureCardAbilityPayloadLoaded().catch(function (err) {
        console.warn("[ll-ocg-tools] ability payload load failed:", err);
      }),
      import("./simulator.js?v=" + APP_MODULE_CACHE_BUST),
    ]).then(function (pair) {
      simulatorModuleCache = pair[1];
      return pair[1];
    });
  }
  return simulatorModulePromise;
}
function teardownDeckPileLayoutWatchers() {
  if (simulatorModuleCache && typeof simulatorModuleCache.teardownDeckPileLayoutWatchers === "function") {
    try {
      simulatorModuleCache.teardownDeckPileLayoutWatchers();
    } catch (_) {
      /* noop */
    }
    return;
  }
  if (simulatorModulePromise) {
    simulatorModulePromise
      .then(function (m) {
        m.teardownDeckPileLayoutWatchers();
      })
      .catch(function () {
        /* noop */
      });
  }
}
function teardownActivePlayMountFromMain() {
  if (simulatorModuleCache && typeof simulatorModuleCache.teardownActivePlayMount === "function") {
    try {
      simulatorModuleCache.teardownActivePlayMount();
    } catch (_) {
      /* noop */
    }
    return;
  }
  if (simulatorModulePromise) {
    simulatorModulePromise
      .then(function (m) {
        m.teardownActivePlayMount();
      })
      .catch(function () {
        /* noop */
      });
  }
}
import {
  initCloudAuthIfConfigured,
  isCloudSyncAvailable,
  onCloudUserChange,
  getCurrentCloudUser,
  getEffectiveCloudUser,
  ensureGoogleSession,
  isCloudAuthEnvironmentSupported,
  signInWithGoogle,
  signOutCloud,
} from "./cloudAuth.js";
import { getPlayerDisplayName, setPlayerDisplayName } from "./playerProfile.js";

/** 強制リロード用の一時クエリをアドレスバーから外す（ブックマーク汚染防止） */
function stripHardReloadQueryFromUrl() {
  try {
    const u = new URL(window.location.href);
    if (!u.searchParams.has("_reload")) return;
    u.searchParams.delete("_reload");
    const q = u.searchParams.toString();
    history.replaceState({}, "", u.pathname + (q ? "?" + q : "") + u.hash);
  } catch (_) {
    /* noop */
  }
}
stripHardReloadQueryFromUrl();

/** 表示倍率: 50%〜150%、5%刻み。未設定は狭い画面の自動縮小。縦持ちのスマホは 50%。 */
var PAGE_ZOOM_MIN = 0.5;
var PAGE_ZOOM_MAX = 1.5;
var PAGE_ZOOM_STEP = 0.05;

function readSavedPageZoom() {
  try {
    var raw = localStorage.getItem(STORAGE_PAGE_ZOOM);
    if (raw == null || raw === "" || raw === "auto") return null;
    var n = Number(raw);
    if (!Number.isFinite(n)) return null;
    return Math.min(PAGE_ZOOM_MAX, Math.max(PAGE_ZOOM_MIN, Math.round(n / PAGE_ZOOM_STEP) * PAGE_ZOOM_STEP));
  } catch (_) {
    return null;
  }
}

function savePageZoom(value) {
  try {
    if (value == null) localStorage.removeItem(STORAGE_PAGE_ZOOM);
    else localStorage.setItem(STORAGE_PAGE_ZOOM, String(value));
  } catch (_) {
    /* noop */
  }
}

function isPhonePortrait() {
  var w = window.innerWidth;
  var h = window.innerHeight;
  return h > w && w <= 520;
}

/** ホームボタンのない iPhone（X 以降。画面の長辺 812px 以上）。縦画面の上下余白に使う。 */
function syncIosFaceIdClass() {
  var ua = navigator.userAgent || "";
  var iPhone = /iPhone/.test(ua);
  var longSide = Math.max(window.screen.width || 0, window.screen.height || 0);
  document.documentElement.classList.toggle("ios-face-id", iPhone && longSide >= 812);
}

function autoPageScaleForWidth(w) {
  if (isPhonePortrait()) return 0.5;
  if (w < 360) return 0.86;
  if (w < 420) return 0.9;
  if (w < 520) return 0.94;
  if (w < 720) return 0.97;
  return 1;
}

/** 狭い画面の自動縮小、またはユーザーが選んだ表示倍率を適用する */
function applyPageAutoScale() {
  try {
    var saved = readSavedPageZoom();
    var s = saved != null ? saved : autoPageScaleForWidth(window.innerWidth);
    document.documentElement.style.setProperty("--ll-page-scale", String(s));
    document.body.classList.toggle("ll-page-auto-scaled", Math.abs(s - 1) > 0.001);
    syncIosFaceIdClass();
    syncPageZoomControlUi(saved, s);
    window.dispatchEvent(new Event("llocg-page-scale"));
    scheduleButtonParaSides();
  } catch (_) {
    /* noop */
  }
}

function syncPageZoomControlUi(saved, effective) {
  var label = document.getElementById("btn-page-zoom-label");
  var outBtn = document.getElementById("btn-page-zoom-out");
  var inBtn = document.getElementById("btn-page-zoom-in");
  if (label) {
    var pct = Math.round((effective || 1) * 100);
    label.textContent = pct + "%";
    label.title = saved == null ? "自動（縦持ちのスマホは 50%）。タップで 100% に固定" : "表示倍率 " + pct + "%。タップで自動に戻す";
    label.setAttribute("aria-label", "表示倍率 " + pct + "%");
    label.classList.toggle("is-manual", saved != null);
  }
  if (outBtn) outBtn.disabled = effective <= PAGE_ZOOM_MIN + 0.001;
  if (inBtn) inBtn.disabled = effective >= PAGE_ZOOM_MAX - 0.001;
}

function bumpPageZoom(deltaSteps) {
  var cur = readSavedPageZoom();
  if (cur == null) cur = autoPageScaleForWidth(window.innerWidth);
  var next = Math.round((cur + deltaSteps * PAGE_ZOOM_STEP) / PAGE_ZOOM_STEP) * PAGE_ZOOM_STEP;
  next = Math.min(PAGE_ZOOM_MAX, Math.max(PAGE_ZOOM_MIN, next));
  savePageZoom(next);
  applyPageAutoScale();
}

function wirePageZoomControl() {
  var root = document.getElementById("page-zoom-control");
  if (!root || root.dataset.wired === "1") return;
  root.dataset.wired = "1";
  document.getElementById("btn-page-zoom-out")?.addEventListener("click", function () {
    bumpPageZoom(-1);
  });
  document.getElementById("btn-page-zoom-in")?.addEventListener("click", function () {
    bumpPageZoom(1);
  });
  document.getElementById("btn-page-zoom-label")?.addEventListener("click", function () {
    var saved = readSavedPageZoom();
    if (saved == null) {
      savePageZoom(1);
    } else {
      savePageZoom(null);
    }
    applyPageAutoScale();
  });
  applyPageAutoScale();
}

applyPageAutoScale();
window.addEventListener("resize", applyPageAutoScale);

/** ターン開始・ライブ開始ボタンの内側線を、斜辺と同じ角度にする。 */
var buttonParaSideQueued = false;
var BUTTON_PARA_SIDE_IDS = [
  "btn-turn-start",
  "btn-hand-mobile-turn",
  "btn-hand-dock-turn",
  "btn-live-turn-primary",
  "btn-live-turn-begin",
];
function syncButtonParaSides() {
  var raw = getComputedStyle(document.documentElement).getPropertyValue("--para-inset");
  var inset = parseFloat(raw);
  if (!isFinite(inset) || inset <= 0) inset = 4.7;
  for (var i = 0; i < BUTTON_PARA_SIDE_IDS.length; i++) {
    var el = document.getElementById(BUTTON_PARA_SIDE_IDS[i]);
    if (!el) continue;
    var h = el.offsetHeight;
    if (h < 8) continue;
    var value = Math.atan(inset / h).toFixed(4) + "rad";
    if (el.style.getPropertyValue("--para-side") !== value) el.style.setProperty("--para-side", value);
  }
}
function scheduleButtonParaSides() {
  if (buttonParaSideQueued) return;
  buttonParaSideQueued = true;
  requestAnimationFrame(function () {
    buttonParaSideQueued = false;
    syncButtonParaSides();
  });
}
scheduleButtonParaSides();
window.addEventListener("resize", scheduleButtonParaSides);
if (window.ResizeObserver) {
  var buttonParaSideObserver = new ResizeObserver(scheduleButtonParaSides);
  for (var buttonParaSideIndex = 0; buttonParaSideIndex < BUTTON_PARA_SIDE_IDS.length; buttonParaSideIndex++) {
    var buttonParaSideEl = document.getElementById(BUTTON_PARA_SIDE_IDS[buttonParaSideIndex]);
    if (buttonParaSideEl) buttonParaSideObserver.observe(buttonParaSideEl);
  }
}

try {
  var buildMeta = document.querySelector('meta[name="loveca-build"]');
  var buildTag = buildMeta && buildMeta.content ? String(buildMeta.content).trim() : "";
  if (buildTag && APP_MODULE_CACHE_BUST && buildTag !== APP_MODULE_CACHE_BUST) {
    var uMismatch = new URL(window.location.href);
    var reloadKey = "llocg_build_reload_" + APP_MODULE_CACHE_BUST;
    var reloadAlreadyTried = false;
    try {
      reloadAlreadyTried = sessionStorage.getItem(reloadKey) === "1";
    } catch (_) {
      /* noop */
    }
    if (!reloadAlreadyTried && !uMismatch.searchParams.has("_reload")) {
      try {
        sessionStorage.setItem(reloadKey, "1");
      } catch (_) {
        /* noop */
      }
      uMismatch.searchParams.set("_reload", String(Date.now()));
      window.location.replace(uMismatch.toString());
    } else if (reloadAlreadyTried) {
      console.warn(
        "[Loveca Labo] index.html loveca-build (" +
          buildTag +
          ") !== APP_MODULE_CACHE_BUST (" +
          APP_MODULE_CACHE_BUST +
          "); update the meta tag to stop cache mismatch",
      );
    }
  }
  console.info("[Loveca Labo] build=" + (buildTag || APP_MODULE_CACHE_BUST || "?"));
} catch (_) {
  /* noop */
}

let appStarted = false;
let versusModeReady = false;
/** @type {string|null} */
let activeVersusRoomMounted = null;
/** @type {HTMLElement|null} */
let viewDeckRef = null;
/** @type {HTMLElement|null} */
let viewGameRef = null;

function resetPlayFromVersusLeave() {
  activeVersusRoomMounted = null;
  try {
    delete window.__llocgVersusPlayMounted;
  } catch (_) {
    /* noop */
  }
  clearPlayResumeStorage();
  teardownActivePlayMountFromMain();
  teardownDeckPileLayoutWatchers();
  if (viewGameRef) viewGameRef.hidden = true;
  showDeckBuilderView();
  document.body.classList.remove(
    "play-mode",
    "play-versus-mode",
    "live-turn-pick-mode",
    "live-stats-after-begin",
    "zone-hints-visible",
    "versus-my-turn",
    "versus-opponent-turn",
    "versus-live-phase",
    "llocg-effect-dialog-peek",
  );
  try {
    if (typeof window.__llocgRestoreDeckBuilderUi === "function") {
      window.__llocgRestoreDeckBuilderUi({ reopenCatalog: true });
    }
  } catch (_) {
    /* noop */
  }
  syncDevGatedUiVisibility();
}

window.__llocgResetPlayFromVersusLeave = resetPlayFromVersusLeave;

function clearPlayResumeStorage() {
  try {
    sessionStorage.removeItem(STORAGE_PLAY_RESUME);
  } catch (_) {
    /* noop */
  }
}

/** 新規ソロ開始時に前回プレイの山札選択・マリガン記憶を捨てる */
function clearSoloPlaySessionPrefs() {
  try {
    sessionStorage.removeItem(STORAGE_DECK_PICK_SELECTED);
    sessionStorage.removeItem(STORAGE_OPENING_MULLIGAN_K);
    sessionStorage.removeItem(STORAGE_DECK_ODDS_OPENING_MULL_MODEL);
  } catch (_) {
    /* noop */
  }
}

function isPageReloadRestorePending() {
  try {
    return sessionStorage.getItem(STORAGE_PAGE_RELOAD_RESTORE_FLAG) === "1";
  } catch (_) {
    return false;
  }
}

function readPageReloadSnapshot() {
  try {
    var raw = sessionStorage.getItem(STORAGE_PAGE_RELOAD_SNAPSHOT);
    if (!raw) return null;
    var o = JSON.parse(raw);
    if (!o || o.v !== 1) return null;
    return o;
  } catch (_) {
    return null;
  }
}

function persistPageReloadSnapshot() {
  try {
    var inPlay = document.body.classList.contains("play-mode");
    var inVersus = document.body.classList.contains("play-versus-mode");
    /** @type {string[]} */
    var openDialogIds = [];
    document.querySelectorAll("dialog[open]").forEach(function (dlg) {
      if (dlg && dlg.id) openDialogIds.push(dlg.id);
    });
    sessionStorage.setItem(
      STORAGE_PAGE_RELOAD_SNAPSHOT,
      JSON.stringify({
        v: 1,
        view: inPlay ? "play" : "deck",
        playVersus: inVersus,
        openDialogIds: openDialogIds,
      }),
    );
    sessionStorage.setItem(STORAGE_PAGE_RELOAD_RESTORE_FLAG, "1");
  } catch (_) {
    /* noop */
  }
}

function restorePageReloadDialogs(reloadSnap) {
  if (!reloadSnap || !Array.isArray(reloadSnap.openDialogIds)) return;
  reloadSnap.openDialogIds.forEach(function (id) {
    var dlg = document.getElementById(id);
    if (!dlg || typeof dlg.showModal !== "function") return;
    if (id === "dlg-versus-lobby" && document.body.classList.contains("play-versus-mode")) {
      return;
    }
    try {
      dlg.showModal();
    } catch (_) {
      /* noop */
    }
  });
}
window.__llocgRestorePageReloadDialogs = restorePageReloadDialogs;

function persistStateBeforePageReload(hitId) {
  persistPageReloadSnapshot();
  try {
    if (typeof window.__llocgPersistDeckBuilderUi === "function") {
      window.__llocgPersistDeckBuilderUi();
    }
  } catch (_) {
    /* noop */
  }
  if (hitId === "btn-reload-builder") {
    try {
      sessionStorage.setItem(STORAGE_BUILDER_UI_RESTORE_FLAG, "1");
    } catch (_) {
      /* noop */
    }
  }
  if (document.body.classList.contains("play-mode")) {
    try {
      if (typeof window.__llocgFlushVersusPlayPersist === "function") {
        window.__llocgFlushVersusPlayPersist();
      }
    } catch (_) {
      /* noop */
    }
  }
}

function clearPageReloadRestoreFlags() {
  try {
    sessionStorage.removeItem(STORAGE_PAGE_RELOAD_RESTORE_FLAG);
  } catch (_) {
    /* noop */
  }
}

/** 起動時の自動復元でメインスレッドが塞がるのを防ぐ（対戦ルーム文脈では盤面スナップショットを捨てる） */
function sanitizeBootSessionStorage() {
  var keepVersusInPlay = isPageReloadRestorePending();
  try {
    var rawVs = sessionStorage.getItem(STORAGE_VERSUS_ONLINE_SESSION);
    var hasVersusSession = false;
    if (rawVs) {
      try {
        var vs = JSON.parse(rawVs);
        if (vs && vs.v === 1 && vs.roomCode) {
          hasVersusSession = true;
          if (vs.inPlay && !keepVersusInPlay) {
            vs.inPlay = false;
            vs.savedAt = Date.now();
            sessionStorage.setItem(STORAGE_VERSUS_ONLINE_SESSION, JSON.stringify(vs));
          }
        }
      } catch (_) {
        /* noop */
      }
    }
    if (!hasVersusSession) {
      if (
        getRememberedVersusRoomCode() ||
        (typeof window !== "undefined" && window.__llocgVersusPendingLobbyRoom)
      ) {
        forgetVersusRoomPersistence();
      }
    } else if (!keepVersusInPlay) {
      clearPlayResumeStorage();
    }
    var rawPr = sessionStorage.getItem(STORAGE_PLAY_RESUME);
    if (rawPr && rawPr.length > 400000) {
      clearPlayResumeStorage();
    }
  } catch (_) {
    /* noop */
  }
}

/**
 * 直前のプレイ盤面がセッションにあればプレイ画面へ復帰する。
 * @returns {boolean} 復元を開始したか
 */
function tryResumePlaySession(viewDeck, viewGame) {
  try {
    const raw = sessionStorage.getItem(STORAGE_PLAY_RESUME);
    if (!raw) return false;
    if (raw.length > 600000) {
      clearPlayResumeStorage();
      return false;
    }
    const pr = JSON.parse(raw);
    if (
      !pr ||
      pr.v !== 1 ||
      !pr.board ||
      typeof pr.board !== "object" ||
      !pr.board.deckMeta ||
      typeof pr.board.deckMeta !== "object" ||
      !pr.board.deckMeta.activePlayDeckMap ||
      typeof pr.board.deckMeta.activePlayDeckMap !== "object"
    ) {
      return false;
    }
    const deckMap = normalizeDeckMapCounts(pr.board.deckMeta.activePlayDeckMap);
    const dm = pr.board.deckMeta;
    const resumeSeq = soloPlayStartSeq;
    showAppView("game");
    document.body.classList.add("play-mode");
    requestAnimationFrame(function () {
      setTimeout(function () {
        loadSimulatorModule()
          .then(function (sim) {
            if (resumeSeq !== soloPlayStartSeq) return;
            sim.mountSimulator(viewGame, deckMap, {
              onBackToDeck(opts) {
                teardownDeckPileLayoutWatchers();
                teardownActivePlayMountFromMain();
                clearPlayResumeStorage();
                showDeckBuilderView();
                document.body.classList.remove("play-mode");
                document.body.classList.remove("live-turn-pick-mode");
                document.body.classList.remove("zone-hints-visible");
                try {
                  if (typeof window.__llocgRestoreDeckBuilderUi === "function") {
                    window.__llocgRestoreDeckBuilderUi({ reopenCatalog: true });
                  }
                } catch (_) {
                  /* noop */
                }
              },
              deckRoleLabels: {
                keyCardNos: Array.isArray(dm.keyCardNos) ? dm.keyCardNos : [],
                keyCard2Nos: Array.isArray(dm.keyCard2Nos) ? dm.keyCard2Nos : [],
                keyCard3Nos: Array.isArray(dm.keyCard3Nos) ? dm.keyCard3Nos : [],
                middleCardNos: Array.isArray(dm.middleCardNos) ? dm.middleCardNos : [],
              },
              resumeFromStorage: true,
            });
          })
          .catch(function (err) {
            console.error(err);
            teardownDeckPileLayoutWatchers();
            clearPlayResumeStorage();
            document.body.classList.remove("play-mode");
            showDeckBuilderView();
            showToast("前回の盤面の復元に失敗しました。デッキ画面からやり直してください。");
          });
      }, 0);
    });
    return true;
  } catch (_) {
    return false;
  }
}

function hideBootToolbar() {
  const b = document.getElementById("boot-toolbar");
  if (b) b.hidden = true;
}

function showBootToolbar(msg) {
  const b = document.getElementById("boot-toolbar");
  if (b) b.hidden = false;
  const st = document.getElementById("load-status");
  if (st && msg) st.textContent = msg;
}

function showAppBootLoading() {
  const ov = document.getElementById("app-boot-overlay");
  if (ov) {
    ov.hidden = false;
    ov.setAttribute("aria-busy", "true");
  }
  const line = document.getElementById("app-boot-message");
  if (line) line.textContent = "カードデータベースを読み込んでいます・・・";
  document.body.classList.add("app-boot-loading");
}

function hideAppBootLoading() {
  const ov = document.getElementById("app-boot-overlay");
  if (ov) {
    ov.hidden = true;
    ov.removeAttribute("aria-busy");
  }
  const det = document.getElementById("app-boot-detail");
  if (det) det.textContent = "";
  document.body.classList.remove("app-boot-loading");
}

function enterVersusPlay(viewDeck, viewGame, payload) {
  if (payload.mode === "online") {
    markVersusSessionLobbyOnly();
  }
  if (payload.resumeFromStorage !== true) {
    clearPlayResumeStorage();
  }
  activeVersusRoomMounted = null;
  const deckMap = normalizeDeckMapCounts(payload.deckMap || {});
  if (!deckMap || !Object.keys(deckMap).length) {
    showToast("対戦用デッキを読み込めませんでした");
    return;
  }
  var sessionKey = payload.sessionKey || payload.roomCode || "local";
  if (activeVersusRoomMounted === sessionKey && !viewGame.hidden) return;
  activeVersusRoomMounted = sessionKey;
  try {
    prefetchDeckCardImagesFromMap(deckMap, getCard);
    if (
      (payload.mode === "localDual" || payload.mode === "localPractice") &&
      payload.opponentDeckMap
    ) {
      prefetchDeckCardImagesFromMap(
        normalizeDeckMapCounts(payload.opponentDeckMap || {}),
        getCard,
      );
    }
  } catch (_) {
    /* noop */
  }
  const bundle = loadDeckBundleFromStorage();
  if (payload.mode === "online") {
    persistVersusOnlineSession(payload.roomCode, payload.myRole, true);
    if (!payload.resumeFromStorage) clearPlayResumeStorage();
  } else {
    clearVersusOnlineSession();
    clearPlayResumeStorage();
  }
  const dlg = document.getElementById("dlg-versus-lobby");
  if (dlg && typeof dlg.close === "function") {
    try {
      dlg.close();
    } catch (_) {
      /* noop */
    }
  }
  showAppView("game");
  document.body.classList.add("play-mode");
  requestAnimationFrame(function () {
    setTimeout(function () {
      loadSimulatorModule()
        .then(function (sim) {
          if (typeof sim.teardownActivePlayMount === "function") {
            sim.teardownActivePlayMount();
          }
          var versusMatchArg =
            payload.mode === "localDual" || payload.mode === "localPractice"
              ? {
                  mode: payload.mode,
                  hostDeckMap: deckMap,
                  guestDeckMap: normalizeDeckMapCounts(payload.opponentDeckMap || {}),
                  hostDeckRoleLabels: {
                    keyCardNos: bundle.keyCardNos,
                    keyCard2Nos: bundle.keyCard2Nos,
                    keyCard3Nos: bundle.keyCard3Nos,
                    middleCardNos: bundle.middleCardNos,
                  },
                  guestDeckRoleLabels: payload.opponentDeckRoleLabels || {},
                  hostDeckLabel: payload.hostDeckLabel || "メインデッキ",
                  guestDeckLabel: payload.guestDeckLabel || "相手",
                }
              : {
                    mode: "online",
                    roomCode: payload.roomCode,
                    myRole: payload.myRole,
                    match: payload.match,
                  };
          sim.mountSimulator(viewGame, deckMap, {
            versusMatch: versusMatchArg,
            resumeFromStorage: payload.resumeFromStorage === true,
            onBackToDeck(opts) {
              teardownDeckPileLayoutWatchers();
              teardownActivePlayMountFromMain();
              clearPlayResumeStorage();
              var wasOnlineVersus =
                payload.mode === "online" &&
                payload.roomCode &&
                payload.myRole &&
                !!payload.myRole;
              if (opts && opts.leaveRoom === true) {
                teardownVersusModeSession();
                clearVersusOnlineSession();
                resetPlayFromVersusLeave();
                return;
              }
              if (wasOnlineVersus && !(opts && opts.leaveRoom === true)) {
                try {
                  if (typeof window.__llocgFlushVersusPlayPersist === "function") {
                    window.__llocgFlushVersusPlayPersist();
                  }
                } catch (_) {
                  /* noop */
                }
                persistVersusOnlineSession(payload.roomCode, payload.myRole, false);
                pauseVersusOnlineToLobby();
                teardownVersusModeSession({ skipLeaveRoom: true });
              } else {
                teardownVersusModeSession();
                clearVersusOnlineSession();
              }
              activeVersusRoomMounted = null;
              delete window.__llocgVersusPlayMounted;
            showDeckBuilderView();
            document.body.classList.remove("play-mode");
              document.body.classList.remove("play-versus-mode");
              document.body.classList.remove("live-turn-pick-mode");
              document.body.classList.remove("zone-hints-visible");
              syncDevGatedUiVisibility();
              try {
                if (typeof window.__llocgRestoreDeckBuilderUi === "function") {
                  window.__llocgRestoreDeckBuilderUi({ reopenCatalog: true });
                }
              } catch (_) {
                /* noop */
              }
            },
            deckRoleLabels: {
              keyCardNos: bundle.keyCardNos,
              keyCard2Nos: bundle.keyCard2Nos,
              keyCard3Nos: bundle.keyCard3Nos,
              middleCardNos: bundle.middleCardNos,
            },
          });
          window.__llocgVersusPlayMounted = sessionKey;
          syncDevGatedUiVisibility();
          showToast(
            payload.mode === "localPractice"
              ? "対戦練習: 上部の「〇〇に切替」で盤面をいつでも入れ替えられます"
              : payload.mode === "localDual"
                ? "1人対戦: 開幕マリガンから。ターン終了ボタンで盤面が切り替わります"
                : "オンライン対戦: 成功ライブ枚数は自動同期されます",
          );
        })
        .catch(function (err) {
          console.error(err);
          activeVersusRoomMounted = null;
          teardownDeckPileLayoutWatchers();
          document.body.classList.remove("play-mode");
          document.body.classList.remove("play-versus-mode");
          syncDevGatedUiVisibility();
          showDeckBuilderView();
          var errMsg = err && err.message ? String(err.message) : String(err || "");
          showToast(
            errMsg
              ? "対戦プレイ画面の初期化に失敗しました: " + errMsg
              : "対戦プレイ画面の初期化に失敗しました",
            { duration: 10000 },
          );
        });
    }, 0);
  });
}

function syncDevGatedUiVisibility() {
  var deckBingoBtn = document.getElementById("btn-bingo-derby");
  var playBingoBtn = document.getElementById("btn-bingo-derby-play");
  var versusBtn = document.getElementById("btn-start-versus");
  var admin = isSampleDevMode();
  var inPlay = document.body.classList.contains("play-mode");
  if (deckBingoBtn) deckBingoBtn.hidden = false;
  if (playBingoBtn) playBingoBtn.hidden = !inPlay;
  if (versusBtn) versusBtn.hidden = !admin;
}

window.__llocgSyncBingoDerbyButtonVisibility = syncDevGatedUiVisibility;
window.__llocgSyncVersusModeButtonVisibility = syncDevGatedUiVisibility;

function wireBingoDerbyButton() {
  function openBingoDerby() {
    try {
      if (!document.getElementById("view-bingo")) {
        showToast("ビンゴ機能を読み込めません。ページを再読込（Cmd+Shift+R）してください。");
        return;
      }
      showBingoView();
    } catch (err) {
      console.warn("[bingo] open failed:", err);
      showToast("ビンゴ画面を開けませんでした");
    }
  }
  ["btn-bingo-derby", "btn-bingo-derby-play"].forEach(function (id) {
    var btn = document.getElementById(id);
    if (!btn || btn.dataset.wired === "1") return;
    btn.dataset.wired = "1";
    btn.addEventListener("click", openBingoDerby);
  });
  syncDevGatedUiVisibility();
  if (!window.__llocgBingoDerbyViewSyncWired) {
    window.__llocgBingoDerbyViewSyncWired = true;
    window.addEventListener("llocg:viewchange", syncDevGatedUiVisibility);
  }
}

function wireWeakestConferenceButton() {
  var btn = document.getElementById("btn-weakest-conference");
  if (!btn || btn.dataset.wired === "1") return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", function () {
    try {
      if (!document.getElementById("view-weakest")) {
        showToast("最弱カード会議を読み込めません。ページを再読込（Cmd+Shift+R）してください。");
        return;
      }
      openWeakestConference();
    } catch (err) {
      console.warn("[weakest] open failed:", err);
      showToast("最弱カード会議を開けませんでした");
    }
  });
}

function wireTierListMakerButton() {
  var btn = document.getElementById("btn-tierlist-maker");
  if (!btn || btn.dataset.wired === "1") return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", function () {
    try {
      if (!document.getElementById("view-tierlist")) {
        showToast("ティアリストを読み込めません。ページを再読込（Cmd+Shift+R）してください。");
        return;
      }
      openTierListMaker();
    } catch (err) {
      console.warn("[tierlist] open failed:", err);
      showToast("ティアリストを開けませんでした");
    }
  });
}

function loadTournamentModule() {
  return import("./tournament.js?v=" + APP_MODULE_CACHE_BUST);
}

function wireBuzzwordAwardButton() {
  var btn = document.getElementById("btn-buzzword-award");
  if (!btn || btn.dataset.wired === "1") return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", function () {
    try {
      if (!document.getElementById("view-buzzword")) {
        showToast("流行語大賞を読み込めません。ページを再読込（Cmd+Shift+R）してください。");
        return;
      }
      openBuzzwordAward();
    } catch (err) {
      console.warn("[buzzword] open failed:", err);
      showToast("流行語大賞を開けませんでした");
    }
  });
}

function wireTournamentButton() {
  var btn = document.getElementById("btn-tournament");
  if (!btn || btn.dataset.wired === "1") return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", function () {
    if (!document.getElementById("view-tournament")) {
      showToast("トーナメント画面を読み込めません。ページを再読込（Cmd+Shift+R）してください。");
      return;
    }
    loadTournamentModule()
      .then(function (m) {
        if (m && typeof m.showTournamentView === "function") m.showTournamentView();
      })
      .catch(function (err) {
        console.warn("[tournament] open failed:", err);
        showToast("トーナメント画面を開けませんでした");
      });
  });
}

function startApp(viewDeck, viewGame, statusEl) {
  viewDeckRef = viewDeck;
  viewGameRef = viewGame;
  if (statusEl) statusEl.textContent = "";
  hideAppBootLoading();
  hideBootToolbar();
  if (!appStarted) {
    appStarted = true;
    try {
      prefetchGameStatusArtBundledEarly();
    } catch (_) {
      /* noop */
    }
    initDeckBuilder(viewDeck, {
      onNavigateDeckBrowse: function (mode) {
        showDeckBrowseView(mode);
      },
      onNavigateDeckBuilder: function () {
        showDeckBuilderView();
      },
      onStartGame: (deckMap, deckRoleLabels) => {
        markVersusSessionLobbyOnly();
        var map = normalizeDeckMapCounts(deckMap || {});
        var rolesExplicit = !!(deckRoleLabels && typeof deckRoleLabels === "object");
        if (!Object.keys(map).length) {
          if (rolesExplicit) {
            showToast("選択したデッキを読み込めませんでした");
            return;
          }
          map = normalizeDeckMapCounts(loadDeckBundleFromStorage().map || {});
        }
        if (!Object.keys(map).length) {
          showToast("メインデッキにカードを入れてからソロプレイを開始してください");
          return;
        }
        try {
          prefetchDeckCardImagesFromMap(map, getCard);
        } catch (_) {
          /* noop */
        }
        const bundle = rolesExplicit
          ? {
              keyCardNos: Array.isArray(deckRoleLabels.keyCardNos) ? deckRoleLabels.keyCardNos : [],
              keyCard2Nos: Array.isArray(deckRoleLabels.keyCard2Nos) ? deckRoleLabels.keyCard2Nos : [],
              keyCard3Nos: Array.isArray(deckRoleLabels.keyCard3Nos) ? deckRoleLabels.keyCard3Nos : [],
              middleCardNos: Array.isArray(deckRoleLabels.middleCardNos)
                ? deckRoleLabels.middleCardNos
                : [],
            }
          : loadDeckBundleFromStorage();
        const startSeq = ++soloPlayStartSeq;
        clearPlayResumeStorage();
        clearSoloPlaySessionPrefs();
        activeVersusRoomMounted = null;
        showAppView("game");
        document.body.classList.add("play-mode");
        document.body.classList.remove("play-versus-mode");
        requestAnimationFrame(function () {
          setTimeout(function () {
            loadSimulatorModule()
              .then(function (sim) {
                if (startSeq !== soloPlayStartSeq) return;
                if (typeof sim.teardownActivePlayMount === "function") {
                  sim.teardownActivePlayMount();
                }
                sim.mountSimulator(viewGame, map, {
                  resumeFromStorage: false,
                  onBackToDeck() {
                    teardownDeckPileLayoutWatchers();
                    teardownActivePlayMountFromMain();
                    clearPlayResumeStorage();
                    showDeckBuilderView();
                    document.body.classList.remove("play-mode");
                    document.body.classList.remove("live-turn-pick-mode");
                    document.body.classList.remove("zone-hints-visible");
                    syncDevGatedUiVisibility();
                    try {
                      if (typeof window.__llocgRestoreDeckBuilderUi === "function") {
                        window.__llocgRestoreDeckBuilderUi({ reopenCatalog: true });
                      }
                    } catch (_) {
                      /* noop */
                    }
                  },
                  deckRoleLabels: {
                    keyCardNos: bundle.keyCardNos,
                    keyCard2Nos: bundle.keyCard2Nos,
                    keyCard3Nos: bundle.keyCard3Nos,
                    middleCardNos: bundle.middleCardNos,
                  },
                });
                syncDevGatedUiVisibility();
              })
              .catch(function (err) {
                if (startSeq !== soloPlayStartSeq) return;
                console.error(err);
                teardownDeckPileLayoutWatchers();
                document.body.classList.remove("play-mode");
                document.body.classList.remove("live-turn-pick-mode");
                document.body.classList.remove("zone-hints-visible");
                showDeckBuilderView();
                showToast("プレイ画面の初期化に失敗しました。ページを再読み込みしてお試しください。");
              });
          }, 0);
        });
      },
    });
    /* エリア境界リサイズは起動を止めないよう遅延・動的 import（失敗してもデッキ画面は開く） */
    import("./areaResizers.js?v=" + APP_MODULE_CACHE_BUST)
      .then(function (m) {
        if (m && typeof m.initAreaResizers === "function") m.initAreaResizers();
      })
      .catch(function (err) {
        console.warn("[areaResizers] init failed:", err);
      });
    try {
      initDeckBrowsePage();
    } catch (err) {
      console.warn("[deckBrowse] init failed:", err);
    }
    try {
      initBingoDerby();
    } catch (err) {
      console.warn("[bingo] init failed:", err);
    }
    try {
      initBuzzwordAward();
    } catch (err) {
      console.warn("[buzzword] init failed:", err);
    }
    try {
      showDeckBuilderView();
    } catch (err) {
      console.warn("[viewNav] init failed:", err);
      if (viewDeck) viewDeck.hidden = false;
      if (viewGame) viewGame.hidden = true;
    }
    try {
      if (location.hash === "#buzzword") openBuzzwordAward();
    } catch (err) {
      console.warn("[buzzword] hash open failed:", err);
    }
    wireBingoDerbyButton();
    wireWeakestConferenceButton();
    wireTierListMakerButton();
    wireTournamentButton();
    wireBuzzwordAwardButton();
    /* 招待リンク（#weakest=CODE / #tierlist=CODE）で来たときに画面を出せるよう、初期ビュー確定後に呼ぶ */
    try {
      initWeakestConference();
    } catch (err) {
      console.warn("[weakest] init failed:", err);
    }
    try {
      initTierListMaker();
    } catch (err) {
      console.warn("[tierlist] init failed:", err);
    }
    import("./tournament.js?v=" + APP_MODULE_CACHE_BUST)
      .then(function (m) {
        if (m && typeof m.initTournament === "function") m.initTournament();
      })
      .catch(function (err) {
        console.warn("[tournament] init failed:", err);
      });
    resumeSessionsAfterBoot(viewDeck, viewGame);
  } else {
    location.reload();
  }
}

function resumeSessionsAfterBoot(viewDeck, viewGame) {
  sanitizeBootSessionStorage();
  var reloadSnap = isPageReloadRestorePending() ? readPageReloadSnapshot() : null;
  window.setTimeout(function () {
    var onEnterVersusPlay = null;
    if (reloadSnap && reloadSnap.view === "play" && reloadSnap.playVersus) {
      onEnterVersusPlay = function (payload) {
        payload.resumeFromStorage = true;
        enterVersusPlay(viewDeck, viewGame, payload);
      };
    }
    tryRestoreVersusOnlineSession(onEnterVersusPlay || function () {
      /* 起動時はプレイ画面へ入れない（ユーザーがロビー／プレイへ進む） */
    })
      .then(function (versusRestored) {
        if (reloadSnap && reloadSnap.view === "play" && !reloadSnap.playVersus && !versusRestored) {
          tryResumePlaySession(viewDeck, viewGame);
        }
        if (reloadSnap && reloadSnap.view === "deck") {
          try {
            if (typeof window.__llocgRestoreDeckBuilderUi === "function") {
              window.__llocgRestoreDeckBuilderUi({ reopenCatalog: true });
            }
          } catch (_) {
            /* noop */
          }
        }
        if (reloadSnap) {
          try {
            window.__llocgReloadSnapPending = reloadSnap;
          } catch (_) {
            /* noop */
          }
        }
        restorePageReloadDialogs(reloadSnap);
        clearPageReloadRestoreFlags();
        try {
          var pending =
            typeof window !== "undefined" && window.__llocgVersusPendingLobbyRoom
              ? String(window.__llocgVersusPendingLobbyRoom)
              : "";
          if (pending) {
            showToast(
              "ルーム " +
                pending +
                " の続きがあります。「対戦モード」→ ロビーで「対戦画面へ」を押してください。",
              { duration: 8000 },
            );
          }
        } catch (_) {
          /* noop */
        }
        window.__llocgVersusBootRestoreDone = true;
      })
      .catch(function () {
        if (reloadSnap && reloadSnap.view === "play" && !reloadSnap.playVersus) {
          tryResumePlaySession(viewDeck, viewGame);
        }
        clearPageReloadRestoreFlags();
        window.__llocgVersusBootRestoreDone = true;
      });
  }, 0);
}

/** オンライン対戦の復帰待ちがあるときはソロ用 STORAGE_PLAY_RESUME で上書きしない */
function readVersusOnlineSessionForResumeGate() {
  try {
    var raw = sessionStorage.getItem(STORAGE_VERSUS_ONLINE_SESSION);
    if (!raw) return false;
    var s = JSON.parse(raw);
    if (s && s.v === 1 && s.roomCode && s.inPlay === true) return true;
  } catch (_) {
    /* noop */
  }
  return false;
}

function tryLoadDatabase(viewDeck, viewGame, statusEl) {
  showAppBootLoading();
  Promise.all([
    loadCardDatabase(statusEl),
    initPublishedSampleRecipes().catch(function (e) {
      console.warn("[ll-ocg-tools] sample recipes init failed:", e);
    }),
  ])
    .then(() => {
      try {
        const b = loadDeckBundleFromStorage();
        prefetchDeckCardImagesFromMap(b.map || {}, getCard);
      } catch (_) {
        /* noop */
      }
      try {
        startApp(viewDeck, viewGame, statusEl);
      } catch (err) {
        console.error(err);
        hideAppBootLoading();
        showBootToolbar("初期化に失敗しました。再読込または再試行してください。");
      }
    })
    .catch((e) => {
      const msg = String(e.message || e);
      hideAppBootLoading();
      if (statusEl) statusEl.textContent = msg;
      showBootToolbar(msg);
    });
}

document.addEventListener("keydown", function (ev) {
  const t = ev.target;
  const inField =
    t &&
    ((t.closest && t.closest("input")) ||
      (t.closest && t.closest("textarea")) ||
      (t.closest && t.closest("select")));

  if (ev.key === "Escape") {
    const open = document.querySelector("dialog[open]");
    if (open) {
      ev.preventDefault();
      open.close();
    }
    return;
  }

  /* デッキ編集画面: / で検索フォーカス */
  if (
    !document.body.classList.contains("play-mode") &&
    !inField &&
    (ev.key === "/" || ev.key === "／")
  ) {
    ev.preventDefault();
    document.getElementById("search-text")?.focus();
    return;
  }

  if (!document.body.classList.contains("play-mode")) return;
  if (inField) return;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;

  if (ev.key === "u" || ev.key === "U") {
    ev.preventDefault();
    document.getElementById("btn-undo")?.click();
    return;
  }
  if (ev.key === "r" || ev.key === "R") {
    ev.preventDefault();
    document.getElementById("btn-redo")?.click();
    return;
  }
  if (ev.key === "?" || (ev.shiftKey && ev.key === "/")) {
    ev.preventDefault();
    const d = document.getElementById("dlg-help");
    if (d && typeof d.showModal === "function") d.showModal();
  }
});

const status = document.getElementById("load-status");
const viewDeck = document.getElementById("view-deck");
const viewGame = document.getElementById("view-game");

document.getElementById("boot-retry")?.addEventListener("click", () => {
  tryLoadDatabase(viewDeck, viewGame, status);
});

function wirePageReloadButtons() {
  if (typeof window !== "undefined" && window.__llocgPageReloadDelegated === "1") return;
  if (typeof window !== "undefined") window.__llocgPageReloadDelegated = "1";

  const doHardReload = (ev) => {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    const u = new URL(window.location.href);
    u.searchParams.set("_reload", String(Date.now()));
    window.location.replace(u.toString());
  };

  // プレイ画面初期化で DOM が差し替わると直接バインドが死ぬため document に委譲する
  document.addEventListener(
    "click",
    function (ev) {
      const t = ev.target;
      const el = t instanceof Element ? t : t && /** @type {Node} */ (t).parentElement;
      if (!el || typeof el.closest !== "function") return;
      const hit = el.closest("#btn-reload-builder, #btn-reload-play");
      if (!hit) return;
      persistStateBeforePageReload(hit.id);
      doHardReload(ev);
    },
    { capture: true },
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", wirePageReloadButtons);
} else {
  wirePageReloadButtons();
}

function initVersusModeEarly() {
  if (versusModeReady) return;
  versusModeReady = true;
  try {
    initVersusMode({
      onEnterVersusPlay: function (payload) {
        if (!appStarted) {
          showToast("カードデータの読み込み完了後に対戦を開始してください（あと数秒）", {
            duration: 5000,
          });
          return;
        }
        enterVersusPlay(viewDeck, viewGame, payload);
      },
      getCurrentDeckMap: function () {
        return loadDeckBundleFromStorage().map;
      },
    });
  } catch (err) {
    console.error("[versus] initVersusMode failed:", err);
    versusModeReady = false;
  }
}

function wireCloudAuthBar() {
  const bar = document.getElementById("cloud-auth-bar");
  const statusEl = document.getElementById("cloud-auth-status");
  const avatarEl = /** @type {HTMLImageElement|null} */ (
    document.getElementById("cloud-auth-avatar")
  );
  const signInBtn = document.getElementById("cloud-auth-signin");
  const signOutBtn = document.getElementById("cloud-auth-signout");
  const playerNameWrap = document.getElementById("player-display-name-wrap");
  const playerNameInput = /** @type {HTMLInputElement|null} */ (
    document.getElementById("input-player-display-name")
  );
  if (!bar || !signInBtn || !signOutBtn) return;
  if (playerNameInput && playerNameInput.dataset.wiredDisplayName !== "1") {
    playerNameInput.dataset.wiredDisplayName = "1";
    playerNameInput.value = getPlayerDisplayName();
    playerNameInput.addEventListener("change", function () {
      setPlayerDisplayName(playerNameInput.value);
    });
    playerNameInput.addEventListener("blur", function () {
      setPlayerDisplayName(playerNameInput.value);
    });
  }
  signInBtn.addEventListener("click", () => {
    signInWithGoogle();
  });
  signOutBtn.addEventListener("click", () => {
    signOutCloud();
  });

  /* Firebase 初期化前に直近ログインのキャッシュがあれば、ログインバーを即時表示して
     仮にログイン中の名前を出す。初期化後に onCloudUserChange で正式な値で上書きされる。 */
  bar.hidden = false;

  function paintAuthBar(user) {
    const effective = user || getEffectiveCloudUser();
    if (!isCloudSyncAvailable() && !effective) {
      if (statusEl) statusEl.textContent = "未ログイン";
      signInBtn.hidden = false;
      signOutBtn.hidden = true;
      if (!isCloudAuthEnvironmentSupported()) {
        signInBtn.title = "オフラインアプリではポップアップで Google ログインします";
      } else {
        signInBtn.title = "Google でログイン";
      }
      return;
    }
    bar.hidden = false;
    if (effective) {
      if (playerNameWrap) playerNameWrap.hidden = false;
      if (playerNameInput && document.activeElement !== playerNameInput) {
        var savedName = getPlayerDisplayName();
        if (savedName) playerNameInput.value = savedName;
      }
      if (statusEl) {
        var label = effective.displayName || effective.email || "ログイン中";
        statusEl.textContent = user ? label : label + "（復元中）";
      }
      if (avatarEl) {
        if (effective.photoURL) {
          avatarEl.src = effective.photoURL;
          avatarEl.hidden = false;
        } else {
          avatarEl.removeAttribute("src");
          avatarEl.hidden = true;
        }
      }
      signInBtn.hidden = true;
      signOutBtn.hidden = false;
    } else {
      if (playerNameWrap) playerNameWrap.hidden = true;
      if (statusEl) statusEl.textContent = "未ログイン";
      if (avatarEl) {
        avatarEl.removeAttribute("src");
        avatarEl.hidden = true;
      }
      signInBtn.hidden = false;
      signOutBtn.hidden = true;
    }
  }

  paintAuthBar(getEffectiveCloudUser());

  initCloudAuthIfConfigured()
    .then((ok) => {
      if (!ok) return;
      bar.hidden = false;
      return ensureGoogleSession();
    })
    .then(function () {
      paintAuthBar(getCurrentCloudUser());
    })
    .catch((err) => {
      console.warn("[main] cloudAuth init failed:", err);
    });

  onCloudUserChange((user) => {
    paintAuthBar(user);
  });
}

function wireAppDialogBackdropClicks() {
  document.querySelectorAll("dialog.app-dialog").forEach(function (dlg) {
    if (dlg.dataset.backdropWired === "1") return;
    dlg.dataset.backdropWired = "1";
    dlg.addEventListener("click", function (ev) {
      if (ev.target !== dlg) return;
      if (document.body.classList.contains("play-mode")) {
        if (dlg.id === "dlg-versus-lobby") {
          try {
            dlg.close();
          } catch (_) {
            /* noop */
          }
          return;
        }
        if (
          typeof window.__llocgDialogSupportsBoardPeek === "function" &&
          window.__llocgDialogSupportsBoardPeek(dlg) &&
          typeof window.__llocgPeekBoardFromDialog === "function"
        ) {
          ev.preventDefault();
          ev.stopPropagation();
          window.__llocgPeekBoardFromDialog(dlg);
          return;
        }
      }
      try {
        dlg.close();
      } catch (_) {
        /* noop */
      }
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", function () {
    wireCloudAuthBar();
    wireAppDialogBackdropClicks();
    wireBingoDerbyButton();
    wirePageZoomControl();
  });
} else {
  wireCloudAuthBar();
  wireAppDialogBackdropClicks();
  wireBingoDerbyButton();
  wirePageZoomControl();
}

initVersusModeEarly();

window.addEventListener("pagehide", function () {
  try {
    if (document.body.classList.contains("play-mode")) {
      persistPageReloadSnapshot();
      if (typeof window.__llocgFlushVersusPlayPersist === "function") {
        window.__llocgFlushVersusPlayPersist();
      }
    }
  } catch (_) {
    /* noop */
  }
  if (!document.body.classList.contains("play-versus-mode")) return;
  teardownVersusModeSession({ skipLeaveRoom: true });
});

tryLoadDatabase(viewDeck, viewGame, status);
