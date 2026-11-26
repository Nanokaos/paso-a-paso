// Función "avisar": envía notificaciones push a los móviles de la familia.
// GET  -> devuelve la clave pública VAPID (la crea la primera vez).
// POST -> { titulo, cuerpo, url?, para: 'todos' | 'madre' | 'admin' }
//         Solo el admin puede avisar a 'todos' o a 'madre'; cualquier miembro puede avisar al admin.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

async function clavesVapid() {
  const { data } = await admin.from("vapid").select("public_key, private_key").eq("id", 1).maybeSingle();
  if (data) return data;
  const k = webpush.generateVAPIDKeys();
  const nuevas = { id: 1, public_key: k.publicKey, private_key: k.privateKey };
  await admin.from("vapid").upsert(nuevas);
  return nuevas;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const claves = await clavesVapid();
    if (req.method === "GET") return json({ publicKey: claves.public_key });

    // Comprobar quién llama
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: "no autorizado" }, 401);
    const { data: perfil } = await admin.from("perfiles").select("rol").eq("id", u.user.id).maybeSingle();
    if (!perfil) return json({ error: "no es miembro" }, 403);

    const body = await req.json();
    const para = body.para || "todos";
    if (perfil.rol !== "admin" && para !== "admin") return json({ error: "solo puede avisar a Daniel" }, 403);

    // Destinatarios
    let q = admin.from("perfiles").select("id, rol");
    if (para === "madre") q = q.eq("rol", "madre");
    if (para === "admin") q = q.eq("rol", "admin");
    const { data: personas } = await q;
    const ids = (personas || []).map((p) => p.id);
    if (!ids.length) return json({ enviados: 0 });

    const { data: subs } = await admin.from("suscripciones_push").select("*").in("user_id", ids);

    webpush.setVapidDetails("mailto:avisos@paso-a-paso.app", claves.public_key, claves.private_key);
    const mensaje = JSON.stringify({
      titulo: body.titulo || "Paso a paso",
      cuerpo: body.cuerpo || "",
      url: body.url || "./",
    });

    let enviados = 0;
    for (const s of subs || []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, mensaje);
        enviados++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("suscripciones_push").delete().eq("id", s.id);
      }
    }
    return json({ enviados });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
