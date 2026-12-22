import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/api/client";
import { BotonesWhatsApp } from "@/features/asesora/comun";
import type { Reserva } from "@/features/operaciones/types";

type EstadoFlujo = {
  solicitud_sena_enviada_en?: string | null;
  guia_enviada_en?: string | null;
  sena_pagada: number;
  sena_objetivo: number;
  sena_registrada: boolean;
  guia_abierta: boolean;
  guia_abierta_en?: string | null;
  datos_cliente_cargados: boolean;
  dni?: string | null;
};

const ars = (n: number) => new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(n || 0);

export function ReservaFlujoPanel({ reserva, onAbrirBooking, onCobrar }: { reserva: Reserva; onAbrirBooking: () => void; onCobrar?: (tipo?: string) => void }) {
  const qc = useQueryClient();
  const booking = Boolean(reserva.booking_reservation_id || reserva.origen?.toLowerCase().includes("booking"));
  const [mensaje, setMensaje] = useState("");
  const [etapaMensaje, setEtapaMensaje] = useState<"solicitud_sena" | "guia">("guia");
  const [telefono, setTelefono] = useState(reserva.huesped_telefono || "");
  const [esperandoConfirmacion, setEsperandoConfirmacion] = useState(false);
  const flujo = useQuery({
    queryKey: ["flujo-reserva", reserva.id],
    queryFn: () => api.get<EstadoFlujo>(`/api/reservas/${encodeURIComponent(reserva.id)}/flujo-reserva`),
    enabled: Boolean(reserva.id),
    staleTime: 0,
  });
  const prepararGuia = useMutation({
    mutationFn: async () => {
      const data = await api.get<{ url: string; unidad_nombre: string }>(`/api/reservas/${encodeURIComponent(reserva.id)}/guia-link`);
      const first = (reserva.huesped_nombre || "").trim().split(/\s+/)[0];
      setMensaje(`Hola${first ? ` ${first}` : ""}, te comparto la guía del huésped de tu estadía en ${data.unidad_nombre}. Allí vas a encontrar la información de la cabaña, recomendaciones y lugares para organizar tu viaje.\n\n${data.url}`);
      setTelefono(reserva.huesped_telefono || "");
    },
  });
  const marcar = useMutation({
    mutationFn: (etapa: "solicitud_sena" | "guia") => api.post(`/api/reservas/${encodeURIComponent(reserva.id)}/flujo-reserva/marcar`, { etapa }),
    onSuccess: async () => {
      setEsperandoConfirmacion(false);
      await qc.invalidateQueries({ queryKey: ["flujo-reserva", reserva.id] });
      await qc.invalidateQueries({ queryKey: ["operaciones"] });
      await qc.invalidateQueries({ queryKey: ["pms"] });
    },
  });
  const prepararSolicitudComun = () => {
    const total = Number(reserva.precio_total || 0);
    const sena = Math.round(total / 2);
    const first = (reserva.huesped_nombre || "").trim().split(/\s+/)[0];
    setMensaje(`Hola${first ? ` ${first}` : ""}, soy Javier de Cabañas Alpinas Terra Natura.\n\nPara dejar firme la reserva tomamos el 50% del total de la estadía como seña por transferencia.\n\nTotal estadía: ${ars(total)}\nSeña 50%: ${ars(sena)}\nSaldo 50%: ${ars(total - sena)} (se abona al ingresar).\n\nAlias: terra.natura\nTitular: CERATO C. Javier (Mercado Pago)\n\nPor favor, una vez realizada la seña, enviame el comprobante por este chat, así dejamos efectiva la reserva.\n\nCualquier inquietud, estoy a tus órdenes.\nSaludos, Javier`);
    setTelefono(reserva.huesped_telefono || "");
    setEtapaMensaje("solicitud_sena");
  };
  const marca = (texto: string, ok: boolean) => <p className={`text-xs font-semibold ${ok ? "text-emerald-800" : "text-slate-600"}`}>{ok ? "✓" : "○"} {texto}</p>;

  return <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-900">
    <h3 className="font-bold">Seguimiento de la reserva</h3>
    <p className="mt-1 text-xs text-slate-600">Confirmá «Ya lo envié» después de mandar el mensaje desde WhatsApp.</p>
    <div className="mt-3 space-y-2">
      {marca("Solicitud de seña enviada", Boolean(flujo.data?.solicitud_sena_enviada_en))}
      {booking && !flujo.data?.solicitud_sena_enviada_en ? <button type="button" disabled={marcar.isPending} onClick={() => marcar.mutate("solicitud_sena")} className="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-left text-xs font-bold text-amber-950 disabled:opacity-60">{marcar.isPending ? "Actualizando calendario…" : "Ya lo envié por WhatsApp · pasar a naranja"}<span className="mt-0.5 block font-normal text-amber-900">Solo registra el envío; no vuelve a mandar el mensaje.</span></button> : null}
      {booking ? <button type="button" onClick={onAbrirBooking} className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-blue-900">Preparar mensaje de seña de Booking</button> : <button type="button" onClick={prepararSolicitudComun} disabled={Number(reserva.precio_total || 0) <= 0} className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-blue-900 disabled:opacity-50">{Number(reserva.precio_total || 0) > 0 ? "Preparar solicitud de seña" : "Cargá el precio para preparar la seña"}</button>}
      {marca(flujo.data?.sena_registrada ? `Seña registrada: ${ars(flujo.data.sena_pagada)} de ${ars(flujo.data.sena_objetivo)}` : `Pago de seña: ${ars(flujo.data?.sena_pagada || 0)} de ${ars(flujo.data?.sena_objetivo || Math.round(Number(reserva.precio_total || 0) / 2))}`, Boolean(flujo.data?.sena_registrada))}
      {!flujo.data?.sena_registrada && onCobrar ? <button type="button" onClick={() => onCobrar("seña")} className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900">Registrar seña recibida</button> : null}
      {marca("Guía enviada por WhatsApp", Boolean(flujo.data?.guia_enviada_en))}
      {marca(flujo.data?.guia_abierta ? `Guía abierta${flujo.data.guia_abierta_en ? ` · ${new Date(flujo.data.guia_abierta_en).toLocaleString("es-AR")}` : ""}` : "La guía todavía no registra apertura", Boolean(flujo.data?.guia_abierta))}
      {marca(flujo.data?.datos_cliente_cargados ? `Datos cargados en la guía${flujo.data.dni ? ` · DNI ${flujo.data.dni}` : ""}` : "Datos del cliente pendientes en la guía", Boolean(flujo.data?.datos_cliente_cargados))}
    </div>
    {flujo.isError ? <p role="alert" className="mt-2 text-xs text-rose-700">No pude cargar el seguimiento de esta reserva.</p> : null}
    {!mensaje ? <button type="button" onClick={() => { setEtapaMensaje("guia"); prepararGuia.mutate(); }} disabled={prepararGuia.isPending} className="mt-3 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-emerald-900">{prepararGuia.isPending ? "Preparando…" : "Preparar WhatsApp con la guía"}</button> : null}
    {prepararGuia.isError ? <p role="alert" className="mt-2 text-xs text-rose-700">No pude crear el enlace de la guía.</p> : null}
    {mensaje ? <div className="mt-3 space-y-2">
      <textarea value={mensaje} onChange={(e) => setMensaje(e.target.value)} rows={5} className="w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" aria-label="Mensaje editable para WhatsApp" />
      <BotonesWhatsApp texto={mensaje} telefono={telefono} reservaId={reserva.id} bookingId={reserva.booking_reservation_id} nombre={reserva.huesped_nombre} onTelefonoGuardado={setTelefono} onEnviado={() => setEsperandoConfirmacion(true)} />
      {esperandoConfirmacion ? <button type="button" disabled={marcar.isPending} onClick={() => marcar.mutate(etapaMensaje)} className="w-full rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white">{marcar.isPending ? "Guardando…" : etapaMensaje === "guia" ? "Ya envié la guía" : "Ya envié la solicitud de seña"}</button> : null}
      <button type="button" onClick={() => { setMensaje(""); setEsperandoConfirmacion(false); }} className="text-xs font-semibold text-slate-600 underline">Cerrar mensaje</button>
    </div> : null}
  </section>;
}
