import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Clock3, ExternalLink, FileUp, LoaderCircle, MessageCircle, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiClientes } from "@/api/client";
import { BotonesWhatsApp } from "@/features/asesora/comun";
import type { PmsReservaRow } from "@/modules/pms-admin/api/pms-client";
import { pmsApi } from "@/modules/pms-admin/api/pms-client";

type BookingAviso = {
  id: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  reserva_id?: string | null;
  unidad_id?: string | null;
  creado_en?: string;
};
type AlertasResponse = { alertas?: BookingAviso[] };
type Fx = { ok: boolean; valor?: number; fuente?: string; fecha?: string; error?: string };
type MensajeBooking = { mensaje?: { texto?: string | null; error?: string | null }; resumen?: string };
type BookingPdfDatos = { nombre?: string; telefono?: string; total_usd?: number | null; comision_usd?: number | null; adultos?: number | null; menores?: number | null };
const BOOKING_HOTEL_ID = "1938180";

const pesos = (n: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n);
const fecha = (raw?: string | null) => raw ? new Date(`${raw.slice(0, 10)}T12:00:00`).toLocaleDateString("es-AR") : "—";
const nochesDe = (reserva: PmsReservaRow) => Math.max(0, Math.round((Date.parse(`${reserva.check_out.slice(0, 10)}T12:00:00Z`) - Date.parse(`${reserva.check_in.slice(0, 10)}T12:00:00Z`)) / 86_400_000));

/** Aviso global de una reserva nueva de Booking; no confirma pagos ni manda mensajes solo. */
export function BookingReservaAlertaModal() {
  const qc = useQueryClient();
  const [oculta, setOculta] = useState(false);
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [usd, setUsd] = useState("");
  const [texto, setTexto] = useState("");
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfEstado, setPdfEstado] = useState("");
  const pdfRef = useRef<HTMLInputElement>(null);
  const alertas = useQuery({
    queryKey: ["booking-alertas-globales"],
    queryFn: () => api.get<AlertasResponse>("/api/canales/alertas?solo_no_leidas=true&limite=80"),
    refetchInterval: 30_000,
  });
  const avisos = useMemo(() => (alertas.data?.alertas ?? []).filter((a) =>
    (a.tipo === "reserva_booking" || a.tipo === "booking_cobro") && Boolean(a.reserva_id)
  ), [alertas.data]);
  const aviso = oculta ? undefined : avisos[0];
  const detalle = useQuery({
    queryKey: ["booking-alerta-reserva", aviso?.reserva_id],
    queryFn: () => pmsApi.reserva(aviso!.reserva_id!),
    enabled: Boolean(aviso?.reserva_id),
    staleTime: 30_000,
  });
  const reserva = detalle.data?.reserva;
  const fx = useQuery({
    queryKey: ["booking-alerta-bloomberg"],
    queryFn: () => api.get<Fx>("/api/cotizacion/usd-ars"),
    enabled: Boolean(reserva),
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (!reserva) return;
    setNombre(reserva.huesped_nombre && !/^reserva booking$/i.test(reserva.huesped_nombre) ? reserva.huesped_nombre : "");
    setTelefono(reserva.huesped_telefono || "");
    setUsd(reserva.precio_usd ? String(reserva.precio_usd) : "");
    setTexto("");
    setError("");
    setPdf(null);
    setPdfEstado("");
  }, [reserva?.id]);

  const cargarPdf = useMutation({
    mutationFn: async () => {
      if (!reserva || !pdf) throw new Error("Adjuntá primero el PDF guardado desde Imprimir reserva en Booking.");
      return await apiClientes.upload(
        `/api/reservas/${encodeURIComponent(reserva.id)}/leer-booking-pdf`,
        [pdf],
      ) as { datos: BookingPdfDatos };
    },
    onSuccess: async ({ datos }) => {
      const leidos: string[] = [];
      if (datos.nombre) { setNombre(datos.nombre); leidos.push("nombre"); }
      if (datos.telefono) { setTelefono(datos.telefono); leidos.push("teléfono"); }
      if (datos.total_usd) { setUsd(String(datos.total_usd)); leidos.push("total USD"); }
      if (leidos.length) {
        await api.post(`/api/reservas/${encodeURIComponent(reserva!.id)}/enriquecer-booking`, {
          huesped_nombre: datos.nombre || undefined,
          huesped_telefono: datos.telefono || undefined,
          precio_usd: datos.total_usd || undefined,
          comision_usd: datos.comision_usd || undefined,
          cotizacion_usd_ars: fx.data?.ok ? fx.data.valor : undefined,
          cotizacion_fuente: fx.data?.fuente,
          cotizacion_fecha: fx.data?.fecha,
          adultos: datos.adultos ?? undefined,
          menores: datos.menores ?? undefined,
          personas: datos.adultos != null || datos.menores != null ? (datos.adultos || 0) + (datos.menores || 0) : undefined,
        });
        await qc.invalidateQueries({ queryKey: ["booking-alerta-reserva", reserva!.id] });
      }
      if (!leidos.length) {
        setPdfEstado("No encontré datos reconocibles. Confirmá que sea el PDF de «Datos de la reserva» de Booking.");
      } else {
        setPdfEstado(`Listo: datos cargados (${leidos.join(", ")}). Revisalos y prepará el mensaje de seña.`);
      }
      setPdf(null);
    },
    onError: (e) => setPdfEstado(e instanceof Error ? e.message : "No pude leer el PDF."),
  });

  const montoUsd = Number(usd.replace(",", ".")) || 0;
  const cambio = Number(fx.data?.valor) || 0;
  const total = montoUsd * cambio;
  const sena = Math.round(total / 2);
  const saldo = Math.round(total - sena);
  const noches = reserva ? nochesDe(reserva) : 0;

  const guardarYPreparar = useMutation({
    mutationFn: async () => {
      if (!reserva) throw new Error("No encontré la reserva en el servidor.");
      if (montoUsd <= 0) throw new Error("Ingresá el total en USD que figura en Booking.");
      if (!cambio || !fx.data?.ok || !/bloomberg/i.test(fx.data.fuente || "")) throw new Error("No pude obtener el tipo de cambio actual de Bloomberg; no voy a inventar el total en pesos.");
      await api.post(`/api/reservas/${encodeURIComponent(reserva.id)}/enriquecer-booking`, {
        huesped_nombre: nombre.trim() || undefined,
        huesped_telefono: telefono.trim() || undefined,
        precio_usd: montoUsd,
        comision_usd: reserva.comision_usd ?? undefined,
        personas: reserva.personas || undefined,
        adultos: reserva.adultos ?? undefined,
        menores: reserva.menores ?? undefined,
        cotizacion_usd_ars: cambio,
        cotizacion_fuente: fx.data.fuente,
        cotizacion_fecha: fx.data.fecha,
      });
      const salida = await api.get<MensajeBooking>(`/api/reservas/${encodeURIComponent(reserva.id)}/mensaje-booking?ia=true`);
      if (!salida.mensaje?.texto) throw new Error(salida.mensaje?.error || "No pude preparar el mensaje.");
      return salida.mensaje.texto;
    },
    onSuccess: async (mensaje) => {
      setTexto(mensaje);
      setError("");
      await qc.invalidateQueries({ queryKey: ["operaciones"] });
      await qc.invalidateQueries({ queryKey: ["booking-alerta-reserva", aviso?.reserva_id] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No pude preparar el mensaje."),
  });

  const marcarAtendida = useMutation({
    mutationFn: async () => {
      const ids = avisos.filter((a) => a.reserva_id === aviso?.reserva_id).map((a) => a.id);
      await api.post("/api/canales/alertas/leer", ids);
    },
    onSuccess: async () => {
      setOculta(true);
      await qc.invalidateQueries({ queryKey: ["booking-alertas-globales"] });
      await qc.invalidateQueries({ queryKey: ["pms", "alertas"] });
    },
  });

  if (!aviso) return null;
  return (
    <div className="fixed inset-0 z-[120] grid place-items-center bg-slate-950/55 p-2 sm:p-5" role="dialog" aria-modal="true" aria-labelledby="booking-new-title">
      <section className="flex max-h-[96dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-2xl">
        <header className="flex shrink-0 items-start justify-between border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="booking-new-title" className="text-base font-bold text-slate-900">Nueva reserva de Booking</h2>
            <p className="mt-0.5 text-xs text-slate-600">Revisá los datos y prepará el mensaje de seña. No se envía ni se registra ningún pago automáticamente.</p>
          </div>
          <button type="button" onClick={() => setOculta(true)} className="ml-3 rounded-md p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Recordar más tarde"><X size={18} /></button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
          {detalle.isLoading ? <p className="flex items-center gap-2 text-sm text-slate-500"><LoaderCircle className="size-4 animate-spin" />Cargando la reserva…</p> : null}
          {detalle.isError ? <p role="alert" className="text-sm text-rose-700">No pude abrir la reserva; el aviso queda pendiente para volver a intentarlo.</p> : null}
          {reserva ? <>
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-950 sm:grid-cols-4">
              <p><b>Unidad</b><br />{reserva.unidad_nombre || reserva.unidad_id}</p>
              <p><b>Ingreso</b><br /><CalendarDays className="mr-1 inline size-3" />{fecha(reserva.check_in)} · 12 hs</p>
              <p><b>Egreso</b><br /><Clock3 className="mr-1 inline size-3" />{fecha(reserva.check_out)} · 10 hs</p>
              <p><b>Estadía</b><br />{noches} {noches === 1 ? "noche" : "noches"}</p>
            </div>

            {!texto ? <>
              {reserva.booking_reservation_id ? <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-bold">{reserva.precio_usd && !/^reserva booking$/i.test(reserva.huesped_nombre || "") ? "Datos cargados · falta confirmar la seña" : "Faltan los datos de la reserva Booking"}</p>
                <p className="mt-1">{reserva.precio_usd && !/^reserva booking$/i.test(reserva.huesped_nombre || "") ? "¿Ya depositó? Abrí la reserva para revisar el pago y registrarlo. El calendario pasa a verde cuando confirmás el depósito." : "Abrí la administración, imprimí la reserva y guardala como PDF. Después adjuntá el archivo y cargá los datos acá."}</p>
                <input ref={pdfRef} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => { const f=e.target.files?.[0]; if(f) { setPdf(f); setPdfEstado(""); } e.currentTarget.value=""; }} />
                <div className="mt-2 flex flex-wrap gap-2">
                  {reserva.precio_usd && !/^reserva booking$/i.test(reserva.huesped_nombre || "") ? <a href={`/app/admin/pms/reservas/${encodeURIComponent(reserva.id)}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-700 px-3 font-semibold text-white">{"¿Depositó? Revisar seña"}</a> : <>
                    <a className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 font-semibold" href={`https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=${encodeURIComponent(reserva.booking_reservation_id)}&hotel_id=${BOOKING_HOTEL_ID}&lang=es`} target="_blank" rel="noopener"><ExternalLink className="size-4" />Abrir e imprimir reserva</a>
                    <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 font-semibold" onClick={() => pdfRef.current?.click()}><FileUp className="size-4" />{pdf ? "Cambiar PDF" : "Adjuntar PDF"}</button>
                    <button type="button" disabled={!pdf || cargarPdf.isPending} onClick={() => cargarPdf.mutate()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-700 px-3 font-semibold text-white disabled:opacity-50">{cargarPdf.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <FileUp className="size-4" />}{cargarPdf.isPending ? "Procesando…" : "Cargar datos de reserva"}</button>
                  </>}
                </div>
                {pdf && <p className="mt-1">PDF adjunto: {pdf.name}</p>}
                {pdfEstado && <p role="status" className="mt-2 font-semibold">{pdfEstado}</p>}
              </div> : null}
              <div className="grid gap-2 sm:grid-cols-3">
                <label className="text-xs font-semibold text-slate-700">Nombre del huésped
                  <input value={nombre} onChange={(e) => setNombre(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" placeholder="Lo completa Gmail o Booking" />
                </label>
                <label className="text-xs font-semibold text-slate-700">Total de la estadía en USD
                  <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" placeholder="Copialo de Booking" />
                </label>
                <label className="text-xs font-semibold text-slate-700">Teléfono (si lo tenés)
                  <input inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900" placeholder="Opcional para abrir WhatsApp" />
                </label>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold">Cambio del día · Bloomberg</p>
                {fx.isLoading ? <p className="mt-1">Consultando…</p> : fx.data?.ok && cambio ? <p className="mt-1">USD 1 = {pesos(cambio)} · {fx.data.fecha}</p> : <p role="alert" className="mt-1 text-rose-700">No pude validar Bloomberg de hoy. No calculo un importe aproximado.</p>}
                {montoUsd > 0 && cambio ? <p className="mt-2 text-sm font-bold">Total {pesos(total)} · Seña 50 % {pesos(sena)} · Saldo {pesos(saldo)}</p> : null}
              </div>
              <button type="button" disabled={guardarYPreparar.isPending || !reserva.precio_usd && !usd.trim()} onClick={() => guardarYPreparar.mutate()} className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white disabled:opacity-50">
                {guardarYPreparar.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <MessageCircle className="size-4" />}
                {guardarYPreparar.isPending ? "Calculando y preparando…" : "Preparar mensaje para WhatsApp"}
              </button>
            </> : <>
              <label className="block text-xs font-semibold text-slate-700">Mensaje editable
                <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={11} className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900" />
              </label>
              <BotonesWhatsApp texto={texto} telefono={telefono} reservaId={reserva.id} bookingId={reserva.booking_reservation_id} nombre={nombre} onTelefonoGuardado={setTelefono} />
              <a href={`/app/admin/pms/reservas/${encodeURIComponent(reserva.id)}`} className="inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-950">¿Ya depositó? Revisar y registrar la seña</a>
              <button type="button" onClick={() => marcarAtendida.mutate()} disabled={marcarAtendida.isPending} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Ya confirmé el depósito · cerrar aviso</button>
            </>}
            {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-800">{error}</p> : null}
          </> : null}
        </div>
        <footer className="shrink-0 border-t border-slate-200 px-4 py-2 text-[10px] text-slate-500">Cerrar lo deja pendiente; no borra ni cambia la reserva.</footer>
      </section>
    </div>
  );
}
