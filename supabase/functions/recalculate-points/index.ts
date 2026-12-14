// Supabase Edge Function: recalculate-points
// Идемпотентный серверный пересчёт очков при каждом открытии приложения.
// Требует валидный JWT-токен пользователя в заголовке Authorization.
//
// ПРИМЕР ПО ДНЯМ (действие в понедельник, пауза до пятницы):
//   Пн (день 0): действие +1        -> 10 очков
//   Вт (день 1): льготный день 1    -> 10 очков (0)
//   Ср (день 2): льготный день 2    -> 10 очков (0)
//   Чт (день 3): льготный день 3    -> 10 очков (0)
//   Пт (день 4): штраф              ->  9 очков (-1, запись в actions)
//   Пт (повторный вход):            ->  9 очков (0, идемпотентно)
//   Сб (день 5): штраф              ->  8 очков (-1, запись в actions)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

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
    const authHeader = req.headers.get("Authorization");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey =
      Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");

    if (!authHeader || !supabaseUrl || !anonKey) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Создаём клиент с JWT пользователя — RLS и auth.uid() применяются автоматически
    const supabaseUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await supabaseUser.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: "Invalid JWT" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data, error } = await supabaseUser.rpc("recalculate_user_penalties", {
      p_user_id: userData.user.id,
    });

    if (error) {
      throw error;
    }

    return new Response(JSON.stringify({ ok: true, result: data }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("recalculate-points error:", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Internal error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
