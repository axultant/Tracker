// ============================================================================
// Главный UI-контроллер Telegram Mini App (4 экрана + Bottom Sheets)
// ============================================================================
import { GRADIENTS, EMOJIS, CURRENCIES, TIMEZONES, BADGE_CATALOG } from "./config.js";
import { initTelegram, haptic, setSystemButtons, confirmDialog } from "./telegram.js";
import { launchConfetti } from "./confetti.js";
import {
  getLevelInfo,
  getGraceStatus,
  getGoalProgress,
  getLast30Days,
  formatShortDate,
  formatMoney,
  computeStreaks,
} from "./logic.js";
import { store } from "./store.js";

const rootEl = document.getElementById("screen-root");
const bannerEl = document.getElementById("status-banner");
const sheetBackdrop = document.getElementById("sheet-backdrop");
const sheetContent = document.getElementById("sheet-content");
const toastContainer = document.getElementById("toast-container");

let route = { name: "home", goalId: null };

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(text, { onUndo = null } = {}) {
  const el = document.createElement("div");
  el.className = "toast";

  const span = document.createElement("span");
  span.style.flex = "1";
  span.textContent = text;
  el.appendChild(span);

  if (onUndo) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-undo-btn";
    btn.textContent = "Отменить";
    btn.addEventListener("click", () => {
      onUndo();
      el.remove();
    });
    el.appendChild(btn);
  }

  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), onUndo ? 5000 : 2600);
}

function openSheet(html, onBind) {
  sheetContent.innerHTML = html;
  sheetBackdrop.classList.remove("hidden");
  sheetBackdrop.setAttribute("aria-hidden", "false");
  if (onBind) onBind(sheetContent);
}

function closeSheet() {
  sheetBackdrop.classList.add("hidden");
  sheetBackdrop.setAttribute("aria-hidden", "true");
  sheetContent.innerHTML = "";
}

sheetBackdrop.addEventListener("click", (e) => {
  if (e.target === sheetBackdrop) closeSheet();
});

function navigate(name, goalId = null) {
  route = { name, goalId };
  rootEl.scrollTop = 0;
  render();
}

function updateBanner() {
  if (!store.isOnline) {
    bannerEl.className = "status-banner";
    bannerEl.textContent = "Нет сети — изменения сохраняются локально";
    return;
  }
  if (store.isSyncing) {
    bannerEl.className = "status-banner info";
    bannerEl.textContent = "Синхронизация данных…";
    return;
  }
  if (store.cloudStatus === "error" && store.cloudError) {
    bannerEl.className = "status-banner danger";
    bannerEl.textContent = `Облако недоступно: ${store.cloudError}`;
    return;
  }
  if (store.state.lastRecalcDeducted > 0) {
    bannerEl.className = "status-banner danger";
    bannerEl.textContent = `За паузу списано очков: −${store.state.lastRecalcDeducted}. Сделайте действие!`;
    return;
  }
  bannerEl.className = "status-banner hidden";
}

function celebrateNewBadges(newBadges) {
  if (!newBadges || newBadges.length === 0) return;
  for (const b of newBadges) {
    showToast(`Новый бейдж: ${b.emoji} ${b.title}!`);
  }
}

// ============================================================================
// ЭКРАН 1: ГЛАВНАЯ
// ============================================================================
function renderHome() {
  setSystemButtons({ main: null, secondary: null, back: null });
  updateNavActive("home");

  const today = store.getToday();
  const goals = store.state.goals;
  const totalPoints = goals.reduce((s, g) => s + (g.points || 0), 0);
  const overallLvl = getLevelInfo(totalPoints);
  const streaks = computeStreaks(store.state.actions, today);

  const cardsHtml = goals.length === 0
    ? `
      <div class="empty-state">
        <div class="empty-emoji">🚀</div>
        <h2 style="margin:0 0 6px;font-size:20px;">Поставьте первую цель</h2>
        <p style="margin:0 0 18px;color:var(--hint);font-size:14px;">
          Каждое действие даёт +1 очко. Пауза 1–3 дня безопасна, а с 4-го дня очки начинают таять.
        </p>
        <button type="button" class="btn btn-primary" id="empty-create-btn">Создать первую цель</button>
      </div>
    `
    : `<div class="goals-list">${goals.map((g) => renderGoalCard(g, today)).join("")}</div>`;

  rootEl.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Мои цели</h1>
        <p class="page-subtitle">Уровень ${overallLvl.level} · ${overallLvl.title}</p>
      </div>
    </div>

    <div class="summary-strip">
      <div class="summary-pill">
        <div class="summary-value">⭐ ${totalPoints}</div>
        <div class="summary-label">Всего очков</div>
      </div>
      <div class="summary-pill">
        <div class="summary-value">🔥 ${streaks.current}</div>
        <div class="summary-label">Серия дней</div>
      </div>
      <div class="summary-pill">
        <div class="summary-value">🎯 ${goals.length}</div>
        <div class="summary-label">Целей</div>
      </div>
    </div>

    ${cardsHtml}
  `;

  rootEl.querySelector("#empty-create-btn")?.addEventListener("click", () => {
    haptic.impact("light");
    navigate("form", null);
  });

  rootEl.querySelectorAll(".goal-card").forEach((card) => {
    const gid = card.dataset.goalId;
    card.addEventListener("click", (e) => {
      if (e.target.closest(".quick-plus-btn")) return;
      haptic.select();
      navigate("detail", gid);
    });
  });

  rootEl.querySelectorAll(".quick-plus-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const gid = btn.dataset.goalId;
      const goal = store.state.goals.find((g) => g.id === gid);
      if (!goal) return;
      handleQuickAction(goal);
    });
  });
}

function renderGoalCard(goal, today) {
  const lvl = getLevelInfo(goal.points);
  const grace = getGraceStatus(goal, today);
  const prog = getGoalProgress(goal, store.state.subgoals);
  const gradClass = `grad-${goal.gradient || "sunset"}`;
  const graceClass = grace.kind === "penalty" ? "penalty" : grace.kind === "ok" ? "ok" : "";
  const doneToday = store.hasActionToday(goal.id);
  const isRegularDone = goal.goal_type !== "money" && doneToday;
  const btnText = goal.goal_type === "money" ? `+${esc(goal.currency)}` : (doneToday ? "✓" : "+1");

  return `
    <article class="goal-card ${gradClass}" data-goal-id="${esc(goal.id)}">
      <div class="goal-card-top">
        <div class="goal-card-head">
          <div class="goal-emoji">${esc(goal.emoji)}</div>
          <div class="goal-title-wrap">
            <h2 class="goal-title">${esc(goal.title)}</h2>
            <div class="goal-meta">
              <span>Ур. ${lvl.level} · ${lvl.title}</span>
              ${goal.deadline ? `<span>📅 до ${formatShortDate(goal.deadline)}</span>` : ""}
            </div>
          </div>
        </div>
        <button type="button" class="quick-plus-btn ${isRegularDone ? "done" : ""}" data-goal-id="${esc(goal.id)}" aria-label="${isRegularDone ? "Отменить сегодняшнее +1" : "Быстрое действие"}">
          ${btnText}
        </button>
      </div>

      <div class="goal-progress-wrap">
        <div class="goal-progress-labels">
          <span>${esc(prog.label)}</span>
          <span>${esc(prog.sublabel)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" style="width:${prog.percent}%"></div>
        </div>
      </div>

      <div class="goal-card-footer">
        <span class="grace-pill ${graceClass}">${esc(grace.text)}</span>
        <span class="points-badge">⭐ ${goal.points}</span>
      </div>
    </article>
  `;
}

async function handleUndoToday(goal) {
  const ok = await confirmDialog(`Отменить сегодняшнее +1 по цели «${goal.title}»?`);
  if (!ok) return;
  if (store.undoTodayAction(goal.id)) {
    haptic.impact("light");
    showToast("Сегодняшнее +1 отменено");
  }
}

function handleQuickAction(goal) {
  if (goal.goal_type === "money") {
    openDepositSheet(goal);
    return;
  }
  if (store.hasActionToday(goal.id)) {
    handleUndoToday(goal);
    return;
  }
  if (goal.mode === "subgoals") {
    openActionSheet(goal);
    return;
  }
  // Режим «Оставить целой» — мгновенное +1 (с возможностью отменить)
  const res = store.recordAction(goal.id, { text: "Быстрое действие +1" });
  if (res?.alreadyDoneToday) {
    showToast("За сегодня очко уже добавлено");
    return;
  }
  haptic.impact("medium");
  launchConfetti(res?.leveledUp ? "celebration" : "normal");
  showToast(res?.leveledUp ? `Новый уровень ${res.newLevel}! 🎉` : "+1 очко засчитано!", {
    onUndo: () => {
      store.undoTodayAction(goal.id);
      haptic.impact("light");
      showToast("Действие отменено");
    },
  });
  celebrateNewBadges(res?.newBadges);
}

// ============================================================================
// ЭКРАН 2: ЭКРАН ЦЕЛИ
// ============================================================================
function renderDetail(goalId) {
  const goal = store.state.goals.find((g) => g.id === goalId);
  if (!goal) {
    navigate("home");
    return;
  }

  const today = store.getToday();
  const lvl = getLevelInfo(goal.points);
  const grace = getGraceStatus(goal, today);
  const subgoals = store.state.subgoals
    .filter((s) => s.goal_id === goal.id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const actions = store.state.actions.filter((a) => a.goal_id === goal.id);
  const moneyEntries = store.state.money_entries.filter((m) => m.goal_id === goal.id);

  const doneToday = store.hasActionToday(goal.id);

  // Системные кнопки Telegram: MainButton + SecondaryButton + BackButton
  setSystemButtons({
    main: {
      text: goal.goal_type === "money"
        ? "Добавить сумму"
        : (doneToday ? "Отменить +1 за сегодня" : "Добавить действие (+1)"),
      onClick: () => {
        haptic.impact("light");
        if (goal.goal_type === "money") openDepositSheet(goal);
        else if (doneToday) handleUndoToday(goal);
        else openActionSheet(goal);
      },
    },
    secondary: {
      text: "Редактировать",
      onClick: () => {
        haptic.select();
        navigate("form", goal.id);
      },
    },
    back: () => {
      haptic.select();
      navigate("home");
    },
  });

  const gradClass = `grad-${goal.gradient || "sunset"}`;
  const graceClass = grace.kind === "penalty" ? "penalty" : grace.kind === "ok" ? "ok" : "";

  // Блок денежной цели
  let moneySection = "";
  if (goal.goal_type === "money") {
    const target = Number(goal.target_amount || 0);
    const current = Number(goal.current_amount || 0);
    const pct = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;
    const left = Math.max(0, target - current);

    moneySection = `
      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">💰 Финансовый прогресс</h3>
          <button type="button" class="btn btn-soft btn-sm" id="adjust-balance-btn">Скорректировать</button>
        </div>
        <div class="money-amount-big">${formatMoney(current, goal.currency)}</div>
        <div class="money-sub">
          Цель: ${formatMoney(target, goal.currency)} · ${pct}% · ${left > 0 ? `осталось ${formatMoney(left, goal.currency)}` : "достигнуто! 🎉"}
        </div>
        <div class="progress-track dark" style="margin:12px 0;">
          <div class="progress-fill accent" style="width:${pct}%"></div>
        </div>
        <div style="font-size:12px;color:var(--hint);">
          ${goal.award_point_on_deposit ? "Каждое пополнение даёт +1 очко." : "Очки за пополнение отключены в настройках."}
          Ручная корректировка очков не даёт.
        </div>
        ${moneyEntries.length > 0 ? `
          <div class="history-list" style="margin-top:12px;">
            ${moneyEntries.slice(0, 15).map((m) => `
              <div class="history-row">
                <div>
                  <div class="history-text">${esc(m.note || (m.entry_type === "adjustment" ? "Корректировка" : "Пополнение"))}</div>
                  <div class="history-date">${formatShortDate(m.entry_date)} · баланс ${formatMoney(m.balance_after, goal.currency)}</div>
                </div>
                <span class="delta-chip ${m.entry_type === "adjustment" ? "neu" : "pos"}">
                  ${m.amount >= 0 ? "+" : ""}${formatMoney(m.amount, goal.currency)}
                </span>
              </div>
            `).join("")}
          </div>
        ` : ""}
      </section>
    `;
  }

  // Блок подцелей (если режим 'subgoals')
  let subgoalsSection = "";
  if (goal.mode === "subgoals") {
    const doneCount = subgoals.filter((s) => s.is_completed).length;
    const pct = subgoals.length > 0 ? Math.round((doneCount / subgoals.length) * 100) : 0;
    subgoalsSection = `
      <section class="section-card">
        <div class="section-header">
          <h3 class="section-title">🧩 ${goal.goal_type === "money" ? "Этапы-суммы" : "Подцели"} (${doneCount}/${subgoals.length})</h3>
          <button type="button" class="btn btn-soft btn-sm" id="add-subgoal-btn">＋ Добавить</button>
        </div>
        <div class="progress-track dark" style="margin-bottom:12px;">
          <div class="progress-fill accent" style="width:${pct}%"></div>
        </div>
        ${subgoals.length === 0 ? `<p style="margin:0;color:var(--hint);font-size:13px;">Добавьте подцели, чтобы отслеживать прогресс по шагам.</p>` : `
          <div class="subgoal-list">
            ${subgoals.map((sg, idx) => `
              <div class="subgoal-item ${sg.is_completed ? "completed" : ""}" data-sg-id="${esc(sg.id)}">
                <button type="button" class="subgoal-check" data-action="toggle" aria-label="Отметить">
                  <span class="subgoal-check-box">${sg.is_completed ? "✓" : ""}</span>
                </button>
                <div class="subgoal-body">
                  <div class="subgoal-title">
                    ${esc(sg.title)}
                    ${sg.target_amount ? `<span style="color:var(--link);font-size:12px;"> (${formatMoney(sg.target_amount, goal.currency)})</span>` : ""}
                  </div>
                  ${sg.note ? `<div class="subgoal-note">${esc(sg.note)}</div>` : ""}
                </div>
                <div class="subgoal-controls">
                  ${idx > 0 ? `<button type="button" class="icon-btn" data-action="up" aria-label="Вверх">↑</button>` : ""}
                  ${idx < subgoals.length - 1 ? `<button type="button" class="icon-btn" data-action="down" aria-label="Вниз">↓</button>` : ""}
                  <button type="button" class="icon-btn" data-action="edit" aria-label="Редактировать">✎</button>
                  <button type="button" class="icon-btn" data-action="delete" aria-label="Удалить">✕</button>
                </div>
              </div>
            `).join("")}
          </div>
        `}
      </section>
    `;
  }

  // Тепловая карта за 30 дней
  const days30 = getLast30Days(today);
  const dayStats = {};
  for (const a of actions) {
    if (!dayStats[a.action_date]) dayStats[a.action_date] = { pos: 0, neg: 0 };
    if (a.delta > 0) dayStats[a.action_date].pos += 1;
    else dayStats[a.action_date].neg += 1;
  }

  const heatmapCells = days30.map((d) => {
    const st = dayStats[d];
    let cls = "";
    if (st?.pos >= 3) cls = "lvl-3";
    else if (st?.pos === 2) cls = "lvl-2";
    else if (st?.pos === 1) cls = "lvl-1";
    else if (st?.neg > 0) cls = "penalty";
    const isToday = d === today ? "today" : "";
    const dayNum = Number(d.slice(8, 10));
    return `<div class="heat-cell ${cls} ${isToday}" title="${formatShortDate(d)}">${dayNum}</div>`;
  }).join("");

  rootEl.innerHTML = `
    <div class="detail-hero ${gradClass}">
      <div class="detail-hero-top">
        <div class="detail-hero-emoji">${esc(goal.emoji)}</div>
        <div>
          <h1 class="detail-hero-title">${esc(goal.title)}</h1>
          <div style="margin-top:6px;">
            <span class="grace-pill ${graceClass}">${esc(grace.text)}</span>
          </div>
        </div>
      </div>
      ${goal.description ? `<p class="detail-hero-desc">${esc(goal.description)}</p>` : ""}

      <div class="detail-stats-row">
        <div class="detail-stat-box">
          <div class="detail-stat-num">⭐ ${goal.points}</div>
          <div class="detail-stat-lbl">Очки</div>
        </div>
        <div class="detail-stat-box">
          <div class="detail-stat-num">Ур. ${lvl.level}</div>
          <div class="detail-stat-lbl">${lvl.title}</div>
        </div>
        <div class="detail-stat-box">
          <div class="detail-stat-num">${goal.deadline ? formatShortDate(goal.deadline) : "∞"}</div>
          <div class="detail-stat-lbl">Дедлайн</div>
        </div>
      </div>
    </div>

    ${moneySection}
    ${subgoalsSection}

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">📅 Активность за 30 дней</h3>
      </div>
      <div class="heatmap-grid">${heatmapCells}</div>
      <div class="heatmap-legend">
        <span>30 дней назад</span>
        <span>🟢 действия · 🔴 штраф</span>
        <span>Сегодня</span>
      </div>
    </section>

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">📜 История очков (${actions.length})</h3>
      </div>
      ${actions.length === 0 ? `<p style="margin:0;color:var(--hint);font-size:13px;">Записей пока нет. Нажмите «Добавить действие» внизу!</p>` : `
        <div class="history-list">
          ${actions.slice(0, 40).map((a) => {
    const sg = a.subgoal_id ? subgoals.find((s) => s.id === a.subgoal_id) : null;
    const canUndo = a.action_date === today && a.delta > 0;
    return `
              <div class="history-row">
                <div>
                  <div class="history-text">${esc(a.text)}</div>
                  <div class="history-date">
                    ${formatShortDate(a.action_date)}${sg ? ` · 🧩 ${esc(sg.title)}` : ""}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="delta-chip ${a.delta > 0 ? "pos" : "neg"}">
                    ${a.delta > 0 ? "+1" : "−1"}
                  </span>
                  ${canUndo ? `<button type="button" class="icon-btn" data-undo-today="1" aria-label="Отменить сегодняшнее +1" title="Отменить">✕</button>` : ""}
                </div>
              </div>
            `;
  }).join("")}
        </div>
      `}
    </section>
  `;

  // Обработчики на экране цели
  rootEl.querySelectorAll("[data-undo-today]").forEach((btn) => {
    btn.addEventListener("click", () => handleUndoToday(goal));
  });

  rootEl.querySelector("#adjust-balance-btn")?.addEventListener("click", () => {
    haptic.select();
    openAdjustBalanceSheet(goal);
  });

  rootEl.querySelector("#add-subgoal-btn")?.addEventListener("click", () => {
    haptic.select();
    openSubgoalSheet(goal, null);
  });

  rootEl.querySelectorAll(".subgoal-item").forEach((item) => {
    const sgId = item.dataset.sgId;
    const sg = subgoals.find((s) => s.id === sgId);
    if (!sg) return;

    item.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const act = btn.dataset.action;

      if (act === "toggle") {
        const nextDone = !sg.is_completed;
        const res = store.updateSubgoal(sg.id, {
          is_completed: nextDone,
          completed_at: nextDone ? new Date().toISOString() : null,
        });
        if (nextDone) {
          const allDone = store.state.subgoals
            .filter((s) => s.goal_id === goal.id)
            .every((s) => s.is_completed);
          haptic.notify("success");
          launchConfetti(allDone ? "celebration" : "bonus");
          showToast(allDone ? "Все подцели выполнены! 🏆" : "Подцель завершена! 🎉");
          celebrateNewBadges(res?.newBadges);
        } else {
          haptic.select();
        }
      } else if (act === "up") {
        haptic.select();
        store.moveSubgoal(goal.id, sg.id, -1);
      } else if (act === "down") {
        haptic.select();
        store.moveSubgoal(goal.id, sg.id, 1);
      } else if (act === "edit") {
        haptic.select();
        openSubgoalSheet(goal, sg);
      } else if (act === "delete") {
        const ok = await confirmDialog(`Удалить подцель «${sg.title}»?`);
        if (ok) {
          haptic.impact("light");
          store.deleteSubgoal(sg.id);
        }
      }
    });
  });
}

// ============================================================================
// ЭКРАН 3: СОЗДАНИЕ И РЕДАКТИРОВАНИЕ ЦЕЛИ
// ============================================================================
function renderGoalForm(goalId = null) {
  const existing = goalId ? store.state.goals.find((g) => g.id === goalId) : null;
  const draft = {
    title: existing?.title || "",
    description: existing?.description || "",
    emoji: existing?.emoji || "🎯",
    gradient: existing?.gradient || "sunset",
    deadline: existing?.deadline || "",
    goal_type: existing?.goal_type || "regular",
    mode: existing?.mode || "whole",
    target_amount: existing?.target_amount ?? "",
    current_amount: existing?.current_amount ?? 0,
    currency: existing?.currency || "₸",
    award_point_on_deposit: existing ? existing.award_point_on_deposit !== false : true,
  };

  function submitForm() {
    const titleEl = rootEl.querySelector("#f-title");
    const title = titleEl?.value.trim() || "";
    if (!title) {
      haptic.notify("error");
      showToast("Введите название цели");
      titleEl?.focus();
      return;
    }

    const payload = {
      title,
      description: rootEl.querySelector("#f-desc")?.value.trim() || "",
      emoji: draft.emoji,
      gradient: draft.gradient,
      deadline: rootEl.querySelector("#f-deadline")?.value || null,
      goal_type: draft.goal_type,
      mode: draft.mode,
      target_amount: draft.goal_type === "money" ? Number(rootEl.querySelector("#f-target")?.value || 0) : null,
      currency: draft.currency,
      award_point_on_deposit: rootEl.querySelector("#f-award-deposit")?.checked ?? true,
    };

    if (existing) {
      store.updateGoal(existing.id, payload);
      haptic.notify("success");
      showToast("Цель обновлена");
      navigate("detail", existing.id);
    } else {
      const res = store.createGoal(payload);
      haptic.notify("success");
      launchConfetti("normal");
      showToast("Цель создана! 🎯");
      celebrateNewBadges(res.newBadges);
      navigate("detail", res.goal.id);
    }
  }

  setSystemButtons({
    main: {
      text: existing ? "Сохранить изменения" : "Создать цель",
      onClick: submitForm,
    },
    secondary: null,
    back: () => {
      haptic.select();
      if (existing) navigate("detail", existing.id);
      else navigate("home");
    },
  });

  function drawForm() {
    rootEl.innerHTML = `
      <div class="page-header">
        <h1 class="page-title">${existing ? "Редактировать цель" : "Новая цель"}</h1>
      </div>

      <div class="section-card">
        <div class="field">
          <label for="f-title">Название цели *</label>
          <input id="f-title" class="input" type="text" maxlength="80" placeholder="Например: Выучить английский" value="${esc(draft.title)}" />
        </div>

        <div class="field">
          <label for="f-desc">Описание</label>
          <textarea id="f-desc" class="textarea" maxlength="300" placeholder="Зачем эта цель важна?">${esc(draft.description)}</textarea>
        </div>

        <div class="field">
          <label>Тип цели</label>
          <div class="segment-group" id="seg-type">
            <button type="button" class="segment-btn ${draft.goal_type === "regular" ? "active" : ""}" data-val="regular">🎯 Обычная</button>
            <button type="button" class="segment-btn ${draft.goal_type === "money" ? "active" : ""}" data-val="money">💰 Денежная</button>
          </div>
        </div>

        <div class="field">
          <label>Режим ведения</label>
          <div class="segment-group" id="seg-mode">
            <button type="button" class="segment-btn ${draft.mode === "whole" ? "active" : ""}" data-val="whole">Оставить целой</button>
            <button type="button" class="segment-btn ${draft.mode === "subgoals" ? "active" : ""}" data-val="subgoals">Дробить на подцели</button>
          </div>
        </div>

        ${draft.goal_type === "money" ? `
          <div class="field">
            <label for="f-target">Целевая сумма</label>
            <input id="f-target" class="input" type="number" inputmode="decimal" min="0" placeholder="500000" value="${esc(draft.target_amount)}" />
          </div>
          <div class="field">
            <label>Валюта</label>
            <div class="gradient-grid" id="seg-currency">
              ${CURRENCIES.map((c) => `
                <button type="button" class="segment-btn ${draft.currency === c ? "active" : ""}" data-val="${c}">${c}</button>
              `).join("")}
            </div>
          </div>
          <div class="field">
            <div class="toggle-row">
              <span style="font-weight:700;font-size:14px;">Начислять +1 за пополнение</span>
              <input id="f-award-deposit" class="toggle-switch" type="checkbox" ${draft.award_point_on_deposit ? "checked" : ""} />
            </div>
          </div>
        ` : ""}

        <div class="field">
          <label for="f-deadline">Дедлайн (необязательно)</label>
          <input id="f-deadline" class="input" type="date" value="${esc(draft.deadline)}" />
        </div>

        <div class="field">
          <label>Эмодзи</label>
          <div class="emoji-grid" id="emoji-picker">
            ${EMOJIS.map((em) => `
              <button type="button" class="emoji-opt ${draft.emoji === em ? "active" : ""}" data-val="${em}">${em}</button>
            `).join("")}
          </div>
        </div>

        <div class="field" style="margin-bottom:0;">
          <label>Градиент карточки</label>
          <div class="gradient-grid" id="grad-picker">
            ${GRADIENTS.map((gr) => `
              <button type="button" class="grad-opt ${gr.cls} ${draft.gradient === gr.id ? "active" : ""}" data-val="${gr.id}" aria-label="${gr.label}"></button>
            `).join("")}
          </div>
        </div>
      </div>

      ${existing ? `
        <button type="button" class="btn btn-danger" id="delete-goal-btn" style="margin-top:6px;">Удалить цель</button>
      ` : ""}
    `;

    const syncInputs = () => {
      draft.title = rootEl.querySelector("#f-title")?.value || "";
      draft.description = rootEl.querySelector("#f-desc")?.value || "";
      draft.deadline = rootEl.querySelector("#f-deadline")?.value || "";
      const tEl = rootEl.querySelector("#f-target");
      if (tEl) draft.target_amount = tEl.value;
      const awEl = rootEl.querySelector("#f-award-deposit");
      if (awEl) draft.award_point_on_deposit = awEl.checked;
    };

    rootEl.querySelectorAll("#seg-type .segment-btn").forEach((b) => {
      b.addEventListener("click", () => {
        syncInputs();
        draft.goal_type = b.dataset.val;
        haptic.select();
        drawForm();
      });
    });

    rootEl.querySelectorAll("#seg-mode .segment-btn").forEach((b) => {
      b.addEventListener("click", () => {
        syncInputs();
        draft.mode = b.dataset.val;
        haptic.select();
        drawForm();
      });
    });

    rootEl.querySelectorAll("#seg-currency .segment-btn").forEach((b) => {
      b.addEventListener("click", () => {
        syncInputs();
        draft.currency = b.dataset.val;
        haptic.select();
        drawForm();
      });
    });

    rootEl.querySelectorAll("#emoji-picker .emoji-opt").forEach((b) => {
      b.addEventListener("click", () => {
        syncInputs();
        draft.emoji = b.dataset.val;
        haptic.select();
        drawForm();
      });
    });

    rootEl.querySelectorAll("#grad-picker .grad-opt").forEach((b) => {
      b.addEventListener("click", () => {
        syncInputs();
        draft.gradient = b.dataset.val;
        haptic.select();
        drawForm();
      });
    });

    rootEl.querySelector("#delete-goal-btn")?.addEventListener("click", async () => {
      const ok = await confirmDialog(`Удалить цель «${existing.title}» вместе с историей?`);
      if (ok) {
        haptic.notify("warning");
        store.deleteGoal(existing.id);
        showToast("Цель удалена");
        navigate("home");
      }
    });
  }

  drawForm();
}

// ============================================================================
// ЭКРАН 4: ПРОФИЛЬ И СТАТИСТИКА
// ============================================================================
function renderProfile() {
  setSystemButtons({ main: null, secondary: null, back: null });
  updateNavActive("profile");

  const user = store.state.user;
  const today = store.getToday();
  const totalPoints = store.state.goals.reduce((s, g) => s + (g.points || 0), 0);
  const lvl = getLevelInfo(totalPoints);
  const streaks = computeStreaks(store.state.actions, today);
  const earnedSet = new Set(store.state.badges.map((b) => b.code));
  const initial = (user.display_name || "П").charAt(0).toUpperCase();

  rootEl.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Профиль</h1>
    </div>

    <div class="profile-hero">
      ${user.avatar_url
      ? `<img class="avatar-circle" src="${esc(user.avatar_url)}" alt="" />`
      : `<div class="avatar-circle">${esc(initial)}</div>`}
      <div>
        <div style="font-size:19px;font-weight:800;">${esc(user.display_name)}</div>
        <div style="font-size:13px;color:var(--hint);margin-top:2px;">
          Уровень ${lvl.level} · ${lvl.title} · ⭐ ${totalPoints} очков
        </div>
      </div>
    </div>

    <div class="summary-strip">
      <div class="summary-pill">
        <div class="summary-value">🔥 ${streaks.current}</div>
        <div class="summary-label">Текущая серия</div>
      </div>
      <div class="summary-pill">
        <div class="summary-value">🏅 ${streaks.best}</div>
        <div class="summary-label">Лучшая серия</div>
      </div>
      <div class="summary-pill">
        <div class="summary-value">🎖 ${earnedSet.size}/${BADGE_CATALOG.length}</div>
        <div class="summary-label">Бейджи</div>
      </div>
    </div>

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">🌍 Часовой пояс</h3>
      </div>
      <div class="field" style="margin-bottom:0;">
        <select id="tz-select" class="select">
          ${TIMEZONES.map((t) => `
            <option value="${t.value}" ${user.timezone === t.value ? "selected" : ""}>${t.label}</option>
          `).join("")}
        </select>
      </div>
    </section>

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">🏆 Бейджи</h3>
      </div>
      <div class="badges-grid">
        ${BADGE_CATALOG.map((b) => {
        const unlocked = earnedSet.has(b.code);
        return `
            <div class="badge-card ${unlocked ? "" : "locked"}">
              <div class="badge-emoji">${b.emoji}</div>
              <div class="badge-title">${b.title}</div>
            </div>
          `;
      }).join("")}
      </div>
    </section>

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">☁️ Синхронизация</h3>
      </div>
      <div style="font-size:13px;color:var(--hint);margin-bottom:10px;">
        ${store.cloudStatus === "cloud"
      ? `✅ Облако подключено (ID: ${esc(user.telegram_id)})${store.queue.length ? ` · в очереди: ${store.queue.length}` : ""}`
      : store.cloudStatus === "connecting"
        ? "⏳ Подключение к облаку…"
        : `⚠️ Локальный режим: ${esc(store.cloudError || "нет подключения к облаку")}`}
      </div>
      <button type="button" class="btn btn-soft" id="force-sync-btn" style="width:100%;">
        🔄 Синхронизировать сейчас
      </button>
    </section>

    <section class="section-card">
      <div class="section-header">
        <h3 class="section-title">💾 Резервная копия (JSON)</h3>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <button type="button" class="btn btn-soft" id="export-json-btn">Экспорт JSON</button>
        <button type="button" class="btn btn-soft" id="import-json-btn">Импорт JSON</button>
      </div>
      <input type="file" id="import-file-input" accept="application/json" class="hidden" />
    </section>
  `;

  rootEl.querySelector("#tz-select")?.addEventListener("change", (e) => {
    store.updateTimezone(e.target.value);
    haptic.select();
    showToast("Часовой пояс обновлён");
  });

    rootEl.querySelector("#force-sync-btn")?.addEventListener("click", async () => {
      haptic.select();
      showToast("Синхронизация…");
      const ok = await store.forceSync();
      if (ok) {
        haptic.notify("success");
        showToast("Данные синхронизированы ✓");
      } else {
        haptic.notify("error");
        showToast(store.cloudError || "Не удалось синхронизировать");
      }
    });

    rootEl.querySelector("#export-json-btn")?.addEventListener("click", () => {
      const json = store.exportJson();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `goal-tracker-backup-${store.getToday()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      haptic.notify("success");
      showToast("JSON-файл сохранён");
    });

    const fileInput = rootEl.querySelector("#import-file-input");
    rootEl.querySelector("#import-json-btn")?.addEventListener("click", () => fileInput.click());
    fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        store.importJson(text);
        haptic.notify("success");
        showToast("Данные успешно импортированы!");
      } catch (err) {
        haptic.notify("error");
        showToast(`Ошибка импорта: ${err.message}`);
      }
      fileInput.value = "";
    });
  }

  // ============================================================================
  // BOTTOM SHEETS (Действие, Пополнение, Корректировка, Подцель)
  // ============================================================================
  function openActionSheet(goal) {
      const isSubgoalMode = goal.mode === "subgoals";
      const subgoals = store.state.subgoals
        .filter((s) => s.goal_id === goal.id)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

      openSheet(
        `
      <h2 class="sheet-title">✨ Записать действие (+1)</h2>
      <div class="field">
        <label for="act-text">Что именно сделано? ${isSubgoalMode ? "*" : "(необязательно)"}</label>
        <input id="act-text" class="input" type="text" maxlength="200" placeholder="Например: Прочитал 20 страниц" />
      </div>
      ${isSubgoalMode && subgoals.length > 0 ? `
        <div class="field">
          <label for="act-sg">Привязать к подцели</label>
          <select id="act-sg" class="select">
            <option value="">Без привязки</option>
            ${subgoals.map((s) => `<option value="${esc(s.id)}">${esc(s.title)}</option>`).join("")}
          </select>
        </div>
      ` : ""}
      <button type="button" class="btn btn-primary" id="act-submit">Сохранить (+1 очко)</button>
    `,
        (el) => {
          const textEl = el.querySelector("#act-text");
          setTimeout(() => textEl?.focus(), 80);

          el.querySelector("#act-submit").addEventListener("click", () => {
            const text = textEl.value.trim();
            if (isSubgoalMode && !text) {
              haptic.notify("error");
              showToast("Опишите, что именно сделано");
              textEl.focus();
              return;
            }
            const sgId = el.querySelector("#act-sg")?.value || null;
            const res = store.recordAction(goal.id, { text, subgoalId: sgId });
            closeSheet();
            if (res?.alreadyDoneToday) {
              showToast("За сегодня очко уже добавлено");
              return;
            }
            haptic.notify("success");
            launchConfetti(res?.leveledUp ? "celebration" : "normal");
            showToast(res?.leveledUp ? `Уровень ${res.newLevel}! 🎉` : "+1 очко добавлено!", {
              onUndo: () => {
                store.undoTodayAction(goal.id);
                haptic.impact("light");
                showToast("Действие отменено");
              },
            });
            celebrateNewBadges(res?.newBadges);
          });
        },
      );
    }

  function openDepositSheet(goal) {
      const alreadyGotPoint = store.hasActionToday(goal.id);
      const pointHint = !goal.award_point_on_deposit
        ? ""
        : alreadyGotPoint
          ? " (очко за сегодня уже получено)"
          : " (+1 очко)";

      openSheet(
        `
      <h2 class="sheet-title">💰 Добавить сумму (${esc(goal.currency)})</h2>
      <div class="field">
        <label for="dep-amount">Сумма пополнения *</label>
        <input id="dep-amount" class="input" type="number" inputmode="decimal" min="0" step="any" placeholder="10000" />
      </div>
      <div class="field">
        <label for="dep-note">Комментарий (необязательно)</label>
        <input id="dep-note" class="input" type="text" maxlength="140" placeholder="Например: С зарплаты" />
      </div>
      <button type="button" class="btn btn-primary" id="dep-submit">
        Пополнить${pointHint}
      </button>
    `,
        (el) => {
          const amountEl = el.querySelector("#dep-amount");
          setTimeout(() => amountEl?.focus(), 80);

          el.querySelector("#dep-submit").addEventListener("click", () => {
            const val = Number(amountEl.value);
            if (!Number.isFinite(val) || val <= 0) {
              haptic.notify("error");
              showToast("Введите положительную сумму");
              amountEl.focus();
              return;
            }
            const note = el.querySelector("#dep-note").value.trim();
            const res = store.addMoneyDeposit(goal.id, { amount: val, note });
            closeSheet();
            haptic.notify("success");
            launchConfetti(res?.reachedTarget || res?.leveledUp ? "celebration" : "normal");
            const msg = res?.reachedTarget
              ? "Цель накоплена! 💎🎉"
              : `Добавлено ${formatMoney(val, goal.currency)}!`;
            showToast(msg, {
              onUndo: res?.awardedPoint
                ? () => {
                  store.undoTodayAction(goal.id);
                  haptic.impact("light");
                  showToast("Очко за сегодня отменено");
                }
                : null,
            });
            celebrateNewBadges(res?.newBadges);
          });
        },
      );
    }

  function openAdjustBalanceSheet(goal) {
      openSheet(
        `
      <h2 class="sheet-title">⚖️ Скорректировать баланс</h2>
      <p style="margin:0 0 12px;font-size:13px;color:var(--hint);">
        Ручная корректировка изменяет текущую сумму, но не начисляет очки.
      </p>
      <div class="field">
        <label for="adj-val">Новый баланс (${esc(goal.currency)})</label>
        <input id="adj-val" class="input" type="number" inputmode="decimal" min="0" step="any" value="${esc(goal.current_amount)}" />
      </div>
      <div class="field">
        <label for="adj-note">Причина (необязательно)</label>
        <input id="adj-note" class="input" type="text" maxlength="140" placeholder="Например: Пересчёт наличных" />
      </div>
      <button type="button" class="btn btn-primary" id="adj-submit">Сохранить баланс</button>
    `,
        (el) => {
          el.querySelector("#adj-submit").addEventListener("click", () => {
            const val = Number(el.querySelector("#adj-val").value);
            if (!Number.isFinite(val) || val < 0) {
              haptic.notify("error");
              showToast("Введите корректную сумму (≥ 0)");
              return;
            }
            const note = el.querySelector("#adj-note").value.trim();
            store.adjustMoneyBalance(goal.id, { newBalance: val, note });
            closeSheet();
            haptic.select();
            showToast("Баланс обновлён");
          });
        },
      );
    }

  function openSubgoalSheet(goal, existingSg) {
      openSheet(
        `
      <h2 class="sheet-title">${existingSg ? "Редактировать подцель" : "Новая подцель"}</h2>
      <div class="field">
        <label for="sg-title">Название *</label>
        <input id="sg-title" class="input" type="text" maxlength="100"
          placeholder="${goal.goal_type === "money" ? "Например: Первые 100 000" : "Например: Пройти модуль 1"}"
          value="${esc(existingSg?.title || "")}" />
      </div>
      ${goal.goal_type === "money" ? `
        <div class="field">
          <label for="sg-amount">Сумма этапа (${esc(goal.currency)}, необязательно)</label>
          <input id="sg-amount" class="input" type="number" inputmode="decimal" min="0"
            value="${esc(existingSg?.target_amount ?? "")}" placeholder="100000" />
        </div>
      ` : ""}
      <div class="field">
        <label for="sg-note">Заметка</label>
        <textarea id="sg-note" class="textarea" maxlength="240" placeholder="Детали шага">${esc(existingSg?.note || "")}</textarea>
      </div>
      <button type="button" class="btn btn-primary" id="sg-submit">Сохранить</button>
    `,
        (el) => {
          const titleEl = el.querySelector("#sg-title");
          setTimeout(() => titleEl?.focus(), 80);

          el.querySelector("#sg-submit").addEventListener("click", () => {
            const title = titleEl.value.trim();
            if (!title) {
              haptic.notify("error");
              showToast("Введите название подцели");
              titleEl.focus();
              return;
            }
            const note = el.querySelector("#sg-note").value.trim();
            const amtEl = el.querySelector("#sg-amount");
            const target_amount = amtEl && amtEl.value ? Number(amtEl.value) : null;

            if (existingSg) {
              store.updateSubgoal(existingSg.id, { title, note, target_amount });
              showToast("Подцель обновлена");
            } else {
              store.addSubgoal(goal.id, { title, note, target_amount });
              showToast("Подцель добавлена");
            }
            haptic.impact("light");
            closeSheet();
          });
        },
      );
    }

  // ============================================================================
  // Навигация и запуск
  // ============================================================================
  function updateNavActive(tab) {
      document.querySelectorAll(".bottom-nav .nav-btn[data-tab]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === tab);
      });
    }

  document.querySelectorAll(".bottom-nav .nav-btn[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic.select();
        navigate(btn.dataset.tab);
      });
    });

  document.getElementById("nav-create-btn")?.addEventListener("click", () => {
    haptic.impact("light");
    navigate("form", null);
  });

  function render() {
    updateBanner();
    if (route.name === "home") renderHome();
    else if (route.name === "detail") renderDetail(route.goalId);
    else if (route.name === "form") renderGoalForm(route.goalId);
    else if (route.name === "profile") renderProfile();
  }

  // Старт приложения
  initTelegram();
  store.subscribe(() => render());
  render();
  store.init().then(({ deducted }) => {
    if (deducted > 0) {
      haptic.notify("warning");
    }
    render();
  });
