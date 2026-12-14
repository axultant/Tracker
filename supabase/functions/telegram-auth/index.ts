// Supabase Edge Function: telegram-auth
// Проверяет подпись Telegram.WebApp.initData (HMAC-SHA256),
// находит или создаёт пользователя по telegram_id и возвращает JWT-сессию Supabase.
// BOT_TOKEN хранится только в секретах Edge Function.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const encoder = new TextEncoder();

async function hmacSha256(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message));
  return new Uint8Array(sig);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

async function verifyTelegramInitData(
  initData: string,
  botToken: string,
): Promise<{ valid: boolean; user?: TelegramUser; reason?: string }> {
  if (!initData || typeof initData !== "string") {
    return { valid: false, reason: "Missing initData" };
  }

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  if (!receivedHash) {
    return { valid: false, reason: "Missing hash" };
  }

  // Проверка свежести auth_date (не старше 24 часов)
  const authDate = Number(params.get("auth_date") ?? "0");
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || nowSec - authDate > 86400) {
    return { valid: false, reason: "initData expired" };
  }

  // Сортируем все пары, кроме hash, по ключу и соединяем через \n
  const entries: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key !== "hash") {
      entries.push(`${key}=${value}`);
    }
  }
  entries.sort();
  const dataCheckString = entries.join("\n");

  // secret_key = HMAC_SHA256("WebAppData", BOT_TOKEN)
  const secretKey = await hmacSha256(encoder.encode("WebAppData"), botToken);
  const calculatedHash = toHex(await hmacSha256(secretKey, dataCheckString));

  if (!timingSafeEqual(calculatedHash, receivedHash.toLowerCase())) {
    return { valid: false, reason: "Invalid signature" };
  }

  const userRaw = params.get("user");
  if (!userRaw) {
    return { valid: false, reason: "Missing user payload" };
  }

  try {
    const user = JSON.parse(userRaw) as TelegramUser;
    if (!user.id) {
      return { valid: false, reason: "Missing telegram user id" };
    }
    return { valid: true, user };
  } catch {
    return { valid: false, reason: "Malformed user JSON" };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const botToken = Deno.env.get("BOT_TOKEN");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey =
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
    const anonKey =
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");

    if (!botToken || !supabaseUrl || !serviceRoleKey || !anonKey) {
      return new Response(JSON.stringify({ error: "Server misconfiguration" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const initData = body?.initData ?? "";
    const timezone = typeof body?.timezone === "string" && body.timezone.length <= 64
      ? body.timezone
      : undefined;

    const verification = await verifyTelegramInitData(initData, botToken);
    if (!verification.valid || !verification.user) {
      return new Response(
        JSON.stringify({ error: verification.reason ?? "Unauthorized" }),
        {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const tgUser = verification.user;
    const email = `tg_${tgUser.id}@telegram.local`;
    const displayName = [tgUser.first_name, tgUser.last_name]
      .filter(Boolean)
      .join(" ")
      .trim() || tgUser.username || `User ${tgUser.id}`;

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const supabaseAnon = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 1. Проверяем, существует ли пользователь в public.users
    const { data: existingProfile } = await supabaseAdmin
      .from("users")
      .select("id, timezone")
      .eq("telegram_id", tgUser.id)
      .maybeSingle();

    if (!existingProfile) {
      // Создаём пользователя в auth.users (если ещё не создан)
      const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: {
          telegram_id: tgUser.id,
          display_name: displayName,
        },
      });
      // Игнорируем ошибку, если запись в auth.users уже была создана ранее
      if (createErr && !createErr.message.toLowerCase().includes("already")) {
        throw createErr;
      }
    }

    // 2. Генерируем одноразовый magiclink-токен и обмениваем его на настоящую JWT-сессию Supabase
    const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    if (linkErr || !linkData?.properties?.hashed_token || !linkData?.user) {
      throw linkErr ?? new Error("Failed to generate session token");
    }

    const { data: otpData, error: otpErr } = await supabaseAnon.auth.verifyOtp({
      token_hash: linkData.properties.hashed_token,
      type: "magiclink",
    });
    if (otpErr || !otpData?.session) {
      throw otpErr ?? new Error("Failed to verify session token");
    }

    const userId = linkData.user.id;

    // 3. Upsert профиля в public.users
    const upsertPayload: Record<string, unknown> = {
      id: userId,
      telegram_id: tgUser.id,
      display_name: displayName,
      avatar_url: tgUser.photo_url ?? null,
    };
    if (!existingProfile) {
      upsertPayload.timezone = timezone || "Asia/Almaty";
    }

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("users")
      .upsert(upsertPayload, { onConflict: "id" })
      .select("*")
      .single();

    if (profileErr) {
      throw profileErr;
    }

    // 4. Сразу выполняем идемпотентный пересчёт очков за бездействие
    const { data: recalc } = await supabaseAdmin.rpc("recalculate_user_penalties", {
      p_user_id: userId,
    });

    return new Response(
      JSON.stringify({
        session: {
          access_token: otpData.session.access_token,
          refresh_token: otpData.session.refresh_token,
          expires_in: otpData.session.expires_in,
          expires_at: otpData.session.expires_at,
          token_type: otpData.session.token_type,
        },
        user: profile,
        recalc,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  } catch (err) {
    console.error("telegram-auth error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
