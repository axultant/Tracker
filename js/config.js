// ============================================================================
// Конфигурация приложения (замените на данные вашего проекта Supabase)
// ============================================================================
export const CONFIG = {
  SUPABASE_URL: "https://hxomqkdtkxregeitjtck.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_F6Z-WBD-jaHDfrDukR5P6A_t2bIGf7q",
  DEFAULT_TIMEZONE: "Asia/Almaty",
};

export const GRADIENTS = [
  { id: "sunset", label: "Закат", cls: "grad-sunset" },
  { id: "ocean", label: "Океан", cls: "grad-ocean" },
  { id: "violet", label: "Неон", cls: "grad-violet" },
  { id: "emerald", label: "Изумруд", cls: "grad-emerald" },
  { id: "berry", label: "Ягода", cls: "grad-berry" },
  { id: "gold", label: "Золото", cls: "grad-gold" },
  { id: "indigo", label: "Индиго", cls: "grad-indigo" },
  { id: "mint", label: "Мята", cls: "grad-mint" },
];

export const EMOJIS = [
  "🎯", "🚀", "💪", "💰", "📚", "🏃",
  "🧠", "🎸", "✈️", "🏠", "💻", "🔥",
  "🌱", "🏆", "💎", "🎨", "🧘", "⚡",
];

export const CURRENCIES = ["₸", "₽", "$", "€"];

export const TIMEZONES = [
  { value: "Asia/Almaty", label: "Алматы / Астана (UTC+5)" },
  { value: "Europe/Moscow", label: "Москва (UTC+3)" },
  { value: "Asia/Tashkent", label: "Ташкент (UTC+5)" },
  { value: "Asia/Bishkek", label: "Бишкек (UTC+6)" },
  { value: "Asia/Dubai", label: "Дубай (UTC+4)" },
  { value: "Europe/London", label: "Лондон (UTC+0/+1)" },
  { value: "America/New_York", label: "Нью-Йорк (UTC-5/-4)" },
];

export const LEVEL_TITLES = [
  "Новичок",
  "Искатель",
  "Стрелок",
  "Упорный",
  "Следопыт",
  "Мастер",
  "Чемпион",
  "Легенда",
  "Титан",
];

export const BADGE_CATALOG = [
  { code: "first_action", title: "Первое действие", emoji: "✨" },
  { code: "streak_3", title: "3 дня подряд", emoji: "🔥" },
  { code: "streak_7", title: "7 дней подряд", emoji: "⚡" },
  { code: "streak_30", title: "30 дней подряд", emoji: "👑" },
  { code: "first_subgoal", title: "Первая подцель", emoji: "🧩" },
  { code: "money_50", title: "50% накоплено", emoji: "💰" },
  { code: "money_100", title: "Цель накоплена", emoji: "💎" },
  { code: "points_50", title: "50 очков", emoji: "🎯" },
  { code: "points_100", title: "Сотня!", emoji: "🏆" },
  { code: "multi_goal", title: "3 активные цели", emoji: "🚀" },
];
