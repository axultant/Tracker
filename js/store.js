// ============================================================================
// Хранилище данных, авторизация через Edge Function telegram-auth,
// кэширование в localStorage и очередь офлайн-синхронизации.
// ============================================================================
import { CONFIG } from "./config.js";
import { getRawInitData, getUnsafeDisplayInfo, isInsideTelegram } from "./telegram.js";
import {
  getTodayInTz,
  recalculatePenaltiesLocal,
  evaluateNewBadges,
} from "./logic.js";

const CACHE_KEY = "gt_cache_v1";
const QUEUE_KEY = "gt_sync_queue_v1";

function isSupabaseConfigured() {
  return (
    CONFIG.SUPABASE_URL &&
    !CONFIG.SUPABASE_URL.includes("YOUR_PROJECT_REF") &&
    CONFIG.SUPABASE_ANON_KEY &&
    !CONFIG.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY") &&
    typeof window.supabase?.createClient === "function"
  );
}

class GoalStore {
  constructor() {
    this.sb = isSupabaseConfigured()
      ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY)
      : null;
    this.isOnline = navigator.onLine;
    this.isCloudActive = false;
    this.isSyncing = false;
    this.cloudStatus = "connecting"; // connecting | cloud | outside_tg | offline | error
    this.cloudError = null;
    this._lastFocusSync = 0;
    this.listeners = new Set();

    this.state = {
      user: {
        id: "local-demo-user",
        telegram_id: 0,
        display_name: "Гость",
        avatar_url: null,
        timezone: CONFIG.DEFAULT_TIMEZONE,
      },
      goals: [],
      subgoals: [],
      actions: [],
      money_entries: [],
      badges: [],
      lastRecalcDeducted: 0,
    };

    this.queue = this._loadQueue();
    this._loadCache();

    window.addEventListener("online", () => {
      this.isOnline = true;
      this.emit();
      this.forceSync();
    });
    window.addEventListener("offline", () => {
      this.isOnline = false;
      this.cloudStatus = "offline";
      this.emit();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        this._syncOnResume();
      }
    });
    window.addEventListener("focus", () => {
      this._syncOnResume();
    });
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  getToday() {
    return getTodayInTz(this.state.user?.timezone || CONFIG.DEFAULT_TIMEZONE);
  }

  _loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        this.state = { ...this.state, ...parsed };
      }
    } catch { }
    // Подставляем имя и аватар из initDataUnsafe только для UI
    const unsafe = getUnsafeDisplayInfo();
    if (unsafe) {
      if (unsafe.display_name) this.state.user.display_name = unsafe.display_name;
      if (unsafe.avatar_url) this.state.user.avatar_url = unsafe.avatar_url;
    }
  }

  _saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(this.state));
    } catch { }
  }

  _loadQueue() {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]");
    } catch {
      return [];
    }
  }

  _saveQueue() {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(this.queue));
    } catch { }
  }

  _enqueue(op) {
    this.queue.push({ ...op, queuedAt: Date.now() });
    this._saveQueue();
    if (this.isOnline && this.isCloudActive) {
      this.syncQueue();
    }
  }

  _syncOnResume() {
    const now = Date.now();
    if (now - this._lastFocusSync < 3000) return;
    this._lastFocusSync = now;
    if (this.isOnline && this.isCloudActive) {
      this.forceSync();
    }
  }

  async forceSync() {
    if (!this.isOnline) return false;
    if (!this.isCloudActive) {
      await this.init();
      return this.isCloudActive;
    }
    await this.syncQueue();
    await this.refreshFromCloud();
    return true;
  }

  // Первичная инициализация: вход через telegram-auth + серверный пересчёт
  async init() {
    this.cloudError = null;
    if (!this.sb) {
      this.cloudStatus = "error";
      this.cloudError = "Supabase не настроен в config.js";
      const deducted = recalculatePenaltiesLocal(
        this.state.goals,
        this.state.actions,
        this.getToday(),
        this.state.user.id,
      );
      this.state.lastRecalcDeducted = deducted;
      this._saveCache();
      this.emit();
      return { mode: "local", deducted };
    }

    if (!this.isOnline) {
      this.cloudStatus = "offline";
      const deducted = recalculatePenaltiesLocal(
        this.state.goals,
        this.state.actions,
        this.getToday(),
        this.state.user.id,
      );
      this.state.lastRecalcDeducted = deducted;
      this._saveCache();
      this.emit();
      return { mode: "offline", deducted };
    }

    try {
      const initData = getRawInitData();
      if (isInsideTelegram() && initData) {
        // Отправляем initData в Edge Function telegram-auth
        const resp = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/telegram-auth`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: CONFIG.SUPABASE_ANON_KEY,
          },
          body: JSON.stringify({
            initData,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || CONFIG.DEFAULT_TIMEZONE,
          }),
        });

        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(data?.error || `Auth HTTP ${resp.status}`);
        }
          const { error: sessErr } = await this.sb.auth.setSession({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
          });
          if(sessErr) throw sessErr;

          this.state.user = data.user;
          this.state.lastRecalcDeducted = data.recalc?.total_deducted || 0;
          this.isCloudActive = true;
          this.cloudStatus = "cloud";
        } else {
          // Проверка существующей сессии (если открыто в браузере)
          const { data: sessionData } = await this.sb.auth.getSession();
          if(sessionData?.session) {
            this.isCloudActive = true;
            this.cloudStatus = "cloud";
            await this._callRecalculateEdge(sessionData.session.access_token);
          } else {
            this.cloudStatus = "outside_tg";
            this.cloudError = "Откройте приложение через Telegram (на телефоне и ПК через бота @axultant_bot)";
          }
        }

      if (this.isCloudActive) {
          await this.syncQueue();
          await this.refreshFromCloud();
          return { mode: "cloud", deducted: this.state.lastRecalcDeducted };
        }
      } catch (err) {
        console.warn("Cloud init fallback to local cache:", err);
        this.cloudStatus = "error";
        this.cloudError = err instanceof Error ? err.message : String(err);
      }

      const deducted = recalculatePenaltiesLocal(
        this.state.goals,
        this.state.actions,
        this.getToday(),
        this.state.user.id,
      );
      this.state.lastRecalcDeducted = deducted;
      this._saveCache();
      this.emit();
      return { mode: "offline", deducted };
    }

  async _callRecalculateEdge(accessToken) {
      try {
        const resp = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/recalculate-points`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
            apikey: CONFIG.SUPABASE_ANON_KEY,
          },
        });
        if (resp.ok) {
          const json = await resp.json();
          this.state.lastRecalcDeducted = json.result?.total_deducted || 0;
        }
      } catch (e) {
        console.warn("recalculate-points error:", e);
      }
    }

  async refreshFromCloud() {
      if (!this.sb || !this.isCloudActive || !this.isOnline) return;
      try {
        const { data: sessionData } = await this.sb.auth.getSession();
        if (sessionData?.session?.access_token) {
          await this._callRecalculateEdge(sessionData.session.access_token);
        }

        const [uRes, gRes, sRes, aRes, mRes, bRes] = await Promise.all([
          this.sb.from("users").select("*").single(),
          this.sb.from("goals").select("*").eq("is_archived", false).order("created_at", { ascending: false }),
          this.sb.from("subgoals").select("*").order("sort_order", { ascending: true }),
          this.sb.from("actions").select("*").order("action_date", { ascending: false }).order("created_at", { ascending: false }).limit(500),
          this.sb.from("money_entries").select("*").order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(300),
          this.sb.from("badges").select("*").order("earned_at", { ascending: false }),
        ]);

        if (uRes.data) {
          const unsafe = getUnsafeDisplayInfo();
          this.state.user = {
            ...uRes.data,
            display_name: unsafe?.display_name || uRes.data.display_name,
            avatar_url: unsafe?.avatar_url || uRes.data.avatar_url,
          };
        }
        if (gRes.data) this.state.goals = gRes.data;
        if (sRes.data) this.state.subgoals = sRes.data;
        if (aRes.data) this.state.actions = aRes.data;
        if (mRes.data) this.state.money_entries = mRes.data;
        if (bRes.data) this.state.badges = bRes.data;

        this._saveCache();
        this.emit();
      } catch (e) {
        console.warn("refreshFromCloud failed:", e);
      }
    }

  async syncQueue() {
      if (!this.sb || !this.isCloudActive || !this.isOnline || this.isSyncing || this.queue.length === 0) {
        return;
      }
      this.isSyncing = true;
      this.emit();

      const uid = this.state.user.id;
      const remaining = [];
      for (const op of this.queue) {
        try {
          // Исправляем user_id, если запись была создана до завершения входа
          const payload = op.payload ? { ...op.payload } : undefined;
          if (payload && payload.user_id === "local-demo-user" && uid !== "local-demo-user") {
            payload.user_id = uid;
          }
          const targetId = op.id === "local-demo-user" && uid !== "local-demo-user" ? uid : op.id;

          if (op.type === "upsert") {
            const { error } = await this.sb.from(op.table).upsert(payload);
            if (error) throw error;
          } else if (op.type === "update") {
            const { error } = await this.sb.from(op.table).update(payload).eq("id", targetId);
            if (error) throw error;
          } else if (op.type === "delete") {
            const { error } = await this.sb.from(op.table).delete().eq("id", targetId);
            if (error) throw error;
          }
        } catch (err) {
          console.warn("Sync op failed, keeping in queue:", op, err);
          this.cloudError = err?.message || String(err);
          remaining.push(op);
        }
      }

      this.queue = remaining;
      this._saveQueue();
      this.isSyncing = false;
      this.emit();
    }

    _checkAndAwardBadges() {
      const newBadges = evaluateNewBadges(this.state, this.getToday());
      for (const b of newBadges) {
        const row = {
          id: crypto.randomUUID(),
          user_id: this.state.user.id,
          code: b.code,
          title: b.title,
          emoji: b.emoji,
          earned_at: new Date().toISOString(),
        };
        this.state.badges.unshift(row);
        this._enqueue({ type: "upsert", table: "badges", payload: row });
      }
      return newBadges;
    }

    // ==================== CRUD: Профиль ====================
    updateTimezone(timezone) {
      this.state.user.timezone = timezone;
      this._saveCache();
      this._enqueue({
        type: "update",
        table: "users",
        id: this.state.user.id,
        payload: { timezone },
      });
      this.emit();
    }

    // ==================== CRUD: Цели ====================
    createGoal(data) {
      const goal = {
        id: crypto.randomUUID(),
        user_id: this.state.user.id,
        title: data.title.trim(),
        description: (data.description || "").trim(),
        emoji: data.emoji || "🎯",
        gradient: data.gradient || "sunset",
        deadline: data.deadline || null,
        points: 0,
        level: 1,
        last_action_date: null,
        last_penalty_date: null,
        goal_type: data.goal_type || "regular",
        mode: data.mode || "whole",
        target_amount: data.goal_type === "money" ? Number(data.target_amount || 0) : null,
        current_amount: data.goal_type === "money" ? Number(data.current_amount || 0) : 0,
        currency: data.currency || "₸",
        award_point_on_deposit: data.award_point_on_deposit !== false,
        is_archived: false,
        created_at: new Date().toISOString(),
      };
      this.state.goals.unshift(goal);
      const { level: _omit, ...dbPayload } = goal;
      this._enqueue({ type: "upsert", table: "goals", payload: dbPayload });
      const newBadges = this._checkAndAwardBadges();
      this._saveCache();
      this.emit();
      return { goal, newBadges };
    }

    updateGoal(goalId, patch) {
      const goal = this.state.goals.find((g) => g.id === goalId);
      if (!goal) return null;
      Object.assign(goal, patch);
      const { level: _omit, ...dbPayload } = goal;
      this._enqueue({ type: "update", table: "goals", id: goalId, payload: dbPayload });
      this._saveCache();
      this.emit();
      return goal;
    }

    deleteGoal(goalId) {
      this.state.goals = this.state.goals.filter((g) => g.id !== goalId);
      this.state.subgoals = this.state.subgoals.filter((s) => s.goal_id !== goalId);
      this.state.actions = this.state.actions.filter((a) => a.goal_id !== goalId);
      this.state.money_entries = this.state.money_entries.filter((m) => m.goal_id !== goalId);
      this._enqueue({ type: "delete", table: "goals", id: goalId });
      this._saveCache();
      this.emit();
    }

    // ==================== Действие (+1 очко, максимум 1 раз в день на цель) ====================
    getTodayAction(goalId) {
      const today = this.getToday();
      return (
        this.state.actions.find(
          (a) => a.goal_id === goalId && a.action_date === today && a.delta > 0,
        ) || null
      );
    }

    hasActionToday(goalId) {
      return Boolean(this.getTodayAction(goalId));
    }

    recordAction(goalId, { text = "", subgoalId = null, entryType = "action" } = {}) {
      const goal = this.state.goals.find((g) => g.id === goalId);
      if (!goal) return null;

      if (this.hasActionToday(goalId)) {
        return { alreadyDoneToday: true, action: null, leveledUp: false, newBadges: [] };
      }

      const today = this.getToday();
      const prevLevel = Math.floor(goal.points / 10) + 1;
      goal.points = (goal.points || 0) + 1;
      goal.level = Math.floor(goal.points / 10) + 1;
      goal.last_action_date = today;
      goal.last_penalty_date = null; // Сброс счётчика бездействия

      const action = {
        id: crypto.randomUUID(),
        user_id: this.state.user.id,
        goal_id: goalId,
        subgoal_id: subgoalId || null,
        text: text.trim() || "Выполнено действие",
        action_date: today,
        delta: 1,
        entry_type: entryType,
        created_at: new Date().toISOString(),
      };
      this.state.actions.unshift(action);

      this._enqueue({ type: "upsert", table: "actions", payload: action });
      this._enqueue({
        type: "update",
        table: "goals",
        id: goalId,
        payload: {
          points: goal.points,
          last_action_date: goal.last_action_date,
          last_penalty_date: null,
        },
      });

      const newBadges = this._checkAndAwardBadges();
      this._saveCache();
      this.emit();

      return {
        alreadyDoneToday: false,
        action,
        leveledUp: goal.level > prevLevel,
        newLevel: goal.level,
        newBadges,
      };
    }

    // Отмена сегодняшнего случайного +1
    undoTodayAction(goalId) {
      const goal = this.state.goals.find((g) => g.id === goalId);
      const todayAction = this.getTodayAction(goalId);
      if (!goal || !todayAction) return false;

      this.state.actions = this.state.actions.filter((a) => a.id !== todayAction.id);
      goal.points = Math.max(0, (goal.points || 0) - 1);
      goal.level = Math.floor(goal.points / 10) + 1;

      // Восстанавливаем предыдущую дату последнего положительного действия
      const prevPos = this.state.actions
        .filter((a) => a.goal_id === goalId && a.delta > 0)
        .sort((a, b) => (a.action_date < b.action_date ? 1 : -1))[0];
      goal.last_action_date = prevPos ? prevPos.action_date : null;

      this._enqueue({ type: "delete", table: "actions", id: todayAction.id });
      this._enqueue({
        type: "update",
        table: "goals",
        id: goalId,
        payload: {
          points: goal.points,
          last_action_date: goal.last_action_date,
        },
      });

      this._saveCache();
      this.emit();
      return true;
    }

    // ==================== Денежные операции ====================
    addMoneyDeposit(goalId, { amount, note = "" }) {
      const goal = this.state.goals.find((g) => g.id === goalId);
      if (!goal) return null;

      const addNum = Number(amount);
      if (!Number.isFinite(addNum) || addNum <= 0) return null;

      const prevAmount = Number(goal.current_amount || 0);
      const newBalance = Math.max(0, prevAmount + addNum);
      goal.current_amount = newBalance;

      const today = this.getToday();
      const alreadyGotPointToday = this.hasActionToday(goalId);
      const shouldAward = goal.award_point_on_deposit !== false && !alreadyGotPointToday;

      const entry = {
        id: crypto.randomUUID(),
        user_id: this.state.user.id,
        goal_id: goalId,
        amount: addNum,
        balance_after: newBalance,
        note: note.trim(),
        entry_type: "deposit",
        awarded_point: shouldAward,
        entry_date: today,
        created_at: new Date().toISOString(),
      };
      this.state.money_entries.unshift(entry);

      this._enqueue({ type: "upsert", table: "money_entries", payload: entry });
      this._enqueue({
        type: "update",
        table: "goals",
        id: goalId,
        payload: { current_amount: newBalance },
      });

      let actionResult = null;
      if (shouldAward) {
        actionResult = this.recordAction(goalId, {
          text: note.trim() ? `Пополнение +${addNum} ${goal.currency}: ${note.trim()}` : `Пополнение +${addNum} ${goal.currency}`,
          entryType: "deposit",
        });
      } else {
        const newBadges = this._checkAndAwardBadges();
        this._saveCache();
        this.emit();
        actionResult = { leveledUp: false, newBadges, alreadyDoneToday: alreadyGotPointToday };
      }

      const reachedTarget =
        Number(goal.target_amount) > 0 &&
        prevAmount < Number(goal.target_amount) &&
        newBalance >= Number(goal.target_amount);

      return { entry, reachedTarget, awardedPoint: shouldAward, ...actionResult };
    }

    // Ручная корректировка баланса — очки НЕ начисляются!
    adjustMoneyBalance(goalId, { newBalance, note = "" }) {
      const goal = this.state.goals.find((g) => g.id === goalId);
      if (!goal) return null;

      const targetVal = Math.max(0, Number(newBalance));
      if (!Number.isFinite(targetVal)) return null;

      const diff = targetVal - Number(goal.current_amount || 0);
      goal.current_amount = targetVal;

      const entry = {
        id: crypto.randomUUID(),
        user_id: this.state.user.id,
        goal_id: goalId,
        amount: diff,
        balance_after: targetVal,
        note: note.trim() || "Ручная корректировка баланса",
        entry_type: "adjustment",
        awarded_point: false,
        entry_date: this.getToday(),
        created_at: new Date().toISOString(),
      };
      this.state.money_entries.unshift(entry);

      this._enqueue({ type: "upsert", table: "money_entries", payload: entry });
      this._enqueue({
        type: "update",
        table: "goals",
        id: goalId,
        payload: { current_amount: targetVal },
      });

      this._saveCache();
      this.emit();
      return entry;
    }

    // ==================== CRUD: Подцели ====================
    addSubgoal(goalId, { title, note = "", target_amount = null }) {
      const existing = this.state.subgoals.filter((s) => s.goal_id === goalId);
      const maxOrder = existing.reduce((m, s) => Math.max(m, s.sort_order || 0), -1);
      const subgoal = {
        id: crypto.randomUUID(),
        user_id: this.state.user.id,
        goal_id: goalId,
        title: title.trim(),
        note: note.trim(),
        target_amount: target_amount ? Number(target_amount) : null,
        is_completed: false,
        completed_at: null,
        sort_order: maxOrder + 1,
        created_at: new Date().toISOString(),
      };
      this.state.subgoals.push(subgoal);
      this._enqueue({ type: "upsert", table: "subgoals", payload: subgoal });
      this._saveCache();
      this.emit();
      return subgoal;
    }

    updateSubgoal(subgoalId, patch) {
      const sg = this.state.subgoals.find((s) => s.id === subgoalId);
      if (!sg) return null;
      Object.assign(sg, patch);
      this._enqueue({ type: "update", table: "subgoals", id: subgoalId, payload: patch });
      const newBadges = this._checkAndAwardBadges();
      this._saveCache();
      this.emit();
      return { subgoal: sg, newBadges };
    }

    deleteSubgoal(subgoalId) {
      this.state.subgoals = this.state.subgoals.filter((s) => s.id !== subgoalId);
      this._enqueue({ type: "delete", table: "subgoals", id: subgoalId });
      this._saveCache();
      this.emit();
    }

    moveSubgoal(goalId, subgoalId, direction) {
      const list = this.state.subgoals
        .filter((s) => s.goal_id === goalId)
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
      const idx = list.findIndex((s) => s.id === subgoalId);
      const swapIdx = idx + direction;
      if (idx < 0 || swapIdx < 0 || swapIdx >= list.length) return;

      const a = list[idx];
      const b = list[swapIdx];
      const tmp = a.sort_order;
      a.sort_order = b.sort_order;
      b.sort_order = tmp;
      if (a.sort_order === b.sort_order) {
        a.sort_order = swapIdx;
        b.sort_order = idx;
      }

      this._enqueue({ type: "update", table: "subgoals", id: a.id, payload: { sort_order: a.sort_order } });
      this._enqueue({ type: "update", table: "subgoals", id: b.id, payload: { sort_order: b.sort_order } });
      this._saveCache();
      this.emit();
    }

    // ==================== Экспорт и Импорт JSON ====================
    exportJson() {
      return JSON.stringify(
        {
          schema_version: "001",
          exported_at: new Date().toISOString(),
          timezone: this.state.user.timezone,
          goals: this.state.goals,
          subgoals: this.state.subgoals,
          actions: this.state.actions,
          money_entries: this.state.money_entries,
          badges: this.state.badges,
        },
        null,
        2,
      );
    }

    importJson(rawText) {
      const parsed = JSON.parse(rawText);
      if (!parsed || !Array.isArray(parsed.goals)) {
        throw new Error("Неверный формат JSON: отсутствует массив goals");
      }
      const uid = this.state.user.id;
      const normalize = (arr) => (Array.isArray(arr) ? arr.map((item) => ({ ...item, user_id: uid })) : []);

      this.state.goals = normalize(parsed.goals);
      this.state.subgoals = normalize(parsed.subgoals);
      this.state.actions = normalize(parsed.actions);
      this.state.money_entries = normalize(parsed.money_entries);
      this.state.badges = normalize(parsed.badges);

      for (const g of this.state.goals) {
        const { level: _omit, ...dbGoal } = g;
        this._enqueue({ type: "upsert", table: "goals", payload: dbGoal });
      }
      for (const s of this.state.subgoals) this._enqueue({ type: "upsert", table: "subgoals", payload: s });
      for (const a of this.state.actions) this._enqueue({ type: "upsert", table: "actions", payload: a });
      for (const m of this.state.money_entries) this._enqueue({ type: "upsert", table: "money_entries", payload: m });
      for (const b of this.state.badges) this._enqueue({ type: "upsert", table: "badges", payload: b });

      this._saveCache();
      this.emit();
    }
  }

  export const store = new GoalStore();
