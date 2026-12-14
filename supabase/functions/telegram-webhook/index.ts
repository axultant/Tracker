// Supabase Edge Function: telegram-webhook
// Отвечает на команду /start приветствием и кнопкой запуска Mini App.

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("OK", { status: 200 });
  }

  try {
    const botToken = Deno.env.get("BOT_TOKEN");
    const webappUrl = Deno.env.get("WEBAPP_URL") || "";
    const webhookSecret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");

    if (webhookSecret) {
      const headerSecret = req.headers.get("x-telegram-bot-api-secret-token");
      if (headerSecret !== webhookSecret) {
        return new Response("Forbidden", { status: 403 });
      }
    }

    if (!botToken) {
      return new Response("Missing BOT_TOKEN", { status: 500 });
    }

    const update = await req.json();
    const message = update?.message;
    const chatId = message?.chat?.id;
    const text = (message?.text || "").trim();

    if (!chatId || !text) {
      return new Response("OK", { status: 200 });
    }

    if (text === "/start" || text.startsWith("/start ")) {
      const firstName = message?.from?.first_name
        ? `, ${message.from.first_name}`
        : "";

      const welcomeText =
        `Привет${firstName}! 👋\n\n` +
        `Это твой личный геймифицированный трекер целей.\n\n` +
        `Как это работает:\n` +
        `🎯 Ставь обычные и денежные цели\n` +
        `⚡ Каждое действие даёт +1 очко и приближает к новому уровню\n` +
        `🔥 Копи серии дней и собирай бейджи\n` +
        `⏳ Пауза 1–3 дня безопасна, а с 4-го дня без действий очки уменьшаются (−1/день)\n\n` +
        `Нажми кнопку ниже, чтобы открыть трекер 🚀`;

      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text: welcomeText,
      };

      if (webappUrl) {
        payload.reply_markup = {
          inline_keyboard: [
            [
              {
                text: "🎯 Открыть трекер целей",
                web_app: { url: webappUrl },
              },
            ],
          ],
        };
      }

      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }

    return new Response("OK", { status: 200 });
  } catch (err) {
    console.error("telegram-webhook error:", err);
    return new Response("OK", { status: 200 });
  }
});
