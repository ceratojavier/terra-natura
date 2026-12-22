import { fechaHoraArgentina, parsearFechaHora } from "@/lib/fecha-hora-argentina";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { ArrowLeft, Bell, BellRing, CheckCheck, FlaskConical, Camera, ChevronDown, FileText, LayoutDashboard, Mail, MessageCircle, PhoneCall, Pencil, RefreshCw, Search, Send, SlidersHorizontal, Sparkles, UserRound, History, Workflow, CalendarDays, X, BrainCircuit } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, claveGuardada, faltaClave, resolveApiBase } from "@/api/client";
import { LOGO_URL } from "@/config/brand";
import { LoadingPanel } from "@/components/ui/feedback";
import { HelpTip } from "@/components/ui/help-tip";
import { cn } from "@/lib/utils";
import { bandejaApi, type Consulta, type DebugDisponibilidadSim, type EnvioResultado, type LlamadaLeida, type Mensaje } from "../api/bandeja-api";
import { AjustesAlarma } from "../components/ajustes-alarma";
import { CrmKanbanBoard } from "../components/crm-kanban-board";
import { EmbudoEtapas } from "../components/embudo-etapas";
import { FichaClientePanel } from "../components/ficha-cliente-panel";
import { BandejaInboxList } from "../components/crm-guestfolio/bandeja-inbox-list";
import { OmniBandejaList } from "../components/omni-bandeja-list";
import { ContactoInsignias, WhatsAppLogo } from "../components/contacto-insignias";
import { OmniInboxChrome } from "@/vercel-ui/components/omni-inbox-chrome";
import { BandejaCalendarioFlotante } from "@/vercel-ui/components/bandeja-calendario-flotante";
import { OmniEmbudoReserva } from "@/vercel-ui/components/omni-embudo-reserva";
import { EtiquetaContactoWhatsapp } from "@/components/etiqueta-contacto-whatsapp";
import { ConsultaCerrarPanel } from "../components/consulta-cerrar-panel";
import { ConsultaEtiquetasCrm } from "../components/consulta-etiquetas-crm";
import { PmsChatView } from "../components/pms-chat-view";
import { CalendarioConversacionDialog } from "../components/calendario-conversacion-dialog";
import { CotizacionPreviewDialog } from "../components/cotizacion-preview-dialog";
import { BandejaComposerOpciones } from "../components/bandeja-composer-opciones";
import { BandejaFotosEnvioDialog } from "../components/bandeja-fotos-envio-dialog";
import { BandejaMensajesRapidos } from "../components/bandeja-mensajes-rapidos";
import { BandejaIaLinea } from "../components/bandeja-ia-linea";
import { BandejaCorregirSheet } from "../components/bandeja-corregir-sheet";
import { NewReservationDialog } from "@/features/operaciones/new-reservation-dialog";
import { operacionesApi } from "@/features/operaciones/api";
import { ElegirIA } from "@/components/elegir-ia";
import { DetectedCharacteristics } from "../components/commercial-profile-panel";
import { ComprobantesPanel } from "../components/comprobantes-panel";
import { SeleccionBloqueo } from "../components/bloqueo-panel";
import "@/styles/tn-marketing.css";

type ConversacionCanal = {
  id: string;
  canal: string;
  telefono: string;
  nombre: string | null;
  estado_embudo: string;
  ultimo_mensaje?: string | null;
  ultima_interaccion?: string | null;
  huesped_id?: string | null;
};

function BandejaInstagram({ conversacionId, onAbrir }: { conversacionId: string | null; onAbrir: (id: string | null) => void }) {
  const [busqueda, setBusqueda] = useState("");
  const q = useQuery({
    queryKey: ["crm-inbox", "INSTAGRAM"],
    queryFn: () => api.get<{ conversaciones: ConversacionCanal[] }>("/api/crm/conversaciones?canal=INSTAGRAM&limit=100"),
    refetchInterval: 30_000,
  });
  const item = q.data?.conversaciones.find((c) => c.id === conversacionId);
  const items = (q.data?.conversaciones || []).filter((c) => `${c.nombre || ""} ${c.telefono} ${c.ultimo_mensaje || ""}`.toLocaleLowerCase("es-AR").includes(busqueda.trim().toLocaleLowerCase("es-AR")));
  return (
    <section className="tn-crm-inbox-shell tn-instagram-workspace">
      <aside className="tn-crm-inbox-list">
        <div className="tn-crm-inbox-list__head"><span>Instagram</span><span className="tn-conversation-count">{items.length}</span></div>
        <label className="tn-conversation-search"><Search className="h-4 w-4" aria-hidden /><input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar conversación…" aria-label="Buscar mensajes de Instagram" /></label>
        <div className="tn-conversation-list-label">MENSAJES RECIBIDOS</div>
        {q.isLoading ? <LoadingPanel label="Mensajes de Instagram" /> : null}
        {q.error ? <p className="tn-admin-panel m-2 p-3 text-xs text-rose-700">{q.error instanceof Error ? q.error.message : "No se pudieron cargar los mensajes."}</p> : null}
        {!q.isLoading && !q.error && !items.length ? <p className="tn-conversation-empty">Todavía no hay mensajes de Instagram.</p> : null}
        <ul>{items.map((c) => <li key={c.id}><button type="button" onClick={() => onAbrir(c.id)} className={`tn-crm-inbox-item w-full${c.id === conversacionId ? " tn-crm-inbox-item--active" : ""}`}><span className="tn-conversation-avatar">{(c.nombre || "I").slice(0, 1).toLocaleUpperCase("es-AR")}</span><span className="tn-conversation-copy"><span className="tn-conversation-name-row"><strong className="truncate">{c.nombre || c.telefono || "Contacto de Instagram"}</strong><time>{horaCorta(c.ultima_interaccion)}</time></span><span className="tn-conversation-preview"><span>{c.ultimo_mensaje || "Sin texto"}</span></span><span className="tn-conversation-meta"><Camera className="h-3 w-3" /> Instagram</span></span></button></li>)}</ul>
      </aside>
      <div className="tn-crm-inbox-thread tn-instagram-thread">
        {conversacionId ? <PmsChatView conversacionId={conversacionId} telefono={item?.telefono} titulo={item?.nombre || item?.telefono || "Instagram"} huespedId={item?.huesped_id} volverTo="/bandeja?canalcrm=INSTAGRAM" /> : <div className="tn-conversation-empty-state"><Camera className="h-8 w-8" /><strong>Mensajes de Instagram</strong><span>Elegí una conversación de la lista para ver el intercambio y el perfil.</span></div>}
      </div>
      <aside className="tn-crm-inbox-sidebar tn-instagram-profile">
        {item ? <><p className="tn-instagram-profile__eyebrow">Canal</p><h2>{item.nombre || "Contacto de Instagram"}</h2><p>{item.telefono || "Usuario de Instagram"}</p>{item.huesped_id ? <Link to={`/admin/pms/huespedes/${item.huesped_id}`}>Abrir ficha del huésped</Link> : <div className="tn-conversation-next-step"><span>Seguimiento</span><p>Asociá este contacto a una ficha de huésped desde el CRM para conservar el contexto de futuras consultas.</p></div>}</> : <div className="tn-conversation-empty-state"><strong>Ficha del contacto</strong><span>El contexto del huésped aparece al seleccionar un mensaje.</span></div>}
      </aside>
    </section>
  );
}

const TABS: Array<{ id: string; label: string; contador?: "sin_responder" }> = [
  { id: "todas", label: "Todas" },
  { id: "activos", label: "Consultas activas" },
  { id: "sin_responder", label: "Pendientes de respuesta", contador: "sin_responder" },
  { id: "cerradas", label: "Finalizadas" },
  { id: "otros", label: "Otros contactos" },
  { id: "archivo", label: "Spam" },
];

const CATEGORIAS_FILTRO: Array<{ id: string; label: string }> = [
  { id: "", label: "Todos" },
  { id: "cliente", label: "Consultas / huéspedes" },
  { id: "proveedor", label: "Proveedor" },
  { id: "amigo", label: "Amigo" },
  { id: "institucion", label: "Institución" },
  { id: "personal", label: "Personal" },
];

const CATEGORIAS: Array<{ id: string; label: string }> = [
  { id: "cliente", label: "Consulta" },
  { id: "proveedor", label: "Proveedor" },
  { id: "amigo", label: "Amigo" },
  { id: "institucion", label: "Institución" },
  { id: "personal", label: "Personal" },
  { id: "spam", label: "Spam" },
];

const PROMETIDOS: Array<{ id: string; label: string }> = [
  { id: "fotos", label: "Fotos" },
  { id: "ubicacion", label: "Ubicación" },
  { id: "precio", label: "Precio" },
  { id: "sena", label: "Datos para la seña / alias" },
  { id: "horarios", label: "Cómo llegar y horarios" },
];

const ETAPA: Record<string, string> = {
  nueva: "Nueva",
  cotizada: "Cotizada",
  esperando_cliente: "Esperando al cliente",
  esperando_nosotros: "Espera tu respuesta",
  reservada: "Reservada",
  perdida: "Cerrada",
};

function categoriaActual(c: Consulta): string {
  if (c.categoria === "spam") return "spam";
  if (["cliente", "potencial", "vip", "huésped", "huesped"].includes(c.etiqueta || "")) return "cliente";
  if (c.etiqueta) return c.etiqueta;
  return c.categoria === "cliente" ? "cliente" : "personal";
}

function horaCorta(iso: string | null | undefined): string {
  if (!iso) return "";
  return fechaHoraArgentina(iso, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function ultimaNocheAntesDeSalida(fecha: string | null | undefined): string {
  if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha.slice(0, 10))) return "";
  const d = new Date(`${fecha.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function duracionMedia(minutos: number): string {
  if (!minutos) return "—";
  if (minutos < 60) return `${Math.round(minutos)} min`;
  const horas = Math.floor(minutos / 60);
  const resto = Math.round(minutos % 60);
  if (horas < 24) return `${horas} h${resto ? ` ${resto} min` : ""}`;
  return `${Math.floor(horas / 24)} d ${horas % 24} h`;
}

function IndicadoresRespuesta({ items, cargando }: { items: Consulta[]; cargando: boolean }) {
  const respuestas = items.filter((c) => c.categoria === "cliente" && c.ultimo_entrante_en);
  const respondidas = respuestas.filter((c) => c.ultimo_saliente_en && new Date(c.ultimo_saliente_en).getTime() >= new Date(c.ultimo_entrante_en!).getTime());
  const tasa = respuestas.length ? Math.round((respondidas.length / respuestas.length) * 100) : 0;
  const promedio = respondidas.length ? respondidas.reduce((sum, c) => sum + Math.max(0, (new Date(c.ultimo_saliente_en!).getTime() - new Date(c.ultimo_entrante_en!).getTime()) / 60_000), 0) / respondidas.length : 0;
  return <section className="tn-conversation-response-kpis" aria-label="Indicadores de respuesta">
    <article><span>Tasa de respuesta</span><strong>{cargando ? "—" : tasa + "%"}</strong><small>Último mensaje recibido en esta bandeja</small></article>
    <article><span>Tiempo medio de respuesta</span><strong>{cargando ? "—" : duracionMedia(promedio)}</strong><small>En las consultas respondidas visibles</small></article>
    <article><span>Pendientes de respuesta</span><strong>{cargando ? "—" : respuestas.filter((c) => c.sin_responder).length}</strong><small>Conversaciones que esperan al equipo</small></article>
  </section>;
}

function fechaCortaConsulta(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("es-AR", { weekday: "short", day: "numeric", month: "numeric" }).replaceAll(".", "");
}

function ResumenConsultaSeleccionada({ consulta }: { consulta: Consulta }) {
  const intencion = consulta.listo_para_reservar ? "Formulario de seña enviado" : consulta.precio_noche_cotizado ? "Cotización enviada" : consulta.etapa_label || "Consulta nueva";
  const desde = fechaCortaConsulta(consulta.fecha_desde);
  const hasta = fechaCortaConsulta(consulta.fecha_hasta);
  const fechas = desde && hasta ? `${desde} a ${hasta}` : consulta.fechas_texto || "fechas a confirmar";
  const pax = consulta.pax ? `${consulta.pax} pax${consulta.menores != null ? ` (${Math.max(0, consulta.pax - consulta.menores)} ad., ${consulta.menores} men.)` : ""}` : "pasajeros a confirmar";
  const totalCotizado = consulta.unidades_solicitadas?.reduce((total, unidad) => total + (unidad.precio_total_ars || 0), 0) || 0;
  const cotizacion = totalCotizado ? `${pesos(totalCotizado)} total` : consulta.precio_noche_cotizado ? `${pesos(consulta.precio_noche_cotizado)} por noche` : "sin cotización cargada";
  return <div className="tn-conversation-selected-summary" aria-label="Resumen de la consulta">
    <Sparkles className="h-3.5 w-3.5" aria-hidden />
    <strong>{intencion}</strong><span>{fechas}</span><span>{pax}</span><span>{cotizacion}</span><CotizacionPreviewDialog consulta={consulta} compact />
  </div>;
}

function ConversationsTopbar({ contacto, chatApp = false }: { contacto?: Consulta | null; chatApp?: boolean }) {
  return (
    <header className="tn-conversations-topbar">
      <div className="tn-conversations-title">
        <span className="tn-conversations-eyebrow"><Sparkles className="h-3.5 w-3.5" aria-hidden /> Terra Natura OS · CRM</span>
        <h1><span className="sr-only">Bandeja de entrada de WhatsApp</span><span className="tn-conversations-title-full" aria-hidden="true">Bandeja de entrada</span><span className="tn-conversations-title-mobile" aria-hidden="true">Chats</span></h1>
        {contacto ? (
          contacto.huesped_id ? <Link className="tn-conversation-selected-name" to={"/admin/pms/huespedes/" + contacto.huesped_id}>{contacto.nombre || contacto.telefono}</Link>
            : <strong className="tn-conversation-selected-name">{contacto.nombre || contacto.telefono}</strong>
        ) : <p>Consultas, reservas y oportunidades con inteligencia comercial</p>}
      </div>
      {!chatApp ? <nav className="tn-conversations-channels" aria-label="Canales de conversación">
        <Link to="/admin/pms/bandeja" className="tn-conversation-channel tn-conversation-channel--selected"><MessageCircle className="h-4 w-4" /> WhatsApp</Link>
        <Link to="/bandeja?canalcrm=INSTAGRAM" className="tn-conversation-channel"><Camera className="h-4 w-4" /> Instagram</Link>
        <span className="tn-conversation-channel tn-conversation-channel--muted" title="Canal de correo todavía no conectado"><Mail className="h-4 w-4" /> Correo</span>
      </nav> : null}
      <div className="tn-conversations-tools">
        {chatApp
          ? <Link to="/admin/pms" className="tn-conversations-admin-link" aria-label="Abrir administración completa" title="Abrir administración"><LayoutDashboard className="h-4 w-4" /><span>Administración</span></Link>
          : <Link to="/chat-install/" className="tn-conversations-admin-link" aria-label="Instalar la app independiente de chats" title="Instalar TN Chats"><MessageCircle className="h-4 w-4" /><span>Instalar TN Chats</span></Link>}
        <button type="button" aria-label="Búsqueda en conversaciones" title="Buscar conversación" onClick={() => document.querySelector<HTMLInputElement>(".tn-conversation-search input")?.focus()}><Search className="h-4 w-4" /></button>
        <Link to="/admin/pms/bandeja?bandeja=sin_responder" className="tn-conversations-icon-link" aria-label="Conversaciones que esperan respuesta" title="Conversaciones que esperan respuesta"><Bell className="h-4 w-4" /><i /></Link>
        <span className="tn-conversations-user !h-8 !w-12 !rounded-lg !bg-[#fffaf4] !p-1" aria-label="Cabañas Alpinas Terra Natura"><img src={LOGO_URL} alt="" className="h-full w-full object-contain" /></span>
      </div>
    </header>
  );
}

function pesos(n: number | null | undefined): string {
  return n ? `$${n.toLocaleString("es-AR")}` : "";
}

function proximaAccionSugerida(c: Consulta): string {
  const lectura = c.lectura_operativa_chat;
  if (c.reserva_id) return "Verificar que la seña haya ingresado y acompañar la confirmación de la estadía.";
  if (lectura?.comprobante_enviado || (lectura?.comprobante_message_ids || []).length) return "Revisar el comprobante recibido y cotejar el ingreso en la cuenta antes de confirmar la reserva.";
  if (lectura?.cliente_indica_transferencia || lectura?.etapa === "transferencia_realizada") return "El huésped indica que transfirió. Revisar la cuenta y vincular el pago con la estadía.";
  if (lectura?.alojamiento_envio_datos_bancarios || lectura?.etapa === "datos_bancarios_entregados") return "Esperar la transferencia o el comprobante. Los datos de pago ya fueron enviados.";
  if (c.listo_para_reservar) return "El formulario se envió desde esta bandeja. Esperar que el huésped lo complete y revisar el comprobante.";
  if (!c.fecha_desde || !c.fecha_hasta) return "Confirmar las fechas exactas para consultar disponibilidad.";
  if (c.precio_noche_cotizado || ["cotizada", "esperando_cliente"].includes(c.etapa)) return c.sin_responder ? "La cotización ya fue enviada. Esperar la respuesta o hacer seguimiento; no reenviarla." : "La cotización ya fue enviada. Esperar la respuesta del huésped.";
  return "Preparar y enviar la cotización para estas fechas.";
}

function fechaComprobanteIso(raw: string | null | undefined): string {
  const valor = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(valor)) return valor.slice(0, 10);
  const match = valor.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
}

function textoCharla(raw: string): string {
  if (raw === "[audio]") return "🎤 Audio (escuchalo en WhatsApp o esperá la transcripción)";
  return raw;
}

function etiquetaSalida(m: Mensaje): string {
  if (m.via === "simulador_bandeja") return "Bot · simulación";
  if (m.via === "auto") return "Programa";
  if (m.via === "app_wa_me") return "Enviado desde tu WhatsApp · registrado acá";
  if (m.confirmado_whatsapp === false) return "Solo anotado";
  if (m.via === "eco_celular") return "Vos (celular)";
  return "Vos · WhatsApp";
}

function AdjuntoDeWhatsApp({ mensaje }: { mensaje: Mensaje }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    let vivo = true;
    let objectUrl = "";
    async function cargar() {
      if (!mensaje.adjunto_url) return;
      try {
        const base = await resolveApiBase();
        const response = await fetch(`${base}${mensaje.adjunto_url}`, {
          headers: { "X-Clave": claveGuardada() },
          cache: "no-store",
        });
        if (!response.ok) throw new Error("archivo no disponible");
        objectUrl = URL.createObjectURL(await response.blob());
        if (vivo) setSrc(objectUrl);
      } catch {
        if (vivo) setError(true);
      }
    }
    void cargar();
    return () => {
      vivo = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mensaje.adjunto_url]);

  if (!mensaje.tiene_adjunto) return null;
  if (!src) return <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] text-slate-500">{error ? "Adjunto recibido · no se pudo cargar la vista previa" : mensaje.tipo === "image" ? "Cargando foto recibida…" : "Adjunto recibido…"}</div>;
  if ((mensaje.mime || "").startsWith("image/") || mensaje.tipo === "image") {
    return <a href={src} target="_blank" rel="noreferrer" className="mt-1 block"><img src={src} alt="Foto recibida por WhatsApp" className="max-h-64 max-w-full rounded-lg object-contain" /></a>;
  }
  return <a href={src} target="_blank" rel="noreferrer" className="mt-1 inline-flex rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-medium text-emerald-800">Abrir {mensaje.tipo === "document" ? "documento" : "archivo recibido"}</a>;
}

function SimDebugPanel({ debug }: { debug: DebugDisponibilidadSim | null | undefined }) {
  if (!debug) return null;
  return (
    <details className="mt-2 rounded-md border border-violet-200 bg-violet-50/80 px-2 py-1 text-[10px] text-violet-950">
      <summary className="cursor-pointer list-none font-semibold">
        Depuración del turno <ChevronDown className="ml-1 inline h-3 w-3 opacity-60" aria-hidden />
      </summary>
      <ul className="mt-1 space-y-0.5 font-mono text-[9px] leading-snug">
        <li>Check-in: {debug.check_in || "—"} · Check-out: {debug.check_out || "—"} · Noches: {debug.noches ?? "—"}</li>
        <li>Pasajeros: {debug.pax ?? "—"}</li>
        <li>Alpinas libres: {(debug.libres_alpina || []).join(", ") || "ninguna"}</li>
        <li>Suite planta alta: {(debug.suite_planta_alta || []).join(", ") || "ninguna"}</li>
        <li>Suite planta baja: {(debug.suite_planta_baja || []).join(", ") || "ninguna"}</li>
        <li>Suite ofrecida: {debug.suite_ofrecida || "—"}</li>
      </ul>
    </details>
  );
}

function Charla({
  c,
  onMoverManual,
  moverBusy = false,
  layoutOmni = false,
}: {
  c: Consulta;
  onMoverManual: (messageId: string, ordenEn: string) => Promise<unknown>;
  moverBusy?: boolean;
  layoutOmni?: boolean;
}) {
  const listaMensajes = useRef<HTMLUListElement>(null);
  const drag = useRef<{ messageId: string; from: number } | null>(null);
  const dropRef = useRef<{ index: number; after: boolean } | null>(null);
  const [drop, setDrop] = useState<{ index: number; after: boolean } | null>(null);
  const [moverId, setMoverId] = useState<string | null>(null);
  const [moverDestino, setMoverDestino] = useState("");
  const [moverOrden, setMoverOrden] = useState<"antes" | "despues">("despues");
  const actualizarDrop = (value: { index: number; after: boolean } | null) => {
    dropRef.current = value;
    setDrop(value);
  };
  const confirmarMovimiento = async () => {
    if (!moverId || moverDestino === "") return;
    const original = c.mensajes || [];
    const from = original.findIndex((message) => message.message_id === moverId);
    const targetIndex = Number(moverDestino);
    if (from < 0 || !Number.isInteger(targetIndex)) return;
    const remaining = original.filter((message) => message.message_id !== moverId);
    const targetOriginal = original[targetIndex];
    const targetIndexAfterRemoval = remaining.findIndex((message) => message === targetOriginal);
    const insertIndex = targetIndexAfterRemoval + (moverOrden === "despues" ? 1 : 0);
    const previous = remaining[insertIndex - 1];
    const next = remaining[insertIndex];
    const prevMs = previous ? (parsearFechaHora(previous.orden_ts || previous.ts)?.getTime() ?? NaN) : NaN;
    const nextMs = next ? (parsearFechaHora(next.orden_ts || next.ts)?.getTime() ?? NaN) : NaN;
    let timestamp: number;
    if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs - prevMs > 1) timestamp = Math.floor((prevMs + nextMs) / 2);
    else if (Number.isFinite(prevMs)) timestamp = prevMs + 1000;
    else if (Number.isFinite(nextMs)) timestamp = nextMs - 1000;
    else return;
    try {
      await onMoverManual(moverId, new Date(timestamp).toISOString());
      setMoverId(null);
      setMoverDestino("");
    } catch {
      // La mutación muestra el error en el panel; se conserva el diálogo para corregir o reintentar.
    }
  };
  useEffect(() => {
    const lista = listaMensajes.current;
    if (!lista) return;
    const frame = requestAnimationFrame(() => {
      lista.scrollTop = lista.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [c.id, c.mensajes?.length, c.mensajes?.at(-1)?.message_id]);
  if (!c.mensajes || !c.mensajes.length) {
    return (
      <section className={cn("p-4 text-sm", layoutOmni ? "rounded-lg border border-slate-200 bg-white text-slate-500" : "tn-admin-panel text-slate-400")}>
        Todavía no hay mensajes guardados de este número. Si escribió hace poco, esperá unos segundos y recargá.
      </section>
    );
  }
  return (
    <section
      className={cn(
        "tn-admin-charla p-3 sm:p-4",
        layoutOmni ? "rounded-lg border border-slate-200 bg-white" : "rounded-xl border border-slate-700 bg-slate-950/50"
      )}
    >
      <h3 className={cn("mb-2 font-semibold", layoutOmni ? "text-[9px] text-slate-400" : "text-sm font-bold text-slate-200")}>
        Charla completa (como WhatsApp)
      </h3>
      <ul
        ref={listaMensajes}
        className="tn-conversation-message-list flex max-h-[min(70vh,32rem)] flex-col gap-2 overflow-y-auto px-1 py-1"
        onPointerMove={(e) => {
          if (!drag.current) return;
          const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-message-index]");
          if (!target) { actualizarDrop(null); return; }
          const index = Number(target.dataset.messageIndex);
          if (!Number.isInteger(index) || index === drag.current.from) { actualizarDrop(null); return; }
          actualizarDrop({ index, after: e.clientY >= target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2 });
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          const active = drag.current;
          const destination = dropRef.current;
          drag.current = null;
          actualizarDrop(null);
          if (!active || !destination) return;
          const target = (c.mensajes || [])[destination.index];
          const moved = (c.mensajes || []).find((m) => m.message_id === active.messageId);
          if (!target || !moved) return;
          const original = c.mensajes || [];
          const targetInsert = destination.index + (destination.after ? 1 : 0);
          const insertIndex = targetInsert - (active.from < targetInsert ? 1 : 0);
          const remaining = original.filter((m) => m.message_id !== active.messageId);
          const previous = remaining[insertIndex - 1];
          const next = remaining[insertIndex];
          const prevMs = previous ? (parsearFechaHora(previous.orden_ts || previous.ts)?.getTime() ?? NaN) : NaN;
          const nextMs = next ? (parsearFechaHora(next.orden_ts || next.ts)?.getTime() ?? NaN) : NaN;
          let timestamp: number;
          if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs > prevMs) timestamp = Math.floor((prevMs + nextMs) / 2);
          else if (Number.isFinite(prevMs)) timestamp = prevMs + 1000;
          else if (Number.isFinite(nextMs)) timestamp = nextMs - 1000;
          else return;
          onMoverManual(active.messageId, new Date(timestamp).toISOString());
        }}
        onPointerCancel={() => { drag.current = null; actualizarDrop(null); }}
      >
        {c.mensajes.map((m, i) => {
          const esCliente = m.dir === "in";
          const quien = esCliente ? c.nombre?.split(" ")[0] || "Cliente" : m.via === "auto" ? "Programa" : "Vos";
          const manual = !esCliente && m.via === "app_wa_me" && Boolean(m.message_id?.startsWith("manual:"));
          const posicionDrop = drop?.index === i ? drop.after ? "tn-message-drop-after" : "tn-message-drop-before" : "";
          return (
            <li
              key={`${m.ts}-${i}`}
              data-message-index={i}
              className={cn(
                "tn-conversation-message",
                posicionDrop,
                drag.current?.messageId === m.message_id && "tn-message-dragging",
                layoutOmni ? "max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-[11px] leading-relaxed shadow-sm" : "max-w-[92%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm shadow-md",
                esCliente
                  ? layoutOmni
                    ? "tn-admin-charla-burbuja--in omni-bubble-in self-start rounded-tl-sm border border-slate-200 bg-white text-slate-700"
                    : "tn-admin-charla-burbuja--in self-start rounded-tl-sm border border-slate-600 bg-slate-800 text-slate-50"
                  : layoutOmni
                    ? "tn-admin-charla-burbuja--out omni-bubble-out ml-auto self-end rounded-tr-sm border-0 bg-[#e5f0e9] text-slate-700"
                    : "tn-admin-charla-burbuja--out ml-auto self-end rounded-tr-sm border border-emerald-800/50 bg-emerald-900/80 text-emerald-50"
              )}
            >
              <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide opacity-70">{quien}</span>
              {textoCharla(m.texto)}
              <AdjuntoDeWhatsApp mensaje={m} />
              {!esCliente ? (
                <span className="mt-0.5 block text-[9px] font-medium opacity-75">{etiquetaSalida(m)}</span>
              ) : null}
              <span className="mt-1 block text-[10px] opacity-60">{horaCorta(m.ts)}</span>
              {manual ? <span className="tn-manual-message-tools"><small>Respuesta manual · WhatsApp</small><button type="button" className="tn-manual-message-drag" aria-label="Elegir dónde ubicar esta respuesta" title="Elegí el mensaje junto al que debe aparecer" onClick={() => { setMoverId(m.message_id!); setMoverDestino(""); setMoverOrden("despues"); }}>↕ Mover</button></span> : null}
            </li>
          );
        })}
      </ul>
      {moverId ? <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !moverBusy) setMoverId(null); }}><section className="w-full max-w-lg rounded-xl border border-slate-300 bg-white p-4 text-slate-900 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="tn-move-manual-title"><h3 id="tn-move-manual-title" className="text-base font-semibold">Ubicar respuesta en la conversación</h3><p className="mt-1 text-sm text-slate-600">Elegí el mensaje de referencia para que la respuesta aparezca en el orden real de WhatsApp.</p><label className="mt-3 block text-sm">Mostrarla<select className="mt-1 w-full rounded-lg border border-slate-300 p-2" value={moverOrden} onChange={(event) => setMoverOrden(event.target.value as "antes" | "despues")}><option value="despues">Después del mensaje elegido</option><option value="antes">Antes del mensaje elegido</option></select></label><label className="mt-3 block text-sm">Mensaje de referencia<select className="mt-1 w-full rounded-lg border border-slate-300 p-2" value={moverDestino} onChange={(event) => setMoverDestino(event.target.value)}><option value="">Elegí un mensaje…</option>{(c.mensajes || []).map((message, index) => message.message_id !== moverId ? <option key={`${message.message_id || message.ts}-${index}`} value={index}>{message.dir === "in" ? c.nombre || "Cliente" : message.via === "auto" ? "Programa" : "Vos"} · {horaCorta(message.ts)} · {textoCharla(message.texto).slice(0, 100)}</option> : null)}</select></label><div className="mt-4 flex justify-end gap-2"><button type="button" className="tn-admin-btn-secondary" disabled={moverBusy} onClick={() => setMoverId(null)}>Cancelar</button><button type="button" className="tn-admin-btn-primary" disabled={moverDestino === "" || moverBusy} onClick={() => void confirmarMovimiento()}>{moverBusy ? "Guardando…" : "Guardar posición"}</button></div></section></div> : null}
    </section>
  );
}

function Detalle({
  id,
  onCerrar,
  onAbrir,
  listaTab,
  onCambiarTab,
  layoutOmni = false,
}: {
  id: string;
  onCerrar: (tabDestino?: string) => void;
  onAbrir: (id: string) => void;
  listaTab: string;
  onCambiarTab: (id: string) => void;
  layoutOmni?: boolean;
}) {
  const qc = useQueryClient();
  const [mobilePanel,setMobilePanel]=useState<'chat'|'contexto'>('chat');
  const [mostrarContexto, setMostrarContexto] = useState(false);
  useEffect(() => {
    setMobilePanel("chat");
    setGestionHerramientas(false);
  }, [id]);
  const q = useQuery({
    queryKey: ["bandeja", "consulta", id],
    queryFn: () => bandejaApi.ver(id, { sincronizar: false }),
    refetchInterval: 90_000,
    staleTime: 45_000,
    retry: false,
  });
  const lista = useQuery({
    queryKey: ["bandeja", "lista", listaTab],
    queryFn: () => bandejaApi.listar(listaTab, { contadores: false }),
    enabled: !layoutOmni,
    refetchInterval: layoutOmni ? false : 60_000,
    staleTime: 25_000,
    retry: false,
  });
  const contadoresBandeja = useQuery({
    queryKey: ["bandeja", "contadores"],
    queryFn: () => bandejaApi.contadores(),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
  const [texto, setTexto] = useState("");
  const [editado, setEditado] = useState(false);
  const [mostrarFotosEnvio, setMostrarFotosEnvio] = useState(false);
  const [mostrarCorregir, setMostrarCorregir] = useState(false);
  const [aviso, setAviso] = useState("");
  const [mostrarMarcaRespuesta, setMostrarMarcaRespuesta] = useState(false);
  const [mostrarConfirmacionEnvio, setMostrarConfirmacionEnvio] = useState(false);
  const [textoRespuestaManual, setTextoRespuestaManual] = useState("");
  const [mensajeRespuestaA, setMensajeRespuestaA] = useState("");
  const [envio, setEnvio] = useState<EnvioResultado | null>(null);
  const [datos, setDatos] = useState<Record<string, string>>({});
  const [nuevaTarea, setNuevaTarea] = useState("");
  const [cerrarAbierto, setCerrarAbierto] = useState(false);
  const [panelDerecho, setPanelDerecho] = useState<"analisis" | "cliente" | "historial" | "automatizaciones">("analisis");
  const [verificarPago, setVerificarPago] = useState(false);
  const [pago, setPago] = useState({ monto: "", fecha: new Date().toISOString().slice(0, 10), metodo: "transferencia" as "transferencia" | "mercadopago", referencia: "", confirmo: false });
  const [msgClienteSim, setMsgClienteSim] = useState("");
  const [gestionHerramientas, setGestionHerramientas] = useState(false);
  const [armarLinkReserva, setArmarLinkReserva] = useState(false);

  const c = q.data;
  const unidadesParaLink = useQuery({
    queryKey: ["pms", "unidades"],
    queryFn: operacionesApi.unidades,
    enabled: Boolean(armarLinkReserva && c),
    staleTime: 5 * 60_000,
  });
  useEffect(() => {
    const lectura = c?.lectura_operativa_chat;
    if (!lectura?.comprobante_enviado) return;
    const fechaIso = fechaComprobanteIso(lectura.comprobante_fecha);
    setPago((actual) => ({
      ...actual,
      monto: actual.monto || (lectura.comprobante_monto_ars ? String(lectura.comprobante_monto_ars) : ""),
      fecha: fechaIso || actual.fecha,
      referencia: actual.referencia || lectura.comprobante_referencia || "",
    }));
  }, [c?.lectura_operativa_chat?.comprobante_enviado, c?.lectura_operativa_chat?.comprobante_fecha, c?.lectura_operativa_chat?.comprobante_monto_ars, c?.lectura_operativa_chat?.comprobante_referencia]);
  useEffect(() => {
    if (!c?.no_leida) return;
    void bandejaApi.marcarLeida(id).then(() => {
      qc.setQueryData<Consulta>(["bandeja", "consulta", id], (actual) => actual ? { ...actual, no_leida: false, leida_en: new Date().toISOString() } : actual);
      void qc.invalidateQueries({ queryKey: ["bandeja", "lista"] });
      void qc.invalidateQueries({ queryKey: ["bandeja", "contadores"] });
    }).catch(() => undefined);
  }, [c?.no_leida, id, qc]);
  // Sincroniza campos editables cuando llega o cambia la consulta del servidor.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!c) return;
    if (!editado) setTexto(c.borrador_respuesta || "");
    setDatos({
      nombre: c.nombre || "",
      telefono: c.telefono || "",
      fecha_desde: c.fecha_desde || "",
      fecha_hasta: c.fecha_hasta || "",
      pax: c.pax ? String(c.pax) : "",
      tipo_unidad: c.tipo_unidad || "",
      precio_noche_cotizado: c.precio_noche_cotizado ? String(c.precio_noche_cotizado) : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.id, c?.borrador_respuesta, c?.actualizado_en]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const refrescar = () => {
    void qc.invalidateQueries({ queryKey: ["bandeja"] });
  };
  const etiquetaActualizada = (etiqueta?: string, esCliente?: boolean) => {
    refrescar();
    if (esCliente === false) onCerrar(etiqueta === "spam" ? "archivo" : "otros");
  };
  const poner = (data: Consulta) => {
    qc.setQueryData(["bandeja", "consulta", id], data);
    setEditado(false);
    refrescar();
  };

  const accion = useMutation({
    mutationFn: ({ nombre, body }: { nombre: string; body?: unknown }) => bandejaApi.accion(id, nombre, body),
    onSuccess: poner,
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo."),
  });
  const rehacer = useMutation({
    mutationFn: () => bandejaApi.accion(id, "regenerar"),
    onSuccess: (data) => {
      poner(data);
      setTexto(data.borrador_respuesta || "");
      const ia = data.borrador_ia;
      setAviso(
        `Respuesta rehecha leyendo toda la charla · ${ia?.accion_legible ? `${ia.accion_legible} · ` : ""}IA: ${ia?.nombre || "reglas del programa"}`,
      );
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo rehacer la respuesta."),
  });
  const reanalizarConversacion = useMutation({
    mutationFn: () => api.postLong<{
      mensajes_revisados: number;
      comprobantes_detectados: number;
      ya_procesados: number;
      errores: number;
      consultas_analizadas?: number;
      reservas_creadas?: number;
      reservas_confirmadas?: number;
      etapa_detectada?: string | null;
      cantidad_cabanas_detectadas?: number | null;
      datos_faltantes?: string[];
      detalle_analisis?: string | null;
    }>(
      `/api/v1/payments/receipts/reprocess?telefono=${encodeURIComponent(c?.telefono || "")}`,
      undefined,
      90_000,
    ),
    onSuccess: async (resultado) => {
      await qc.invalidateQueries({ queryKey: ["pms", "comprobantes"] });
      await qc.invalidateQueries({ queryKey: ["pms", "reserva"] });
      await qc.invalidateQueries({ queryKey: ["operaciones"] });
      await qc.invalidateQueries({ queryKey: ["bandeja"] });
      setPanelDerecho("analisis");
      setMostrarContexto(true);
      const faltan = resultado.datos_faltantes?.length ? ` Falta identificar: ${resultado.datos_faltantes.join(", ")}.` : "";
      const analisis = resultado.detalle_analisis ? ` ${resultado.detalle_analisis}` : "";
      if (resultado.comprobantes_detectados) setVerificarPago(true);
      setAviso(resultado.comprobantes_detectados
        ? `Leí la imagen y detecté un comprobante de transferencia. Revisá que el depósito esté acreditado y confirmá abajo para crear la reserva.${faltan}`
        : resultado.errores
          ? `La relectura detectó ${resultado.errores} error(es).${faltan}${analisis}`
          : resultado.ya_procesados
            ? `Releí la charla; el comprobante ya estaba procesado. No creé ni confirmé la reserva.${faltan}${analisis}`
            : `Releí ${resultado.mensajes_revisados} mensajes. No pude identificar un comprobante legible posterior a los datos de pago.${faltan}${analisis}`);
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No pude reanalizar esta conversación."),
  });
  const categoria = useMutation({
    mutationFn: (cat: string) => bandejaApi.categoria(id, cat),
    onSuccess: (data, cat) => {
      poner(data);
      if (cat === "amigo") {
        setAviso("Quedó como amigo. No entra en consultas y el programa no le contesta solo. Lo ves en Otros contactos.");
        onCerrar("otros");
        return;
      }
      if (data.categoria !== "cliente") {
        onCerrar(data.categoria === "spam" ? "archivo" : "otros");
      } else {
        setAviso("Queda como consulta activa para gestionar y responder.");
      }
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo."),
  });
  const ficha = useMutation({ mutationFn: () => bandejaApi.crearFicha(id), onSuccess: poner });
  const registrarPago = useMutation({
    mutationFn: () => bandejaApi.confirmarSenaVerificada(id, {
      monto: Number(pago.monto), fecha: pago.fecha, metodo: pago.metodo,
      referencia: pago.referencia.trim(), confirmo_acreditacion: pago.confirmo,
    }),
    onSuccess: (data) => {
      poner(data.consulta);
      setVerificarPago(false);
      setAviso(data.envio_voucher?.ok
        ? `Reserva ${data.codigo} confirmada. El voucher se envió por WhatsApp.`
        : `Reserva ${data.codigo} confirmada y seña registrada. WhatsApp no confirmó el envío; podés copiar y mandar el voucher desde el chat. ${data.mensaje_huesped}`);
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo registrar la seña verificada."),
  });
  const esLaLlamada = useMutation({
    mutationFn: (si: boolean) => bandejaApi.esLaLlamada(id, si),
    onSuccess: (data) => {
      refrescar();
      if (data.id !== id) onAbrir(data.id);
      else poner(data);
    },
  });

  const marcarRespondido = useMutation({
    mutationFn: () => {
      const contenido = textoRespuestaManual.trim();
      if (!contenido) throw new Error("Pegá el mensaje que ya enviaste por WhatsApp.");
      if (!mensajeRespuestaA) throw new Error("Elegí debajo de qué mensaje debe quedar.");
      return bandejaApi.yaRespondi(id, null, contenido, mensajeRespuestaA);
    },
    onSuccess: (data) => {
      poner(data);
      setMostrarMarcaRespuesta(false);
      setTextoRespuestaManual("");
      setMensajeRespuestaA("");
      setAviso("Registrado en la conversación. No se envió ningún mensaje por WhatsApp.");
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo registrar la respuesta."),
  });

  const reordenarMensajeManual = useMutation({
    mutationFn: ({ messageId, ordenEn }: { messageId: string; ordenEn: string }) => bandejaApi.reordenarMensajeManual(id, messageId, ordenEn),
    onSuccess: (data) => { poner(data); setAviso("La respuesta ya quedó reubicada en la conversación."); },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo cambiar el orden del mensaje."),
  });

  const simularCliente = useMutation({
    mutationFn: () => bandejaApi.simularMensaje(id, msgClienteSim.trim()),
    onSuccess: (r) => {
      poner(r.consulta);
      setMsgClienteSim("");
      setTexto(r.consulta.borrador_respuesta || "");
      setEditado(false);
      setAviso("Respuesta del bot generada (simulación, sin WhatsApp).");
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo simular."),
  });
  const reiniciarSim = useMutation({
    mutationFn: () => bandejaApi.reiniciarSimulador(id),
    onSuccess: (r) => {
      poner(r.consulta);
      setMsgClienteSim("");
      setTexto("");
      setEditado(false);
      setAviso("Historial de simulación reiniciado.");
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo reiniciar."),
  });

  const enviar = useMutation({
    mutationFn: () => bandejaApi.enviar(id, texto),
    onSuccess: (r) => {
      setEnvio(r);
      if (r.enviado) {
        setAviso("✅ Mensaje de texto enviado por WhatsApp (sin fotos adjuntas).");
        setEditado(false);
        refrescar();
      } else {
        setAviso(
          r.error_api
            ? `⚠️ No llegó a WhatsApp: ${r.error_api}. Revisá abajo o mandalo desde tu celular.`
            : r.motivo || "No salió por WhatsApp. Usá Enviar de nuevo o mandalo desde tu celular."
        );
      }
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo enviar."),
  });

  const guardarDatos = useMutation({
    mutationFn: async () => {
      const cambios: Record<string, unknown> = { ...datos };
      for (const k of ["pax", "precio_noche_cotizado"]) cambios[k] = datos[k] ? Number(datos[k]) : null;
      await bandejaApi.actualizar(id, cambios);
      return bandejaApi.accion(id, "regenerar");
    },
    onSuccess: (data) => {
      poner(data);
      setAviso("Datos guardados y respuesta rehecha.");
    },
    onError: (e) => setAviso(e instanceof Error ? e.message : "No se pudo guardar."),
  });

  if (q.isLoading || q.error || !c) {
    const error = q.error instanceof Error ? q.error.message : "No encontré esa conversación.";
    return (
      <>
      <IndicadoresRespuesta items={lista.data?.items || []} cargando={lista.isLoading} />
      <div className="tn-crm-inbox-shell tn-crm-detail-shell tn-conversation-pending-detail">
        <aside className="tn-crm-inbox-list"><div className="tn-crm-inbox-list__head">Conversaciones</div>{lista.data?.items.slice(0, 8).map((item) => <button key={item.id} type="button" className="tn-crm-inbox-item w-full text-left" onClick={() => onAbrir(item.id)}>{item.nombre || item.telefono}</button>)}{lista.isLoading ? <div className="tn-conversation-load-state"><span className="tn-conversation-load-dot" />Cargando conversaciones…</div> : null}</aside>
        <section className="tn-crm-inbox-thread tn-conversation-empty-state" role={q.error ? "alert" : "status"}>
          {q.error ? <><MessageCircle className="h-8 w-8" /><strong>No se pudo cargar esta conversación</strong><span>{error}</span><button type="button" className="tn-admin-btn-secondary" onClick={() => void q.refetch()}><RefreshCw className="h-4 w-4" /> Reintentar</button></> : <><MessageCircle className="h-8 w-8" /><strong>Abriendo conversación</strong><span>La bandeja está lista; estamos cargando el historial de este contacto.</span></>}
        </section>
        <aside className="tn-crm-inbox-sidebar"><section className="tn-conversation-analysis"><header><Sparkles className="h-4 w-4" /><strong>Análisis de la consulta</strong></header><div className="tn-conversation-empty-state"><span>El resumen comercial aparece cuando termina de cargar la charla.</span></div></section></aside>
      </div>
      </>
    );
  }

  const waConTexto = envio?.wa_link || (c.wa_link ? `${c.wa_link}?text=${encodeURIComponent(texto)}` : null);
  const tomado = Boolean(c.dueno_toma_hasta);
  const esCliente = c.categoria === "cliente";
  const esSim = Boolean(c.es_simulador);
  const actual = categoriaActual(c);

  const sidebarItems = (lista.data?.items ?? []).filter((x) => x.categoria === "cliente" || listaTab !== "activos");

  return (
    <>
    {!layoutOmni ? <IndicadoresRespuesta items={lista.data?.items || []} cargando={lista.isLoading} /> : null}
    <div
      className={cn(
        layoutOmni ? "omni-detail-shell" : "tn-crm-inbox-shell tn-crm-detail-shell",
      )}
      data-mobile-panel={mobilePanel}
      data-context-open={mostrarContexto}
      data-omni-context-open={layoutOmni && mostrarContexto ? "true" : "false"}
    >
      {!layoutOmni ? <nav className="tn-crm-mobile-controls" aria-label="Navegación de la conversación">
        <button
          type="button"
          className="tn-admin-btn-secondary"
          aria-controls={mobilePanel === "contexto" ? "tn-conversation-chat" : "tn-conversation-list"}
          onClick={mobilePanel === "contexto" ? () => { setMobilePanel("chat"); setMostrarContexto(false); } : () => onCerrar()}
        >
          {mobilePanel === "contexto" ? "← Volver al chat" : "← Conversaciones"}
        </button>
        {mobilePanel === "chat" ? (
          <button type="button" className="tn-admin-btn-secondary" aria-controls="tn-conversation-context" onClick={() => { setMobilePanel("chat"); setMostrarContexto(true); }}>
            Reserva y datos →
          </button>
        ) : null}
      </nav> : null}
      {!layoutOmni && lista.data ? (
        <div id="tn-conversation-list" className="tn-conversation-mobile-list">
          <BandejaInboxList items={sidebarItems} activoId={id} onElegir={onAbrir} titulo="Conversaciones" tabs={TABS} tabActivo={listaTab} onCambiarTab={onCambiarTab} contadores={contadoresBandeja.data ?? lista.data?.contadores} />
        </div>
      ) : null}
      <div className={layoutOmni ? "omni-thread-wrap" : "tn-crm-inbox-thread"} id="tn-conversation-chat">
        <div className={layoutOmni ? "omni-thread-column" : "grid gap-4 xl:grid-cols-[minmax(0,1fr)]"}>
        <div className={cn("min-w-0", layoutOmni ? "omni-thread-scroll space-y-2" : "space-y-4")}>
        {layoutOmni ? (
          <nav
            className="omni-mobile-nav order-first sticky top-0 z-20 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-2 py-2 backdrop-blur md:hidden"
            aria-label="Navegación del chat"
          >
            <button type="button" className="omni-mobile-icon-btn" onClick={() => onCerrar()} aria-label="Volver a conversaciones" title="Volver">
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </button>
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 items-center gap-1">
                <span className="truncate text-[12px] font-semibold text-slate-900">{c.nombre || c.telefono}</span>
                <ContactoInsignias c={c} compacto />
              </p>
              {esSim ? <span className="text-[9px] font-medium text-violet-700">Modo simulación</span> : null}
            </div>
            <NewReservationDialog
              etiqueta="Reserva"
              triggerClassName="omni-mobile-icon-btn omni-mobile-reserva"
              datosChat={{
                nombre: c.nombre,
                telefono: c.telefono,
                huespedId: c.huesped_id,
                checkIn: c.fecha_desde,
                checkOut: c.fecha_hasta,
                adultos: c.pax,
                origen: c.origen === "instagram" ? "instagram" : c.origen === "telefono" ? "telefono" : "whatsapp",
                notas: "Salió de la charla de la bandeja.",
              }}
            />
            {c.wa_link ? (
              <a
                className="omni-mobile-icon-btn text-emerald-600"
                href={c.wa_link}
                target="_blank"
                rel="noreferrer"
                aria-label="Abrir en WhatsApp"
                title="Abrir en WhatsApp"
              >
                <WhatsAppLogo className="h-4 w-4" />
              </a>
            ) : null}
            <button
              type="button"
              className="omni-mobile-icon-btn omni-mobile-reanalizar"
              aria-label="Releer chat para detectar comprobantes y reservas"
              title="Releer mensajes y adjuntos para detectar señas y reservas"
              disabled={!c.telefono || reanalizarConversacion.isPending}
              onClick={() => reanalizarConversacion.mutate()}
            >
              {reanalizarConversacion.isPending
                ? <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
                : <BrainCircuit className="h-3.5 w-3.5" aria-hidden />}
              <span>{reanalizarConversacion.isPending ? "Leyendo" : "Releer"}</span>
            </button>
            <button
              type="button"
              className={cn(
                "omni-mobile-icon-btn",
                gestionHerramientas && "border-emerald-400 bg-emerald-50 text-emerald-900",
              )}
              aria-label="Herramientas: tipo, descuentos y clasificación"
              aria-pressed={gestionHerramientas}
              title="Gestión del chat"
              onClick={() => setGestionHerramientas((v) => !v)}
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
            </button>
            <button
              type="button"
              className="omni-mobile-icon-btn"
              aria-label="Info y reserva"
              title="Info y reserva"
              onClick={() => setMostrarContexto(true)}
            >
              <UserRound className="h-4 w-4" aria-hidden />
            </button>
            {esSim ? (
              <button
                type="button"
                className="omni-mobile-icon-btn"
                aria-label="Reiniciar simulación"
                title="Reiniciar simulación"
                disabled={reiniciarSim.isPending}
                onClick={() => reiniciarSim.mutate()}
              >
                <RefreshCw className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </nav>
        ) : null}
        {layoutOmni ? (
          <button
            type="button"
            className="omni-mobile-analisis order-first md:hidden"
            onClick={() => { setPanelDerecho("analisis"); setMostrarContexto(true); }}
            aria-label="Ver análisis de la consulta"
          >
            <span className={cn("omni-mobile-analisis__estado", c.cierre ? "is-cerrada" : c.listo_para_reservar ? "is-sena" : c.reserva_id ? "is-ok" : "")}>
              {c.estado_comercial || c.etapa_label || ETAPA[c.etapa] || "Consulta nueva"}
            </span>
            <span className="omni-mobile-analisis__datos">
              {[
                c.fechas_texto || (c.fecha_desde && c.fecha_hasta ? `${c.fecha_desde.slice(8, 10)}/${c.fecha_desde.slice(5, 7)} → ${c.fecha_hasta.slice(8, 10)}/${c.fecha_hasta.slice(5, 7)}` : "Fechas a confirmar"),
                c.pax ? `${c.pax} pers.` : null,
                c.precio_noche_cotizado ? `${pesos(c.precio_noche_cotizado)}/noche` : null,
                c.cierre?.detalle || null,
              ].filter(Boolean).join(" · ")}
            </span>
            <Sparkles className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden />
          </button>
        ) : null}
        {layoutOmni && mostrarContexto ? (
          <button
            type="button"
            className="omni-mobile-context-close fixed right-3 top-3 z-[60] rounded-full border border-slate-200 bg-white px-3 py-1 text-[10px] font-semibold shadow md:hidden"
            onClick={() => setMostrarContexto(false)}
          >
            Cerrar panel
          </button>
        ) : null}

        <section className={cn(layoutOmni && "omni-charla-principal order-first md:order-none")}>
          <Charla
            c={c}
            layoutOmni={layoutOmni}
            moverBusy={reordenarMensajeManual.isPending}
            onMoverManual={(messageId, ordenEn) => reordenarMensajeManual.mutateAsync({ messageId, ordenEn })}
          />
        </section>

        <div
          className={cn(
            "omni-gestion-chat-tools space-y-2",
            layoutOmni && !gestionHerramientas && "max-md:hidden",
          )}
        >
        <div className={cn("tn-conversation-thread-header flex flex-wrap items-start gap-2", layoutOmni && "omni-thread-topbar")}>
          {!layoutOmni ? (
          <button type="button" className="tn-conversation-mobile-back tn-admin-btn-secondary" onClick={() => onCerrar()} aria-label="Volver a conversaciones" title="Volver a conversaciones">
            <ArrowLeft className="h-4 w-4" aria-hidden /><span>Conversaciones</span>
          </button>
          ) : (
            <div className="omni-thread-title min-w-0 flex-1 hidden md:block">
              <h2 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-slate-900">
                <span className="truncate">{c.nombre || c.telefono || "Contacto"}</span>
                <ContactoInsignias c={c} />
              </h2>
              <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                <MessageCircle size={11} className="text-emerald-600" aria-hidden />
                {esSim ? "Simulación" : c.origen === "instagram" ? "Instagram" : c.origen === "telefono" ? "Llamada" : "WhatsApp"}
                <span aria-hidden>·</span>
                <span>{c.telefono}</span>
                {c.estado_comercial || c.etapa_label ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="rounded border border-slate-200 px-1 text-[9px]">{c.estado_comercial || c.etapa_label}</span>
                  </>
                ) : null}
              </p>
            </div>
          )}
          <div className={cn("tn-conversation-thread-summary min-w-0 flex-1", layoutOmni && "sr-only")}>
            <p className="tn-conversation-thread-meta text-xs text-slate-400">
              {c.telefono}
              {c.origen ? ` · ${c.origen === "telefono" ? "llamada" : c.origen}` : ""}
              {c.es_reconsulta ? ` · Anterior: ${c.reservas_previas || 0} res. · ${c.consultas_previas || 0} cons.` : ` · ${c.etapa_label || "Consulta nueva"}`}
              {esCliente ? ` · ${c.momento}` : c.etiqueta_label ? ` · ${c.etiqueta_label}` : ""}
              {c.clasificacion === "dudoso" ? " · todavía no sabemos quién es" : ""}
              {c.llamada ? " · vino por llamada" : ""}
            </p>
            {esCliente ? (
              <div className="tn-conversation-thread-pipeline">
                <div className="tn-conversation-pipeline">
                  <EmbudoEtapas
                    etapa={c.etapa}
                    listoParaReservar={c.listo_para_reservar}
                    reservaId={c.reserva_id}
                    esperandoRespuesta={c.sin_responder}
                    compact
                  />
                </div>
              </div>
            ) : null}
          </div>
          {!layoutOmni ? (
          <button type="button" className="tn-conversation-context-toggle" aria-expanded={mostrarContexto} aria-controls="tn-conversation-context" onClick={() => setMostrarContexto((open) => !open)} title="Ver reserva y datos del huésped">
            {mostrarContexto ? <X className="h-4 w-4" aria-hidden /> : <CalendarDays className="h-4 w-4" aria-hidden />}<span>{mostrarContexto ? "Cerrar detalles" : "Reserva y datos"}</span>
          </button>
          ) : null}
          <label className="tn-conversation-category-quick" title="Clasificar contacto y organizar la bandeja">
            <span>Tipo</span>
            <select
              aria-label="Clasificar contacto"
              value={actual}
              disabled={categoria.isPending}
              onChange={(e) => categoria.mutate(e.target.value)}
            >
              {CATEGORIAS.map((cat) => <option key={cat.id} value={cat.id}>{cat.label}</option>)}
            </select>
          </label>
          <button type="button" className="tn-conversation-mobile-context tn-admin-btn-secondary" onClick={() => { setMobilePanel("chat"); setMostrarContexto(true); }} aria-label="Abrir reserva y datos del huésped" title="Reserva y datos">
            <UserRound className="h-4 w-4" aria-hidden />
          </button>
        </div>

        {armarLinkReserva && c && unidadesParaLink.isPending ? (
          createPortal(<div role="status" className="fixed inset-x-3 bottom-3 z-[10000] mx-auto max-w-xl rounded-xl border border-slate-300 bg-white p-4 text-sm text-slate-700 shadow-2xl sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[26rem]">Cargando unidades para preparar el formulario…</div>, document.body)
        ) : null}
        {armarLinkReserva && c && unidadesParaLink.isError ? (
          createPortal(<div role="alert" className="fixed inset-x-3 bottom-3 z-[10000] mx-auto max-w-xl rounded-xl border border-rose-300 bg-white p-4 text-sm text-rose-800 shadow-2xl sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[26rem]">
            <p>No pude conectar para cargar las cabañas. Revisá la conexión e intentá de nuevo.</p>
            <div className="mt-3 flex gap-2"><button type="button" className="tn-admin-btn-primary" onClick={() => void unidadesParaLink.refetch()}>Reintentar</button><button type="button" className="tn-admin-btn-secondary" onClick={() => setArmarLinkReserva(false)}>Cerrar</button></div>
          </div>, document.body)
        ) : null}
        {armarLinkReserva && c && unidadesParaLink.isSuccess ? (
          unidadesParaLink.data.unidades?.length ? <SeleccionBloqueo
            unidades={unidadesParaLink.data?.unidades ?? []}
            unidadIds={[...new Set([c.unidad_id, ...(c.unidades_solicitadas ?? []).map((u) => u.unidad_id)].filter((u): u is string => Boolean(u)))]}
            desde={c.fecha_desde || ""}
            hasta={ultimaNocheAntesDeSalida(c.fecha_hasta)}
            adultosIniciales={Math.max(1, (c.pax || 2) - (c.menores || 0))}
            menoresIniciales={c.menores || 0}
            precioNocheInicial={c.precio_noche_cotizado ? String(c.precio_noche_cotizado) : ""}
            consultaId={c.id}
            telefono={c.telefono}
            nombre={c.nombre}
            ayudaTactil={false}
            onCerrar={() => setArmarLinkReserva(false)}
          /> : createPortal(<div role="alert" className="fixed inset-x-3 bottom-3 z-[10000] mx-auto max-w-xl rounded-xl border border-amber-300 bg-white p-4 text-sm text-amber-900 shadow-2xl sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[26rem]">No hay unidades disponibles para preparar el formulario.<button type="button" className="tn-admin-btn-secondary mt-3 block" onClick={() => setArmarLinkReserva(false)}>Cerrar</button></div>, document.body)
        ) : null}

        {c.posible_llamada ? (
          <section
            className={cn(
              "rounded-lg border p-3 text-sm",
              layoutOmni ? "border-sky-200 bg-sky-50 text-sky-900" : "border-cyan-700 bg-cyan-950/40 text-cyan-100"
            )}
          >
            <p>
              ¿Es <strong>{c.posible_llamada.nombre || "el cliente"}</strong>, que te llamó por teléfono? Si decís que sí,
              le mando lo que le prometiste.
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="tn-admin-btn-primary !min-h-9" onClick={() => esLaLlamada.mutate(true)}>
                Sí, es él
              </button>
              <button type="button" className="tn-admin-btn-secondary !min-h-9" onClick={() => esLaLlamada.mutate(false)}>
                No
              </button>
            </div>
          </section>
        ) : null}
        </div>

        {esSim && c.ultimo_debug_sim ? <SimDebugPanel debug={c.ultimo_debug_sim} /> : null}

        {esSim ? (
          <section className="omni-sim-cliente-dock space-y-2 rounded-lg border border-violet-200 bg-violet-50/60 p-3">
            <h3 className="text-[10px] font-semibold text-violet-900">Escribir como cliente (prueba)</h3>
            <textarea
              className="min-h-[72px] w-full rounded-lg border border-violet-200 bg-white p-2 text-[11px] text-slate-800"
              value={msgClienteSim}
              onChange={(e) => setMsgClienteSim(e.target.value)}
              placeholder='Ej.: Quiero del 30/12 al 02/01 para 2 personas'
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="tn-admin-btn-primary"
                disabled={!msgClienteSim.trim() || simularCliente.isPending}
                onClick={() => simularCliente.mutate()}
              >
                <FlaskConical className="h-4 w-4" aria-hidden /> Probar mensaje
              </button>
              <button type="button" className="tn-admin-btn-secondary" disabled={reiniciarSim.isPending} onClick={() => reiniciarSim.mutate()}>
                Reiniciar conversación
              </button>
            </div>
            <p className="text-[9px] text-violet-800">Usa el mismo motor de cotización y memoria que WhatsApp, sin enviar nada afuera.</p>
          </section>
        ) : null}

        {c.listo_para_reservar && esCliente ? (
          <section className="tn-reserva-safety-note">
            <strong>Formulario de seña enviado desde la bandeja</strong>
            <p>{c.hold_expira_en ? `Retención temporal hasta ${new Date(c.hold_expira_en).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}.` : "La conversación no crea una reserva ni bloquea fechas por sí sola."} La reserva se crea únicamente después de revisar el comprobante y confirmar el pago.</p>
          </section>
        ) : null}

        {c.auto_respuesta_en ? (
          <p
            className={cn(
              "rounded-lg border px-3 py-2 text-xs",
              layoutOmni ? "border-sky-200 bg-sky-50 text-sky-800" : "border-cyan-800 bg-cyan-950/40 text-cyan-200"
            )}
          >
            El programa le contestó solo el {horaCorta(c.auto_respuesta_en)}.
          </p>
        ) : null}
        {tomado ? (
          <p
            className={cn(
              "rounded-lg border px-3 py-2 text-xs",
              layoutOmni ? "border-slate-200 bg-slate-50 text-slate-600" : "border-slate-700 text-slate-300"
            )}
          >
            Dijiste que lo contestás vos: no suena ni contesta solo hasta las {horaCorta(c.dueno_toma_hasta)}.
          </p>
        ) : null}

        {layoutOmni && !esCliente ? (
          <section className="omni-composer-dock rounded-lg border border-amber-200 bg-amber-50 p-3 text-[10px] text-amber-900">
            {c.etiqueta === "amigo" ? (
              <>{c.nombre || "Este contacto"} está marcado como amigo. No entra en consultas y el programa no le contesta solo.</>
            ) : (
              <>Para escribirle a {c.nombre || "este contacto"}, elegí <strong>Tipo → Cliente</strong> en la barra de arriba.</>
            )}
          </section>
        ) : null}

        {esCliente ? (
          <section
            className={cn(
              "tn-conversation-composer space-y-3 p-4",
              layoutOmni ? "omni-composer-dock rounded-lg border border-slate-200 bg-white shadow-[0_-4px_16px_rgba(15,23,42,0.06)]" : "tn-admin-panel"
            )}
          >
            <div className="tn-conversation-composer__heading flex flex-wrap items-center gap-2">
              <h3 className={layoutOmni ? "text-[10px] font-semibold text-slate-800" : "text-sm font-bold uppercase tracking-wide text-slate-400"}>
                {layoutOmni ? "Escribir a " + (c.nombre?.split(" ")[0] || "el huésped") : "Respuesta lista"}
              </h3>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold",
                  layoutOmni ? "text-[8px]" : "text-[11px]",
                  c.borrador_pulido_ia
                    ? "bg-violet-50 text-violet-900 ring-1 ring-violet-200"
                    : "bg-sky-50 text-sky-900 ring-1 ring-sky-200",
                )}
                title={
                  c.borrador_pulido_ia
                    ? "La IA armó el mensaje con tu tono de referencia (emojis y estilo Javier); precios y fechas vienen del calendario"
                    : "Borrador armado por el programa con fechas, tarifas y disponibilidad reales"
                }
              >
                <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
                {c.borrador_pulido_ia ? "IA retocó el tono" : "Borrador del programa"}
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 font-semibold",
                  layoutOmni ? "text-[8px]" : "text-[11px]",
                  c.borrador_seguro
                    ? layoutOmni
                      ? "bg-emerald-50 text-emerald-800"
                      : "bg-emerald-900/60 text-emerald-200"
                    : layoutOmni
                      ? "bg-amber-50 text-amber-800"
                      : "bg-amber-900/60 text-amber-200",
                )}
              >
                {!c.ventana_24h ? "Registro manual disponible" : c.borrador_seguro ? "Se puede mandar sola" : c.borrador_motivo || "Revisala vos"}
              </span>
            </div>
            <BandejaIaLinea ia={c.borrador_ia} memoria={c.memoria} compact={layoutOmni} />
            {layoutOmni && c.ultimo_entrante_texto ? (
              <div className="omni-ultimo-pedido hidden rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] leading-snug text-slate-700">
                <span className="font-semibold text-slate-500">Último mensaje del cliente</span>
                <p className="mt-0.5 whitespace-pre-wrap">{c.ultimo_entrante_texto}</p>
              </div>
            ) : null}
            {esCliente && (!layoutOmni || gestionHerramientas) ? (
              <BandejaComposerOpciones
                consultaId={id}
                layoutOmni={layoutOmni}
                opciones={c.bandeja_opciones || { borrador_estilo: "whatsapp_corto" }}
                onActualizado={(data) => {
                  poner(data);
                  if (!editado) setTexto(data.borrador_respuesta || "");
                }}
                onAviso={setAviso}
              />
            ) : null}
            {esCliente && (!layoutOmni || gestionHerramientas) ? <ElegirIA actividad="bandeja" /> : null}
              <textarea
                className={cn(
                "tn-conversation-composer__input min-h-[112px] w-full rounded-lg border p-3",
                layoutOmni
                  ? "border-slate-200 bg-white text-[11px] text-slate-800"
                  : "border-slate-600 bg-slate-950 text-sm text-slate-100"
              )}
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value);
                setEditado(true);
              }}
              placeholder={
                layoutOmni
                  ? texto.trim()
                    ? "Editá el mensaje sugerido y tocá Enviar por WhatsApp"
                    : "La IA prepara el borrador acá… Si está vacío, tocá Rehacer o escribí vos"
                  : "Escribí la respuesta…"
              }
            />
            {layoutOmni && !texto.trim() ? (
              <p className="text-[9px] text-slate-500 max-md:hidden">
                Sin borrador visible todavía: usá <strong>Rehacer</strong> para que la IA arme una respuesta con precio y fechas.
              </p>
            ) : null}
            <p className={cn("text-[10px]", layoutOmni ? "hidden text-slate-500" : "text-slate-400")}>
              El texto y las fotos se envían <strong>por separado</strong>: primero el mensaje, después fotos con su botón (así no pasa «hola» + álbum).
            </p>
            <div className="tn-conversation-composer__actions tn-inbox-toolbar flex flex-wrap items-center gap-2">
              <button type="button" className="tn-admin-btn-secondary tn-inbox-icon-tool" title="Preparar el formulario con fechas, cabañas y seña" aria-label="Preparar formulario de reserva y seña" onClick={() => setArmarLinkReserva(true)}>
                <FileText className="h-4 w-4" aria-hidden /><span className="tn-inbox-tool-label">Formulario de seña</span>
              </button>
              <NewReservationDialog
                etiqueta="Reserva"
                triggerTitle="Registrar una reserva desde esta conversación"
                triggerClassName="tn-admin-btn-primary tn-inbox-icon-tool"
                datosChat={{
                  nombre: c.nombre,
                  telefono: c.telefono,
                  huespedId: c.huesped_id,
                  checkIn: c.fecha_desde,
                  checkOut: c.fecha_hasta,
                  adultos: c.pax,
                  origen: c.origen === "instagram" ? "instagram" : c.origen === "telefono" ? "telefono" : "whatsapp",
                  notas: "Salió de la charla de la bandeja.",
                }}
              />
              <CalendarioConversacionDialog key={id} nombre={c.nombre || c.telefono || "este huésped"} fechaDesde={c.fecha_desde} fechaHasta={c.fecha_hasta} />
              <button
                type="button"
                className="tn-admin-btn-secondary tn-inbox-icon-tool"
                title="Reanalizar mensajes y archivos para detectar reservas y comprobantes"
                aria-label="Reanalizar conversación"
                disabled={!c.telefono || reanalizarConversacion.isPending}
                onClick={() => reanalizarConversacion.mutate()}
              >
                {reanalizarConversacion.isPending ? <RefreshCw className="h-4 w-4 animate-spin" aria-hidden /> : <BrainCircuit className="h-4 w-4" aria-hidden />}
                <span className="tn-inbox-tool-label">Reanalizar</span>
              </button>
              <EtiquetaContactoWhatsapp telefono={c.telefono || ""} etiquetaActual={c.etiqueta || (c.categoria === "cliente" ? "cliente" : actual)} nombre={c.nombre || ""} compacto selector onActualizado={etiquetaActualizada} />
              {!esSim ? (
              <button
                type="button"
                className="tn-admin-btn-primary tn-conversation-action-compact tn-inbox-icon-tool"
                title="Enviar respuesta por WhatsApp"
                aria-label="Enviar respuesta por WhatsApp"
                disabled={!texto.trim() || !c.telefono || enviar.isPending}
                onClick={() => {
                  setAviso("");
                  setMostrarConfirmacionEnvio(true);
                }}
              >
                <Send className="h-4 w-4" aria-hidden /><span className="tn-inbox-tool-label">Enviar</span>
              </button>
              ) : null}
              {waConTexto ? <a className="tn-admin-btn-secondary tn-inbox-icon-tool" href={waConTexto} target="_blank" rel="noreferrer" title="Abrir la respuesta en WhatsApp" aria-label="Abrir WhatsApp"><WhatsAppLogo className="h-4 w-4 text-emerald-600" /><span className="tn-inbox-tool-label">WhatsApp</span></a> : null}
              <button
                type="button"
                className="tn-admin-btn-secondary tn-conversation-action-compact tn-inbox-icon-tool"
                title="Registrar un mensaje que ya enviaste desde WhatsApp"
                aria-label="Registrar texto ya enviado sin reenviar"
                disabled={!texto.trim() || marcarRespondido.isPending}
                onClick={() => {
                  setAviso("");
                  const mensajes = c.mensajes || [];
                  const referencia = [...mensajes].reverse().find((m) => m.message_id)?.message_id || "";
                  setMensajeRespuestaA(referencia);
                  setTextoRespuestaManual(texto);
                  setMostrarMarcaRespuesta(true);
                  window.setTimeout(() => document.getElementById("tn-manual-reply-form")?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
                }}
              >
                <CheckCheck className="h-4 w-4" aria-hidden />
                <span className="tn-inbox-tool-label">Ya enviado</span>
              </button>
              <button
                type="button"
                className="tn-admin-btn-secondary tn-conversation-action-compact tn-inbox-icon-tool"
                title="Adjuntar y enviar fotos por WhatsApp"
                aria-label="Fotos por WhatsApp"
                disabled={!c.telefono}
                onClick={() => {
                  setAviso("");
                  setMostrarFotosEnvio(true);
                }}
              >
                <Camera className="h-4 w-4" aria-hidden /><span className="tn-inbox-tool-label">Fotos</span>
              </button>
              <BandejaMensajesRapidos onAplicar={(mensaje) => { setTexto(mensaje); setEditado(true); }} />
              <button
                type="button"
                className="tn-admin-btn-secondary tn-inbox-icon-tool"
                title="Volver a generar el borrador leyendo la conversación"
                aria-label="Rehacer borrador"
                onClick={() => rehacer.mutate()}
                disabled={rehacer.isPending}
              >
                <RefreshCw className={cn("h-4 w-4", rehacer.isPending && "animate-spin")} aria-hidden />
                <span className="tn-inbox-tool-label">{rehacer.isPending ? "Leyendo…" : "Rehacer"}</span>
              </button>
              {esCliente ? (
                <button
                  type="button"
                  className="tn-admin-btn-secondary tn-conversation-action-compact tn-inbox-icon-tool"
                  onClick={() => setMostrarCorregir(true)}
                  disabled={rehacer.isPending}
                  title="Corregir y enseñar a la IA"
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                  <span className="tn-inbox-tool-label">Corregir</span>
                </button>
              ) : null}
            </div>
            <BandejaCorregirSheet
              open={mostrarCorregir}
              onClose={() => setMostrarCorregir(false)}
              consultaId={id}
              borradorActual={texto}
              layoutOmni={layoutOmni}
              onAviso={setAviso}
              onGuardado={() => rehacer.mutate()}
            />
            {!c.ventana_24h && c.ultimo_entrante_en ? (
              <p className={cn(layoutOmni ? "text-[10px] text-amber-700" : "text-xs text-amber-300")}>
                {layoutOmni ? <span className="md:hidden">Pasaron más de 24 h: el sistema no puede mandarlo; mandalo desde tu WhatsApp y tocá «Ya lo mandé».</span> : null}
                <span className={layoutOmni ? "max-md:hidden" : undefined}>
                  Pasaron más de 24 h: este límite solo afecta el envío desde el sistema. Si ya le respondiste desde tu WhatsApp,
                  podés registrarlo acá con «Ya enviado en WhatsApp · registrar» y poner la fecha real.
                </span>
              </p>
            ) : null}
          </section>
        ) : null}
        {mostrarMarcaRespuesta && esCliente ? (
          <form id="tn-manual-reply-form" className="tn-manual-reply-form" onSubmit={(e) => { e.preventDefault(); setAviso(""); marcarRespondido.mutate(); }}>
            <strong className="tn-manual-reply-form__title">Registrar mensaje ya enviado · no se enviará otra vez</strong>
            <p className="tn-manual-reply-form__hint">Pegá el texto exacto y elegí el mensaje debajo del cual debe aparecer. La fecha y hora se toman automáticamente de ese mensaje; no se vuelve a enviar. Después podés reubicarlo cuantas veces necesites.</p>
            <label>Ubicar debajo de este mensaje
              <select value={mensajeRespuestaA} onChange={(e) => setMensajeRespuestaA(e.target.value)}>
                <option value="">Elegí un mensaje…</option>
                {(c.mensajes || []).map((m, i) => m.message_id ? <option key={`${m.message_id}-${i}`} value={m.message_id}>{m.dir === "in" ? c.nombre || "Cliente" : m.via === "auto" ? "Programa" : "Vos"} · {fechaHoraArgentina(m.ts, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · {textoCharla(m.texto).slice(0, 92)}</option> : null)}
              </select>
            </label>
            <p className="text-xs text-slate-500">La respuesta quedará con la fecha y hora del mensaje seleccionado.</p>
            <label>Texto ya enviado<textarea rows={3} required value={textoRespuestaManual} onChange={(e) => setTextoRespuestaManual(e.target.value)} placeholder="Pegá el texto exacto que ya enviaste" /></label>
            {marcarRespondido.isError ? <p role="alert" className="tn-manual-reply-form__error">{marcarRespondido.error.message}</p> : null}
            <div><button type="submit" className="tn-admin-btn-primary" disabled={marcarRespondido.isPending || !textoRespuestaManual.trim() || !mensajeRespuestaA}>{marcarRespondido.isPending ? "Registrando en el historial…" : "Guardar en la conversación · no enviar"}</button><button type="button" className="tn-admin-btn-secondary" onClick={() => setMostrarMarcaRespuesta(false)}>Cancelar</button></div>
          </form>
        ) : null}
        {mostrarConfirmacionEnvio ? (
          <div className="tn-send-confirm-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setMostrarConfirmacionEnvio(false); }}>
            <section className="tn-send-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="tn-send-confirm-title">
              <h3 id="tn-send-confirm-title">Vas a enviar este mensaje al huésped</h3>
              <p>Revisá el texto. Si ya lo mandaste desde WhatsApp, cerrá esta ventana y elegí <strong>Ya enviado en WhatsApp · registrar</strong>.</p>
              <blockquote>{texto.trim()}</blockquote>
              <p className="text-xs text-slate-600">Solo texto. Las fotos van con el botón <strong>Fotos por WhatsApp</strong>.</p>
              <div>
                <button type="button" className="tn-admin-btn-secondary" onClick={() => setMostrarConfirmacionEnvio(false)}>Volver a editar</button>
                <button type="button" className="tn-admin-btn-primary" disabled={enviar.isPending} onClick={() => { setMostrarConfirmacionEnvio(false); enviar.mutate(); }}>
                  <Send className="h-4 w-4" aria-hidden /> {enviar.isPending ? "Enviando…" : "Confirmar envío"}
                </button>
              </div>
            </section>
          </div>
        ) : null}
        {c ? (
          <BandejaFotosEnvioDialog
            open={mostrarFotosEnvio}
            consulta={c}
            consultaId={id}
            layoutOmni={layoutOmni}
            onClose={() => setMostrarFotosEnvio(false)}
            onConsultaActualizada={(data) => poner(data)}
            onAviso={setAviso}
          />
        ) : null}
        {aviso ? (
          <p role="status" className={cn("text-sm", layoutOmni ? "rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-sky-900" : "text-cyan-200")}>
            {aviso}
          </p>
        ) : null}

        <details className="tn-conversation-more">
          <summary>Clasificación y seguimiento</summary>
          <div className="tn-conversation-more__body">
        <section className="tn-admin-panel space-y-3 p-4">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-400">Clasificación operativa</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {CATEGORIAS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={cn("tn-admin-dash-tab", actual === cat.id && "tn-admin-dash-tab--on")}
                  disabled={categoria.isPending || actual === cat.id}
                  onClick={() => categoria.mutate(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">Se guarda para este número y organiza la atención automática. El historial muestra por separado consultas y reservas anteriores.</p>
          </div>
          <EtiquetaContactoWhatsapp
            telefono={c.telefono || ""}
            etiquetaActual={c.etiqueta}
            nombre={c.nombre || ""}
            compacto
            onActualizado={refrescar}
          />
          {esCliente ? (
            <ConsultaEtiquetasCrm
              consultaId={c.id}
              etiquetas={c.etiquetas_crm ?? []}
              sinLugar={c.sin_lugar}
              onActualizado={refrescar}
            />
          ) : null}
          {esCliente && cerrarAbierto ? (
            <ConsultaCerrarPanel
              consulta={c}
              onHecho={(data) => {
                poner(data);
                setCerrarAbierto(false);
              }}
              onCancelar={() => setCerrarAbierto(false)}
            />
          ) : null}
          {esCliente ? (
            <>
              <div className="flex flex-wrap gap-2">
                {c.sin_responder ? (
                  <button type="button" className="tn-admin-btn-secondary" onClick={() => setMostrarMarcaRespuesta((v) => !v)}>
                    Ya enviado en WhatsApp · registrar
                  </button>
                ) : null}
                {c.sin_responder && !tomado ? (
                  <button type="button" className="tn-admin-btn-secondary" onClick={() => accion.mutate({ nombre: "lo-contesto-yo" })}>
                    Lo contesto yo
                  </button>
                ) : null}
                {c.estado === "abierta" ? (
                  <button
                    type="button"
                    className="tn-admin-btn-secondary"
                    onClick={() => setCerrarAbierto(true)}
                  >
                    No se concretó
                  </button>
                ) : (
                  <button type="button" className="tn-admin-btn-secondary" onClick={() => accion.mutate({ nombre: "reabrir" })}>
                    Reabrir
                  </button>
                )}
                {c.reserva_id ? (
                  <Link className="tn-admin-btn-secondary" to={`/admin/pms/reservas/${c.reserva_id}`}>
                    Ver reserva
                  </Link>
                ) : null}
              </div>
            </>
          ) : null}
        </section>

        {esCliente ? (
          <section className="tn-admin-panel space-y-3 p-4">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-400">Lo que pidió</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  ["nombre", "Nombre", "text"],
                  ["telefono", "Teléfono", "tel"],
                  ["fecha_desde", "Entra", "date"],
                  ["fecha_hasta", "Sale", "date"],
                  ["pax", "Personas", "number"],
                  ["precio_noche_cotizado", "Precio por noche que le pasaste", "number"],
                ] as const
              ).map(([k, label, type]) => (
                <label key={k} className="text-xs text-slate-400">
                  {label}
                  <input
                    type={type}
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                    value={datos[k] || ""}
                    onChange={(e) => setDatos((d) => ({ ...d, [k]: e.target.value }))}
                  />
                </label>
              ))}
              <label className="text-xs text-slate-400">
                Tipo
                <select
                  className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  value={datos.tipo_unidad || ""}
                  onChange={(e) => setDatos((d) => ({ ...d, tipo_unidad: e.target.value }))}
                >
                  <option value="">Cualquiera</option>
                  <option value="alpina">Cabaña Alpina</option>
                  <option value="suite">Suite</option>
                </select>
              </label>
            </div>
            <button type="button" className="tn-admin-btn-secondary" disabled={guardarDatos.isPending} onClick={() => guardarDatos.mutate()}>
              Guardar y rehacer respuesta
            </button>
            {c.precio_noche_cotizado ? (
              <p className="text-xs text-slate-400">Le pasaste {pesos(c.precio_noche_cotizado)} por noche.</p>
            ) : null}
          </section>
        ) : null}

        {esCliente ? (
          <section className="tn-admin-panel space-y-2 p-4">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-400">Tareas</h3>
            {c.tareas.length === 0 ? <p className="text-sm text-slate-500">Sin tareas.</p> : null}
            <ul className="space-y-1">
              {c.tareas.map((t) => (
                <li key={t.id}>
                  <label className={cn("flex items-center gap-2 text-sm", t.hecha ? "text-slate-500 line-through" : "text-slate-100")}>
                    <input
                      type="checkbox"
                      checked={t.hecha}
                      onChange={async (e) => {
                        await bandejaApi.tarea(t.id, e.target.checked);
                        refrescar();
                      }}
                    />
                    {t.descripcion}
                    {t.vencida ? <span className="text-xs text-rose-300">(vencida)</span> : null}
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <input
                className="min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm"
                placeholder="Agregar tarea (ej. llamarlo el lunes)"
                value={nuevaTarea}
                onChange={(e) => setNuevaTarea(e.target.value)}
              />
              <button
                type="button"
                className="tn-admin-btn-secondary"
                disabled={!nuevaTarea.trim()}
                onClick={async () => {
                  const data = await bandejaApi.nuevaTarea(id, nuevaTarea.trim());
                  qc.setQueryData(["bandeja", "consulta", id], data);
                  setNuevaTarea("");
                  refrescar();
                }}
              >
                Agregar
              </button>
            </div>
          </section>
        ) : null}

        {c.notas ? (
          <section className="tn-admin-panel p-4">
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-400">Notas</h3>
            <p className="mt-1 whitespace-pre-wrap text-xs text-slate-300">{c.notas}</p>
          </section>
        ) : null}
          </div>
        </details>
          </div>
        </div>
      </div>

      <div
        className={layoutOmni ? "omni-context-wrap tn-omni-context" : "tn-crm-inbox-sidebar"}
        id="tn-conversation-context"
        aria-hidden={layoutOmni ? false : !mostrarContexto}
      >
        {layoutOmni && esCliente ? <OmniEmbudoReserva consulta={c} /> : null}
        <ComprobantesPanel telefono={c.telefono} consultaId={c.id} compacto mostrarPanel={panelDerecho === "analisis"} />
        <nav className="tn-conversation-insight-tabs" aria-label="Contexto de la conversación">
          <button type="button" className={panelDerecho === "analisis" ? "is-active" : ""} onClick={() => setPanelDerecho("analisis")}><Sparkles className="h-3.5 w-3.5" /> Análisis</button>
          <button type="button" className={panelDerecho === "cliente" ? "is-active" : ""} onClick={() => setPanelDerecho("cliente")}><UserRound className="h-3.5 w-3.5" /> Cliente</button>
          <button type="button" className={panelDerecho === "historial" ? "is-active" : ""} onClick={() => setPanelDerecho("historial")}><History className="h-3.5 w-3.5" /> Historial</button>
          <button type="button" className={panelDerecho === "automatizaciones" ? "is-active" : ""} onClick={() => setPanelDerecho("automatizaciones")}><Workflow className="h-3.5 w-3.5" /> Seguimiento</button>
        </nav>
        {panelDerecho === "analisis" ? <section className="tn-conversation-analysis">
          <DetectedCharacteristics kind="consulta" id={id}/>
          <header><Sparkles className="h-4 w-4" aria-hidden /><strong>Análisis de la consulta</strong></header>
          <div className="tn-conversation-stage">
            <span>Estado comercial</span>
            <strong>{c.estado_comercial || c.etapa_label || c.embudo_columna || ETAPA[c.etapa] || "Consulta nueva"}</strong>
            {c.cierre?.detalle ? (
              <p className="mt-1 text-[10px] leading-snug text-slate-500">
                {c.cierre.detalle}
                {c.cierre.automatico ? " · lo detectó el sistema" : ""}
                {c.cierre.en ? ` · ${horaCorta(c.cierre.en)}` : ""}
              </p>
            ) : null}
          </div>
          <dl className="tn-conversation-facts">
            <div><dt>Intención</dt><dd>{c.reserva_id ? "Reserva vinculada" : c.listo_para_reservar ? "Formulario de seña enviado" : c.precio_noche_cotizado ? "Consulta cotizada" : "Consultar disponibilidad"}</dd></div>
            <div><dt>Fechas</dt><dd>{c.fechas_texto || (c.fecha_desde && c.fecha_hasta ? `${c.fecha_desde} → ${c.fecha_hasta}` : "A confirmar")}</dd></div>
            <div><dt>Viajeros</dt><dd>{c.pax ? `${c.pax} personas` : "A confirmar"}{c.tipo_unidad ? ` · ${c.tipo_unidad === "suite" ? "Suite" : "Cabaña alpina"}` : ""}</dd></div>
            <div><dt>Origen registrado</dt><dd>{c.origen || "Sin dato de origen"}</dd></div>
            {c.precio_noche_cotizado ? <div><dt>Precio cotizado</dt><dd>{pesos(c.precio_noche_cotizado)} por noche</dd></div> : null}
          </dl>
          <div className="tn-conversation-next-step">
            <span>Próxima acción sugerida</span>
            <p>{proximaAccionSugerida(c)}</p>
          </div>
          <div className="tn-conversation-quick-actions">
            <NewReservationDialog
              etiqueta="Registrar reserva"
              triggerClassName="tn-conversation-action-wide"
              datosChat={{
                nombre: c.nombre,
                telefono: c.telefono,
                huespedId: c.huesped_id,
                checkIn: c.fecha_desde,
                checkOut: c.fecha_hasta,
                adultos: c.pax,
                origen: c.origen === "instagram" ? "instagram" : c.origen === "telefono" ? "telefono" : "whatsapp",
                notas: "Salió de la charla de la bandeja.",
              }}
            />
            <EtiquetaContactoWhatsapp telefono={c.telefono || ""} etiquetaActual={c.etiqueta || (c.categoria === "cliente" ? "cliente" : actual)} nombre={c.nombre || ""} compacto selector onActualizado={etiquetaActualizada} />
            {c.reserva_id ? <Link to={`/admin/pms/reservas/${c.reserva_id}`}>Ver reserva</Link> : null}
            {c.wa_link ? <a href={c.wa_link} target="_blank" rel="noreferrer">Abrir WhatsApp</a> : null}
          </div>
          {(c.listo_para_reservar || c.lectura_operativa_chat?.comprobante_enviado) && !c.reserva_id ? (
            <div className="tn-verified-deposit">
              <strong>{c.hold_expira_en ? "Fechas retenidas por 48 horas" : "Formulario de seña enviado · falta verificar"}</strong>
              {c.hold_expira_en ? <p>Retención hasta {new Date(c.hold_expira_en).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}. Todavía no es una reserva.</p> : <p>El huésped debe completar el formulario. Verificá que el pago haya ingresado antes de confirmar.</p>}
              {!verificarPago ? <button type="button" onClick={() => setVerificarPago(true)}>Registrar seña verificada</button> : (
                <form onSubmit={(e) => { e.preventDefault(); registrarPago.mutate(); }}>
                  <p>Revisá que el dinero haya ingresado en tu cuenta. Una captura o el envío del alias no confirman el pago.</p>
                  <label>Monto acreditado (ARS)<input required min="1" step="1" type="number" value={pago.monto} onChange={(e) => setPago((x) => ({ ...x, monto: e.target.value }))} /></label>
                  <div className="tn-verified-deposit-row">
                    <label>Fecha<input required type="date" value={pago.fecha} onChange={(e) => setPago((x) => ({ ...x, fecha: e.target.value }))} /></label>
                    <label>Medio<select value={pago.metodo} onChange={(e) => setPago((x) => ({ ...x, metodo: e.target.value as "transferencia" | "mercadopago" }))}><option value="transferencia">Transferencia</option><option value="mercadopago">Mercado Pago</option></select></label>
                  </div>
                  <label>Número o referencia del movimiento<input required minLength={3} value={pago.referencia} onChange={(e) => setPago((x) => ({ ...x, referencia: e.target.value }))} /></label>
                  <label className="tn-verified-deposit-confirm"><input type="checkbox" checked={pago.confirmo} onChange={(e) => setPago((x) => ({ ...x, confirmo: e.target.checked }))} /> Verifiqué la acreditación real de esta seña.</label>
                  <div><button type="submit" disabled={!pago.confirmo || registrarPago.isPending}>{registrarPago.isPending ? "Registrando…" : "Confirmar seña y crear reserva"}</button><button type="button" onClick={() => setVerificarPago(false)}>Cancelar</button></div>
                </form>
              )}
            </div>
          ) : null}
        </section> : null}
        {panelDerecho === "cliente" && esCliente ? (
          <FichaClientePanel
            huespedId={c.huesped_id}
            onCrear={() => ficha.mutate()}
            creando={ficha.isPending}
            cicloLabel={c.momento}
          />
        ) : null}
        {panelDerecho === "cliente" && !esCliente ? (
          <aside className="tn-admin-panel p-4 text-sm text-slate-500">Este contacto todavía no es cliente: conservá la conversación como oportunidad comercial.</aside>
        ) : null}
        {panelDerecho === "historial" ? <section className="tn-admin-panel space-y-2 p-3"><h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Actividad reciente</h3>{c.mensajes?.length ? <ol className="space-y-2">{c.mensajes.slice(-10).reverse().map((m, i) => <li key={`${m.ts}-${i}`} className="tn-conversation-history-item"><span>{m.dir === "in" ? c.nombre || "Cliente" : "Terra Natura"}</span><p>{textoCharla(m.texto)}</p><time>{horaCorta(m.ts)}</time></li>)}</ol> : <p className="text-xs text-slate-500">Todavía no hay mensajes guardados de esta conversación.</p>}</section> : null}
        {panelDerecho === "automatizaciones" ? <section className="tn-admin-panel space-y-2 p-3"><h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Tareas y seguimiento</h3>{c.tareas?.length ? <ul className="space-y-2">{c.tareas.map((t) => <li key={t.id}><label className="tn-conversation-task"><input type="checkbox" checked={t.hecha} onChange={async (e) => { await bandejaApi.tarea(t.id, e.target.checked); refrescar(); }} /><span>{t.descripcion}{t.vencida ? <small>Vencida</small> : null}</span></label></li>)}</ul> : <p className="text-xs text-slate-500">No hay tareas pendientes para esta conversación.</p>}<p className="text-[11px] text-slate-500">El sistema conserva el seguimiento comercial sin convertir una consulta en reserva.</p></section> : null}
      </div>
    </div>
    </>
  );
}

function RegistrarLlamada({ onListo }: { onListo: (id: string) => void }) {
  const [texto, setTexto] = useState("");
  const [form, setForm] = useState({
    nombre: "",
    telefono: "",
    fecha_desde: "",
    fecha_hasta: "",
    pax: "",
    tipo_unidad: "",
    precio_noche: "",
  });
  const [prometido, setPrometido] = useState<string[]>([]);
  const [cerre, setCerre] = useState(false);
  const [auto, setAuto] = useState(true);
  const [nota, setNota] = useState("");
  const [res, setRes] = useState("");
  const [wa, setWa] = useState<string | null>(null);

  const aplicar = (l: LlamadaLeida) => {
    setForm((f) => ({
      nombre: f.nombre || l.nombre || "",
      telefono: f.telefono || l.telefono || "",
      fecha_desde: f.fecha_desde || l.fecha_desde || "",
      fecha_hasta: f.fecha_hasta || l.fecha_hasta || "",
      pax: f.pax || (l.pax ? String(l.pax) : ""),
      tipo_unidad: f.tipo_unidad || l.tipo_unidad || "",
      precio_noche: f.precio_noche || (l.precio_noche ? String(l.precio_noche) : ""),
    }));
    setPrometido((p) => Array.from(new Set([...p, ...l.prometido])));
    if (l.cerre) setCerre(true);
  };
  const leer = useMutation({ mutationFn: () => bandejaApi.leerLlamada(texto), onSuccess: aplicar });
  const guardar = useMutation({
    mutationFn: () =>
      bandejaApi.llamada(texto || `Me llamó ${form.nombre}`, {
        nombre: form.nombre || undefined,
        telefono: form.telefono || undefined,
        fecha_desde: form.fecha_desde || undefined,
        fecha_hasta: form.fecha_hasta || undefined,
        pax: form.pax ? Number(form.pax) : undefined,
        tipo_unidad: form.tipo_unidad || undefined,
        precio_noche: form.precio_noche ? Number(form.precio_noche) : undefined,
        prometido,
        cerre,
        auto,
        nota,
      }),
    onSuccess: (r) => {
      setRes(r.respuesta);
      const tel = r.consulta.telefono;
      setWa(tel && r.consulta.borrador_respuesta && r.consulta.wa_link
        ? `${r.consulta.wa_link}?text=${encodeURIComponent(r.consulta.borrador_respuesta)}`
        : null);
      onListo(r.consulta.id);
    },
    onError: (e) => setRes(e instanceof Error ? e.message : "No se pudo anotar."),
  });
  const campo = (k: keyof typeof form, label: string, type = "text") => (
    <label className="text-xs text-slate-400">
      {label}
      <input
        type={type}
        className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        value={form[k]}
        onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
      />
    </label>
  );
  const toggle = (id: string) => setPrometido((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <section className="tn-admin-panel space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-sm font-bold text-slate-100">
        <PhoneCall className="h-4 w-4" aria-hidden /> Me llamó alguien
      </h2>
      <p className="text-xs text-slate-400">
        El número de una llamada común lo pegás vos: en la lista de llamadas del celular, mantené apretado el número →
        Copiar → pegalo acá. Va en cualquier formato.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {campo("nombre", "Nombre")}
        {campo("telefono", "Teléfono", "tel")}
      </div>
      <label className="block text-xs text-slate-400">
        O dictalo de corrido (opcional)
        <textarea
          className="mt-1 min-h-[72px] w-full rounded-lg border border-slate-600 bg-slate-950 p-3 text-sm text-slate-100"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder="Me llamó Gabriel, del 20 al 23, 4 personas, pasale fotos de la alpina y el alias"
        />
      </label>
      {texto.trim().length > 8 ? (
        <button type="button" className="tn-admin-btn-secondary !min-h-9" disabled={leer.isPending} onClick={() => leer.mutate()}>
          {leer.isPending ? "Leyendo…" : "Ver qué entendí"}
        </button>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-3">
        {campo("fecha_desde", "Entra", "date")}
        {campo("fecha_hasta", "Sale", "date")}
        {campo("pax", "Personas", "number")}
        {campo("precio_noche", "Precio por noche que le dijiste", "number")}
        <label className="text-xs text-slate-400">
          Tipo
          <select
            className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            value={form.tipo_unidad}
            onChange={(e) => setForm((f) => ({ ...f, tipo_unidad: e.target.value }))}
          >
            <option value="">Cualquiera</option>
            <option value="alpina">Cabaña Alpina</option>
            <option value="suite">Suite</option>
          </select>
        </label>
      </div>
      <div>
        <p className="text-xs font-semibold text-slate-300">¿Qué le prometiste?</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {PROMETIDOS.map((p) => (
            <label key={p.id} className="flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-sm text-slate-200">
              <input type="checkbox" checked={prometido.includes(p.id)} onChange={() => toggle(p.id)} />
              {p.label}
            </label>
          ))}
        </div>
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-200">
          <input type="checkbox" checked={cerre} onChange={(e) => setCerre(e.target.checked)} />
          Le interesa reservar (le paso los datos de pago; creo la reserva cuando verifique la seña)
        </label>
      </div>
      <label className="block text-xs text-slate-400">
        Otra cosa (no se manda sola, queda anotada)
        <input
          className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
          placeholder="Le dije que podía traer el perro chico"
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-200">
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        Cuando me escriba por WhatsApp, mandárselo solo
      </label>
      <button
        type="button"
        className="tn-admin-btn-primary"
        disabled={guardar.isPending || (!form.nombre.trim() && !form.telefono.trim() && texto.trim().length < 8)}
        onClick={() => guardar.mutate()}
      >
        {guardar.isPending ? "Anotando…" : "Guardar llamada"}
      </button>
      {res ? <p className="text-sm text-cyan-200">{res}</p> : null}
      {wa ? (
        <a className="tn-admin-btn-secondary inline-flex" href={wa} target="_blank" rel="noreferrer">
          <MessageCircle className="h-4 w-4" aria-hidden /> Si quedaste en escribirle vos: mandar desde mi WhatsApp
        </a>
      ) : null}
    </section>
  );
}

export function BandejaScreen({ variant = "legacy", onAbrirMenu }: { variant?: "legacy" | "omni"; onAbrirMenu?: () => void }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const abierta = params.get("c");
  const chatApp = params.get("app") === "chat";
  const canalCrm = params.get("canalcrm");
  const tel = params.get("tel");
  const detalleCabecera = useQuery({
    queryKey: ["bandeja", "consulta", abierta],
    queryFn: () => bandejaApi.ver(abierta || "", { sincronizar: false }),
    enabled: Boolean(abierta) && canalCrm !== "INSTAGRAM",
    staleTime: 45_000,
  });
  const tabRaw = params.get("bandeja") || "todas";
  const tab = TABS.some((t) => t.id === tabRaw) ? tabRaw : "todas";
  const vistaKanban = params.get("vista") === "kanban";
  const [filtroEtiqueta, setFiltroEtiqueta] = useState("");
  const [filtrosEtiquetasOmni, setFiltrosEtiquetasOmni] = useState<string[]>([]);
  const etiquetasQ = useQuery({
    queryKey: ["wa-contactos-etiquetas"],
    queryFn: () => api.get<{ agrupado?: { no_clientes?: Record<string, { label: string }> } }>("/api/whatsapp-etapas/contactos-etiquetas"),
    staleTime: 120_000,
  });
  const categoriasFiltro = [
    ...CATEGORIAS_FILTRO,
    ...Object.entries(etiquetasQ.data?.agrupado?.no_clientes ?? {})
      .filter(([id]) => !CATEGORIAS_FILTRO.some((f) => f.id === id) && id !== "spam" && id !== "agendado")
      .map(([id, meta]) => ({ id, label: meta.label })),
  ];
  const [mostrarCrearEtiqueta, setMostrarCrearEtiqueta] = useState(false);
  const [nuevaEtiqueta, setNuevaEtiqueta] = useState("");
  const crearEtiqueta = useMutation({
    mutationFn: async (label: string) => {
      const id = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-AR").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
      if (!id || id.length < 2) throw new Error("Escribí un nombre un poco más largo.");
      return api.post("/api/whatsapp-etapas/etiqueta-nueva", { id, label: label.trim(), ocultar_en_app: true, es_cliente: false });
    },
    onSuccess: async () => {
      const id = nuevaEtiqueta.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-AR").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
      await qc.invalidateQueries({ queryKey: ["wa-contactos-etiquetas"] });
      setNuevaEtiqueta(""); setMostrarCrearEtiqueta(false); setFiltroEtiqueta(id); setTab("otros");
    },
  });
  const [verAjustes, setVerAjustes] = useState(false);
  const [verLlamada, setVerLlamada] = useState(false);
  const iniciarSim = useMutation({
    mutationFn: () => bandejaApi.iniciarSimulador(),
    onSuccess: (consulta) => {
      void qc.invalidateQueries({ queryKey: ["bandeja"] });
      const p = new URLSearchParams(params);
      p.set("c", consulta.id);
      setParams(p, { replace: false });
    },
  });

  const setTab = (id: string) => {
    const p = new URLSearchParams(params);
    if (id === "todas") p.delete("bandeja");
    else p.set("bandeja", id);
    setParams(p, { replace: true });
  };
  const seleccionarCategoria = (id: string) => {
    setFiltroEtiqueta(id);
    if (id && id !== "cliente") setTab("otros");
    else setTab("activos");
  };
  const alternarEtiquetaOmni = (id: string) => {
    if (!id) {
      setFiltrosEtiquetasOmni([]);
      return;
    }
    const next = filtrosEtiquetasOmni.includes(id)
      ? filtrosEtiquetasOmni.filter((x) => x !== id)
      : [...filtrosEtiquetasOmni, id];
    setFiltrosEtiquetasOmni(next);
    const soloClientes = next.length > 0 && next.every((x) => x === "cliente");
    const soloNoClientes = next.length > 0 && next.every((x) => x !== "cliente");
    if (soloClientes || !next.length) setTab("activos");
    else if (soloNoClientes) setTab("otros");
  };

  const setVista = (modo: "lista" | "kanban") => {
    const p = new URLSearchParams(params);
    if (modo === "kanban") p.set("vista", "kanban");
    else p.delete("vista");
    setParams(p, { replace: true });
  };
  const contadoresQ = useQuery({
    queryKey: ["bandeja", "contadores"],
    queryFn: () => bandejaApi.contadores(),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: (n, err) => n < 1 && !faltaClave(err),
  });
  const q = useQuery({
    queryKey: ["bandeja", "lista", tab],
    queryFn: () => bandejaApi.listar(tab, { contadores: false }),
    staleTime: 25_000,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    retry: (n, err) => n < 1 && !faltaClave(err),
  });
  const bandejaListaError = q.isError
    ? faltaClave(q.error)
      ? "Falta la clave del programa. Cargala cuando te la pida el sistema o en el menú de acceso."
      : q.error instanceof Error
        ? q.error.message
        : "No se pudo cargar la bandeja."
    : undefined;
  const moverEtapa = useMutation({
    mutationFn: ({ id, columna }: { id: string; columna: string }) => bandejaApi.moverEmbudo(id, columna),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bandeja"] }),
  });
  const porTel = useQuery({
    queryKey: ["bandeja", "por-telefono", tel],
    queryFn: () => bandejaApi.porTelefono(tel || ""),
    enabled: !!tel && !abierta,
  });

  const abrir = useCallback((id: string | null) => {
    const p = new URLSearchParams(params);
    p.delete("tel");
    if (id) p.set("c", id);
    else p.delete("c");
    setParams(p, { replace: false });
    window.scrollTo({ top: 0 });
  }, [params, setParams]);

  const cerrarEnTab = useCallback((tabDestino?: string) => {
    const p = new URLSearchParams(params);
    p.delete("c");
    p.delete("tel");
    if (tabDestino === "activos") p.delete("bandeja");
    else if (tabDestino) p.set("bandeja", tabDestino);
    setParams(p, { replace: false });
    window.scrollTo({ top: 0 });
  }, [params, setParams]);

  useEffect(() => {
    if (porTel.data?.id) abrir(porTel.data.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [porTel.data?.id]);

  if (canalCrm === "INSTAGRAM") {
    return <div className="tn-conversations-page"><ConversationsTopbar chatApp={chatApp} /><BandejaInstagram conversacionId={abierta} onAbrir={(id) => {
      const p = new URLSearchParams(params);
      p.set("canalcrm", "INSTAGRAM");
      if (id) p.set("c", id); else p.delete("c");
      setParams(p, { replace: false });
    }} /></div>;
  }

  if (abierta && variant !== "omni") {
    return (
      <div className="tn-conversations-page">
        <ConversationsTopbar contacto={detalleCabecera.data} chatApp={chatApp} />
        {detalleCabecera.data ? <ResumenConsultaSeleccionada consulta={detalleCabecera.data} /> : null}
        <Detalle id={abierta} onCerrar={cerrarEnTab} onAbrir={abrir} listaTab={tab} onCambiarTab={setTab} />
      </div>
    );
  }

  const cont = contadoresQ.data ?? q.data?.contadores;

  const filtrarPorCategoria = (c: Consulta) => {
    if (tab === "activos" && (c.categoria !== "cliente" || (c.etiqueta && categoriaActual(c) !== "cliente"))) return false;
    if (!filtroEtiqueta) return true;
    if (filtroEtiqueta === "cliente") return c.categoria === "cliente";
    return categoriaActual(c) === filtroEtiqueta;
  };

  const itemsLista = (q.data?.items || []).filter(filtrarPorCategoria);
  if (variant === "omni") {
  return (
    <div className={cn("omni-inbox-live flex h-full min-h-0 flex-col overflow-hidden", abierta && "omni-inbox-live--en-chat")}>
      <OmniInboxChrome
        onAbrirMenu={onAbrirMenu}
        extra={
          <div className="flex items-center gap-1">
            <BandejaCalendarioFlotante />
            <button
              type="button"
              aria-label="Simular chat"
              title="Simular chat"
              className="rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-[9px] font-medium text-violet-800 hover:bg-violet-100"
              disabled={iniciarSim.isPending}
              onClick={() => iniciarSim.mutate()}
            >
              <FlaskConical className="inline h-3.5 w-3.5 sm:mr-1 sm:h-3 sm:w-3" aria-hidden />
              <span className="hidden sm:inline">Simular chat</span>
            </button>
            <button
              type="button"
              aria-label="Llamada"
              title="Llamada"
              className="rounded-md border border-slate-200 px-2 py-1 text-[9px] text-slate-600 hover:bg-slate-50"
              onClick={() => setVerLlamada((v) => !v)}
            >
              <PhoneCall className="inline h-3.5 w-3.5 sm:mr-1 sm:h-3 sm:w-3" aria-hidden />
              <span className="hidden sm:inline">Llamada</span>
            </button>
            <button
              type="button"
              aria-label="Automatización"
              title="Automatización"
              className="rounded-md border border-slate-200 px-2 py-1 text-[9px] text-slate-600 hover:bg-slate-50"
              onClick={() => setVerAjustes((v) => !v)}
            >
              <BellRing className="inline h-3.5 w-3.5 sm:mr-1 sm:h-3 sm:w-3" aria-hidden />
              <span className="hidden sm:inline">Automatización</span>
            </button>
          </div>
        }
      />
      <div className="omni-inbox-top-extra">
      {verLlamada ? (
        <div id="omni-registrar-llamada" className="shrink-0 border-b border-slate-200 bg-white p-2">
          <RegistrarLlamada onListo={(id) => abrir(id)} />
        </div>
      ) : null}
      {verAjustes ? <div className="shrink-0 border-b border-slate-200 p-2"><AjustesAlarma /></div> : null}
      </div>
      {mostrarCrearEtiqueta ? <form className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white p-2" onSubmit={(e) => { e.preventDefault(); if (nuevaEtiqueta.trim()) crearEtiqueta.mutate(nuevaEtiqueta.trim()); }}><label className="sr-only" htmlFor="nueva-etiqueta-contacto-omni">Nombre de la nueva pestaña</label><input id="nueva-etiqueta-contacto-omni" className="min-w-40 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs" placeholder="Nombre de la pestaña (ej.: Proveedores)" value={nuevaEtiqueta} onChange={(e) => setNuevaEtiqueta(e.target.value)} autoFocus /><button type="submit" className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white" disabled={!nuevaEtiqueta.trim() || crearEtiqueta.isPending}>{crearEtiqueta.isPending ? "Guardando…" : "Crear pestaña"}</button><button type="button" className="rounded-md border border-slate-300 px-3 py-1.5 text-xs" onClick={() => setMostrarCrearEtiqueta(false)}>Cancelar</button>{crearEtiqueta.error ? <p className="w-full text-xs text-rose-700">{crearEtiqueta.error.message}</p> : null}</form> : null}
      <div className="omni-inbox-grid min-h-0 flex-1">
        <OmniBandejaList
          items={q.data?.items || []}
          activoId={abierta}
          onElegir={(id) => abrir(id)}
          onSimularChat={() => iniciarSim.mutate()}
          loading={q.isLoading && !q.data}
          loadError={bandejaListaError}
          onRetry={() => void q.refetch()}
          categorias={categoriasFiltro}
          categoriasSeleccionadas={filtrosEtiquetasOmni}
          onToggleCategoria={alternarEtiquetaOmni}
          onCrearCategoria={() => setMostrarCrearEtiqueta((v) => !v)}
          bandejaTab={tab}
          onBandejaTab={setTab}
        />
        {abierta ? (
          <Detalle
            layoutOmni
            id={abierta}
            onCerrar={cerrarEnTab}
            onAbrir={abrir}
            listaTab={tab}
            onCambiarTab={setTab}
          />
        ) : (
          <section className="omni-pick-chat col-span-1 hidden md:flex">
            <MessageCircle className="mb-2 h-8 w-8 text-slate-300" />
            <strong className="text-[12px] font-semibold text-slate-600">Elegí una conversación</strong>
            <span className="mt-1 max-w-xs text-[10px] text-slate-400">Consultas, señas y chat con la misma lógica de siempre — vista omnicanal compacta.</span>
          </section>
        )}
      </div>
    </div>
    );
  }

  return (
    <div className="tn-conversations-page tn-conversations-page--list">
      <ConversationsTopbar chatApp={chatApp} />
      {tel && porTel.data && !porTel.data.id ? (
        <p className="tn-admin-panel p-3 text-sm text-slate-300">No hay charla guardada con el {tel}.</p>
      ) : null}
      <div className="tn-conversations-overview-row">
        <div className="tn-conversations-section-title flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold text-slate-100">Chats</h2>
          <HelpTip text="Lista: elegís un chat y lo abrís. Tablero: columnas por etapa del cliente. Amarillo = te escribieron y falta contestar. En «No son clientes» el programa no contesta solo." />
        </div>
        <IndicadoresRespuesta items={q.data?.items || []} cargando={q.isLoading} />
        <div className="tn-conversations-utility-actions" aria-label="Acciones de conversaciones">
          <button type="button" aria-label="Simular chat de cliente" title="Simular chat" className="tn-admin-btn-secondary" disabled={iniciarSim.isPending} onClick={() => iniciarSim.mutate()}>
            <FlaskConical className="h-4 w-4" aria-hidden /> <span>Simular chat</span>
          </button>
          <button type="button" aria-label="Registrar llamada" title="Me llamó alguien" className="tn-admin-btn-primary" onClick={() => setVerLlamada((v) => !v)}>
            <PhoneCall className="h-4 w-4" aria-hidden /> <span>Me llamó alguien</span>
          </button>
          <button type="button" aria-label="Configurar alarmas y respuesta automática" title="Alarma y respuesta automática" className="tn-admin-btn-secondary" onClick={() => setVerAjustes((v) => !v)}>
            <BellRing className="h-4 w-4" aria-hidden /> <span>Automatización</span>
          </button>
        </div>
      </div>
      {verLlamada ? <RegistrarLlamada onListo={(id) => abrir(id)} /> : null}
      {verAjustes ? <AjustesAlarma /> : null}

      <div className="tn-conversation-view-controls">
        <Link to="/bandeja?canalcrm=INSTAGRAM" aria-label="Abrir Instagram" title="Instagram" className="tn-conversation-instagram tn-admin-btn-secondary"><Camera className="h-4 w-4" aria-hidden="true" /><span>Instagram</span></Link>
        <label className="tn-conversation-view-select">
          <span className="text-xs text-slate-500">Ver como</span>
          <select
            value={vistaKanban ? "kanban" : "lista"}
            onChange={(e) => setVista(e.target.value === "kanban" ? "kanban" : "lista")}
            className="rounded-lg border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
          >
            <option value="lista">Lista de chats</option>
            <option value="kanban">Tablero por etapa</option>
          </select>
        </label>
        <div className="tn-conversation-filter-tabs flex flex-wrap gap-1.5" role="tablist" aria-label="Qué chats mostrar">
          {TABS.map((t) => {
            const n = t.contador && cont ? cont[t.contador] : 0;
            const on = tab === t.id;
            return (
          <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                className={cn(
              "tn-conversation-tab",
                  "rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
                  on ? "border-cyan-500/70 bg-cyan-950/50 text-cyan-100" : "border-slate-600 text-slate-400 hover:border-slate-500"
                )}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {n ? <span className="ml-1 rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">{n}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="tn-conversation-filter-categories flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por tipo de contacto">
        {categoriasFiltro.map((f) => (
          <button
            key={f.id || "todos"}
            type="button"
            className={cn(
              "tn-conversation-category",
              "rounded-full border px-3 py-1 text-xs font-semibold",
              filtroEtiqueta === f.id ? "border-cyan-500 bg-cyan-900/50 text-cyan-100" : "border-slate-600 text-slate-400"
            )}
          onClick={() => seleccionarCategoria(f.id)}
          >
            {f.label}
          </button>
        ))}
        <button type="button" className="tn-conversation-category rounded-full border px-3 py-1 text-xs font-semibold" onClick={() => setMostrarCrearEtiqueta((v) => !v)}>+ Crear pestaña</button>
      </div>
      {mostrarCrearEtiqueta ? <form className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 p-2" onSubmit={(e) => { e.preventDefault(); if (nuevaEtiqueta.trim()) crearEtiqueta.mutate(nuevaEtiqueta.trim()); }}><label className="sr-only" htmlFor="nueva-etiqueta-contacto">Nombre de la nueva pestaña</label><input id="nueva-etiqueta-contacto" className="min-w-48 flex-1 rounded-md border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100" placeholder="Ej.: Proveedores de mantenimiento" value={nuevaEtiqueta} onChange={(e) => setNuevaEtiqueta(e.target.value)} autoFocus /><button type="submit" className="tn-admin-btn-primary" disabled={!nuevaEtiqueta.trim() || crearEtiqueta.isPending}>{crearEtiqueta.isPending ? "Guardando…" : "Crear pestaña"}</button><button type="button" className="tn-admin-btn-secondary" onClick={() => setMostrarCrearEtiqueta(false)}>Cancelar</button>{crearEtiqueta.error ? <p className="w-full text-xs text-rose-300">{crearEtiqueta.error.message}</p> : null}</form> : null}

      {vistaKanban && q.data ? (
        <CrmKanbanBoard
          items={itemsLista}
          onAbrir={(id) => abrir(id)}
          onMover={(id, columna) => moverEtapa.mutate({ id, columna })}
        />
      ) : (
        <>
        <div className="tn-conversation-start-list">
          <BandejaInboxList
            items={itemsLista}
            activoId=""
            onElegir={abrir}
            titulo={`Bandeja · ${TABS.find((t) => t.id === tab)?.label ?? tab}`}
            loading={q.isLoading}
            error={q.error ? (q.error instanceof Error ? q.error.message : "No pude cargar las conversaciones.") : undefined}
            onRetry={() => void q.refetch()}
          />
        </div>
        {!q.isLoading && !q.error && q.data?.items.length === 0 ? <p className="tn-conversation-empty">No hay conversaciones en esta bandeja.</p> : null}
        </>
      )}
    </div>
  );
}


