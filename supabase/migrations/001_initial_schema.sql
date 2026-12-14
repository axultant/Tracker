-- ============================================================================
-- Migration: 001_initial_schema.sql
-- Description: Gamified Goal Tracker (Telegram Mini App) — Schema, RLS, RPC
-- ============================================================================

-- 1. Версия схемы и таблица миграций
CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Пользователи (связаны 1-к-1 с auth.users)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  telegram_id BIGINT UNIQUE NOT NULL,
  display_name TEXT NOT NULL DEFAULT 'Пользователь',
  avatar_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Almaty',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Цели
CREATE TABLE IF NOT EXISTS public.goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  emoji TEXT NOT NULL DEFAULT '🎯',
  gradient TEXT NOT NULL DEFAULT 'sunset',
  deadline DATE,
  points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0),
  level INTEGER GENERATED ALWAYS AS ((points / 10) + 1) STORED,
  last_action_date DATE,
  last_penalty_date DATE,
  goal_type TEXT NOT NULL DEFAULT 'regular' CHECK (goal_type IN ('regular', 'money')),
  mode TEXT NOT NULL DEFAULT 'whole' CHECK (mode IN ('subgoals', 'whole')),
  -- Поля денежной цели
  target_amount NUMERIC(14, 2) CHECK (target_amount IS NULL OR target_amount >= 0),
  current_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (current_amount >= 0),
  currency TEXT NOT NULL DEFAULT '₸' CHECK (currency IN ('₸', '₽', '$', '€')),
  award_point_on_deposit BOOLEAN NOT NULL DEFAULT true,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Подцели (для режима 'subgoals', в т.ч. этапы-суммы для денежных целей)
CREATE TABLE IF NOT EXISTS public.subgoals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) > 0),
  note TEXT NOT NULL DEFAULT '',
  target_amount NUMERIC(14, 2) CHECK (target_amount IS NULL OR target_amount >= 0),
  is_completed BOOLEAN NOT NULL DEFAULT false,
  completed_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. История действий и списаний очков (+1 / -1)
CREATE TABLE IF NOT EXISTS public.actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  subgoal_id UUID REFERENCES public.subgoals(id) ON DELETE SET NULL,
  text TEXT NOT NULL DEFAULT '',
  action_date DATE NOT NULL,
  delta INTEGER NOT NULL CHECK (delta IN (-1, 1)),
  entry_type TEXT NOT NULL DEFAULT 'action' CHECK (entry_type IN ('action', 'deposit', 'penalty')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. История пополнений и корректировок денежной цели
CREATE TABLE IF NOT EXISTS public.money_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  amount NUMERIC(14, 2) NOT NULL,
  balance_after NUMERIC(14, 2) NOT NULL CHECK (balance_after >= 0),
  note TEXT NOT NULL DEFAULT '',
  entry_type TEXT NOT NULL DEFAULT 'deposit' CHECK (entry_type IN ('deposit', 'adjustment')),
  awarded_point BOOLEAN NOT NULL DEFAULT false,
  entry_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Бейджи (достижения пользователя)
CREATE TABLE IF NOT EXISTS public.badges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '🏅',
  earned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, code)
);

-- ============================================================================
-- Индексы по user_id и датам
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_goals_user_id ON public.goals(user_id);
CREATE INDEX IF NOT EXISTS idx_goals_user_last_action ON public.goals(user_id, last_action_date);
CREATE INDEX IF NOT EXISTS idx_subgoals_user_goal ON public.subgoals(user_id, goal_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_actions_user_date ON public.actions(user_id, action_date DESC);
CREATE INDEX IF NOT EXISTS idx_actions_goal_date ON public.actions(goal_id, action_date DESC);
CREATE INDEX IF NOT EXISTS idx_money_entries_user_date ON public.money_entries(user_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_money_entries_goal_date ON public.money_entries(goal_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_badges_user_id ON public.badges(user_id);

-- ============================================================================
-- Триггер автоматического обновления updated_at
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_goals_updated_at ON public.goals;
CREATE TRIGGER trg_goals_updated_at
  BEFORE UPDATE ON public.goals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_subgoals_updated_at ON public.subgoals;
CREATE TRIGGER trg_subgoals_updated_at
  BEFORE UPDATE ON public.subgoals
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- Row Level Security (RLS): строго auth.uid() = user_id
-- ============================================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subgoals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.money_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.badges ENABLE ROW LEVEL SECURITY;

-- users (id = auth.uid())
DROP POLICY IF EXISTS "users_select_own" ON public.users;
CREATE POLICY "users_select_own" ON public.users
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "users_update_own" ON public.users;
CREATE POLICY "users_update_own" ON public.users
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- goals
DROP POLICY IF EXISTS "goals_all_own" ON public.goals;
CREATE POLICY "goals_all_own" ON public.goals
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- subgoals
DROP POLICY IF EXISTS "subgoals_all_own" ON public.subgoals;
CREATE POLICY "subgoals_all_own" ON public.subgoals
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- actions
DROP POLICY IF EXISTS "actions_all_own" ON public.actions;
CREATE POLICY "actions_all_own" ON public.actions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- money_entries
DROP POLICY IF EXISTS "money_entries_all_own" ON public.money_entries;
CREATE POLICY "money_entries_all_own" ON public.money_entries
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- badges
DROP POLICY IF EXISTS "badges_all_own" ON public.badges;
CREATE POLICY "badges_all_own" ON public.badges
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ============================================================================
-- Серверная идемпотентная функция пересчёта очков за бездействие
--
-- ПРИМЕР ПО ДНЯМ (действие в понедельник, пауза до пятницы):
--   Понедельник (2026-03-02): действие +1 -> очки = 10, last_action_date = 2026-03-02
--   Вторник     (2026-03-03): 1-й день без действий (льготный) -> 0 -> очки = 10
--   Среда       (2026-03-04): 2-й день без действий (льготный) -> 0 -> очки = 10
--   Четверг     (2026-03-05): 3-й день без действий (льготный) -> 0 -> очки = 10
--   Пятница     (2026-03-06): 4-й день без действий (штраф!)   -> -1 -> очки = 9
--   Повторный вход в пятницу: last_penalty_date уже = 2026-03-06 -> 0 -> очки = 9
--   Суббота     (2026-03-07): 5-й день без действий (штраф!)   -> -1 -> очки = 8
--   Если в субботу сделать действие: +1 -> очки = 9, last_action_date = 2026-03-07,
--   счётчик бездействия полностью сброшен.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.recalculate_user_penalties(p_user_id UUID DEFAULT auth.uid())
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz TEXT;
  v_today DATE;
  v_goal RECORD;
  v_grace_end DATE;
  v_start_day DATE;
  v_day DATE;
  v_current_points INTEGER;
  v_total_deducted INTEGER := 0;
  v_affected_goals INTEGER := 0;
  v_goal_deducted INTEGER;
BEGIN
  -- Проверка: обычный пользователь может пересчитывать только себя
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Forbidden: cannot recalculate penalties for another user';
  END IF;

  SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Almaty')
    INTO v_tz
    FROM public.users
   WHERE id = p_user_id;

  IF v_tz IS NULL THEN
    v_tz := 'Asia/Almaty';
  END IF;

  -- Текущая календарная дата в часовом поясе пользователя
  v_today := (now() AT TIME ZONE v_tz)::DATE;

  FOR v_goal IN
    SELECT id, points, last_action_date, last_penalty_date
      FROM public.goals
     WHERE user_id = p_user_id
       AND is_archived = false
       AND last_action_date IS NOT NULL
     FOR UPDATE
  LOOP
    -- Льготный период: 3 дня после last_action_date (дни +1, +2, +3)
    v_grace_end := v_goal.last_action_date + 3;

    -- Первый день, с которого может начисляться штраф: день +4 (v_grace_end + 1)
    -- Идемпотентность: если уже списывали до last_penalty_date, начинаем со следующего дня
    v_start_day := GREATEST(
      v_grace_end + 1,
      COALESCE(v_goal.last_penalty_date + 1, v_grace_end + 1)
    );

    IF v_start_day <= v_today THEN
      v_current_points := v_goal.points;
      v_goal_deducted := 0;
      v_day := v_start_day;

      WHILE v_day <= v_today LOOP
        IF v_current_points > 0 THEN
          v_current_points := v_current_points - 1;
          v_goal_deducted := v_goal_deducted + 1;

          INSERT INTO public.actions (
            user_id, goal_id, subgoal_id, text, action_date, delta, entry_type
          ) VALUES (
            p_user_id,
            v_goal.id,
            NULL,
            'Штраф за бездействие',
            v_day,
            -1,
            'penalty'
          );
        END IF;
        v_day := v_day + 1;
      END LOOP;

      UPDATE public.goals
         SET points = v_current_points,
             last_penalty_date = v_today
       WHERE id = v_goal.id;

      IF v_goal_deducted > 0 THEN
        v_total_deducted := v_total_deducted + v_goal_deducted;
        v_affected_goals := v_affected_goals + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'today', v_today,
    'timezone', v_tz,
    'total_deducted', v_total_deducted,
    'affected_goals', v_affected_goals
  );
END;
$$;

-- Запись о применённой миграции
INSERT INTO public.schema_migrations (version, description)
VALUES ('001', 'Initial schema, RLS policies, indexes, and idempotent penalty recalculation')
ON CONFLICT (version) DO NOTHING;
