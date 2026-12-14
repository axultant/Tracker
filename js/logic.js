// ============================================================================
// Доменная логика: очки, уровни, льготный период, серии, бейджи, даты в TZ
// ============================================================================
import { LEVEL_TITLES, BADGE_CATALOG, CONFIG } from "./config.js";

// Возвращает YYYY-MM-DD в заданном часовом поясе (по умолчанию Asia/Almaty)
export function getTodayInTz(tz = CONFIG.DEFAULT_TIMEZONE) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz || CONFIG.DEFAULT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function addDays(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function diffDays(fromIso, toIso) {
  if (!fromIso || !toIso) return 0;
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

export function getLast30Days(todayIso) {
  const days = [];
  for (let i = 29; i >= 0; i--) {
    days.push(addDays(todayIso, -i));
  }
  return days;
}

export function formatShortDate(isoDate) {
  if (!isoDate) return "";
  const [y, m, d] = isoDate.split("-");
  return `${d}.${m}.${y}`;
}

export function formatMoney(amount, currency = "₸") {
  const num = Number(amount || 0);
  const formatted = new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: num % 1 === 0 ? 0 : 2,
  }).format(num);
  return `${formatted} ${currency}`;
}

// Каждые 10 очков — новый уровень
export function getLevelInfo(points) {
  const safePts = Math.max(0, Number(points || 0));
  const level = Math.floor(safePts / 10) + 1;
  const title = LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)];
  const inLevel = safePts % 10;
  return {
    level,
    title,
    inLevel,
    nextLevelAt: level * 10,
    percent: (inLevel / 10) * 100,
  };
}

// Статус льготного периода (1–3 дня без штрафа, с 4-го дня -1/день)
export function getGraceStatus(goal, todayIso) {
  if (!goal.last_action_date) {
    return { kind: "new", text: "Сделайте первое действие" };
  }
  const inactiveDays = diffDays(goal.last_action_date, todayIso);
  if (inactiveDays <= 0) {
    return { kind: "ok", text: "Сегодня есть действие ✓" };
  }
  if (inactiveDays === 1) {
    return { kind: "grace", text: "Осталось 2 дня до штрафа" };
  }
  if (inactiveDays === 2) {
    return { kind: "grace", text: "Остался 1 день до штрафа" };
  }
  if (inactiveDays === 3) {
    return { kind: "grace", text: "Завтра начнётся штраф −1" };
  }
  return {
    kind: "penalty",
    text: `Штраф −1/день (пауза ${inactiveDays} дн.)`,
  };
}

// Локальное зеркало серверного идемпотентного пересчёта (для офлайн/демо режима)
export function recalculatePenaltiesLocal(goals, actions, todayIso, userId) {
  let totalDeducted = 0;

  for (const goal of goals) {
    if (goal.is_archived || !goal.last_action_date) continue;
    const graceEnd = addDays(goal.last_action_date, 3);
    const firstPenaltyDay = addDays(graceEnd, 1);
    const afterLastPenalty = goal.last_penalty_date ? addDays(goal.last_penalty_date, 1) : firstPenaltyDay;
    const startDay = afterLastPenalty > firstPenaltyDay ? afterLastPenalty : firstPenaltyDay;

    if (startDay <= todayIso) {
      let day = startDay;
      while (day <= todayIso) {
        if (goal.points > 0) {
          goal.points -= 1;
          goal.level = Math.floor(goal.points / 10) + 1;
          totalDeducted += 1;
          actions.unshift({
            id: crypto.randomUUID(),
            user_id: userId,
            goal_id: goal.id,
            subgoal_id: null,
            text: "Штраф за бездействие",
            action_date: day,
            delta: -1,
            entry_type: "penalty",
            created_at: new Date().toISOString(),
          });
        }
        day = addDays(day, 1);
      }
      goal.last_penalty_date = todayIso;
    }
  }

  return totalDeducted;
}

// Текущая и лучшая серия дней с хотя бы одним действием (+1)
export function computeStreaks(actions, todayIso) {
  const activeDates = Array.from(
    new Set(actions.filter((a) => a.delta > 0).map((a) => a.action_date)),
  ).sort();

  if (activeDates.length === 0) {
    return { current: 0, best: 0 };
  }

  // Лучшая серия
  let best = 1;
  let run = 1;
  for (let i = 1; i < activeDates.length; i++) {
    if (diffDays(activeDates[i - 1], activeDates[i]) === 1) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }

  // Текущая серия (активна, если последнее действие сегодня или вчера)
  const dateSet = new Set(activeDates);
  let cursor = dateSet.has(todayIso) ? todayIso : addDays(todayIso, -1);
  let current = 0;
  while (dateSet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  return { current, best };
}

// Проверка, какие новые бейджи заслужил пользователь
export function evaluateNewBadges(state, todayIso) {
  const earnedCodes = new Set(state.badges.map((b) => b.code));
  const posActions = state.actions.filter((a) => a.delta > 0);
  const streaks = computeStreaks(state.actions, todayIso);
  const totalPoints = state.goals.reduce((acc, g) => acc + (g.points || 0), 0);
  const completedSubgoals = state.subgoals.filter((s) => s.is_completed).length;

  const hasMoney50 = state.goals.some(
    (g) => g.goal_type === "money" && Number(g.target_amount) > 0 && Number(g.current_amount) >= Number(g.target_amount) * 0.5,
  );
  const hasMoney100 = state.goals.some(
    (g) => g.goal_type === "money" && Number(g.target_amount) > 0 && Number(g.current_amount) >= Number(g.target_amount),
  );

  const checks = {
    first_action: posActions.length >= 1,
    streak_3: streaks.best >= 3,
    streak_7: streaks.best >= 7,
    streak_30: streaks.best >= 30,
    first_subgoal: completedSubgoals >= 1,
    money_50: hasMoney50,
    money_100: hasMoney100,
    points_50: totalPoints >= 50,
    points_100: totalPoints >= 100,
    multi_goal: state.goals.filter((g) => !g.is_archived).length >= 3,
  };

  return BADGE_CATALOG.filter((b) => checks[b.code] && !earnedCodes.has(b.code));
}

// Прогресс цели (0..100)
export function getGoalProgress(goal, subgoals) {
  if (goal.goal_type === "money" && Number(goal.target_amount) > 0) {
    const pct = Math.min(100, Math.round((Number(goal.current_amount || 0) / Number(goal.target_amount)) * 100));
    const left = Math.max(0, Number(goal.target_amount) - Number(goal.current_amount || 0));
    return {
      percent: pct,
      label: `${formatMoney(goal.current_amount, goal.currency)} из ${formatMoney(goal.target_amount, goal.currency)}`,
      sublabel: left > 0 ? `Осталось ${formatMoney(left, goal.currency)}` : "Сумма собрана! 🎉",
    };
  }
  if (goal.mode === "subgoals") {
    const list = subgoals.filter((s) => s.goal_id === goal.id);
    const done = list.filter((s) => s.is_completed).length;
    const pct = list.length > 0 ? Math.round((done / list.length) * 100) : 0;
    return {
      percent: pct,
      label: `Подцели: ${done} из ${list.length}`,
      sublabel: `${pct}%`,
    };
  }
  const lvl = getLevelInfo(goal.points);
  return {
    percent: Math.round(lvl.percent),
    label: `До уровня ${lvl.level + 1}`,
    sublabel: `${lvl.inLevel} / 10 очков`,
  };
}
