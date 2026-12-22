import { Clock3, Lock, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import { fechaCorta } from "@/features/operaciones/api";
import { NewReservationDialog } from "@/features/operaciones/new-reservation-dialog";
import type { Reserva } from "@/features/operaciones/types";
import { BookingDatosForm } from "@/features/operaciones/booking-datos-form";
import { useLista } from "@/lib/listas-opciones";
import { cn } from "@/lib/utils";
import { etiquetaTarifaCelda, useMinNochesPorDia, useTarifasGrilla } from "./calendario-tarifas-dia";
import type { TarifaCeldaContext } from "./tarifa-celda-modal";
import { EditarBloqueo, SeleccionBloqueo, type BloqueoRack } from "./bloqueo-panel";
import { useMediaQuery } from "@/lib/use-media-query";
import { CobroRapidoModal, type CobroTarget } from "./cobro-rapido-modal";
import { ReservaAccionesSheet } from "./reserva-acciones-sheet";
import { estilosBarraV0 } from "@/v0/calendar/v0-reserva-estado";
import { ReservaOrigenIcon, reservaEsBooking } from "./reserva-origen";

/** Celdas marcadas con el mouse (arrastrando) o con el dedo (tocando una y después otra). */
type Marca = { ua: number; ub: number; da: number; db: number; todasLasCabanas: boolean };

const RAYADO =
  "repeating-linear-gradient(135deg, rgba(148,163,184,0.20) 0 6px, rgba(148,163,184,0.06) 6px 12px)";

export type RackReserva = Reserva & {
  pax_label?: string;
  saldo_pendiente?: number | null;
  conversacion_id?: string | null;
  huesped_provincia?: string | null;
  huesped_ciudad?: string | null;
  referencia_personal?: string | null;
  folio?: {
    total: number;
    cobrado: number;
    saldo: number;
    moneda: string;
    movimientos: Array<{ orden: number; tipo: string; monto: number; fecha?: string | null; metodo?: string | null }>;
  };
  fecha_reserva_canal?: {
    check_in: string;
    origen: string;
    creado_en?: string | null;
    booking_id?: string | null;
  };
  reserva_grupo?: Array<{
    orden: number;
    reserva_id: string;
    codigo: string;
    fecha_reserva?: string | null;
    canal: string;
    unidad_id: string;
    unidad_nombre?: string;
    booking_id?: string | null;
  }>;
};

type HoldSena = BloqueoRack & {
  consulta_id?: string | null; conversacion_id?: string | null; huesped_nombre?: string | null;
  telefono?: string | null; fecha_desde?: string | null; fecha_hasta?: string | null;
  huesped_id?: string | null; huesped_documento?: string | null; huesped_domicilio?: string | null;
  personas?: number | null; precio_noche?: number | null; total_estimado?: number | null;
};

type Unidad = { id: string; nombre: string };

export type DiaMarcador = {
  fecha: string;
  titulo: string;
  tipo: "feriado" | "finde_largo" | "evento" | "otro" | "temporada";
  descripcion?: string;
  fuente?: string;
  eventoId?: string;
  editableManual?: boolean;
  /** Fecha estimada (festival anual que todavía no anunció el día). */
  aConfirmar?: boolean;
};

type TipoDia = "semana" | "finde" | "finde_evento" | "largo";

/** Fondo de cada día: suave, para leer de un vistazo qué días se mueven más. */
const FONDO_DIA: Record<TipoDia, string> = {
  semana: "",
  finde: "bg-slate-700/40",
  finde_evento: "bg-violet-950/50 ring-1 ring-inset ring-violet-500/35",
  largo: "bg-amber-950/45 ring-1 ring-inset ring-amber-500/40",
};

type Props = {
  mes: string;
  unidades: Unidad[];
  reservas: RackReserva[];
  onAbrirReserva: (id: string) => void;
  /** Feriados / findes largos / eventos (opcional). */
  marcadores?: DiaMarcador[];
  mostrarMarcadores?: boolean;
  /** Noches sacadas de la venta (vacaciones, evento, arreglos…). */
  bloqueos?: BloqueoRack[];
  /** Si true, muestra canceladas/reprogramar en la grilla (tachadas). */
  incluirCanceladas?: boolean;
  /** Si true, muestra precio por noche (ARS) en cada celda día × cabaña. */
  mostrarTarifas?: boolean;
  /** Clic en el número de tarifa de una celda. */
  onTarifaClick?: (ctx: TarifaCeldaContext) => void;
  fechasOverride?: string[];
  /** Tema claro v0 (molde diseno-de-bandeja-omnicanal-pms). */
  visualTheme?: "default" | "v0";
};

const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
/** Alto fijo de una barra dentro de su cabaña (px). */
const CARD_H = 68;
const LANE_GAP = 4;
/** Alto de cada fila de feriados/eventos: entra el nombre en hasta 4 renglones dentro de un solo día. */
const ALTO_BANDA = 24;
const ROW_PAD = 4;

function diasDelMes(mes: string): string[] {
  const [y, m] = mes.split("-").map(Number);
  const ultimo = new Date(y, m, 0).getDate();
  const out: string[] = [];
  for (let d = 1; d <= ultimo; d += 1) {
    out.push(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  return out;
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function CalendarioLeyendaCompacta({
  mostrarMarcadores = true,
  mostrarTarifas = false,
  dense = false,
}: {
  mostrarMarcadores?: boolean;
  mostrarTarifas?: boolean;
  dense?: boolean;
}) {
  if (!mostrarMarcadores && !mostrarTarifas) return null;
  const text = dense ? "text-[8px]" : "text-[10px]";
  const chip = dense ? "h-2 w-2.5" : "h-2.5 w-3";
  return (
    <div className={cn("tn-calendar-legend-inline flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-500", text, dense && "gap-x-1 gap-y-0.5")}>
      {mostrarMarcadores ? <>
        <span className="flex items-center gap-1"><span className={cn(chip, "rounded-sm border border-slate-400 bg-slate-300/60")} />Finde</span>
        <span className="flex items-center gap-1"><span className={cn(chip, "rounded-sm border border-violet-500/70 bg-violet-500/70")} />Finde con evento</span>
        <span className="flex items-center gap-1"><span className={cn(chip, "rounded-sm border border-amber-600 bg-amber-500/80")} />Feriado / finde largo</span>
        <span className="flex items-center gap-1"><span className="h-[2px] w-3 rounded-sm bg-teal-500" />Temporada alta</span>
        <span className="flex items-center gap-1"><span className={cn(chip, "rounded-sm border border-dashed border-violet-400")} />Fecha a confirmar</span>
        <span className="flex items-center gap-1"><span className={cn(chip, "rounded-sm border border-slate-500")} style={{ backgroundImage: RAYADO }} />Sin disponibilidad</span>
      </> : null}
      {mostrarTarifas ? <>
        <span className="flex items-center gap-1"><span className="rounded bg-white px-0.5 text-[9px] font-black text-slate-900">120</span>Tarifa/noche</span>
        <span className="flex items-center gap-1"><span className="text-[9px] font-bold text-amber-700">130k</span>Precio especial</span>
        <span className="flex items-center gap-1"><span className="text-[9px] font-bold text-blue-800">mín 3</span>Estadía mínima</span>
      </> : null}
    </div>
  );
}

function prioridadReserva(r: RackReserva): number {
  const est: Record<string, number> = {
    ocupada: 120,
    checkin_hecho: 115,
    confirmada: 100,
    pendiente_pago: 90,
    pre_reserva: 80,
    cerrada: 25,
  };
  const org: Record<string, number> = {
    booking: 40,
    whatsapp: 38,
    web_directa: 35,
    otro: 5,
  };
  let s = est[r.estado] ?? 30;
  s += org[r.origen] ?? 0;
  if (r.booking_reservation_id) s += 20;
  if (r.notas_internas?.toLowerCase().includes("planilla conformes")) s -= 30;
  return s;
}

function unaReservaPorCabaña(lista: RackReserva[]): RackReserva[] {
  const map = new Map<string, RackReserva>();
  for (const r of lista) {
    const key = `${r.unidad_id}|${r.check_in.slice(0, 10)}|${r.check_out.slice(0, 10)}`;
    const prev = map.get(key);
    if (!prev || prioridadReserva(r) > prioridadReserva(prev)) map.set(key, r);
  }
  return [...map.values()];
}

function nombreCompleto(r: RackReserva): string {
  return r.huesped_nombre?.trim() || "Sin nombre";
}

/** Etiqueta visible cuando una estadía ocupa varias cabañas (aunque no estén juntas en la grilla). */
function etiquetaMultiCabanas(r: RackReserva, unidades: Unidad[]): string | null {
  const g = r.reserva_grupo || [];
  if (g.length <= 1) return null;
  const nombres = g.map(
    (x) =>
      x.unidad_nombre ||
      unidades.find((u) => u.id === x.unidad_id)?.nombre ||
      x.unidad_id,
  );
  return `Misma reserva · ${nombres.join(" + ")}`;
}

function resumenPasajeros(r: RackReserva): string {
  const total = Math.max(0, Number(r.personas) || 0);
  if (r.adultos == null && r.menores == null) return `${total} pasajeros`;
  const menores = Math.max(0, Number(r.menores) || 0);
  const adultos = r.adultos == null ? Math.max(0, total - menores) : Math.max(0, Number(r.adultos) || 0);
  const edades = menores > 0 ? (r.edades_menores || "").trim() : "";
  return `${total} pasajeros = ${adultos} may${menores ? ` · ${menores} men${edades ? ` (${edades})` : ""}` : ""}`;
}

function etiquetaPasajeros(r: RackReserva): string {
  if (r.adultos == null && r.menores == null) return `${Math.max(0, Number(r.personas) || 0)} pax`;
  const menores = Math.max(0, Number(r.menores) || 0);
  const adultos = r.adultos == null ? Math.max(0, (Number(r.personas) || 0) - menores) : Math.max(0, Number(r.adultos) || 0);
  const edades = menores > 0 ? (r.edades_menores || "").trim() : "";
  return `${Math.max(0, Number(r.personas) || 0)}=${adultos} may${menores ? ` ${menores} men${edades ? ` (${edades})` : ""}` : ""}`;
}

function montosEstadia(r: RackReserva): { total: number; cobrado: number; falta: number; moneda: string } {
  const moneda = r.folio?.moneda || r.moneda || "ARS";
  const total = Number(r.folio?.total ?? r.precio_total ?? 0);
  const cobrado = Number(r.folio?.cobrado ?? 0);
  const cancelada = r.estado === "cancelada" || r.estado === "reprogramar";
  const falta = cancelada ? 0 : Number(r.folio?.saldo ?? r.saldo_pendiente ?? Math.max(0, total - cobrado));
  return { total, cobrado, falta, moneda };
}

function nochesEstadia(r: RackReserva): number {
  const ci = Date.parse(`${r.check_in.slice(0, 10)}T12:00:00Z`);
  const co = Date.parse(`${r.check_out.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(ci) && Number.isFinite(co) ? Math.max(0, Math.round((co - ci) / 86_400_000)) : 0;
}

function precioNoche(r: RackReserva, total: number): number {
  const noches = nochesEstadia(r);
  return noches ? total / noches : 0;
}

/** Abrevia importes solo en las etiquetas estrechas del calendario mensual; el detalle conserva el valor exacto. */
function dineroEtiqueta(monto: number, moneda: string): string {
  const n = Math.max(0, Number(monto) || 0);
  const prefijo = moneda === "ARS" ? "$" : `${moneda} `;
  if (n >= 1_000_000) return `${prefijo}${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(".", ",")}M`;
  if (n >= 10_000) return `${prefijo}${Math.round(n / 1_000)}k`;
  return `${prefijo}${Math.round(n).toLocaleString("es-AR")}`;
}

function formatoDinero(valor: number, moneda: string): string {
  const simbolo = moneda.toUpperCase() === "USD" ? "US$" : "$";
  return `${simbolo}${Math.round(valor).toLocaleString("es-AR")}`;
}

function asignarCarriles(
  stays: Array<{ r: RackReserva; start: number; end: number }>
): Array<{ r: RackReserva; start: number; end: number; lane: number }> {
  const sorted = [...stays].sort((a, b) => a.start - b.start || a.end - b.end);
  const laneEnds: number[] = [];
  return sorted.map((s) => {
    let lane = laneEnds.findIndex((end) => end <= s.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(s.end);
    } else {
      laneEnds[lane] = s.end;
    }
    return { ...s, lane };
  });
}

/** Una celda de grilla = una noche; el nombre siempre visible (más chico si hay muchas columnas). */
function tamNombreCalendario(nDias: number, esVistaDia: boolean, esVistaSemana: boolean): string {
  if (esVistaDia) return "text-[11px] leading-tight";
  if (esVistaSemana) return "text-[9px] leading-[10px]";
  if (nDias <= 14) return "text-[10px] leading-[11px]";
  return "text-[9px] leading-[10px]";
}

function movimientosTipo(r: RackReserva, tipo: "seña" | "saldo"): Array<{ monto: number; fecha?: string | null }> {
  const movs = (r.folio?.movimientos || []).filter((m) => {
    const t = (m.tipo || "").toLocaleLowerCase("es-AR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return tipo === "seña" ? ["sena", "senia"].includes(t) : t === "saldo";
  });
  if (movs.length) return movs;
  return [];
}

function colorPago(r: RackReserva, falta: number, visualTheme: "default" | "v0" = "default"): string {
  if (visualTheme === "v0") return estilosBarraV0(r, falta);
  if (r.estado === "cancelada" || r.estado === "reprogramar" || r.estado === "no_show") return "border-slate-400 bg-slate-500 text-white";
  const tieneSenaConFecha = movimientosTipo(r, "seña").some((p) => Number(p.monto || 0) > 0 && Boolean(p.fecha));
  if (tieneSenaConFecha && falta > 0.01) return "border-emerald-200 bg-emerald-700 text-white";
  const solicitudBookingEnviada = Boolean(
    r.booking_reservation_id && r.datos_extra?.flujo_reserva?.solicitud_sena_enviada_en,
  );
  const cobradoBooking = Number(r.folio?.cobrado ?? 0);
  if (solicitudBookingEnviada && falta > 0.01 && cobradoBooking <= 0.01) {
    return "border-orange-400 bg-orange-200 text-orange-950";
  }
  if (r.estado === "pre_reserva" || r.estado === "pendiente_pago") return "border-rose-300 bg-rose-700 text-white";
  if (falta <= 0.01 && Number(r.precio_total || 0) > 0) return "border-blue-200 bg-blue-700 text-white";
  const cobrado = Number(r.folio?.cobrado ?? 0);
  const hoy = new Date().toLocaleDateString("en-CA");
  const estaAlojado = r.check_in.slice(0, 10) <= hoy && hoy < r.check_out.slice(0, 10);
  if (estaAlojado && cobrado > 0) return "border-cyan-200 bg-cyan-600 text-white";
  if (cobrado > 0 || r.estado === "confirmada") return "border-emerald-200 bg-emerald-700 text-white";
  return "border-rose-300 bg-rose-700 text-white";
}

export function PmsMonthRack({
  mes,
  unidades,
  reservas,
  onAbrirReserva,
  marcadores = [],
  mostrarMarcadores = true,
  bloqueos = [],
  incluirCanceladas = false,
  mostrarTarifas = false,
  onTarifaClick,
  fechasOverride,
  visualTheme = "default",
}: Props) {
  const dias = useMemo(
    () => (fechasOverride?.length ? fechasOverride : diasDelMes(mes)),
    [mes, fechasOverride]
  );
  const tarifasQ = useTarifasGrilla(
    dias[0] ?? "",
    dias[dias.length - 1] ?? "",
    mostrarTarifas && dias.length > 0
  );
  const tarifasPorUnidadDia = tarifasQ.data?.porUnidadDia ?? new Map();
  const minNochesQ = useMinNochesPorDia(
    dias[0] ?? "",
    dias[dias.length - 1] ?? "",
    dias.length > 0
  );
  const minNochesPorDia = minNochesQ.data?.dias ?? {};
  const minNochesActivas = minNochesQ.data?.activo !== false;
  const [cobroTargets, setCobroTargets] = useState<CobroTarget[] | null>(null);
  const [accionesReserva, setAccionesReserva] = useState<RackReserva | null>(null);
  const [bookingReserva, setBookingReserva] = useState<RackReserva | null>(null);
  const [eventoActivo, setEventoActivo] = useState<{ titulo: string; tipo: DiaMarcador["tipo"]; inicio: string; fin: string; aConfirmar: boolean; descripcion?: string; fuente?: string; eventoId?: string; editableManual?: boolean } | null>(null);
  const qc = useQueryClient();
  const eliminarEvento = useMutation({
    mutationFn: (id: string) => api.delete(`/api/programa/eventos/manuales/${encodeURIComponent(id)}`),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["pms", "agenda-plan"] });
      await qc.invalidateQueries({ queryKey: ["pms", "calendario-eventos-mes"] });
      setEventoActivo(null);
    },
  });
  const eventoHold = useRef<number | null>(null);
  const eventoHoldInicio = useRef<{ x: number; y: number } | null>(null);
  const esMovil = useMediaQuery("(max-width: 767px)");

  const [marca, setMarca] = useState<Marca | null>(null);
  const [menuSeleccion, setMenuSeleccion] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [tactil, setTactil] = useState(false);
  const [editando, setEditando] = useState<BloqueoRack | null>(null);
  const [holdActivo, setHoldActivo] = useState<HoldSena | null>(null);
  const toque = useRef<{ x: number; y: number; u: number | null; d: number; arrastro: boolean; listoArrastre: boolean; scrollOnly: boolean } | null>(null);
  const toqueTimer = useRef<number | null>(null);
  const motivos = useLista("motivo_bloqueo").lista?.items ?? [];
  const etiquetaMotivo = (v: string) => motivos.find((m) => m.valor === v)?.etiqueta || v || "Sin disponibilidad";

  useEffect(() => {
    const soltar = () => {
      setArrastrando(false);
      toque.current = null;
      if (toqueTimer.current != null) window.clearTimeout(toqueTimer.current);
      toqueTimer.current = null;
    };
    const cancelar = () => {
      setArrastrando(false);
      toque.current = null;
      if (toqueTimer.current != null) window.clearTimeout(toqueTimer.current);
      toqueTimer.current = null;
    };
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", cancelar);
    return () => {
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", cancelar);
    };
  }, []);
  useEffect(() => { setMarca(null); setMenuSeleccion(false); }, [mes]);

  /** `u` = índice de cabaña; null = tocaste el encabezado del día (todas las cabañas). */
  const nuevaMarca = (u: number | null, d: number): Marca => ({
    ua: u ?? 0,
    ub: u ?? unidades.length - 1,
    da: d,
    db: d,
    todasLasCabanas: u === null,
  });
  const alApretar = (e: PointerEvent, u: number | null, d: number) => {
    if (e.pointerType === "mouse") {
      if (e.button !== 0) return;
      setTactil(false);
      setEditando(null);
      setMenuSeleccion(false);
    }
    // El gesto rápido queda para desplazar la grilla. Para seleccionar un rango
    // primero hay que mantener presionado, tanto con mouse como con el dedo.
    toque.current = { x: e.clientX, y: e.clientY, u, d, arrastro: false, listoArrastre: false, scrollOnly: false };
    if (toqueTimer.current != null) window.clearTimeout(toqueTimer.current);
    toqueTimer.current = window.setTimeout(() => {
      if (toque.current) toque.current.listoArrastre = true;
      toqueTimer.current = null;
    }, e.pointerType === "mouse" ? 450 : 400);
  };
  const alMoverDedo = (e: PointerEvent) => {
    const t = toque.current;
    if (!t) return;
    const dx = Math.abs(e.clientX - t.x);
    const dy = Math.abs(e.clientY - t.y);
    if (t.scrollOnly) {
      const viewport = (e.target as HTMLElement).closest<HTMLElement>("[data-cal-scrollport]");
      if (viewport) viewport.scrollLeft -= e.clientX - t.x;
      t.x = e.clientX;
      return;
    }
    // El mouse selecciona solo al arrastrar; en móvil el gesto vertical queda para desplazar la página.
    if (!t.arrastro) {
      const umbral = e.pointerType === "mouse" ? 5 : 14;
      if (!t.listoArrastre) {
        if (dx + dy > 10) {
          if (toqueTimer.current != null) window.clearTimeout(toqueTimer.current);
          toqueTimer.current = null;
          if (e.pointerType === "mouse" && dx >= dy * 1.25) {
            const viewport = (e.target as HTMLElement).closest<HTMLElement>("[data-cal-scrollport]");
            if (viewport) viewport.scrollLeft -= e.clientX - t.x;
            t.scrollOnly = true;
            t.x = e.clientX;
          } else {
            // En pantallas táctiles el navegador desplaza el rack de forma nativa;
            // cancelar el gesto corto evita que termine convertido en selección.
            toque.current = null;
          }
        }
        return;
      }
      if (dx < umbral || (e.pointerType !== "mouse" && dx < dy * 1.25)) return;
      t.arrastro = true;
      setTactil(e.pointerType !== "mouse");
      setArrastrando(true);
      setMenuSeleccion(false);
      setEditando(null);
      setMarca(nuevaMarca(t.u, t.d));
    }
    const destino = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-cal-day]");
    if (!destino) return;
    const d = Number(destino.dataset.calDay);
    if (!Number.isInteger(d)) return;
    const rawU = destino.dataset.calUnit;
    const u = rawU === "" || rawU == null ? null : Number(rawU);
    setMarca((m) => (m ? { ...m, db: d, ub: m.todasLasCabanas || u === null ? m.ub : u } : m));
  };
  const alPasar = (u: number | null, d: number) => {
    if (!arrastrando) return;
    setMarca((m) => (m ? { ...m, db: d, ub: m.todasLasCabanas || u === null ? m.ub : u } : m));
  };
  const alSoltar = (e: PointerEvent, u: number | null, d: number) => {
    if (!toque.current) return;
    const t = toque.current;
    toque.current = null;
    if (toqueTimer.current != null) window.clearTimeout(toqueTimer.current);
    toqueTimer.current = null;
    if (t.scrollOnly) return;
    if (t.arrastro) {
      setArrastrando(false);
      setMenuSeleccion(true);
      return;
    }
    if (e.pointerType === "mouse") {
      setArrastrando(false);
      return;
    }
    const movio = Math.abs(e.clientX - t.x) + Math.abs(e.clientY - t.y) > 12;
    if (movio) return; // estaba haciendo scroll
    setTactil(true);
    setEditando(null);
    const unaCelda = marca && marca.da === marca.db && (marca.todasLasCabanas || marca.ua === marca.ub);
    const mismaCelda = marca && marca.da === d && (u === null ? marca.todasLasCabanas : marca.ua === u && !marca.todasLasCabanas);
    if (marca && unaCelda) {
      if (!mismaCelda) {
        setMarca({ ...marca, db: d, ub: marca.todasLasCabanas || u === null ? marca.ub : u });
      }
      // En tacto, dos toques delimitan la selección; recién ahí se abre el menú.
      setMenuSeleccion(true);
      return;
    }
    setMenuSeleccion(false);
    setMarca(nuevaMarca(u, d));
  };
  const rango = marca
    ? {
        d0: Math.min(marca.da, marca.db),
        d1: Math.max(marca.da, marca.db),
        u0: Math.min(marca.ua, marca.ub),
        u1: Math.max(marca.ua, marca.ub),
      }
    : null;
  const marcada = (u: number, d: number) =>
    Boolean(rango && d >= rango.d0 && d <= rango.d1 && u >= rango.u0 && u <= rango.u1);

  const marcasPorDia = useMemo(() => {
    const m = new Map<string, DiaMarcador[]>();
    if (!mostrarMarcadores) return m;
    for (const x of marcadores) {
      const f = x.fecha.slice(0, 10);
      const list = m.get(f) ?? [];
      list.push(x);
      m.set(f, list);
    }
    return m;
  }, [marcadores, mostrarMarcadores]);

  /** Qué es cada día: semana, finde, finde con evento, finde largo / feriado; y si cae en temporada alta. */
  const tipoDia = useMemo(() => {
    const out = new Map<string, { tipo: TipoDia; temporada: boolean }>();
    for (const f of dias) {
      const d = new Date(`${f}T12:00:00`);
      const marcas = marcasPorDia.get(f) ?? [];
      const finde = d.getDay() === 0 || d.getDay() === 6;
      const largo = marcas.some((x) => x.tipo === "feriado" || x.tipo === "finde_largo");
      const evento = marcas.some((x) => x.tipo === "evento");
      const tipo: TipoDia = largo ? "largo" : finde && evento ? "finde_evento" : finde ? "finde" : "semana";
      out.set(f, { tipo, temporada: marcas.some((x) => x.tipo === "temporada") });
    }
    return out;
  }, [dias, marcasPorDia]);

  /** Cada feriado / evento como una barra con su nombre, de punta a punta de los días que dura. */
  const bandas = useMemo(() => {
    type Banda = {
      titulo: string;
      tipo: DiaMarcador["tipo"];
      aConfirmar: boolean;
      descripcion?: string;
      fuente?: string;
      eventoId?: string;
      editableManual?: boolean;
      start: number;
      end: number;
      carril: number;
      finVisual: number;
    };
    if (!mostrarMarcadores) return [] as Banda[];
    const idx = new Map(dias.map((d, i) => [d, i]));
    const porNombre = new Map<string, { titulo: string; tipo: DiaMarcador["tipo"]; aConfirmar: boolean; descripcion?: string; fuente?: string; eventoId?: string; editableManual?: boolean; dias: number[] }>();
    for (const x of marcadores) {
      const i = idx.get(x.fecha.slice(0, 10));
      if (i == null) continue;
      const k = `${x.tipo}|${x.titulo}`;
      const g = porNombre.get(k) ?? { titulo: x.titulo, tipo: x.tipo, aConfirmar: Boolean(x.aConfirmar), descripcion: x.descripcion, fuente: x.fuente, eventoId: x.eventoId, editableManual: x.editableManual, dias: [] };
      g.dias.push(i);
      porNombre.set(k, g);
    }
    const tramos: Array<Omit<Banda, "carril" | "finVisual">> = [];
    for (const g of porNombre.values()) {
      const ds = [...new Set(g.dias)].sort((a, b) => a - b);
      let ini = ds[0];
      let prev = ds[0];
      for (const d of ds.slice(1).concat([Number.POSITIVE_INFINITY])) {
        if (d !== prev + 1) {
          tramos.push({ titulo: g.titulo, tipo: g.tipo, aConfirmar: g.aConfirmar, descripcion: g.descripcion, fuente: g.fuente, start: ini, end: prev + 1 });
          ini = d;
        }
        prev = d;
      }
    }
    // La temporada va primero (arriba de todo), después lo demás por fecha.
    tramos.sort(
      (a, b) =>
        Number(b.tipo === "temporada") - Number(a.tipo === "temporada") || a.start - b.start || b.end - a.end
    );
    const finCarril: number[] = [];
    return tramos.map((t) => {
      // Cada barra ocupa exactamente los días que dura: un recital, su día; un finde largo, todos sus días.
      const finVisual = t.end;
      let carril = finCarril.findIndex((fin) => fin <= t.start);
      if (carril === -1) {
        carril = finCarril.length;
        finCarril.push(finVisual);
      } else finCarril[carril] = finVisual;
      return { ...t, carril, finVisual };
    });
  }, [marcadores, mostrarMarcadores, dias]);
  /** Alto de cada renglón de la franja: fino si es temporada o varios días; más alto si hay un evento de un solo día. */
  const carriles = useMemo(() => {
    const n = bandas.reduce((m, b) => Math.max(m, b.carril + 1), 0);
    const altos = Array.from({ length: n }, (_, c) =>
      bandas.some((b) => b.carril === c && b.end - b.start === 1 && b.tipo !== "temporada") ? ALTO_BANDA : 22
    );
    const tops: number[] = [];
    let y = 3;
    for (const a of altos) {
      tops.push(y);
      y += a;
    }
    return { altos, tops, total: y + 3 };
  }, [bandas]);

  const porUnidad = useMemo(() => {
    const map = new Map<string, RackReserva[]>();
    for (const u of unidades) map.set(u.id, []);
    for (const r of reservas) {
      if (!incluirCanceladas && (r.estado === "cancelada" || r.estado === "reprogramar")) continue;
      const list = map.get(r.unidad_id);
      if (list) list.push(r);
    }
    for (const [uid, list] of map) {
      map.set(uid, unaReservaPorCabaña(list));
    }
    return map;
  }, [reservas, unidades]);


  const hoy = new Date().toISOString().slice(0, 10);
  const nDias = dias.length;
  const esVistaDia = nDias === 1;
  const esVistaSemana = nDias > 1 && nDias <= 7;
  const esVistaMes = nDias > 7;
  // Cuatro renglones mensuales: huésped, noches/tarifa/total, seña y saldo.
  const cardHLocal = esVistaDia ? 88 : esVistaSemana ? 76 : esMovil && esVistaMes ? 64 : Math.max(CARD_H, 50);
  const unitCol = esMovil ? "4.25rem" : "6.5rem";
  /** Mes: columnas de ancho fijo para que cada noche caiga en su casillero (sin desfase por % o fr). */
  const colDiaMes = esMovil ? "2.125rem" : "2.35rem";
  const colMin = esVistaDia
    ? "minmax(6rem, 1fr)"
    : esVistaSemana
      ? esMovil
        ? "minmax(2rem, 1fr)"
        : "minmax(2.85rem, 1fr)"
      : colDiaMes;
  const gridCols = `${unitCol} repeat(${nDias}, ${colMin})`;
  const anchoMinGrillaMes = esVistaMes
    ? esMovil
      ? `calc(${unitCol} + ${nDias} * ${colDiaMes})`
      : "960px"
    : undefined;
  const chipTextMuted = visualTheme === "v0" ? "text-current/90" : "text-white/95";

  return (
    <div className={cn("space-y-1.5", visualTheme === "v0" && "pms-rack--v0")}>
      <div
        data-cal-scrollport
        className={cn(
          visualTheme === "v0" ? "rounded-lg border border-slate-200 bg-white p-1.5" : "tn-admin-panel p-1.5",
          esVistaMes ? "overflow-x-auto overscroll-x-contain cursor-grab active:cursor-grabbing" : "overflow-x-visible"
        )}
        style={{ touchAction: esVistaMes ? "pan-x pan-y" : "auto" }}
        onPointerMove={alMoverDedo}
      >
        <div
          className="w-full min-w-0"
          style={anchoMinGrillaMes ? { minWidth: anchoMinGrillaMes } : undefined}
        >
          <div
            className="grid border-b border-slate-700 text-[9px] font-bold text-slate-500"
            style={{ gridTemplateColumns: gridCols }}
          >
            <div className="sticky left-0 z-20 bg-white px-1.5 py-1 uppercase text-slate-900">Unidad</div>
            {dias.map((f, di) => {
              const d = new Date(`${f}T12:00:00`);
              const info = tipoDia.get(f) ?? { tipo: "semana" as TipoDia, temporada: false };
              const tituloMarcas = (marcasPorDia.get(f) ?? []).map((x) => x.titulo).join(" · ");
              const minN = minNochesPorDia[f];
              const tituloMin = minN ? `Estadía mínima configurada: ${minN} noches (entrando este día)${minNochesActivas ? " · aplicada" : " · regla inactiva"}` : "";
              const enMarca = Boolean(marca?.todasLasCabanas && rango && di >= rango.d0 && di <= rango.d1);
              return (
                <div
                  key={f}
                  title={[tituloMarcas, tituloMin].filter(Boolean).join("\n\n") || "Tocá para elegir este día en todas las cabañas"}
                  onPointerDown={(e) => alApretar(e, null, di)}
                  onPointerEnter={() => alPasar(null, di)}
                  onPointerUp={(e) => alSoltar(e, null, di)}
                  data-cal-day={di}
                  data-cal-unit=""
                  className={`relative cursor-pointer select-none border-l border-slate-800 px-0.5 pb-0.5 pt-1 text-center leading-tight ${
                    enMarca
                      ? "bg-amber-400/30 text-amber-50"
                      : f === hoy
                        ? "bg-cyan-900/50 text-cyan-100"
                        : `${FONDO_DIA[info.tipo]} ${info.tipo === "semana" ? "text-slate-400" : "text-slate-100 font-semibold"}`
                  }`}
                >
                  {info.temporada ? (
                    <span className="absolute inset-x-0 top-0 h-[3px] bg-teal-400/70" aria-hidden />
                  ) : null}
                  <span className={cn("block font-semibold uppercase opacity-80", esVistaDia && "text-[10px]")}>
                    {DIAS_CORTOS[d.getDay()]}
                  </span>
                  <span className={cn("text-[11px]", esVistaDia && "text-base font-bold text-slate-900")}>{d.getDate()}</span>
                  {minN ? (
                    <span className={cn("mt-0.5 block whitespace-nowrap rounded-sm px-px text-[7px] font-extrabold leading-[9px]", minNochesActivas ? "bg-blue-100/90 text-blue-900" : "bg-slate-200/90 text-slate-700")}>mín {minN}n</span>
                  ) : null}
                </div>
              );
            })}
          </div>

          {bandas.length ? (
            <div
              className="grid border-b border-slate-700"
              style={{
                gridTemplateColumns: gridCols,
                height: carriles.total,
              }}
            >
              <div className="sticky left-0 z-10 flex items-center bg-slate-900 px-1.5 text-[10px] font-bold uppercase leading-tight text-slate-400">
                Feriados y eventos
              </div>
              <div className="relative" style={{ gridColumn: `2 / span ${nDias}` }}>
                {bandas.map((b) => {
                  const unDia = b.end - b.start === 1 && b.tipo !== "temporada";
                  const color =
                    b.tipo === "temporada"
                      ? "border border-teal-400/60 bg-teal-950/60 text-teal-50"
                      : b.tipo === "feriado" || b.tipo === "finde_largo"
                        ? "border border-amber-500/70 bg-amber-950/75 text-amber-50 shadow-sm"
                        : b.tipo === "evento"
                          ? "border border-violet-500/70 bg-violet-950/75 text-violet-50 shadow-sm"
                          : "border border-slate-500/60 bg-slate-800/90 text-slate-100";
                  return (
                    <button
                      type="button"
                      key={`${b.titulo}-${b.start}`}
                      title={`${b.titulo}${b.aConfirmar ? " (fecha a confirmar)" : ""} · ${fechaCorta(dias[b.start])}${
                        b.end - b.start > 1 ? ` al ${fechaCorta(dias[b.end - 1])}` : ""
                      } · tocá para ver el detalle`}
                      aria-label={`Ver detalle del evento ${b.titulo}`}
                      onPointerDown={(e) => {
                        if (e.pointerType !== "touch") return;
                        // Un toque breve abre el detalle; si empieza a deslizar, el navegador
                        // conserva el gesto para mover la grilla horizontal o verticalmente.
                        eventoHoldInicio.current = { x: e.clientX, y: e.clientY };
                        eventoHold.current = window.setTimeout(() => {
                          setEventoActivo({ titulo: b.titulo, tipo: b.tipo, inicio: dias[b.start], fin: dias[b.end - 1], aConfirmar: b.aConfirmar, descripcion: b.descripcion, fuente: b.fuente, eventoId: b.eventoId, editableManual: b.editableManual });
                          eventoHold.current = null;
                        }, 550);
                      }}
                      onPointerMove={(e) => {
                        const p = eventoHoldInicio.current;
                        if (p && Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 10) {
                          if (eventoHold.current != null) window.clearTimeout(eventoHold.current);
                          eventoHold.current = null;
                          eventoHoldInicio.current = null;
                        }
                      }}
                      onPointerUp={() => {
                        if (eventoHold.current != null) window.clearTimeout(eventoHold.current);
                        eventoHold.current = null;
                        eventoHoldInicio.current = null;
                      }}
                      onPointerCancel={() => {
                        if (eventoHold.current != null) window.clearTimeout(eventoHold.current);
                        eventoHold.current = null;
                        eventoHoldInicio.current = null;
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setEventoActivo({ titulo: b.titulo, tipo: b.tipo, inicio: dias[b.start], fin: dias[b.end - 1], aConfirmar: b.aConfirmar, descripcion: b.descripcion, fuente: b.fuente, eventoId: b.eventoId, editableManual: b.editableManual });
                      }}
                      onClick={() => setEventoActivo({ titulo: b.titulo, tipo: b.tipo, inicio: dias[b.start], fin: dias[b.end - 1], aConfirmar: b.aConfirmar, descripcion: b.descripcion, fuente: b.fuente, eventoId: b.eventoId, editableManual: b.editableManual })}
                      className={`absolute flex touch-pan-x touch-pan-y items-center overflow-hidden rounded px-1 text-left font-semibold ${
                        unDia ? "justify-center text-center text-[9px] leading-[11px]" : "text-[10px] leading-none"
                      } ${color} ${b.aConfirmar ? "border-dashed opacity-80" : ""}`}
                      style={{
                        left: `calc(${(b.start / nDias) * 100}% + 1px)`,
                        width: `calc(${((b.finVisual - b.start) / nDias) * 100}% - 2px)`,
                        top: carriles.tops[b.carril],
                        height: carriles.altos[b.carril] - 3,
                      }}
                    >
                      <span className="truncate">
                        {unDia ? b.titulo.split(/\s[—–-]\s/)[0] : b.titulo}
                        {b.aConfirmar ? (unDia ? " ?" : " · a confirmar") : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {unidades.map((u, ui) => {
            const blqs = bloqueos
              .filter((b) => b.unidad_id === u.id && b.hasta >= dias[0] && b.desde <= dias[nDias - 1])
              .map((b) => {
                const start = Math.max(0, dias.indexOf(b.desde >= dias[0] ? b.desde : dias[0]));
                const fin = dias.indexOf(b.hasta);
                return { b, start, end: fin === -1 ? nDias : fin + 1 };
              });
            const raw = (porUnidad.get(u.id) ?? [])
              .map((r) => {
                const ci = r.check_in.slice(0, 10);
                const co = r.check_out.slice(0, 10);
                const mesIni = dias[0];
                const mesFinExclusivo = sumarDias(dias[dias.length - 1], 1);
                // La reserva ocupa las noches [check-in, check-out): el día de
                // salida queda vacío para poder recibir otra reserva.
                if (co <= mesIni || ci >= mesFinExclusivo) return null;
                const fechaInicioVisible = ci >= mesIni ? ci : mesIni;
                const start = Math.max(0, dias.indexOf(fechaInicioVisible));
                const endIdx = dias.findIndex((d) => d >= co);
                const end = endIdx === -1 ? nDias : endIdx;
                if (end <= start) return null;
                return { r, start, end };
              })
              .filter(Boolean) as Array<{ r: RackReserva; start: number; end: number }>;

            const stays = asignarCarriles(raw);
            const maxLane = stays.reduce((m, s) => Math.max(m, s.lane), 0);
            const rowPx = ROW_PAD * 2 + (maxLane + 1) * cardHLocal + maxLane * LANE_GAP;

            return (
              <div key={u.id} className="grid border-b border-slate-800" style={{ gridTemplateColumns: gridCols }}>
                <div className="sticky left-0 z-10 flex items-center overflow-hidden border-r border-slate-200 bg-white px-1.5 text-[11px] font-bold text-blue-900">
                  {u.nombre}
                </div>
                <div
                  className="relative border-l border-slate-800/60"
                  style={{ gridColumn: `2 / span ${nDias}`, minHeight: rowPx }}
                >
                  <div
                    className="grid h-full w-full"
                    style={{ gridTemplateColumns: `repeat(${nDias}, minmax(0, 1fr))` }}
                  >
                    {dias.map((f, di) => {
                      const celdaTar = mostrarTarifas ? tarifasPorUnidadDia.get(`${u.id}|${f}`) : undefined;
                      const minN = minNochesPorDia[f];
                      const ocupadaPorReserva = stays.some((stay) => di >= stay.start && di < stay.end);
                      return (
                        <div
                          key={`${u.id}-${f}-hit`}
                          className={cn(
                            "relative min-h-0 cursor-cell select-none p-0.5",
                            marcada(ui, di)
                              ? "bg-amber-400/30 ring-1 ring-inset ring-amber-300/70"
                              : f === hoy
                                ? "bg-cyan-500/[0.06]"
                                : FONDO_DIA[tipoDia.get(f)?.tipo ?? "semana"]
                          )}
                          style={{ minHeight: rowPx }}
                          data-cal-day={di}
                          data-cal-unit={ui}
                          onPointerDown={(e) => alApretar(e, ui, di)}
                          onPointerEnter={() => alPasar(ui, di)}
                          onPointerUp={(e) => alSoltar(e, ui, di)}
                        >
                          {mostrarTarifas && celdaTar ? (
                            <button
                              type="button"
                              className={cn(
                                "absolute left-0.5 top-0.5 z-[8] flex max-w-[calc(100%-4px)] flex-col items-start leading-none",
                                ocupadaPorReserva ? "pointer-events-none" : "",
                                onTarifaClick ? "cursor-pointer hover:ring-1 hover:ring-cyan-400/80" : "cursor-default"
                              )}
                              title={`${ocupadaPorReserva ? "Noche reservada · " : ""}$ ${Math.round(celdaTar.precio).toLocaleString("es-AR")}${minN && minN > 1 ? ` · mín ${minN} noches` : ""}${onTarifaClick ? " · Tocá para ver análisis y opciones" : ""}`}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTarifaClick?.({
                                  unidadId: u.id,
                                  unidadNombre: u.nombre,
                                  fecha: f,
                                  precio: celdaTar.precio,
                                });
                              }}
                            >
                              <span
                                className={cn(
                                  "rounded px-0.5 font-black tabular-nums shadow-sm",
                                  esVistaMes ? "text-[10px] sm:text-[11px]" : "text-[11px] sm:text-xs",
                                  celdaTar.manual
                                    ? "bg-amber-100 text-amber-900 ring-1 ring-amber-400/60"
                                    : "bg-white/95 text-slate-900 ring-1 ring-slate-300/80"
                                )}
                              >
                                {etiquetaTarifaCelda(celdaTar.precio)}
                              </span>
                              {minN && minN > 1 ? (
                                <span className="mt-0.5 rounded bg-blue-100 px-0.5 text-[8px] font-bold text-blue-900">
                                  mín {minN}
                                </span>
                              ) : null}
                            </button>
                          ) : mostrarTarifas && tarifasQ.isLoading ? (
                            <span className="pointer-events-none absolute left-0.5 top-0.5 z-[8] rounded bg-slate-800/80 px-0.5 text-[9px] text-slate-400">
                              …
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  {blqs.map(({ b, start, end }) => {
                    const holdSena = b.tipo === "hold_pre_reserva";
                    const contenido = (
                      <>
                        <span className="flex items-center gap-1 truncate text-[10px] font-bold leading-tight">
                          {holdSena ? <Clock3 className="h-3 w-3 shrink-0" aria-hidden /> : <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden />}
                          <span className="truncate">{holdSena ? (b.motivo || "En espera de seña") : etiquetaMotivo(b.motivo)}</span>
                        </span>
                        {!holdSena && b.nota ? <span className="truncate text-[9px] leading-tight text-slate-100/90">{b.nota}</span> : null}
                      </>
                    );
                    const clases = cn(
                      "absolute z-[4] flex flex-col justify-center overflow-hidden rounded border px-1 text-left text-white",
                      holdSena
                        ? "border-rose-200 bg-rose-700 shadow-[0_1px_8px_rgba(190,18,60,.35)]"
                        : "border-slate-500/60 text-slate-100 hover:border-slate-300"
                    );
                    const estilo = {
                      backgroundImage: holdSena ? undefined : RAYADO,
                      backgroundColor: holdSena ? undefined : "rgba(15,23,42,0.88)",
                      left: `calc(${(start / nDias) * 100}% + 2px)`,
                      width: `calc(${((end - start) / nDias) * 100}% - 4px)`,
                      top: 4,
                      bottom: 4,
                    } as const;
                    const title = `${holdSena ? "En espera de seña · " : `${etiquetaMotivo(b.motivo)}${b.nota ? ` · ${b.nota}` : ""} · `}${fechaCorta(b.desde)} al ${fechaCorta(b.hasta)}${b.expira_en ? ` · vence ${new Date(b.expira_en).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" })}` : ""}`;
                    return holdSena ? (
                      <button key={b.id} type="button" className={`${clases} cursor-pointer hover:ring-2 hover:ring-rose-300`} style={estilo} title={`${title} · Tocá para revisar y resolver`} aria-label={`${title} · Abrir opciones`} onClick={() => { setMarca(null); setHoldActivo(b as HoldSena); }}>
                        {contenido}
                      </button>
                    ) : (
                      <button key={b.id} type="button" className={clases} style={estilo} title={title} onClick={() => { setMarca(null); setEditando(b); }}>
                        {contenido}
                      </button>
                    );
                  })}
                  {stays.map((stay) => {
                    const { r, start, end, lane } = stay;
                    const tam = tamNombreCalendario(nDias, esVistaDia, esVistaSemana);
                    const { total, falta, moneda } = montosEstadia(r);
                    const noches = nochesEstadia(r);
                    const tarifaNoche = precioNoche(r, total);
                    const enEsperaSena = r.estado === "pre_reserva" || r.estado === "pendiente_pago";
                    const cancelada = r.estado === "cancelada" || r.estado === "reprogramar";
                    const senas = movimientosTipo(r, "seña");
                    const saldos = movimientosTipo(r, "saldo");
                    const seniaPagada = senas.reduce((sum, item) => sum + Number(item.monto || 0), 0);
                    const saldoPendiente = Math.max(0, falta);
                    const detalleEstadia = [
                      `${nombreCompleto(r)} · ${fechaCorta(r.check_in.slice(0, 10))} → ${fechaCorta(r.check_out.slice(0, 10))}`,
                      `Pasajeros: ${resumenPasajeros(r)}`,
                      `🌙 ${noches} ${noches === 1 ? "noche" : "noches"} · ${formatoDinero(tarifaNoche, moneda)} por noche`,
                      `Total estadía: ${formatoDinero(total, moneda)}`,
                      ...(r.booking_reservation_id && r.datos_extra?.flujo_reserva?.solicitud_sena_enviada_en ? ["Datos de Booking enviados por WhatsApp · seña pendiente"] : []),
                      ...(senas.length ? senas.map((p) => `Seña pagada: ${formatoDinero(p.monto, moneda)} · ${p.fecha ? fechaCorta(p.fecha) : "fecha sin cargar"} ✅`) : Number(r.sena_monto || 0) > 0 ? [`Seña pendiente: ${formatoDinero(Number(r.sena_monto), moneda)}${r.sena_fecha ? ` · solicitada ${fechaCorta(r.sena_fecha)}` : ""} ⏳`] : []),
                      ...(saldos.length ? saldos.map((p) => `Saldo pagado: ${formatoDinero(p.monto, moneda)} · ${p.fecha ? fechaCorta(p.fecha) : "fecha sin cargar"} ✅`) : saldoPendiente > 0.01 ? [`Saldo pendiente: ${formatoDinero(saldoPendiente, moneda)}${r.saldo_fecha ? ` · previsto ${fechaCorta(r.saldo_fecha)}` : ""} ⏳`] : []),
                      ...(falta <= 0.01 ? ["✅ Estadía totalmente cobrada"] : []),
                      ...(enEsperaSena ? ["En espera de seña · no confirmada"] : []),
                    ].join("\n");
                    const top = ROW_PAD + lane * (cardHLocal + LANE_GAP);
                    const fechaSenia = seniaPagada > 0
                      ? senas.find((item) => item.fecha)?.fecha
                      : r.sena_fecha;
                    const saldoPagado = saldos.reduce((sum, item) => sum + Number(item.monto || 0), 0);
                    const fechaSaldo = saldoPendiente > 0.01
                      ? r.saldo_fecha
                      : saldos.find((item) => item.fecha)?.fecha;
                    const etiquetaSeniaCompleta = cancelada
                      ? "Seña registrada en historial"
                      : seniaPagada > 0
                        ? `Seña ✓ ${formatoDinero(seniaPagada, moneda)}${fechaSenia ? ` · ${fechaCorta(fechaSenia)}` : ""}`
                        : Number(r.sena_monto || 0) > 0
                          ? `Seña pendiente ${formatoDinero(Number(r.sena_monto), moneda)}${fechaSenia ? ` · ${fechaCorta(fechaSenia)}` : ""}`
                          : "Seña pendiente";
                    const etiquetaSaldo = cancelada
                      ? "Saldo cancelado"
                      : saldoPendiente > 0.01
                        ? `Saldo pendiente ${dineroEtiqueta(saldoPendiente, moneda)}${fechaSaldo ? ` · ${fechaCorta(fechaSaldo)}` : ""}`
                        : saldoPagado > 0
                          ? `Saldo ✓ ${formatoDinero(saldoPagado, moneda)}${fechaSaldo ? ` · ${fechaCorta(fechaSaldo)}` : ""}`
                          : "Saldo ✓ pagado";
                    const fechaCortaMovil = (fecha?: string | null) => fecha
                      ? fechaCorta(fecha).replace(/\/(20\d{2})$/, (_match, year: string) => `/${year.slice(-2)}`)
                      : "";
                    const etiquetaSeniaMovil = seniaPagada > 0
                      ? `Seña ✓ ${dineroEtiqueta(seniaPagada, moneda)}${fechaSenia ? ` · ${fechaCortaMovil(fechaSenia)}` : ""}`
                      : Number(r.sena_monto || 0) > 0
                        ? `Seña pendiente ${dineroEtiqueta(Number(r.sena_monto), moneda)}${fechaSenia ? ` · ${fechaCortaMovil(fechaSenia)}` : ""}`
                        : "Seña pendiente";
                    const etiquetaSaldoMovil = cancelada
                      ? "Saldo cancelado"
                      : saldoPendiente > 0.01
                        ? `Saldo pendiente ${dineroEtiqueta(saldoPendiente, moneda)}${fechaSaldo ? ` · ${fechaCortaMovil(fechaSaldo)}` : ""}`
                        : saldoPagado > 0
                          ? `Saldo ✓ ${dineroEtiqueta(saldoPagado, moneda)}${fechaSaldo ? ` · ${fechaCortaMovil(fechaSaldo)}` : ""}`
                          : "Saldo ✓ pagado";
                    return (
                      <div
                        role="button"
                        tabIndex={0}
                        key={r.id}
                        className={cn(
                          "absolute z-[20] box-border grid min-h-0 grid-rows-5 appearance-none items-stretch gap-0 overflow-hidden rounded-md border px-1 py-0.5 text-left shadow-sm cursor-pointer touch-manipulation tn-calendar-reservation-chip",
                          colorPago(r, falta, visualTheme),
                          cancelada ? "opacity-55 line-through" : "",
                          visualTheme === "v0" && "group"
                        )}
                        style={{
                          left: `calc(${(start / nDias) * 100}% + 2px)`,
                          width: `calc(${((end - start) / nDias) * 100}% - 4px)`,
                          top,
                          height: cardHLocal,
                        }}
                        title={detalleEstadia}
                        aria-label={`Abrir acciones de la reserva de ${nombreCompleto(r)}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onPointerUp={(e) => e.stopPropagation()}
                        onPointerEnter={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            setAccionesReserva(r);
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          toque.current = null;
                          setArrastrando(false);
                          setMarca(null);
                          setAccionesReserva(r);
                        }}
                      >
                        <span
                          className={cn(
                            "flex min-h-0 w-full items-center gap-0.5 text-left font-bold leading-[9px] hover:underline touch-manipulation",
                            esMovil && esVistaMes ? "text-[8px] leading-[9px]" : tam,
                            !esMovil || !esVistaMes ? "text-[10px] sm:text-[11px]" : ""
                          )}
                          title={etiquetaMultiCabanas(r, unidades) || undefined}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {(r.reserva_grupo?.length || 0) > 1 ? "🔗 " : ""}
                            {nombreCompleto(r)}
                          </span>
                          {reservaEsBooking(r) ? (
                            <button
                              type="button"
                              title={`Abrir Booking y cargar datos / confirmar seña de ${nombreCompleto(r)}`}
                              aria-label={`Booking: cargar datos y confirmar seña de ${nombreCompleto(r)}`}
                              className="grid h-5 w-5 shrink-0 place-items-center rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                setBookingReserva(r);
                              }}
                            >
                              <ReservaOrigenIcon origen={r.origen} booking_reservation_id={r.booking_reservation_id} size="sm" />
                            </button>
                          ) : null}
                        </span>
                        <span
                          className="block min-h-0 w-full truncate whitespace-nowrap text-[7px] font-semibold leading-[9px] sm:text-[8px]"
                          title={
                            etiquetaMultiCabanas(r, unidades)
                              ? `${etiquetaMultiCabanas(r, unidades)} · ${noches}n · ${formatoDinero(tarifaNoche, moneda)}/n`
                              : `${noches} ${noches === 1 ? "noche" : "noches"} · ${formatoDinero(tarifaNoche, moneda)} por noche`
                          }
                        >
                          {etiquetaMultiCabanas(r, unidades)
                            ? (esMovil && esVistaMes
                                ? etiquetaMultiCabanas(r, unidades)
                                : `${etiquetaMultiCabanas(r, unidades)} · ${noches}n`)
                            : esMovil && esVistaMes
                              ? `${noches}n · ${dineroEtiqueta(tarifaNoche, moneda)}/n · ${dineroEtiqueta(total, moneda)}`
                              : `${noches}n · ${formatoDinero(tarifaNoche, moneda)}/n · Total ${formatoDinero(total, moneda)}`}
                        </span>
                        <span
                          className={cn(
                            "block min-h-0 w-full truncate whitespace-nowrap text-left text-[7px] font-bold leading-[9px] sm:text-[8px]",
                            chipTextMuted
                          )}
                          title={etiquetaSeniaCompleta}
                        >
                          {esMovil && esVistaMes
                            ? etiquetaSeniaMovil
                            : etiquetaSeniaCompleta}
                        </span>
                        <span
                          className={cn(
                            "block min-h-0 w-full truncate whitespace-nowrap text-left text-[7px] font-bold leading-[9px] sm:text-[8px]",
                            chipTextMuted
                          )}
                          title={etiquetaSaldo}
                        >
                          {esMovil && esVistaMes
                            ? etiquetaSaldoMovil
                            : etiquetaSaldo}
                        </span>
                        <span
                          className={cn(
                            "block min-h-0 w-full truncate whitespace-nowrap text-left text-[7px] font-bold leading-[9px] sm:text-[8px]",
                            chipTextMuted
                          )}
                          title={resumenPasajeros(r)}
                        >
                          {etiquetaPasajeros(r)}
                        </span>
                        {visualTheme === "v0" ? (
                          <span className="v0-rack-tooltip pointer-events-none absolute left-0 top-[calc(100%+2px)] z-30 w-52 rounded-lg border border-slate-200 bg-white p-3 text-[8px] font-normal leading-relaxed text-slate-600 shadow-xl">
                            <strong className="block text-[9px] text-slate-900">{nombreCompleto(r)}</strong>
                            {detalleEstadia.split("\n").map((line, idx) => (
                              <span key={`${r.id}-tt-${idx}`} className="mt-0.5 block">
                                {line}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {accionesReserva ? (
        <ReservaAccionesSheet
          open
          onClose={() => setAccionesReserva(null)}
          reservaId={accionesReserva.id}
          reserva={accionesReserva}
          huespedId={accionesReserva.huesped_id}
          huespedNombre={nombreCompleto(accionesReserva)}
          telefono={accionesReserva.huesped_telefono}
          falta={montosEstadia(accionesReserva).falta}
          cobrado={Number(accionesReserva.folio?.cobrado ?? Math.max(0, Number(accionesReserva.folio?.total ?? accionesReserva.precio_total ?? 0) - montosEstadia(accionesReserva).falta))}
          moneda={montosEstadia(accionesReserva).moneda}
          detalleEstadia={[
            etiquetaMultiCabanas(accionesReserva, unidades),
            resumenPasajeros(accionesReserva),
            `${fechaCorta(accionesReserva.check_in.slice(0, 10))} → ${fechaCorta(accionesReserva.check_out.slice(0, 10))} · ${nochesEstadia(accionesReserva)} noches`,
            `${formatoDinero(precioNoche(accionesReserva, montosEstadia(accionesReserva).total), montosEstadia(accionesReserva).moneda)} por noche · Total ${formatoDinero(montosEstadia(accionesReserva).total, montosEstadia(accionesReserva).moneda)}`,
            ...movimientosTipo(accionesReserva, "seña").map((p) => `Seña: ${formatoDinero(p.monto, montosEstadia(accionesReserva).moneda)}${p.fecha ? ` · ${fechaCorta(p.fecha)}` : ""} ✓`),
            ...movimientosTipo(accionesReserva, "saldo").map((p) => `Saldo: ${formatoDinero(p.monto, montosEstadia(accionesReserva).moneda)}${p.fecha ? ` · ${fechaCorta(p.fecha)}` : ""} ✓`),
            ...(montosEstadia(accionesReserva).falta > 0.01 ? [`Pendiente: ${formatoDinero(montosEstadia(accionesReserva).falta, montosEstadia(accionesReserva).moneda)}`] : ["Estadía totalmente cobrada"]),
          ].filter(Boolean).join("\n")}
          onAbrirReserva={onAbrirReserva}
          onCobrar={(tipo) => {
            const grupo = accionesReserva.reserva_grupo || [];
            const hermanas =
              grupo.length > 1
                ? grupo
                    .map((g) => reservas.find((x) => x.id === g.reserva_id))
                    .filter((x): x is RackReserva => Boolean(x))
                : [accionesReserva];
            const targets = (hermanas.length ? hermanas : [accionesReserva])
              .map((r) => {
                const { falta, moneda } = montosEstadia(r);
                const cab = unidades.find((u) => u.id === r.unidad_id)?.nombre || r.unidad_id;
                return {
                  reservaId: r.id,
                  nombre: `${nombreCompleto(r)} · ${cab}`,
                  falta,
                  moneda,
                  tipo,
                };
              })
              .filter((t) => t.falta > 0.01);
            if (!targets.length) return;
            setCobroTargets(targets);
          }}
        />
      ) : null}
      {eventoActivo ? (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-4" onClick={() => setEventoActivo(null)}>
          <section role="dialog" aria-modal="true" aria-labelledby="cal-evento-titulo" className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Evento del calendario</p><h2 id="cal-evento-titulo" className="mt-1 text-lg font-bold leading-snug">{eventoActivo.titulo}</h2></div>
              <button type="button" className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold" onClick={() => setEventoActivo(null)}>Cerrar</button>
            </div>
            <p className="mt-3 text-sm text-slate-700">{fechaCorta(eventoActivo.inicio)}{eventoActivo.fin !== eventoActivo.inicio ? ` al ${fechaCorta(eventoActivo.fin)}` : ""}{eventoActivo.aConfirmar ? " · fecha a confirmar" : ""}</p>
            {eventoActivo.descripcion ? <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{eventoActivo.descripcion}</p> : <p className="mt-3 text-sm text-slate-500">No hay descripción adicional cargada para este evento.</p>}
            {eventoActivo.fuente ? <p className="mt-3 break-all text-xs text-slate-500">Fuente: {eventoActivo.fuente.startsWith("http") ? <a className="underline" href={eventoActivo.fuente} target="_blank" rel="noreferrer">{eventoActivo.fuente}</a> : eventoActivo.fuente}</p> : null}
            {eventoActivo.editableManual && eventoActivo.eventoId ? <button type="button" disabled={eliminarEvento.isPending} className="mt-4 inline-flex min-h-9 items-center gap-2 rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50" onClick={() => { if (window.confirm(`¿Eliminar «${eventoActivo.titulo}» del calendario?`)) eliminarEvento.mutate(eventoActivo.eventoId!); }}><Trash2 className="h-4 w-4" aria-hidden />{eliminarEvento.isPending ? "Eliminando…" : "Eliminar evento"}</button> : null}
            {eliminarEvento.isError ? <p className="mt-2 text-sm text-rose-700" role="alert">{(eliminarEvento.error as Error).message || "No se pudo eliminar el evento."}</p> : null}
          </section>
        </div>
      ) : null}
      {cobroTargets ? <CobroRapidoModal targets={cobroTargets} onClose={() => setCobroTargets(null)} /> : null}
      {holdActivo ? <RetencionSenaSheet hold={holdActivo} unidad={unidades.find((x) => x.id === holdActivo.unidad_id)?.nombre || holdActivo.unidad_id} unidades={unidades} onCerrar={() => setHoldActivo(null)} /> : null}
      {bookingReserva ? (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-labelledby="booking-datos-titulo">
          <button type="button" className="absolute inset-0 bg-slate-950/65" aria-label="Cerrar Booking" onClick={() => setBookingReserva(null)} />
          <section className="relative z-10 max-h-[94dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl sm:p-6">
            <button type="button" onClick={() => setBookingReserva(null)} aria-label="Cerrar" className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100">
              <X size={18} aria-hidden />
            </button>
            <h2 id="booking-datos-titulo" className="pr-12 text-lg font-bold">Booking · {nombreCompleto(bookingReserva)}</h2>
            <BookingDatosForm key={`booking-${bookingReserva.id}`} reserva={bookingReserva} />
          </section>
        </div>
      ) : null}
      {marca && rango && !arrastrando && !editando && (!tactil || menuSeleccion) ? (
        <SeleccionBloqueo
          key={`${rango.u0}-${rango.u1}-${rango.d0}-${rango.d1}`}
          unidades={unidades}
          unidadIds={unidades.slice(rango.u0, rango.u1 + 1).map((x) => x.id)}
          desde={dias[rango.d0]}
          hasta={dias[rango.d1]}
          ayudaTactil={tactil && rango.d0 === rango.d1 && (marca.todasLasCabanas || rango.u0 === rango.u1)}
          onCerrar={() => { setMarca(null); setMenuSeleccion(false); }}
        />
      ) : null}
      {marca && rango && tactil && !menuSeleccion && !arrastrando ? (
        <div role="status" className="fixed bottom-3 left-1/2 z-[35] flex -translate-x-1/2 items-center gap-2 rounded-full bg-slate-900 px-3 py-2 text-xs font-semibold text-white shadow-lg">
          <span>Inicio seleccionado · tocá la fecha final</span>
          <button type="button" className="underline" onClick={() => { setMarca(null); setMenuSeleccion(false); }}>Cancelar</button>
        </div>
      ) : null}
      {editando ? (
        <EditarBloqueo
          key={editando.id}
          bloqueo={editando}
          unidad={unidades.find((x) => x.id === editando.unidad_id)?.nombre ?? editando.unidad_id}
          onCerrar={() => setEditando(null)}
        />
      ) : null}
    </div>
  );
}

function RetencionSenaSheet({ hold, unidad, unidades, onCerrar }: { hold: HoldSena; unidad: string; unidades: Unidad[]; onCerrar: () => void }) {
  const qc = useQueryClient();
  const fechaIngreso = hold.fecha_desde || hold.desde;
  const fechaSalida = hold.fecha_hasta || sumarDias(hold.hasta, 1);
  const [desde, setDesde] = useState(fechaIngreso);
  const [hasta, setHasta] = useState(fechaSalida);
  const [unidadId, setUnidadId] = useState(hold.unidad_id);
  const [editando, setEditando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [cargandoContacto, setCargandoContacto] = useState(false);
  const [consultaId, setConsultaId] = useState(hold.consulta_id || "");
  const [nombreHuesped, setNombreHuesped] = useState(hold.huesped_nombre || "");
  const [telefonoHuesped, setTelefonoHuesped] = useState(hold.telefono || "");
  const [monto, setMonto] = useState(String(Math.round(Number(hold.total_estimado || 0) * 0.5)));
  const [fechaPago, setFechaPago] = useState(new Date().toISOString().slice(0, 10));
  const [metodo, setMetodo] = useState<"transferencia" | "mercadopago">("transferencia");
  const [referencia, setReferencia] = useState("");
  const [verifique, setVerifique] = useState(false);
  const [error, setError] = useState("");
  const refrescar = async () => { await qc.invalidateQueries({ queryKey: ["pms"] }); onCerrar(); };
  const editar = useMutation({
    mutationFn: () => api.patch(`/api/pms/bloqueos/${hold.id}`, { unidad_id: unidadId, desde, hasta: sumarDias(hasta, -1) }),
    onSuccess: refrescar,
    onError: (e) => setError(e instanceof Error ? e.message : "No pude guardar los cambios."),
  });
  const desistir = useMutation({
    mutationFn: () => api.post(`/api/pms/bloqueos/${hold.id}/desistir`, {}),
    onSuccess: refrescar,
    onError: (e) => setError(e instanceof Error ? e.message : "No pude liberar la retención."),
  });
  const guardarContacto = useMutation({
    mutationFn: () => api.post<HoldSena>(`/api/pms/bloqueos/${hold.id}/contacto`, { nombre: nombreHuesped, telefono: telefonoHuesped }),
    onSuccess: async (data) => {
      setConsultaId(data.consulta_id || "");
      setNombreHuesped(data.huesped_nombre || nombreHuesped);
      setTelefonoHuesped(data.telefono || telefonoHuesped);
      setCargandoContacto(false);
      setError("");
      await qc.invalidateQueries({ queryKey: ["pms"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "No pude asociar el huésped con su conversación."),
  });
  const confirmar = useMutation({
    mutationFn: () => api.post(`/api/bandeja/${hold.consulta_id}/confirmar-sena-verificada`, {
      monto: Number(monto), fecha: fechaPago, metodo, referencia, confirmo_acreditacion: verifique,
      enviar_voucher: false,
    }),
    onSuccess: refrescar,
    onError: (e) => setError(e instanceof Error ? e.message : "No pude registrar la seña."),
  });
  const nombre = nombreHuesped || hold.huesped_nombre || "Contacto sin nombre";
  const noches = Math.max(0, Math.round((Date.parse(`${hasta}T12:00:00`) - Date.parse(`${desde}T12:00:00`)) / 86400000));
  return <div className="fixed inset-0 z-[120] flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-labelledby="hold-sena-title">
    <button type="button" className="absolute inset-0 bg-slate-950/65" aria-label="Cerrar" onClick={onCerrar} />
    <section className="relative z-10 max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-rose-200 bg-white p-5 text-slate-900 shadow-2xl">
      <button type="button" onClick={onCerrar} className="absolute right-3 top-3 rounded px-2 py-1 text-xl" aria-label="Cerrar">×</button>
      <p className="text-xs font-bold uppercase tracking-wide text-rose-700">Retención · esperando seña</p>
      <h2 id="hold-sena-title" className="mt-1 pr-8 text-xl font-bold">{nombre}</h2>
      {telefonoHuesped ? <p className="text-sm text-slate-600">WhatsApp: {telefonoHuesped}</p> : null}
      <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm leading-6">
        <p><b>Cabaña:</b> {unidad}</p>
        <p><b>Estadía:</b> {fechaCorta(desde)} al {fechaCorta(hasta)} · {noches} noches</p>
        <p><b>Precio estimado:</b> {dineroLocal(hold.total_estimado || 0)} · <b>Seña 50 %:</b> {dineroLocal(Number(hold.total_estimado || 0) * .5)}</p>
        <p className="text-rose-700"><b>Vence:</b> {hold.expira_en ? new Date(hold.expira_en).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short" }) : "sin vencimiento informado"}</p>
        {consultaId ? <Link className="mt-1 inline-block font-semibold text-blue-700 underline" to={`/admin/pms/bandeja?c=${encodeURIComponent(consultaId)}`}>Abrir conversación de origen</Link> : <p className="font-semibold text-amber-700">Esta retención todavía no tiene huésped ni conversación asociada.</p>}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="tn-admin-btn-secondary justify-center" onClick={() => { setEditando((v) => !v); setConfirmando(false); }}>Corregir cabaña / fechas</button>
        <button className="tn-admin-btn-secondary justify-center" onClick={() => { setCargandoContacto((v) => !v); setEditando(false); setConfirmando(false); }}>Cargar huésped / conversación</button>
        <button className="tn-admin-btn-secondary justify-center" disabled={!consultaId} onClick={() => { setConfirmando((v) => !v); setEditando(false); setCargandoContacto(false); }}>Registrar seña</button>
        <NewReservationDialog
          etiqueta="Crear reserva firme"
          triggerClassName="tn-admin-btn-primary justify-center"
          disabled={!consultaId}
          rangoInicial={{ checkIn: desde, checkOut: hasta, unidadIds: [unidadId] }}
          retencionHold={{ id: hold.id, unidadId, checkIn: desde, checkOut: hasta, huespedId: hold.huesped_id, nombre: nombreHuesped, telefono: telefonoHuesped, adultos: hold.personas || 2, menores: 0, total: hold.total_estimado, documento: hold.huesped_documento, domicilio: hold.huesped_domicilio }}
          onRetencionGuardada={refrescar}
        />
        <button className="justify-center rounded-lg border border-rose-300 px-3 py-2 text-sm font-semibold text-rose-700" onClick={() => { if (window.confirm("¿Confirmás que desistió? Se liberarán estas fechas y la conversación quedará como perdida.")) desistir.mutate(); }}>Desistió · liberar</button>
      </div>
      {cargandoContacto ? <div className="mt-4 space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3">
        <p className="text-sm font-bold">Identificá al huésped y vinculá su conversación</p>
        <label className="block text-sm">Nombre y apellido<input className="mt-1 w-full rounded border p-2" value={nombreHuesped} onChange={(e) => setNombreHuesped(e.target.value)} autoComplete="name" /></label>
        <label className="block text-sm">Celular / WhatsApp<input className="mt-1 w-full rounded border p-2" type="tel" value={telefonoHuesped} onChange={(e) => setTelefonoHuesped(e.target.value)} autoComplete="tel" /></label>
        <p className="text-xs text-slate-600">Buscamos la conversación por el celular. Si no hay una, queda creada la ficha de consulta para poder registrar la reserva y continuar el seguimiento.</p>
        <button className="tn-admin-btn-primary w-full justify-center" disabled={guardarContacto.isPending || nombreHuesped.trim().length < 2 || telefonoHuesped.replace(/\D/g, "").length < 8} onClick={() => guardarContacto.mutate()}>{guardarContacto.isPending ? "Vinculando…" : "Guardar huésped y asociar conversación"}</button>
      </div> : null}
      {editando ? <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border p-3">
        <label className="col-span-2 text-sm">Cabaña<select className="mt-1 w-full rounded border p-2" value={unidadId} onChange={(e) => setUnidadId(e.target.value)}>{unidades.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>
        <label className="text-sm">Ingreso<input className="mt-1 w-full rounded border p-2" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="text-sm">Salida<input className="mt-1 w-full rounded border p-2" type="date" min={desde} value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <button className="tn-admin-btn-primary col-span-2 justify-center" disabled={editar.isPending || !desde || !hasta || hasta <= desde} onClick={() => editar.mutate()}>{editar.isPending ? "Guardando…" : "Guardar cambios de la retención"}</button>
        <p className="col-span-2 text-xs text-slate-500">Actualiza también la unidad y las fechas de la conversación. Si después confirmás la seña, la reserva se crea con estos datos.</p>
      </div> : null}
      {confirmando ? <div className="mt-4 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
        <p className="text-sm font-bold">Confirmá solo después de verificar el ingreso real</p>
        <label className="block text-sm">Monto de seña<input className="mt-1 w-full rounded border p-2" type="number" min="1" value={monto} onChange={(e) => setMonto(e.target.value)} /></label>
        <label className="block text-sm">Fecha del pago<input className="mt-1 w-full rounded border p-2" type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} /></label>
        <label className="block text-sm">Medio<select className="mt-1 w-full rounded border p-2" value={metodo} onChange={(e) => setMetodo(e.target.value as typeof metodo)}><option value="transferencia">Transferencia</option><option value="mercadopago">Mercado Pago</option></select></label>
        <label className="block text-sm">Referencia / comprobante<input className="mt-1 w-full rounded border p-2" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Número de operación" /></label>
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={verifique} onChange={(e) => setVerifique(e.target.checked)} />Verifiqué que la seña ingresó efectivamente.</label>
        <button className="tn-admin-btn-primary w-full justify-center" disabled={confirmar.isPending || !verifique || referencia.trim().length < 3 || Number(monto) <= 0} onClick={() => confirmar.mutate()}>{confirmar.isPending ? "Registrando…" : "Registrar seña y crear reserva confirmada"}</button>
      </div> : null}
      {error ? <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p> : null}
    </section>
  </div>;
}

function dineroLocal(valor: number): string { return Number(valor || 0).toLocaleString("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }); }
