// ============================================================================
// Обёртка над Telegram WebApp SDK
// - ready(), expand()
// - Подписка на смену темы (themeChanged) и safeAreaInset / contentSafeAreaInset
// - Системные MainButton, SecondaryButton, BackButton
// - HapticFeedback
// - initDataUnsafe используется ТОЛЬКО для имени и аватара (не для авторизации)
// ============================================================================

const tg = window.Telegram?.WebApp || null;
const isTelegram = Boolean(tg && tg.initData && tg.initData.length > 0);

let currentMainHandler = null;
let currentSecondaryHandler = null;
let currentBackHandler = null;

function applySafeAreas() {
  if (!tg) return;
  const root = document.documentElement;
  const safe = tg.safeAreaInset || {};
  const content = tg.contentSafeAreaInset || {};
  root.style.setProperty("--tg-safe-top", `${safe.top || 0}px`);
  root.style.setProperty("--tg-safe-bottom", `${safe.bottom || 0}px`);
  root.style.setProperty("--tg-content-top", `${content.top || 0}px`);
  root.style.setProperty("--tg-content-bottom", `${content.bottom || 0}px`);
}

function applyTheme() {
  if (!tg || !tg.themeParams) return;
  const tp = tg.themeParams;
  const root = document.documentElement;
  if (tp.bg_color) root.style.setProperty("--tg-theme-bg-color", tp.bg_color);
  if (tp.secondary_bg_color) root.style.setProperty("--tg-theme-secondary-bg-color", tp.secondary_bg_color);
  if (tp.section_bg_color) root.style.setProperty("--tg-theme-section-bg-color", tp.section_bg_color);
  if (tp.text_color) root.style.setProperty("--tg-theme-text-color", tp.text_color);
  if (tp.hint_color) root.style.setProperty("--tg-theme-hint-color", tp.hint_color);
  if (tp.link_color) root.style.setProperty("--tg-theme-link-color", tp.link_color);
  if (tp.button_color) root.style.setProperty("--tg-theme-button-color", tp.button_color);
  if (tp.button_text_color) root.style.setProperty("--tg-theme-button-text-color", tp.button_text_color);
  if (tp.destructive_text_color) root.style.setProperty("--tg-theme-destructive-text-color", tp.destructive_text_color);
}

export function initTelegram() {
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    applyTheme();
    applySafeAreas();

    tg.onEvent("themeChanged", applyTheme);
    tg.onEvent("safeAreaChanged", applySafeAreas);
    tg.onEvent("contentSafeAreaChanged", applySafeAreas);
    tg.onEvent("viewportChanged", () => {
      applySafeAreas();
      if (tg.viewportStableHeight) {
        document.documentElement.style.setProperty("--tg-viewport-h", `${tg.viewportStableHeight}px`);
      }
    });
  } catch (e) {
    console.warn("Telegram SDK init warning:", e);
  }
}

export function isInsideTelegram() {
  return isTelegram;
}

export function getRawInitData() {
  return tg?.initData || "";
}

// ТОЛЬКО для отображения имени и аватара (НЕ для авторизации!)
export function getUnsafeDisplayInfo() {
  const u = tg?.initDataUnsafe?.user;
  if (!u) return null;
  const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username || null;
  return {
    display_name: name,
    avatar_url: u.photo_url || null,
  };
}

export const haptic = {
  impact(style = "light") {
    try { tg?.HapticFeedback?.impactOccurred(style); } catch {}
  },
  notify(type = "success") {
    try { tg?.HapticFeedback?.notificationOccurred(type); } catch {}
  },
  select() {
    try { tg?.HapticFeedback?.selectionChanged(); } catch {}
  },
};

function renderFallbackButtons(mainCfg, secondaryCfg) {
  const box = document.getElementById("fallback-tg-buttons");
  if (!box) return;
  if (isTelegram || (!mainCfg && !secondaryCfg)) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  box.innerHTML = "";
  if (secondaryCfg) {
    const sBtn = document.createElement("button");
    sBtn.type = "button";
    sBtn.className = "btn btn-soft";
    sBtn.style.flex = "1";
    sBtn.textContent = secondaryCfg.text;
    sBtn.onclick = secondaryCfg.onClick;
    box.appendChild(sBtn);
  }
  if (mainCfg) {
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "btn btn-primary";
    mBtn.style.flex = "2";
    mBtn.textContent = mainCfg.text;
    mBtn.onclick = mainCfg.onClick;
    box.appendChild(mBtn);
  }
}

export function setSystemButtons({ main = null, secondary = null, back = null } = {}) {
  const appEl = document.getElementById("app");
  const bottomNav = document.getElementById("bottom-nav");
  const hasBottomAction = Boolean(main || secondary);

  if (appEl) appEl.classList.toggle("main-btn-active", hasBottomAction);
  if (bottomNav) bottomNav.classList.toggle("hidden", hasBottomAction);

  // BackButton
  if (tg?.BackButton) {
    if (currentBackHandler) {
      tg.BackButton.offClick(currentBackHandler);
      currentBackHandler = null;
    }
    if (back) {
      currentBackHandler = back;
      tg.BackButton.onClick(back);
      tg.BackButton.show();
    } else {
      tg.BackButton.hide();
    }
  }

  // MainButton
  if (tg?.MainButton) {
    if (currentMainHandler) {
      tg.MainButton.offClick(currentMainHandler);
      currentMainHandler = null;
    }
    if (main) {
      currentMainHandler = main.onClick;
      tg.MainButton.setText(main.text);
      if (main.color) tg.MainButton.color = main.color;
      tg.MainButton.onClick(main.onClick);
      tg.MainButton.show();
    } else {
      tg.MainButton.hide();
    }
  }

  // SecondaryButton (доступна в Bot API 7.10+)
  if (tg?.SecondaryButton) {
    if (currentSecondaryHandler) {
      tg.SecondaryButton.offClick(currentSecondaryHandler);
      currentSecondaryHandler = null;
    }
    if (secondary) {
      currentSecondaryHandler = secondary.onClick;
      tg.SecondaryButton.setText(secondary.text);
      tg.SecondaryButton.onClick(secondary.onClick);
      tg.SecondaryButton.show();
    } else {
      tg.SecondaryButton.hide();
    }
  }

  renderFallbackButtons(main, secondary);
}

export function confirmDialog(message) {
  return new Promise((resolve) => {
    if (tg?.showConfirm) {
      try {
        tg.showConfirm(message, (ok) => resolve(Boolean(ok)));
        return;
      } catch {}
    }
    resolve(window.confirm(message));
  });
}
