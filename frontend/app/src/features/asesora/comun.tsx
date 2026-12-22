import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Clock, Copy, LoaderCircle, MessageCircle, Send, Sparkles } from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import {
  AdjuntosElegidos,
  AdjuntosMensaje,
  BotonAdjuntar,
  comoGuardados,
  prepararAdjuntos,
  useAdjuntos,
  type AdjuntoGuardado,
  type ArchivoElegido,
} from "@/components/adjuntos";
import { ElegirIA, QuienRespondio } from "@/components/elegir-ia";
import { BotonMicrofono, sumarDictado } from "@/components/microfono";
import { Button } from "@/components/ui/button";
import { telefonoParaWhatsApp } from "@/lib/telefono-wa";

export interface Pendiente {
  id: string;
  tipo: string;
  titulo: string;
  detalle: string;
  prioridad: number;
  reserva_id?: string;
  accion?: string;
  tipo_mensaje?: string;
}

export interface Fuente {
  n: number;
  titulo: string;
  url: string;
}

export interface MensajeWhatsApp {
  texto: string;
  telefono: string;
  reserva_id?: string;
  booking_reservation_id?: string;
}

export interface MensajeChat {
  rol: "user" | "assistant";
  texto: string;
  ts?: string;
  whatsapp?: MensajeWhatsApp | null;
  fuentes?: Fuente[];
  adjuntos?: AdjuntoGuardado[];
  proveedor?: string;
  ia?: string;
  iaSolicitada?: string;
  usoRespaldo?: boolean;
}

export interface RespuestaChat {
  ok: boolean;
  respuesta?: string;
  proveedor?: string;
  ia?: string;
  error?: string;
  mensaje_whatsapp?: MensajeWhatsApp | null;
  fuentes?: Fuente[];
  pendientes: Pendiente[];
  acciones?: unknown[];
}

export interface EstadoAsesora {
  historial: MensajeChat[];
  pendientes: Pendiente[];
}

export interface PasoMision {
  texto: string;
  copiar: string[];
}

export interface MaterialMision {
  codigo: string;
  para: string;
  muestra?: string;
  tipo?: string;
  carpeta?: string;
  archivo?: string;
  url?: string | null;
  ruta?: string;
  ruta_pc?: string;
  ver?: string | null;
  bajar?: string | null;
}

export interface CharlaMision {
  rol: "javier" | "asesora";
  texto: string;
  ts?: string;
  paso?: number;
  cambio?: boolean;
  aprendi?: string[];
  adjuntos?: AdjuntoGuardado[];
  proveedor?: string;
  ia?: string;
  fuentes?: Fuente[];
}

export interface Mision {
  ok: boolean;
  fecha?: string;
  titulo?: string;
  por_que?: string;
  donde?: string;
  cuando?: string;
  tiempo?: string;
  material?: MaterialMision[];
  falta?: string[];
  pago?: string;
  propuesta?: string;
  proveedor?: string;
  pasos?: PasoMision[];
  charla?: CharlaMision[];
  estado?: "pendiente" | "hecha" | "manana" | "otra";
  aviso?: string;
  error?: string;
  respuesta?: string;
  aprendi?: string[];
  cambio?: boolean;
}

interface MensajeBooking {
  resumen: string;
  datos: { telefono: string; booking_reservation_id?: string | null };
  mensaje: { texto: string | null; error: string | null } | null;
}

export const QK_ASESORA = ["asesora"];
export const QK_MISION = ["asesora", "mision"];

export function useEstadoAsesora() {
  const q = useQuery({
    queryKey: QK_ASESORA,
    queryFn: () => api.getLong<EstadoAsesora>("/api/asesora/estado", 60_000),
    refetchOnWindowFocus: false,
  });
  const { refetch } = q;
  useEffect(() => {
    // Los avisos de Gmail (facturas Booking) se revisan en segundo plano en el servidor.
    const t = window.setTimeout(() => void refetch(), 15_000);
    return () => window.clearTimeout(t);
  }, [refetch]);
  return q;
}

export function useResolverPendiente() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, estado }: { id: string; estado: string }) =>
      api.post(`/api/asesora/pendientes/${encodeURIComponent(id)}/resolver`, { estado }),
    onMutate: ({ id }) =>
      qc.setQueryData<EstadoAsesora>(QK_ASESORA, (old) =>
        old ? { ...old, pendientes: old.pendientes.filter((p) => p.id !== id) } : old
      ),
  });
}

export function useMision() {
  return useQuery({
    queryKey: QK_MISION,
    queryFn: () => api.getLong<Mision>("/api/asesora/mision", 110_000),
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  });
}

export function VolverInicio({ to = "/admin" }: { to?: string }) {
  return (
    <Link
      to={to}
      className="mb-4 inline-flex min-h-[48px] items-center gap-2 rounded-xl px-2 text-base font-semibold text-app-muted hover:text-app-text"
    >
      <ArrowLeft className="h-5 w-5" aria-hidden />
      Volver a Administración
    </Link>
  );
}

const BOOKING_HOTEL_ID = "1938180";

export function linkReservaBooking(bookingId?: string | null): string | null {
  return bookingId
    ? `https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=${bookingId}&hotel_id=${BOOKING_HOTEL_ID}&lang=es`
    : null;
}

export function BotonCopiar({
  texto,
  grande = false,
  etiqueta = "Copiar texto",
}: {
  texto: string;
  grande?: boolean;
  etiqueta?: string;
}) {
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = window.setTimeout(() => setCopiado(false), 2500);
    return () => window.clearTimeout(t);
  }, [copiado]);
  return (
    <Button
      type="button"
      size={grande ? "lg" : "default"}
      variant={copiado ? "lime" : "secondary"}
      className={grande ? "w-full sm:w-auto" : undefined}
      onClick={async () => {
        await navigator.clipboard.writeText(texto);
        setCopiado(true);
      }}
    >
      {copiado ? <Check className="h-5 w-5" aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
      {copiado ? "¡Copiado!" : etiqueta}
    </Button>
  );
}

/**
 * Mensaje para un huésped: teléfono siempre a mano y botón que abre WhatsApp con el texto escrito.
 * Si viene de una reserva, el teléfono cargado queda guardado en esa reserva.
 */
export function BotonesWhatsApp({
  texto,
  telefono,
  reservaId,
  bookingId,
  nombre,
  onTelefonoGuardado,
  onAbierto,
  onEnviado,
}: {
  texto: string;
  telefono: string;
  reservaId?: string | null;
  bookingId?: string | null;
  nombre?: string | null;
  onTelefonoGuardado?: (telefono: string) => void;
  onAbierto?: (telefono: string) => void;
  onEnviado?: (telefono: string) => void;
}) {
  const qc = useQueryClient();
  const [tel, setTel] = useState(telefono || "");
  const [aviso, setAviso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [guardado, setGuardado] = useState((telefono || "").trim());
  useEffect(() => {
    setTel(telefono || "");
    setGuardado((telefono || "").trim());
  }, [telefono]);

  const numero = telefonoParaWhatsApp(tel);
  const linkBooking = linkReservaBooking(bookingId);

  const guardarTelefono = useMutation({
    mutationFn: (nuevo: string) =>
      api.post(`/api/reservas/${encodeURIComponent(reservaId || "")}/enriquecer-booking`, {
        huesped_telefono: nuevo,
      }),
    onSuccess: (_d, nuevo) => {
      setGuardado(nuevo);
      onTelefonoGuardado?.(nuevo);
      void qc.invalidateQueries({ queryKey: ["operaciones"] });
    },
  });

  const enviar = async () => {
    if (!numero || enviando) return;
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
    onAbierto?.(tel.trim());
    void navigator.clipboard?.writeText(texto).catch(() => undefined);
    setEnviando(true);
    setAviso("");
    try {
      await api.post("/api/whatsapp-etapas/registrar-salida", {
        telefono: tel.trim() || telefono,
        texto,
        ...(bookingId && reservaId ? { reserva_id: reservaId, nombre: nombre || undefined } : {}),
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bandeja"] }),
        qc.invalidateQueries({ queryKey: ["pms-chat"] }),
        qc.invalidateQueries({ queryKey: ["crm-inbox"] }),
      ]);
      setAviso("El mensaje quedó agregado al chat de la bandeja. Revisá WhatsApp y tocá Enviar para mandárselo al huésped.");
    } catch {
      setAviso("WhatsApp se abrió, pero no pude agregar el mensaje a la bandeja. Volvé a intentarlo.");
    } finally {
      setEnviando(false);
    }
    if (reservaId && tel.trim() && tel.trim() !== guardado) {
      guardarTelefono.mutate(tel.trim());
    }
    onEnviado?.(tel.trim());
  };

  return (
    <div className="mt-2 space-y-2">
      <label className="block text-sm font-semibold text-app-muted">
        Teléfono del huésped
        <input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={tel}
          onChange={(e) => {
            setTel(e.target.value);
            setAviso("");
          }}
          placeholder="+54 9 351 555-1234"
          className="mt-1 h-11 w-full rounded-xl border border-app-border bg-app-surface-2 px-3 text-base font-semibold text-app-text outline-none focus:ring-2 focus:ring-app-accent-blue/30"
        />
      </label>
      {!numero && (
        <p className="text-sm text-app-muted">
          {tel.trim()
            ? "Revisá el número: tiene que tener característica (ej. 351 o 3541). Si es de otro país, con su código."
            : "Sacalo de la reserva en Booking y pegalo acá: se habilita el botón de WhatsApp."}
          {linkBooking && (
            <>
              {" "}
              <a href={linkBooking} target="_blank" rel="noopener" className="font-semibold text-app-accent-blue underline">
                Abrir la reserva en Booking
              </a>
            </>
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <BotonCopiar texto={texto} />
        <Button
          type="button"
          onClick={enviar}
          disabled={!numero || enviando}
          className="bg-emerald-600 text-white hover:bg-emerald-700 disabled:bg-app-surface-2 disabled:text-app-muted"
        >
          <MessageCircle className="h-5 w-5" aria-hidden />
          {enviando ? "Guardando en la bandeja…" : "Enviar por WhatsApp"}
        </Button>
      </div>
      {aviso && <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{aviso}</p>}
      {guardarTelefono.isSuccess && (
        <p className="text-sm text-app-muted">Teléfono guardado en la reserva.</p>
      )}
      {guardarTelefono.isError && (
        <p className="text-sm text-amber-700 dark:text-amber-300">
          No pude guardar el teléfono en la reserva; el mensaje igual se abrió en WhatsApp.
        </p>
      )}
    </div>
  );
}

function dominio(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function LinkExterno({ url }: { url: string }) {
  const esMapa = /google\.[a-z.]+\/maps/.test(url);
  return (
    <a href={url} target="_blank" rel="noopener" className="font-semibold text-app-accent-blue underline underline-offset-2">
      {esMapa ? "Abrir el camino en Google Maps" : dominio(url)}
    </a>
  );
}

function conNegritas(linea: string): ReactNode[] {
  return linea.split(/(https?:\/\/\S+)/g).flatMap((trozo, k) =>
    /^https?:\/\//.test(trozo)
      ? [<LinkExterno key={`u${k}`} url={trozo} />]
      : trozo.split(/(\*\*[^*]+\*\*)/g).map((parte, i) =>
          parte.startsWith("**") && parte.endsWith("**") ? <strong key={`${k}-${i}`}>{parte.slice(2, -2)}</strong> : parte
        )
  );
}

/** De qué páginas de internet salió la respuesta (los [n] del texto). */
export function FuentesAsesora({ fuentes }: { fuentes?: Fuente[] }) {
  if (!fuentes?.length) return null;
  return (
    <div className="mt-3 border-t border-app-border pt-2">
      <p className="text-sm font-semibold text-app-muted">De dónde lo saqué:</p>
      <ul className="mt-1 space-y-1">
        {fuentes.map((f) => {
          // Las búsquedas de Gemini traen un link de Google que redirige: el sitio real viene en el título.
          const deGoogle = dominio(f.url).includes("vertexaisearch");
          return (
          <li key={f.n}>
            <a
              href={f.url}
              target="_blank"
              rel="noopener"
              className="flex min-h-[40px] items-center gap-2 rounded-lg px-1 text-sm text-app-text hover:bg-app-surface-2"
            >
              <span className="shrink-0 font-bold text-app-accent-blue">[{f.n}]</span>
              <span className="min-w-0">
                <span className="font-semibold">{deGoogle ? f.titulo : dominio(f.url)}</span>
                {!deGoogle && <span className="block truncate text-app-muted">{f.titulo}</span>}
              </span>
            </a>
          </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Texto de la IA: bloques ``` se muestran aparte con botón copiar (son mensajes para huéspedes). */
export function TextoAsesora({ texto }: { texto: string }) {
  const partes = texto.split(/```(?:\w+)?\n?/);
  return (
    <>
      {partes.map((parte, i) =>
        i % 2 === 1 ? (
          <div key={i} className="my-2 rounded-xl border border-app-border bg-app-surface p-3">
            <pre className="whitespace-pre-wrap font-sans text-base text-app-text">{parte.trim()}</pre>
            <BotonesWhatsApp texto={parte.trim()} telefono="" />
          </div>
        ) : (
          <div key={i} className="whitespace-pre-wrap">
            {parte.split("\n").map((l, j) => (
              <Fragment key={j}>
                {j > 0 && "\n"}
                {conNegritas(l)}
              </Fragment>
            ))}
          </div>
        )
      )}
    </>
  );
}

function MensajeSenaInline({ reservaId }: { reservaId: string }) {
  const q = useMutation({
    mutationFn: () =>
      api.getLong<MensajeBooking>(`/api/reservas/${encodeURIComponent(reservaId)}/mensaje-booking`, 150_000),
  });
  if (!q.data && !q.isPending) {
    return (
      <Button type="button" onClick={() => q.mutate()}>
        <Sparkles className="h-5 w-5" aria-hidden />
        Armar WhatsApp de seña
      </Button>
    );
  }
  if (q.isPending) {
    return (
      <p className="flex items-center gap-2 text-base text-app-muted">
        <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden /> Armando el mensaje…
      </p>
    );
  }
  const texto = q.data?.mensaje?.error ? "" : q.data?.mensaje?.texto || "";
  return (
    <div className="mt-2 w-full space-y-2">
      <pre className="whitespace-pre-wrap rounded-lg bg-app-surface-2 p-3 font-sans text-sm text-app-muted">{q.data?.resumen}</pre>
      {q.data?.mensaje?.error && <p className="text-sm text-amber-700 dark:text-amber-300">{q.data.mensaje.error}</p>}
      {texto && (
        <>
          <pre className="whitespace-pre-wrap rounded-lg border border-app-border bg-app-surface p-3 font-sans text-base text-app-text">
            {texto}
          </pre>
          <BotonesWhatsApp
            texto={texto}
            telefono={q.data?.datos.telefono || ""}
            reservaId={reservaId}
            bookingId={q.data?.datos.booking_reservation_id}
          />
        </>
      )}
    </div>
  );
}

interface MensajeEtapa {
  ok: boolean;
  texto: string | null;
  telefono: string;
  error?: string | null;
}

/** Mensaje para un huésped según su etapa (bienvenida, llegada, reseña…). Lo escribe la IA del programa. */
export function MensajeHuespedInline({
  tipo,
  reservaId,
  telefono,
  etiqueta,
  onEnviado,
}: {
  tipo: string;
  reservaId?: string | null;
  telefono?: string | null;
  etiqueta?: string;
  onEnviado?: () => void;
}) {
  const qc = useQueryClient();
  const q = useMutation({
    mutationFn: () =>
      api.postLong<MensajeEtapa>(
        "/api/whatsapp-etapas/mensaje",
        { tipo, reserva_id: reservaId || null, telefono: telefono || null },
        120_000
      ),
  });
  const marcar = useMutation({
    mutationFn: (tel: string) =>
      api.post("/api/whatsapp-etapas/enviado", {
        tipo,
        reserva_id: reservaId || null,
        telefono: tel || telefono || null,
        texto_enviado: q.data?.texto || null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["whatsapp-etapas"] });
      void qc.invalidateQueries({ queryKey: QK_ASESORA });
      onEnviado?.();
    },
  });
  if (!q.data && !q.isPending) {
    return (
      <Button type="button" onClick={() => q.mutate()}>
        <Sparkles className="h-5 w-5" aria-hidden />
        {etiqueta || "Armar el WhatsApp"}
      </Button>
    );
  }
  if (q.isPending) {
    return (
      <p className="flex items-center gap-2 text-base text-app-muted">
        <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden /> La IA está escribiendo el mensaje…
      </p>
    );
  }
  if (!q.data?.ok || !q.data.texto) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-amber-700 dark:text-amber-300">{q.data?.error || "No se pudo armar el mensaje."}</p>
        <Button type="button" variant="secondary" onClick={() => q.mutate()}>
          Probar de nuevo
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-2 w-full space-y-2">
      <pre className="whitespace-pre-wrap rounded-lg border border-app-border bg-app-surface p-3 font-sans text-base text-app-text">
        {q.data.texto}
      </pre>
      <BotonesWhatsApp
        texto={q.data.texto}
        telefono={q.data.telefono || telefono || ""}
        reservaId={reservaId}
        onEnviado={(tel) => marcar.mutate(tel)}
      />
      <Button type="button" variant="ghost" size="sm" onClick={() => q.mutate()}>
        Pedir otro texto
      </Button>
    </div>
  );
}

const ATAJOS_PENDIENTE = ["¿Qué es y cómo lo hago?", "Hacelo vos si podés", "Esto está mal, no corresponde"];

/** Charla con la Asesora sobre un solo pendiente: explica paso a paso, lo hace ella o lo corrige. */
function CharlaPendiente({ p }: { p: Pendiente }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const [locales, setLocales] = useState<MensajeChat[]>([]);
  const hist = useQuery({
    queryKey: ["asesora", "charla-pendiente", p.id],
    queryFn: () =>
      api.get<{ historial: MensajeChat[] }>(`/api/asesora/charla-pendiente?id=${encodeURIComponent(p.id)}`),
    refetchOnWindowFocus: false,
  });
  const adj = useAdjuntos();
  const chat = useMutation({
    mutationFn: async ({ mensaje, archivos }: { mensaje: string; archivos: ArchivoElegido[] }) =>
      api.postLong<RespuestaChat>(
        "/api/asesora/chat",
        { mensaje, pendiente_id: p.id, adjuntos: await prepararAdjuntos(archivos) },
        150_000
      ),
    onMutate: ({ mensaje, archivos }) =>
      setLocales((l) => [...l, { rol: "user", texto: mensaje, adjuntos: comoGuardados(archivos) }]),
    onSuccess: (r, { mensaje }) => {
      if (r.ok && r.respuesta) {
        setLocales((l) => [
          ...l,
          { rol: "assistant", texto: r.respuesta!, whatsapp: r.mensaje_whatsapp, fuentes: r.fuentes, proveedor: r.proveedor, ia: r.ia },
        ]);
      } else {
        setLocales((l) => l.slice(0, -1));
        setTexto(mensaje);
      }
      if (r.acciones?.length) {
        qc.setQueryData<EstadoAsesora>(QK_ASESORA, (old) =>
          old ? { ...old, pendientes: r.pendientes ?? old.pendientes } : old
        );
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== QK_ASESORA[0] });
      }
    },
    onError: (_e, { mensaje }) => {
      setLocales((l) => l.slice(0, -1));
      setTexto(mensaje);
    },
  });
  const mensajes = [...(hist.data?.historial ?? []), ...locales];
  const enviar = (m: string) => {
    const t = m.trim();
    if ((!t && !adj.hay) || chat.isPending) return;
    setTexto("");
    chat.mutate({ mensaje: t, archivos: adj.archivos });
    adj.limpiar();
  };
  const fallo = (chat.data && !chat.data.ok) || chat.isError;

  return (
    <div className="mt-3 w-full space-y-3 rounded-2xl border border-app-border bg-app-surface-2/60 p-3">
      <ElegirIA actividad="asesora" />
      {mensajes.length === 0 && !chat.isPending && (
        <p className="text-sm text-app-muted">
          Preguntale lo que necesites sobre esto. Te explica paso a paso, lo hace ella si puede, o lo corrige si está mal.
        </p>
      )}
      {mensajes.map((m, i) => (
        <div key={i} className={m.rol === "user" ? "flex justify-end" : "flex justify-start"}>
          <div
            className={`max-w-[95%] rounded-2xl px-3 py-2 text-base leading-relaxed ${
              m.rol === "user" ? "bg-app-accent-blue text-white" : "bg-app-surface text-app-text shadow-sm"
            }`}
          >
            <AdjuntosMensaje adjuntos={m.adjuntos} />
            {m.rol === "user" ? <p className="whitespace-pre-wrap">{m.texto}</p> : <TextoAsesora texto={m.texto} />}
            <FuentesAsesora fuentes={m.fuentes} />
            {m.whatsapp && (
              <div className="mt-2 rounded-xl border border-app-border bg-app-surface-2 p-3">
                <pre className="whitespace-pre-wrap font-sans text-base">{m.whatsapp.texto}</pre>
                <BotonesWhatsApp
                  texto={m.whatsapp.texto}
                  telefono={m.whatsapp.telefono}
                  reservaId={m.whatsapp.reserva_id}
                  bookingId={m.whatsapp.booking_reservation_id}
                />
              </div>
            )}
            {m.rol === "assistant" && <QuienRespondio proveedor={m.proveedor} ia={m.ia} />}
          </div>
        </div>
      ))}
      {chat.isPending && (
        <p className="flex items-center gap-2 text-sm text-app-muted">
          <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden /> Pensando… (puede tardar hasta un minuto)
        </p>
      )}
      {fallo && (
        <p className="rounded-xl bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
          La IA no respondió esta vez. Tocá enviar de nuevo en unos segundos.
        </p>
      )}
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {ATAJOS_PENDIENTE.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => enviar(a)}
            disabled={chat.isPending}
            className="min-h-[40px] shrink-0 rounded-full border border-app-border bg-app-surface px-3 text-sm font-semibold text-app-text hover:border-app-accent-blue/40 disabled:opacity-50"
          >
            {a}
          </button>
        ))}
      </div>
      <AdjuntosElegidos adj={adj} />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          enviar(texto);
        }}
      >
        <div className="flex flex-col gap-2">
          <BotonAdjuntar adj={adj} disabled={chat.isPending} />
          <BotonMicrofono disabled={chat.isPending} onTexto={(t) => setTexto((p) => sumarDictado(p, t))} />
        </div>
        <textarea
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onPaste={adj.onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              enviar(texto);
            }
          }}
          rows={3}
          placeholder="Contale qué necesitás, dictale o mandale una captura…"
          className="min-h-[48px] flex-1 resize-none rounded-xl border border-app-border bg-app-surface px-3 py-2 text-base text-app-text outline-none focus:ring-2 focus:ring-app-accent-blue/30"
        />
        <Button type="submit" className="h-auto px-4" disabled={chat.isPending || (!texto.trim() && !adj.hay)} aria-label="Enviar">
          <Send className="h-5 w-5" aria-hidden />
        </Button>
      </form>
    </div>
  );
}

export function TarjetaPendiente({ p, onResolver }: { p: Pendiente; onResolver: (estado: string) => void }) {
  const urgente = p.prioridad <= 0;
  const [charla, setCharla] = useState(false);
  return (
    <li
      className={`rounded-2xl border p-4 ${
        urgente ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30" : "border-app-border bg-app-surface"
      }`}
    >
      <p className="text-base font-bold text-app-text">{p.titulo}</p>
      {p.detalle && <p className="mt-1 text-sm leading-relaxed text-app-muted">{p.detalle}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {p.accion === "mensaje_sena" && p.reserva_id && <MensajeSenaInline reservaId={p.reserva_id} />}
        {p.accion === "mensaje_huesped" && p.reserva_id && p.tipo_mensaje && (
          <MensajeHuespedInline tipo={p.tipo_mensaje} reservaId={p.reserva_id} onEnviado={() => onResolver("hecho")} />
        )}
        {p.accion === "ir_reservas" && (
          <Link
            to="/operacion"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-app-accent-blue px-4 font-semibold text-white"
          >
            Ver los links
          </Link>
        )}
        <Button type="button" variant="secondary" onClick={() => onResolver("hecho")}>
          <Check className="h-5 w-5" aria-hidden />
          Hecho
        </Button>
        <Button type="button" variant="ghost" onClick={() => onResolver("posponer")}>
          <Clock className="h-5 w-5" aria-hidden />
          Mañana
        </Button>
        <Button type="button" variant={charla ? "secondary" : "ghost"} onClick={() => setCharla((c) => !c)}>
          <MessageCircle className="h-5 w-5" aria-hidden />
          {charla ? "Cerrar charla" : "Hablar de esto"}
        </Button>
      </div>
      {charla && <CharlaPendiente p={p} />}
    </li>
  );
}
