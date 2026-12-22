import type { RackReserva } from "@/modules/pms-admin/components/pms-month-rack";

export type V0EstadoFiltro = "Todas" | "pending" | "deposit" | "paid" | "staying" | "blocked";

export function clasificarReservaV0(r: RackReserva): Exclude<V0EstadoFiltro, "Todas"> {
  if (r.estado === "cancelada" || r.estado === "reprogramar" || r.estado === "no_show") return "blocked";
  const total = Number(r.folio?.total ?? r.precio_total ?? 0);
  const falta = Number(r.folio?.saldo ?? r.saldo_pendiente ?? 0);
  const cobrado = Number(r.folio?.cobrado ?? 0);
  const senaConFecha = (r.folio?.movimientos || []).some((m) => {
    const tipo = (m.tipo || "").toLocaleLowerCase("es-AR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return ["sena", "senia"].includes(tipo) && Number(m.monto || 0) > 0 && Boolean(m.fecha);
  });
  const hoy = new Date().toLocaleDateString("en-CA");
  const hospedado =
    r.check_in.slice(0, 10) <= hoy &&
    hoy < r.check_out.slice(0, 10) &&
    (r.estado === "ocupada" || r.estado === "checkin_hecho" || r.estado === "checkout_pendiente");
  if (hospedado) return "staying";
  if (falta <= 0.01 && total > 0) return "paid";
  // Un cobro de seña registrado con fecha prevalece sobre el estado pendiente
  // que pudiera conservar la reserva mientras el huésped completa su formulario.
  if (senaConFecha) return "deposit";
  if (r.estado === "pre_reserva" || r.estado === "pendiente_pago") return "pending";
  if (cobrado > 0) return "deposit";
  return "pending";
}

export function pasaFiltroEstadoV0(r: RackReserva, filtro: V0EstadoFiltro): boolean {
  if (filtro === "Todas") return true;
  return clasificarReservaV0(r) === filtro;
}

export const V0_FILTROS_ESTADO: Array<{ id: V0EstadoFiltro; label: string; dot: string }> = [
  { id: "Todas", label: "Todas", dot: "bg-slate-300" },
  { id: "pending", label: "Esperando seña", dot: "bg-amber-400" },
  { id: "deposit", label: "Seña OK", dot: "bg-emerald-300" },
  { id: "paid", label: "Pagada 100%", dot: "bg-emerald-800" },
  { id: "staying", label: "Hospedado", dot: "bg-blue-400" },
  { id: "blocked", label: "Bloqueo / baja", dot: "bg-slate-400" },
];

export function estilosBarraV0(r: RackReserva, falta: number): string {
  const est = clasificarReservaV0(r);
  if (est === "pending") {
    const solicitudEnviada = Boolean(
      r.booking_reservation_id && r.datos_extra?.flujo_reserva?.solicitud_sena_enviada_en,
    );
    return solicitudEnviada
      ? "border-orange-400 bg-orange-200 text-orange-950"
      : "border-amber-200 bg-amber-100 text-amber-900";
  }
  if (est === "deposit") return "border-emerald-200 bg-emerald-100 text-emerald-900";
  if (est === "paid") return "border-emerald-800 bg-emerald-800 text-white";
  if (est === "staying") return "border-blue-200 bg-blue-100 text-blue-900";
  if (est === "blocked") return "border-slate-300 bg-slate-200 text-slate-600";
  if (falta <= 0.01) return "border-emerald-800 bg-emerald-800 text-white";
  return "border-amber-200 bg-amber-100 text-amber-900";
}
