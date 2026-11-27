// Paso a paso — lógica de la app
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_KEY, FUNCION_AVISAR } from "./config.js?v=8";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "paso-a-paso-sesion" },
});

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

let yo = null;          // { id, nombre, rol }
let tareas = [];
let candidaturas = [];
let informes = [];
let vistaActual = "hoy";

// ---------- Utilidades ----------
const hoyISO = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const sumarDias = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv-SE"); };
const siguienteLaborable = (iso) => { let d = sumarDias(iso, 1); while ([0, 6].includes(new Date(d + "T12:00:00").getDay())) d = sumarDias(d, 1); return d; };
const fechaBonita = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
const fechaCorta = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "short" });
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const esAdmin = () => yo?.rol === "admin";

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("oculto");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("oculto"), 2600);
}


// Markdown sencillo para los informes
function md(texto) {
  if (!texto) return "";
  const lineas = esc(texto).split("\n");
  let html = "", enLista = false, tabla = [];
  const inline = (s) => s
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const cerrarLista = () => { if (enLista) { html += "</ul>"; enLista = false; } };
  const cerrarTabla = () => {
    if (!tabla.length) return;
    const filas = tabla.filter((f) => !/^\|\s*-/.test(f));
    html += "<table>" + filas.map((f, i) => {
      const celdas = f.replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
      const tag = i === 0 ? "th" : "td";
      return "<tr>" + celdas.map((c) => `<${tag}>${c}</${tag}>`).join("") + "</tr>";
    }).join("") + "</table>";
    tabla = [];
  };
  for (const l of lineas) {
    if (/^\s*\|/.test(l)) { cerrarLista(); tabla.push(l.trim()); continue; }
    cerrarTabla();
    if (/^#{1,6}\s/.test(l)) { cerrarLista(); html += `<h3>${inline(l.replace(/^#+\s/, ""))}</h3>`; }
    else if (/^\s*[-*]\s/.test(l)) { if (!enLista) { html += "<ul>"; enLista = true; } html += `<li>${inline(l.replace(/^\s*[-*]\s/, ""))}</li>`; }
    else if (/^\s*\d+\.\s/.test(l)) { if (!enLista) { html += "<ul>"; enLista = true; } html += `<li>${inline(l.replace(/^\s*\d+\.\s/, ""))}</li>`; }
    else if (l.trim() === "") { cerrarLista(); }
    else { cerrarLista(); html += `<p>${inline(l)}</p>`; }
  }
  cerrarLista(); cerrarTabla();
  return html;
}

// ---------- Tipos de tarea ----------
const TIPOS = {
  urgente:    { icono: "⭐", etiqueta: "Importante" },
  entrevista: { icono: "🗓️", etiqueta: "Entrevista" },
  ir:         { icono: "🚶‍♀️", etiqueta: "Ir en persona" },
  llamar:     { icono: "📞", etiqueta: "Llamar por teléfono" },
  web:        { icono: "🌐", etiqueta: "Apuntarse en una web" },
  hecho:      { icono: "✅", etiqueta: "Ya está hecho" },
  otro:       { icono: "📝", etiqueta: "Tarea" },
};
const ORDEN_TIPO = { urgente: 0, entrevista: 0, llamar: 2, web: 3, ir: 4, otro: 5, hecho: 6 };

// ---------- Entrada ----------
async function iniciar() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  const { data } = await sb.auth.getSession();
  if (data.session) await entrar(); else mostrarLogin();
  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") mostrarLogin(); });
}

function mostrarLogin() {
  $("#app").classList.add("oculto");
  $("#vista-login").classList.remove("oculto");
}

$("#form-login").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#login-error"); err.classList.add("oculto");
  const { error } = await sb.auth.signInWithPassword({ email: $("#login-email").value.trim(), password: $("#login-pass").value });
  if (error) { err.textContent = "Correo o contraseña incorrectos"; err.classList.remove("oculto"); return; }
  await entrar();
});

async function entrar() {
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return mostrarLogin();
  const { data: perfil } = await sb.from("perfiles").select("*").eq("id", u.user.id).maybeSingle();
  if (!perfil) {
    $("#login-error").textContent = "Esta cuenta todavía no está activada. Avisa a Daniel.";
    $("#login-error").classList.remove("oculto");
    await sb.auth.signOut();
    return;
  }
  yo = perfil;
  $("#vista-login").classList.add("oculto");
  $("#app").classList.remove("oculto");
  $$(".solo-admin").forEach((el) => el.classList.toggle("oculto", !esAdmin()));
  pintarCabecera();
  await cargarDatos();
  revisarAvisos();
}

function pintarCabecera() {
  const h = Number(new Date().toLocaleTimeString("es-ES", { hour: "2-digit", hour12: false, timeZone: "Europe/Madrid" }));
  const saludo = h < 14 ? "Buenos días" : h < 21 ? "Buenas tardes" : "Buenas noches";
  $("#saludo").textContent = `${saludo}, ${yo.nombre}`;
  const f = fechaBonita(hoyISO()); $("#fecha-hoy").textContent = f.charAt(0).toUpperCase() + f.slice(1);
}

// ---------- Datos ----------
async function cargarDatos() {
  const desde = sumarDias(hoyISO(), -45);
  const [t, c, i] = await Promise.all([
    sb.from("tareas").select("*").gte("fecha", desde).order("fecha", { ascending: true }),
    sb.from("candidaturas").select("*").order("fecha_inscripcion", { ascending: false }),
    sb.from("informes").select("*").order("fecha", { ascending: false }).limit(30),
  ]);
  tareas = t.data || []; candidaturas = c.data || []; informes = i.data || [];
  pintar();
}

function pintar() {
  pintarHoy();
  pintarCandidaturas();
  pintarInforme();
  if (esAdmin()) pintarDaniel();
}

// ---------- HOY ----------
const esDeDaniel = (t) => /^daniel\s*:/i.test(t.titulo || "");
function tareasParaHoy() {
  const hoy = hoyISO();
  return tareas.filter((t) => (esAdmin() || !esDeDaniel(t)) &&
    (t.estado === "pendiente" && t.fecha <= hoy) ||
    (t.estado === "pospuesta" && (t.pospuesta_a || t.fecha) <= hoy));
}

function hechasHoy() {
  const hoy = hoyISO();
  return tareas.filter((t) => (esAdmin() || !esDeDaniel(t)) && ["hecha", "no_se_puede", "pospuesta"].includes(t.estado) && t.actualizado_en &&
    new Date(t.actualizado_en).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" }) === hoy &&
    !(t.estado === "pospuesta" && (t.pospuesta_a || "") <= hoy));
}

// Opciones de "cómo ha ido" y de "no se puede", según el tipo de tarea
const RESULTADOS = {
  llamar: ["Me piden que mande el currículum por correo", "Me llamarán ellos", "¡Tengo una entrevista!", "Me han dicho que me pase a dejar el currículum", "No buscan a nadie ahora", "Sin novedad"],
  ir: ["Les he dejado el currículum", "Me piden que lo mande por correo", "Me llamarán ellos", "¡Tengo una entrevista!", "No buscan a nadie ahora", "Sin novedad"],
  entrevista: ["Ha ido bien", "Me llamarán ellos", "Me han dicho que no", "¡Me han cogido!"],
  urgente: ["Hecho, sin novedad", "Me llamarán ellos", "¡Tengo una entrevista!", "Me piden que mande el currículum por correo"],
};
// accion: "otro_dia" = vuelve el próximo día laborable; "ayuda" = avisa a Daniel y se queda pendiente; "cerrar" = se cierra
const MOTIVOS = {
  llamar: [["No me lo cogen", "otro_dia"], ["Me han dicho que llame otro día", "otro_dia"], ["Ya no buscan a nadie", "cerrar"], ["No me interesa", "cerrar"], ["El número no existe", "cerrar"]],
  ir: [["Estaba cerrado", "otro_dia"], ["No he podido ir hoy", "otro_dia"], ["Ya no buscan a nadie", "cerrar"], ["No me interesa", "cerrar"]],
  web: [["No sé hacerlo, que me ayude Daniel", "ayuda"], ["La web no funciona", "ayuda"], ["Ya estaba apuntada", "cerrar"], ["No me interesa", "cerrar"]],
  entrevista: [["No he podido ir", "ayuda"], ["La han cambiado de día", "ayuda"], ["No me interesa", "cerrar"]],
  urgente: [["No he podido", "otro_dia"], ["Necesito ayuda de Daniel", "ayuda"], ["No me interesa", "cerrar"]],
  otro: [["Otro día", "otro_dia"], ["Necesito ayuda de Daniel", "ayuda"], ["No me interesa", "cerrar"]],
};
const motivosDe = (tipo) => MOTIVOS[tipo] || MOTIVOS.otro;

const mapa = (dir) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dir)}&travelmode=driving`;
const paradasDe = (t) => (Array.isArray(t.paradas) ? t.paradas.filter((p) => p && (p.direccion || p.nombre)) : []);
const paradaResuelta = (p) => p.estado === "hecha" || p.estado === "no_se_puede";

function tarjetaTarea(t) {
  const tipo = TIPOS[t.tipo] || TIPOS.otro;
  const lugar = [t.empresa, t.pueblo].filter(Boolean).join(" · ");
  const antigua = t.fecha < sumarDias(hoyISO(), -1) ? `<span class="antigua">De ${t.estado === "pospuesta" ? "otro día" : fechaCorta(t.fecha)}</span> ` : "";
  const paradas = paradasDe(t);
  const botones = [];

  // Paradas de una ruta: cada una con su estado
  let htmlParadas = "";
  if (paradas.length) {
    const hechas = paradas.filter(paradaResuelta).length;
    htmlParadas = `${hechas ? `<div class="progreso">${hechas} de ${paradas.length} ${hechas === 1 ? "hecha" : "hechas"}</div>` : ""}
      <ol class="paradas">${paradas.map((p, i) => {
        const fin = paradaResuelta(p);
        return `<li class="parada ${fin ? "parada-fin" : ""}">
          <div class="parada-num">${p.estado === "hecha" ? "✓" : p.estado === "no_se_puede" ? "✗" : i + 1}</div>
          <div class="parada-info">
            <div class="parada-nombre">${esc(p.nombre || "Parada " + (i + 1))}</div>
            ${p.sobre ? `<div class="parada-sobre">🏢 ${esc(p.sobre)}</div>` : ""}
            ${p.direccion ? `<div class="parada-dir">📍 ${esc(p.direccion)}</div>` : ""}
            ${p.nota ? `<div class="parada-dir">${esc(p.nota)}</div>` : ""}
            ${fin ? `<div class="parada-estado">${p.estado === "hecha" ? "✓ " + esc(p.resultado || "Hecho") : "✗ " + esc(p.motivo || "No se pudo")}
                 <button class="deshacer" data-accion="parada-deshacer" data-id="${t.id}" data-i="${i}">Deshacer</button></div>`
              : `<div class="parada-botones">
                  ${p.direccion ? `<a class="boton pequeno" target="_blank" rel="noopener" href="${mapa(p.direccion)}">🗺️ Cómo llegar</a>` : ""}
                  ${p.telefono ? `<a class="boton pequeno" href="tel:${esc(String(p.telefono).replace(/\s/g, ""))}">📞 Llamar</a>` : ""}
                </div>
                <div class="parada-botones">
                  <button class="boton pequeno b-hecho" data-accion="parada-hecha" data-id="${t.id}" data-i="${i}">✓ He ido</button>
                  <button class="boton pequeno b-no" data-accion="parada-no" data-id="${t.id}" data-i="${i}">✗ No he podido</button>
                </div>`}
          </div>
        </li>`;
      }).join("")}</ol>`;
    const pendientes = paradas.filter((p) => !paradaResuelta(p) && p.direccion);
    if (pendientes.length > 1) {
      const destino = pendientes[pendientes.length - 1].direccion;
      const puntos = pendientes.slice(0, -1).map((p) => p.direccion).join("|");
      botones.push(`<a class="boton principal" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}&waypoints=${encodeURIComponent(puntos)}&travelmode=driving">🚗 Ver la ruta (${pendientes.length} paradas)</a>`);
    }
  }
  if (t.telefono) botones.push(`<a class="boton principal" href="tel:${esc(t.telefono.replace(/\s/g, ""))}">📞 Llamar ahora</a>`);
  if (t.direccion && !paradas.length) botones.push(`<a class="boton ${t.telefono ? "" : "principal"}" target="_blank" rel="noopener" href="${mapa(t.direccion)}">🗺️ Cómo llegar</a>`);
  if (t.enlace) botones.push(`<a class="boton ${t.telefono || t.direccion ? "" : "principal"}" target="_blank" rel="noopener" href="${esc(t.enlace)}">🌐 Abrir la página</a>`);
  if (t.tipo !== "hecho") botones.push(`<button class="boton ayuda" data-accion="ayuda" data-id="${t.id}">🙋 Pedir ayuda a Daniel</button>`);
  if (t.tipo === "hecho" && /infojobs/i.test(t.origen || "")) botones.push(`<button class="boton" data-ir="candidaturas">📋 Ver dónde te he apuntado</button>`);

  let estado;
  if (t.tipo === "hecho") {
    estado = `<div class="estado-botones" style="grid-template-columns:1fr"><button class="boton b-hecho" data-accion="hecha" data-id="${t.id}"><span class="ic">👍</span>Entendido</button></div>`;
  } else if (paradas.length) {
    estado = `<div class="estado-botones" style="grid-template-columns:1fr 1fr">
        <button class="boton b-manana" data-accion="manana" data-id="${t.id}"><span class="ic">⏰</span>Lo que falta, otro día</button>
        <button class="boton b-no" data-accion="ruta-no" data-id="${t.id}"><span class="ic">✗</span>Hoy no puedo ir</button>
      </div>`;
  } else {
    estado = `<div class="estado-botones">
        <button class="boton b-hecho" data-accion="hecha" data-id="${t.id}"><span class="ic">✓</span>Hecho</button>
        <button class="boton b-no" data-accion="no" data-id="${t.id}"><span class="ic">✗</span>No se puede</button>
        <button class="boton b-manana" data-accion="manana" data-id="${t.id}"><span class="ic">⏰</span>Otro día</button>
      </div>`;
  }

  return `<article class="tarjeta tarea tipo-${esc(t.tipo)}">
    <div class="tarea-cabeza">
      <div class="tarea-icono">${tipo.icono}</div>
      <div>
        <div class="tarea-etiqueta">${antigua}${tipo.etiqueta}${t.opcional ? '<span class="opcional">Si te apetece</span>' : ""}</div>
        <div class="tarea-titulo">${esc(t.titulo)}</div>
        ${lugar ? `<div class="tarea-lugar">${esc(lugar)}</div>` : ""}
      </div>
    </div>
    ${t.sobre_empresa ? `<div class="sobre-empresa"><strong>🏢 Qué es ${esc(t.empresa || "esta empresa")}</strong>${esc(t.sobre_empresa)}</div>` : ""}
    ${t.descripcion ? `<div class="tarea-texto">${esc(t.descripcion).replace(/\n/g, "<br>")}</div>` : ""}
    ${t.horario ? `<div class="tarea-texto">🕒 ${esc(t.horario)}</div>` : ""}
    ${t.direccion && !paradas.length ? `<div class="tarea-texto">📍 ${esc(t.direccion)}</div>` : ""}
    ${htmlParadas}
    ${t.guion ? `<details class="guion"><summary>💬 Qué decir</summary><p>${esc(t.guion)}</p></details>` : ""}
    ${botones.length ? `<div class="acciones">${botones.join("")}</div>` : ""}
    ${estado}
  </article>`;
}

function pintarHoy() {
  const hoy = hoyISO();
  const inf = informes.find((i) => i.fecha === hoy) || informes[0];
  const res = $("#resumen-dia");
  if (inf?.resumen_madre) {
    res.innerHTML = `${md(inf.resumen_madre)}${inf.fecha !== hoy ? `<p class="suave" style="font-size:15px">(Resumen del ${fechaCorta(inf.fecha)})</p>` : ""}`;
    res.classList.remove("oculto");
  } else res.classList.add("oculto");

  const lista = tareasParaHoy().sort((a, b) =>
    (ORDEN_TIPO[a.tipo] ?? 5) - (ORDEN_TIPO[b.tipo] ?? 5) || Number(a.opcional) - Number(b.opcional) || a.prioridad - b.prioridad);

  const importantes = lista.filter((t) => ["urgente", "entrevista"].includes(t.tipo));
  const porHacer = lista.filter((t) => !["urgente", "entrevista", "hecho"].includes(t.tipo));
  const yaHecho = lista.filter((t) => t.tipo === "hecho");

  let html = "";
  if (importantes.length) html += `<h2 class="seccion-titulo">Lo más importante</h2>` + importantes.map(tarjetaTarea).join("");
  if (porHacer.length) html += `<h2 class="seccion-titulo">Para hoy</h2>` + porHacer.map(tarjetaTarea).join("");
  if (yaHecho.length) html += `<h2 class="seccion-titulo">Te cuento lo que ya está hecho</h2>` + yaHecho.map(tarjetaTarea).join("");
  if (!lista.length) html = `<div class="vacio"><div class="grande">🌿</div><p><strong>Todo hecho por hoy.</strong></p><p>Descansa, mañana habrá más.</p></div>`;
  $("#lista-tareas").innerHTML = html;

  const hechas = hechasHoy();
  $("#hechas").classList.toggle("oculto", !hechas.length);
  $("#lista-hechas").innerHTML = hechas.map((t) => {
    const marca = t.estado === "hecha" ? "✓ " + esc(t.resultado && t.resultado !== "Hecho, sin novedad" ? t.resultado : "Hecho") : t.estado === "no_se_puede" ? `✗ ${esc(t.motivo || "No se pudo")}` : "⏰ Para otro día";
    return `<div class="hecha-item"><div><div class="marca">${marca}</div><div>${esc(t.titulo)}</div></div>
      <button class="deshacer" data-accion="deshacer" data-id="${t.id}">Deshacer</button></div>`;
  }).join("");

  // Ánimo semanal
  const lunes = (() => { const d = new Date(hoy + "T12:00:00"); const dia = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dia); return d.toLocaleDateString("sv-SE"); })();
  const semana = tareas.filter((t) => t.estado === "hecha" && t.tipo !== "hecho" && !esDeDaniel(t) && t.actualizado_en &&
    new Date(t.actualizado_en).toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" }) >= lunes).length;
  const animo = $("#animo");
  if (semana > 0) { animo.textContent = `🌱 Esta semana llevas ${semana} ${semana === 1 ? "cosa hecha" : "cosas hechas"}. ¡Muy bien!`; animo.classList.remove("oculto"); }
  else animo.classList.add("oculto");
}

// ---------- Cambiar estado ----------
// Ventana de opciones de un toque. Devuelve el texto elegido o null.
function elegir(titulo, opciones) {
  return new Promise((resolver) => {
    const dlg = $("#dlg-opciones");
    $("#dlg-titulo").textContent = titulo;
    $("#dlg-lista").innerHTML = opciones.map((o, i) => `<button data-op="${i}">${esc(o)}</button>`).join("");
    const cerrar = (valor) => { dlg.close(); resolver(valor); };
    $("#dlg-lista").onclick = (e) => { const b = e.target.closest("[data-op]"); if (b) cerrar(opciones[Number(b.dataset.op)]); };
    $("#dlg-cancelar").onclick = () => cerrar(null);
    dlg.showModal();
  });
}

const avisarDaniel = (titulo, cuerpo) => { if (!esAdmin()) enviarAviso({ titulo, cuerpo, para: "admin" }); };

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-accion]");
  if (!b) return;
  const t = tareas.find((x) => x.id === b.dataset.id);
  if (!t) return;
  const accion = b.dataset.accion;
  const nombre = [t.titulo, t.empresa].filter(Boolean).join(" · ");

  if (accion === "ayuda") {
    b.disabled = true;
    await crearTareaAyuda(t, null);
    const r = await enviarAviso({ titulo: `🙋 ${yo.nombre} necesita ayuda`, cuerpo: nombre, para: "admin" });
    toast(r.startsWith("Avisos enviados") ? "✓ Le he avisado a Daniel" : "No se ha podido avisar. Llámale.");
    setTimeout(() => { b.disabled = false; }, 4000);
    return;
  }

  if (accion === "hecha") {
    let resultado = null;
    if (RESULTADOS[t.tipo]) {
      resultado = await elegir("¡Bien! ¿Cómo ha ido?", RESULTADOS[t.tipo]);
      if (resultado === null) return;
    }
    await guardar(t, { estado: "hecha", resultado, motivo: null, pospuesta_a: null }, t.tipo === "hecho" ? "👍" : "✓ ¡Muy bien!");
    if (t.tipo !== "hecho") avisarDaniel(`${yo.nombre}: ✓ Hecho`, nombre + (resultado ? ` — ${resultado}` : ""));
    return;
  }

  if (accion === "no") {
    const opciones = motivosDe(t.tipo);
    const motivo = await elegir("¿Qué ha pasado?", opciones.map((o) => o[0]));
    if (motivo === null) return;
    const tipoAccion = opciones.find((o) => o[0] === motivo)[1];
    if (tipoAccion === "otro_dia") {
      await guardar(t, { estado: "pospuesta", pospuesta_a: siguienteLaborable(hoyISO()), motivo }, "⏰ Lo volvemos a intentar otro día");
      avisarDaniel(`${yo.nombre}: ⏰ ${motivo}`, nombre);
    } else if (tipoAccion === "ayuda") {
      await crearTareaAyuda(t, motivo);
      await guardar(t, { motivo }, "✓ Le he avisado a Daniel");
      enviarAviso({ titulo: `🙋 ${yo.nombre} necesita ayuda`, cuerpo: `${nombre} — ${motivo}`, para: "admin" });
    } else {
      await guardar(t, { estado: "no_se_puede", motivo, pospuesta_a: null }, "Apuntado. ¡No pasa nada!");
      avisarDaniel(`${yo.nombre}: ✗ ${motivo}`, nombre);
    }
    return;
  }

  if (accion === "manana") {
    await guardar(t, { estado: "pospuesta", pospuesta_a: siguienteLaborable(hoyISO()) }, "⏰ Lo verás el próximo día");
    avisarDaniel(`${yo.nombre}: ⏰ Para otro día`, nombre);
    return;
  }

  if (accion === "deshacer") {
    const paradas = paradasDe(t).map((p) => ({ ...p, estado: null, resultado: null, motivo: null }));
    await guardar(t, { estado: "pendiente", motivo: null, resultado: null, pospuesta_a: null, ...(paradas.length ? { paradas } : {}) }, "Vuelve a estar en tu lista");
    return;
  }

  // ----- Rutas con paradas -----
  if (accion.startsWith("parada-") || accion === "ruta-no") {
    const paradas = paradasDe(t).map((p) => ({ ...p }));
    if (accion === "ruta-no") {
      const motivo = await elegir("¿Qué ha pasado?", ["No he podido ir hoy", "No me interesa esta ruta"]);
      if (motivo === null) return;
      if (motivo === "No he podido ir hoy") {
        await guardar(t, { estado: "pospuesta", pospuesta_a: siguienteLaborable(hoyISO()), motivo }, "⏰ Lo que falta, otro día");
      } else {
        paradas.forEach((p) => { if (!paradaResuelta(p)) { p.estado = "no_se_puede"; p.motivo = motivo; } });
        await cerrarRuta(t, paradas, motivo);
      }
      avisarDaniel(`${yo.nombre}: ${motivo}`, nombre);
      return;
    }
    const p = paradas[Number(b.dataset.i)];
    if (!p) return;
    if (accion === "parada-deshacer") { p.estado = null; p.resultado = null; p.motivo = null; }
    if (accion === "parada-hecha") {
      const r = await elegir(`${p.nombre || "Parada"}: ¿cómo ha ido?`, RESULTADOS.ir);
      if (r === null) return;
      p.estado = "hecha"; p.resultado = r; p.fecha = hoyISO();
      avisarDaniel(`${yo.nombre}: ✓ ${p.nombre || "Parada"}`, r);
    }
    if (accion === "parada-no") {
      const opciones = MOTIVOS.ir;
      const m = await elegir(`${p.nombre || "Parada"}: ¿qué ha pasado?`, opciones.map((o) => o[0]));
      if (m === null) return;
      if (opciones.find((o) => o[0] === m)[1] === "otro_dia") {
        p.nota = m + " (" + fechaCorta(hoyISO()) + ")";
        avisarDaniel(`${yo.nombre}: ⏰ ${p.nombre || "Parada"}`, m);
        const quedan = paradas.filter((x) => !paradaResuelta(x));
        if (quedan.length === 1) {
          await guardar(t, { paradas, estado: "pospuesta", pospuesta_a: siguienteLaborable(hoyISO()) }, "⏰ Esa parada queda para otro día");
        } else {
          await guardar(t, { paradas }, "⏰ Esa parada queda para otro día. Puedes seguir con las demás.");
        }
        return;
      } else { p.estado = "no_se_puede"; p.motivo = m; }
      avisarDaniel(`${yo.nombre}: ✗ ${p.nombre || "Parada"}`, m);
    }
    if (paradas.every(paradaResuelta)) await cerrarRuta(t, paradas);
    else await guardar(t, { paradas, estado: t.estado === "pospuesta" && t.pospuesta_a > hoyISO() ? t.estado : "pendiente" }, accion === "parada-deshacer" ? "Deshecho" : "✓ Apuntado");
  }
});

async function cerrarRuta(t, paradas, motivo = null) {
  const alguna = paradas.some((p) => p.estado === "hecha");
  await guardar(t, { paradas, estado: alguna ? "hecha" : "no_se_puede", resultado: alguna ? "Ruta terminada" : null, motivo: alguna ? null : (motivo || "No se pudo ninguna parada"), pospuesta_a: null },
    alguna ? "🌿 ¡Ruta terminada!" : "Apuntado. ¡No pasa nada!");
}

// Cuando ella pide ayuda, a Daniel le aparece una tarea suya (ella no la ve).
// Una por tarea y día: si pulsa varias veces no se duplica.
async function crearTareaAyuda(t, motivo) {
  if (esDeDaniel(t)) return;
  const hoy = hoyISO();
  const lineas = [
    `${yo.nombre} ha pedido ayuda${motivo ? `: «${motivo}»` : "."}`,
    `Tarea: ${t.titulo}`,
    t.descripcion ? `Lo que tenía que hacer: ${t.descripcion}` : null,
    "Cuando lo resuelvas con ella, márcala como hecha.",
  ].filter(Boolean);
  const { error } = await sb.from("tareas").upsert({
    clave: `ayuda-${t.clave || t.id}-${hoy}`, fecha: hoy, tipo: "urgente", prioridad: 1, opcional: false,
    titulo: `Daniel: ayudar con «${t.titulo}»`, descripcion: lineas.join("\n"),
    empresa: t.empresa || null, pueblo: t.pueblo || null, direccion: t.direccion || null, horario: t.horario || null,
    telefono: t.telefono || null, enlace: t.enlace || null, guion: null, origen: "ayuda", paradas: null,
    sobre_empresa: t.sobre_empresa || null, actualizado_por: yo.nombre, actualizado_en: new Date().toISOString(),
  }, { onConflict: "clave", ignoreDuplicates: true });
  if (error) console.warn("No se pudo crear la tarea de ayuda", error);
  else if (esAdmin()) await cargarDatos();
}

async function guardar(t, cambios, mensaje) {
  const datos = { ...cambios, actualizado_por: yo.nombre, actualizado_en: new Date().toISOString() };
  const { error } = await sb.from("tareas").update(datos).eq("id", t.id);
  if (error) return toast("No se ha podido guardar. Prueba otra vez.");
  Object.assign(t, datos);
  pintar();
  toast(mensaje);
}

// ---------- CANDIDATURAS ----------
function claseEstado(e) {
  const s = (e || "").toLowerCase();
  if (s.includes("descart")) return "e-descartada";
  if (s.includes("cerrad")) return "e-cerrada";
  if (s.includes("final")) return "e-finalista";
  if (s.includes("entrevista")) return "e-entrevista";
  if (s.includes("proceso")) return "e-proceso";
  if (s.includes("leíd") || s.includes("leid") || s.includes("visto")) return "e-leido";
  return "e-inscrita";
}

function pintarCandidaturas() {
  const cuenta = {};
  candidaturas.forEach((c) => { const k = claseEstado(c.estado); cuenta[k] = (cuenta[k] || 0) + 1; });
  const nombres = { "e-inscrita": "Apuntada", "e-leido": "Han leído el CV", "e-proceso": "En proceso", "e-finalista": "Finalista", "e-entrevista": "Entrevista", "e-descartada": "Descartada", "e-cerrada": "Cerrada" };
  $("#resumen-cand").innerHTML = `<span class="chip">Total: ${candidaturas.length}</span>` +
    Object.entries(cuenta).map(([k, n]) => `<span class="chip estado ${k}">${nombres[k]}: ${n}</span>`).join("");
  $("#lista-cand").innerHTML = candidaturas.length ? candidaturas.map((c) => `
    <div class="tarjeta cand">
      <div class="cand-puesto">${esc(c.puesto || "Puesto")}</div>
      <div class="cand-empresa">${esc([c.empresa, c.localidad].filter(Boolean).join(" · "))}</div>
      ${c.jornada || c.salario ? `<div class="suave" style="font-size:16px">${esc([c.jornada, c.salario].filter(Boolean).join(" · "))}</div>` : ""}
      ${c.ultima_novedad ? `<div style="font-size:16px">📌 ${esc(c.ultima_novedad)}</div>` : ""}
      ${c.detalle ? `<details class="guion"><summary>📋 Qué es este trabajo</summary><p>${esc(c.detalle)}</p></details>` : ""}
      ${c.si_llaman || (Array.isArray(c.preguntas) && c.preguntas.length) ? `<details class="guion si-llaman"><summary>📞 Si te llaman de aquí</summary>
        ${c.si_llaman ? `<p>${esc(c.si_llaman)}</p>` : ""}
        ${Array.isArray(c.preguntas) && c.preguntas.length ? `<div class="preguntas">${c.preguntas.map((q) => `
          <div class="pregunta"><div class="p-q">❓ ${esc(q.pregunta || "")}</div><div class="p-r">💬 ${esc(q.respuesta || "")}</div></div>`).join("")}</div>` : ""}
      </details>` : ""}
      <div class="cand-pie">
        <span class="estado ${claseEstado(c.estado)}">${esc(c.estado)}</span>
        <span class="suave">${esc(c.fuente)}${c.fecha_inscripcion ? " · " + fechaCorta(c.fecha_inscripcion) : ""}</span>
        ${c.enlace ? `<a href="${esc(c.enlace)}" target="_blank" rel="noopener">Ver oferta</a>` : ""}
      </div>
    </div>`).join("") : `<div class="vacio"><div class="grande">📋</div><p>Todavía no hay candidaturas apuntadas.</p></div>`;
}

// ---------- INFORME ----------
let informeElegido = null;
function pintarInforme() {
  const cont = $("#informe");
  if (!informes.length) { cont.innerHTML = `<div class="vacio"><div class="grande">📰</div><p>Aún no hay informes.</p></div>`; return; }
  const inf = informes.find((i) => i.fecha === informeElegido) || informes[0];
  const selector = `<div class="selector-dia"><label for="sel-inf">Día:</label><select id="sel-inf">${informes.map((i) =>
    `<option value="${i.fecha}" ${i.fecha === inf.fecha ? "selected" : ""}>${fechaBonita(i.fecha)}</option>`).join("")}</select>
</div>`;
  let cuerpo = `<div class="tarjeta informe-texto">${md(inf.resumen_madre || "")}</div>`;
  if (esAdmin()) {
    if (inf.informe_daniel) cuerpo += `<div class="tarjeta informe-texto"><h3>Informe completo</h3>${md(inf.informe_daniel)}</div>`;
    if (inf.mercado) cuerpo += `<div class="tarjeta informe-texto"><h3>Cómo está el mercado</h3>${md(inf.mercado)}</div>`;
  }
  if (inf.consejos) cuerpo += `<div class="tarjeta informe-texto"><h3>Consejos</h3>${md(inf.consejos)}</div>`;
  cont.innerHTML = selector + cuerpo;
  $("#sel-inf").addEventListener("change", (e) => { informeElegido = e.target.value; pintarInforme(); });
}

// ---------- PANEL DANIEL ----------
function pintarDaniel() {
  const hoy = hoyISO();
  const hace7 = sumarDias(hoy, -7);
  const recientes = tareas.filter((t) => t.fecha >= hace7);
  const n = (f) => recientes.filter(f).length;
  const activas = candidaturas.filter((c) => !/descart|cerrad/i.test(c.estado || "")).length;
  const historial = tareas.filter((t) => t.fecha >= sumarDias(hoy, -14)).sort((a, b) => String(b.actualizado_en || b.creado || "").localeCompare(String(a.actualizado_en || a.creado || "")));
  $("#panel-daniel").innerHTML = `
    <div class="cifras">
      <div class="cifra"><b>${tareasParaHoy().filter((t) => t.tipo !== "hecho").length}</b><span>Pendientes hoy</span></div>
      <div class="cifra"><b>${n((t) => t.estado === "hecha" && t.tipo !== "hecho")}</b><span>Hechas (7 días)</span></div>
      <div class="cifra"><b>${n((t) => t.estado === "no_se_puede")}</b><span>No se pudo (7 días)</span></div>
      <div class="cifra"><b>${activas}</b><span>Candidaturas activas</span></div>
    </div>
    <div class="tarjeta">
      <h3 style="margin-bottom:10px">Avisos</h3>
      <div class="acciones">
        <button class="boton" id="probar-yo">🔔 Probar aviso (a mí)</button>
        <button class="boton" id="probar-todos">🔔 Probar aviso (a los dos)</button>
      </div>
    </div>
    <div class="tarjeta">
      <h3 style="margin-bottom:6px">Últimos 14 días</h3>
      ${historial.length ? historial.map((t) => `<div class="fila-historial">
        <span class="suave">${fechaCorta(t.fecha)}</span>
        <span>${TIPOS[t.tipo]?.icono || ""} ${esc(t.titulo)}${t.motivo ? ` <em class="suave">(${esc(t.motivo)})</em>` : ""}${t.resultado ? ` <em class="suave">— ${esc(t.resultado)}</em>` : ""}</span>
        <span>${{ pendiente: "⏳", hecha: "✓", no_se_puede: "✗", pospuesta: "⏰" }[t.estado] || ""}</span></div>`).join("") : '<p class="suave">Sin tareas todavía.</p>'}
    </div>
    <div class="tarjeta"><button class="boton" id="salir">Cerrar sesión</button></div>`;
  $("#probar-yo").onclick = async () => toast(await enviarAviso({ titulo: "Prueba de aviso", cuerpo: "Si ves esto, los avisos funcionan 🌿", para: "admin" }));
  $("#probar-todos").onclick = async () => toast(await enviarAviso({ titulo: "Prueba de aviso", cuerpo: "Si ves esto, los avisos funcionan 🌿", para: "todos" }));
  $("#salir").onclick = () => sb.auth.signOut();
}

// ---------- Navegación ----------
$$(".menu button").forEach((b) => b.addEventListener("click", () => {
  vistaActual = b.dataset.vista;
  $$(".menu button").forEach((x) => x.classList.toggle("activo", x === b));
  $$("main .vista").forEach((v) => v.classList.toggle("oculto", v.id !== "vista-" + vistaActual));
  window.scrollTo({ top: 0 });
}));

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ir]");
  if (b) document.querySelector(`.menu button[data-vista="${b.dataset.ir}"]`)?.click();
});

document.addEventListener("visibilitychange", () => { if (!document.hidden && yo) { pintarCabecera(); cargarDatos(); } });

// ---------- Avisos (notificaciones) ----------
const b64aUint8 = (b64) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

async function revisarAvisos() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
  if (Notification.permission === "granted") { await suscribir().catch(() => {}); return; }
  if (Notification.permission !== "denied") $("#avisos-barra").classList.remove("oculto");
}

async function suscribir() {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { publicKey } = await (await fetch(FUNCION_AVISAR)).json();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64aUint8(publicKey) });
  }
  const j = sub.toJSON();
  await sb.from("suscripciones_push").upsert({ user_id: yo.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: "endpoint" });
}

$("#btn-avisos").addEventListener("click", async () => {
  const p = await Notification.requestPermission();
  if (p === "granted") { await suscribir(); $("#avisos-barra").classList.add("oculto"); toast("🔔 Avisos activados"); }
  else toast("Sin permiso no te podré avisar");
});

async function enviarAviso({ titulo, cuerpo, para, url }) {
  try {
    const { data } = await sb.auth.getSession();
    const r = await fetch(FUNCION_AVISAR, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token },
      body: JSON.stringify({ titulo, cuerpo, para, url }),
    });
    const j = await r.json();
    return j.error ? "Error: " + j.error : `Avisos enviados: ${j.enviados}`;
  } catch (e) { return "No se pudo avisar"; }
}

// ---------- Instalar ----------
let eventoInstalar = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); eventoInstalar = e; $("#instalar-barra").classList.remove("oculto"); });
$("#btn-instalar").addEventListener("click", async () => {
  if (!eventoInstalar) return;
  eventoInstalar.prompt(); await eventoInstalar.userChoice;
  eventoInstalar = null; $("#instalar-barra").classList.add("oculto");
});
window.addEventListener("appinstalled", () => $("#instalar-barra").classList.add("oculto"));

// ---------- API para la carga diaria (solo Daniel / Claude con la sesión de Daniel) ----------
// window.pasoAPaso.cargar({ tareas:[...], candidaturas:[...], informe:{fecha,...}, aviso:{titulo,cuerpo,para} })
window.pasoAPaso = {
  async cargar(datos) {
    if (!esAdmin()) throw new Error("Solo el administrador puede cargar datos");
    const res = { tareasNuevas: 0, candidaturas: 0, informe: false, aviso: null, errores: [] };
    if (datos.tareas?.length) {
      const base = { descripcion: null, empresa: null, pueblo: null, direccion: null, horario: null, telefono: null,
        enlace: null, guion: null, prioridad: 3, opcional: false, origen: null, paradas: null, sobre_empresa: null };
      const filas = datos.tareas.map((t) => ({ ...base, ...t }));
      const { data, error } = await sb.from("tareas").upsert(filas, { onConflict: "clave", ignoreDuplicates: true }).select("id");
      if (error) res.errores.push("tareas: " + error.message); else res.tareasNuevas = data.length;
    }
    if (datos.candidaturas?.length) {
      const filas = datos.candidaturas.map((c) => ({ ...c, actualizado: new Date().toISOString() }));
      const { error } = await sb.from("candidaturas").upsert(filas, { onConflict: "clave" });
      if (error) res.errores.push("candidaturas: " + error.message); else res.candidaturas = filas.length;
    }
    if (datos.informe) {
      const { error } = await sb.from("informes").upsert(datos.informe, { onConflict: "fecha" });
      if (error) res.errores.push("informe: " + error.message); else res.informe = true;
    }
    if (datos.actualizarTareas?.length) {
      for (const u of datos.actualizarTareas) {
        const { clave, ...cambios } = u;
        const { error } = await sb.from("tareas").update(cambios).eq("clave", clave);
        if (error) res.errores.push("actualizar " + clave + ": " + error.message);
      }
    }
    if (datos.aviso) res.aviso = await enviarAviso(datos.aviso);
    await cargarDatos();
    return res;
  },
  // Estado de las tareas desde una fecha, para que el barrido diario sepa qué se hizo
  async estado(desde) {
    const { data } = await sb.from("tareas").select("clave,fecha,tipo,titulo,empresa,pueblo,telefono,estado,motivo,resultado,paradas,pospuesta_a,actualizado_por,actualizado_en,origen")
      .gte("fecha", desde || sumarDias(hoyISO(), -30)).order("fecha");
    const { data: cands } = await sb.from("candidaturas").select("clave,fuente,empresa,puesto,localidad,estado,ultima_novedad,fecha_inscripcion");
    return { tareas: data, candidaturas: cands };
  },
  async aviso(titulo, cuerpo, para = "todos") { return enviarAviso({ titulo, cuerpo, para }); },
  quienSoy: () => yo,
};

iniciar();
