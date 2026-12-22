import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/api/client";
import { cn } from "@/lib/utils";
import { LoadingPanel } from "@/components/ui/feedback";
import { operacionesApi, rangoDeMes } from "@/features/operaciones/api";
import { CalendarioLeyendaCompacta, PmsMonthRack, type DiaMarcador, type RackReserva } from "../components/pms-month-rack";
import { CalendarioVistaDia } from "../components/calendario-vista-dia";
import { CalendarioVistaSemana } from "../components/calendario-vista-semana";
import type { BloqueoRack } from "../components/bloqueo-panel";
import { SelectorMes } from "../components/selector-mes";
import { etiquetaRango, fechasSemanaAncla, sumarDiasIso } from "../components/calendario-fechas";
import { LimpiezaTurnosPanel } from "../components/limpieza-turnos-panel";
import { PmsPanelColapsable } from "../components/pms-panel-colapsable";
import { pmsApi } from "../api/pms-client";
import { filtrarReservasPorCanal, type FiltroCanalReserva } from "../components/reserva-origen";
import { TarifaCeldaModal, type TarifaCeldaContext } from "../components/tarifa-celda-modal";
import { CalendarioEventosMesPanel, claveEventoCalendarioPms } from "../components/calendario-eventos-mes-panel";
import { pasaFiltroEstadoV0, type V0EstadoFiltro } from "@/v0/calendar/v0-reserva-estado";

function mesActual(): string {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
}

type ImportanteItem = {
  fecha?: string;
  fecha_inicio?: string;
  fecha_inicio_comercial?: string;
  fecha_fin?: string;
  titulo?: string;
  nombre?: string;
  descripcion?: string;
  fuente?: string;
  fuente_url?: string;
  tipo?: string;
  estado?: string;
  mostrar_en_calendario?: boolean;
  solo_listado?: boolean;
  id?: string;
  editable_manual?: boolean;
  editable?: boolean;
  dueño_manual?: boolean;
};

function mapTipo(t: string | undefined): DiaMarcador["tipo"] {
  const x = (t || "").toLowerCase();
  if (x.startsWith("vacaciones")) return "temporada";
  if (x.includes("finde") || x.includes("puente")) return "finde_largo";
  if (x.includes("feriado") || x.includes("nacional")) return "feriado";
  if (x.includes("evento") || x.includes("show") || x.includes("festival")) return "evento";
  return "otro";
}

/** Lo que no es una fecha para la grilla: promos de temporada, referencias sin día y lo levantado de internet sin revisar. */
function fueraDeGrilla(it: ImportanteItem): boolean {
  const t = (it.tipo || "").toLowerCase();
  return /^(promo_|referencia|evento_agenda)/.test(t) || it.solo_listado === true || it.mostrar_en_calendario === false;
}

function normalizarBusqueda(s: unknown): string {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
}

function dineroExacto(valor: number): string {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(valor);
}

function variacionCorta(valor: number | null): string {
  if (valor == null) return "s/d";
  return `${valor > 0 ? "+" : ""}${valor}%`;
}

export function PlanificacionScreen({
  mes: mesControlado,
  onMesChange,
  ocultarCanceladas = true,
  periodo = "mes",
  filtroCanal = "",
  anclaDia = null,
  onAnclaChange,
  mostrarTarifas: mostrarTarifasProp = false,
  onMostrarTarifasChange,
  onAbrirEventosManual,
  toolbarExtras,
  visualTheme = "default",
  filtroEstadoV0 = "Todas",
  ocultarBarraSuperior = false,
  ocultarPanelLimpieza = false,
  ocultarFilaEventosMes = false,
  filtroReserva = "",
  mostrarMarcadoresForzado,
}: {
  mes?: string;
  onMesChange?: (mes: string) => void;
  ocultarCanceladas?: boolean;
  periodo?: "mes" | "quincena" | "semana" | "dia";
  filtroCanal?: FiltroCanalReserva;
  anclaDia?: string | null;
  onAnclaChange?: (iso: string | null) => void;
  mostrarTarifas?: boolean;
  onMostrarTarifasChange?: (v: boolean) => void;
  onAbrirEventosManual?: () => void;
  toolbarExtras?: ReactNode;
  visualTheme?: "default" | "v0";
  filtroEstadoV0?: V0EstadoFiltro;
  /** Shell vercel-ui: el mes y toggles viven en la barra compacta exterior */
  ocultarBarraSuperior?: boolean;
  ocultarPanelLimpieza?: boolean;
  /** Shell vercel: eventos + leyenda van en la barra del mes exterior */
  ocultarFilaEventosMes?: boolean;
  /** Filtra las reservas visibles del calendario por nombre, teléfono o código. */
  filtroReserva?: string;
  /** Modo compacto: el shell principal muestra un único control contraído de feriados/eventos. */
  mostrarMarcadoresForzado?: boolean;
} = {}) {
  const navigate = useNavigate();
  const [mesLocal, setMesLocal] = useState(mesActual());
  const mes = mesControlado ?? mesLocal;
  const setMes = onMesChange ?? setMesLocal;
  useEffect(() => {
    if (mesControlado) setMesLocal(mesControlado);
  }, [mesControlado]);
  const [verFeriados, setVerFeriados] = useState(false);
  const [verEventos, setVerEventos] = useState(false);
  const [tarifaCelda, setTarifaCelda] = useState<TarifaCeldaContext | null>(null);
  const [verTarifasLocal, setVerTarifasLocal] = useState(false);
  const mostrarTarifas = onMostrarTarifasChange ? mostrarTarifasProp : verTarifasLocal;
  const setMostrarTarifas = (v: boolean) => {
    if (onMostrarTarifasChange) onMostrarTarifasChange(v);
    else setVerTarifasLocal(v);
  };
  const rango = useMemo(() => rangoDeMes(mes), [mes]);
  const rangoAnual = useMemo(() => {
    const anio = mes.slice(0, 4);
    return { desde: `${anio}-01-01`, hasta: `${anio}-12-31` };
  }, [mes]);
  const fechasVisibles = useMemo(() => {
    const all = rango.fechas;
    const [, mm] = mes.split("-").map(Number);
    const hoy = new Date();
    const enEsteMes = hoy.getFullYear() === Number(mes.slice(0, 4)) && hoy.getMonth() + 1 === mm;
    const hoyIso = enEsteMes
      ? `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`
      : all[0];
    const ancla = (anclaDia && /^\d{4}-\d{2}-\d{2}$/.test(anclaDia.slice(0, 10)) ? anclaDia.slice(0, 10) : null) || hoyIso;

    if (periodo === "mes") return undefined;
    if (periodo === "dia") return [ancla];
    if (periodo === "semana") return fechasSemanaAncla(ancla);
    if (periodo === "quincena") {
      const primera = enEsteMes ? hoy.getDate() <= 15 : true;
      return primera ? all.slice(0, 15) : all.slice(15);
    }
    return undefined;
  }, [rango.fechas, mes, periodo, anclaDia]);

  const etiquetaVista = useMemo(() => {
    if (periodo === "mes") return null;
    const vis = fechasVisibles ?? [];
    return etiquetaRango(vis);
  }, [periodo, fechasVisibles]);

  const rangoLimpieza = useMemo(() => {
    if (fechasVisibles?.length) {
      return { desde: fechasVisibles[0], hasta: fechasVisibles[fechasVisibles.length - 1] };
    }
    return { desde: rango.desde, hasta: rango.hasta };
  }, [fechasVisibles, rango.desde, rango.hasta]);

  const moverAncla = (deltaDias: number) => {
    if (!onAnclaChange) return;
    const vis = fechasVisibles;
    const base = vis?.[0] || rango.desde;
    onAnclaChange(sumarDiasIso(base, deltaDias));
  };

  const unidades = useQuery({
    queryKey: ["pms", "unidades"],
    queryFn: operacionesApi.unidades,
    staleTime: 5 * 60_000,
  });
  const reservas = useQuery({
    queryKey: ["pms", "reservas-plan", rango.desde, rango.hasta],
    queryFn: () => pmsApi.reservas({ desde: rango.desde, hasta: rango.hasta, limite: 500 }),
  });
  const bloqueos = useQuery({
    queryKey: ["pms", "bloqueos", rango.desde, rango.hasta],
    queryFn: () =>
      api.get<{ items: BloqueoRack[] }>(`/api/pms/bloqueos?desde=${rango.desde}&hasta=${rango.hasta}`),
  });
  const reservasAnuales = useQuery({
    queryKey: ["pms", "reservas-plan-anual", rangoAnual.desde, rangoAnual.hasta],
    queryFn: () => pmsApi.reservas({ desde: rangoAnual.desde, hasta: rangoAnual.hasta, limite: 500 }),
  });
  const anioMesAnterior = `${Number(mes.slice(0, 4)) - 1}-${mes.slice(5, 7)}`;
  const rangoMesAnterior = useMemo(() => rangoDeMes(anioMesAnterior), [anioMesAnterior]);
  const reservasMesAnterior = useQuery({
    queryKey: ["pms", "reservas-plan-comparacion", rangoMesAnterior.desde, rangoMesAnterior.hasta],
    queryFn: () => pmsApi.reservas({ desde: rangoMesAnterior.desde, hasta: rangoMesAnterior.hasta, limite: 500 }),
    enabled: periodo === "mes",
    staleTime: 5 * 60_000,
  });
  const inflacionMes = useQuery({
    queryKey: ["pms", "inflacion-interanual-calendario", mes],
    queryFn: () => api.get<{ inflacion?: { interanual?: number | null; mes_texto?: string | null; mes_pedido_texto?: string | null } | null }>(`/api/tarifas/analisis-dia?fecha=${rango.desde}`),
    enabled: periodo === "mes",
    staleTime: 6 * 60 * 60_000,
  });
  const bloqueosAnuales = useQuery({
    queryKey: ["pms", "bloqueos-anuales", rangoAnual.desde, rangoAnual.hasta],
    queryFn: () => api.get<{ items: BloqueoRack[] }>(`/api/pms/bloqueos?desde=${rangoAnual.desde}&hasta=${rangoAnual.hasta}`),
  });
  const agenda = useQuery({
    queryKey: ["pms", "agenda-plan", rango.desde, rango.hasta],
    queryFn: () =>
      api.get<{ items?: ImportanteItem[] }>(
        `/api/programa/calendario-importantes?desde=${rango.desde}&hasta=${rango.hasta}&solo_confirmados=false&liviano=true&vista_pms=true`
      ),
    staleTime: 10 * 60_000,
  });
  const ocultosEv = useQuery({
    queryKey: ["pms", "calendario-eventos-mes", rango.desde, rango.hasta],
    queryFn: () =>
      api.get<{ ocultos?: string[] }>(`/api/pms/calendario/eventos-mes?desde=${rango.desde}&hasta=${rango.hasta}`),
    staleTime: 0,
  });
  const ocultosSet = useMemo(
    () => new Set((ocultosEv.data?.ocultos ?? []).map((x) => x.toLowerCase())),
    [ocultosEv.data]
  );

  const marcadores = useMemo((): DiaMarcador[] => {
    const out: DiaMarcador[] = [];
    for (const it of agenda.data?.items ?? []) {
      if (fueraDeGrilla(it)) continue;
      const clave = claveEventoCalendarioPms({
        tipo: it.tipo,
        titulo: it.titulo || it.nombre,
        fecha_inicio: it.fecha_inicio || it.fecha,
      });
      if (ocultosSet.has(clave.toLowerCase())) continue;
      const tipo = mapTipo(it.tipo);
      if (mostrarMarcadoresForzado === undefined) {
        if ((tipo === "feriado" || tipo === "finde_largo" || tipo === "temporada") && !verFeriados) continue;
        if ((tipo === "evento" || tipo === "otro") && !verEventos) continue;
      } else if (!mostrarMarcadoresForzado) continue;
      const aConfirmar = /estimad|a_confirmar|por_confirmar/.test((it.estado || "").toLowerCase());
      const titulo = (it.titulo || it.nombre || "Agenda")
        .replace(/\s*\((estimado|si confirma edición)\)\s*/gi, " ")
        .trim();
      const iniLegal = (it.fecha_inicio || it.fecha || "").slice(0, 10);
      const ini = tipo === "finde_largo"
        ? (it.fecha_inicio_comercial || iniLegal).slice(0, 10)
        : iniLegal;
      const fin = (it.fecha_fin || it.fecha || ini).slice(0, 10);
      if (!ini) continue;
      if (ini === fin) {
        out.push({ fecha: ini, titulo, tipo, aConfirmar, descripcion: it.descripcion, fuente: it.fuente_url || it.fuente, eventoId: it.id, editableManual: Boolean(it.editable_manual || it.editable || it.dueño_manual) });
        continue;
      }
      // Expandir rango (finde largo) día a día dentro del mes
      const cur = new Date(`${ini}T12:00:00`);
      const end = new Date(`${fin}T12:00:00`);
      while (cur <= end) {
        const f = cur.toISOString().slice(0, 10);
        if (f >= rango.desde && f < rango.hasta) {
          out.push({ fecha: f, titulo, tipo, aConfirmar, descripcion: it.descripcion, fuente: it.fuente_url || it.fuente, eventoId: it.id, editableManual: Boolean(it.editable_manual || it.editable || it.dueño_manual) });
        }
        cur.setDate(cur.getDate() + 1);
      }
    }
    return out;
  }, [agenda.data, verFeriados, verEventos, mostrarMarcadoresForzado, rango.desde, rango.hasta, ocultosSet]);

  const lista = useMemo(() => {
    const raw = (reservas.data?.items ?? []) as RackReserva[];
    const termino = normalizarBusqueda(filtroReserva.trim());
    const buscadas = termino
      ? raw.filter((r) => [r.huesped_nombre, r.huesped_telefono, r.codigo_reserva].some((v) => normalizarBusqueda(v).includes(termino)))
      : raw;
    const canal = filtrarReservasPorCanal(buscadas, filtroCanal);
    if (filtroEstadoV0 === "Todas") return canal;
    return canal.filter((r) => pasaFiltroEstadoV0(r, filtroEstadoV0));
  }, [reservas.data?.items, filtroCanal, filtroEstadoV0, filtroReserva]);

  const unidadesLista = (unidades.data?.unidades ?? []).map((u) => ({ id: u.id, nombre: u.nombre }));
  const resumenMes = useMemo(() => {
    const nochesMes = rango.fechas.length;
    const ids = unidadesLista.map((u) => u.id);
    const cerradas = new Set<string>();
    const comprometidas = new Set<string>();
    const cuentaPorNoche = new Map<string, number>();
    const vendidasPorTipo = { alpina: new Set<string>(), suite: new Set<string>() };
    const cerradasPorTipo = { alpina: new Set<string>(), suite: new Set<string>() };
    const activos = ((reservas.data?.items ?? []) as RackReserva[]).filter((r) => !["cancelada", "no_show", "reprogramar"].includes(r.estado));
    const nochesTarifa: Record<"alpina" | "suite", number> = { alpina: 0, suite: 0 };
    const ingresosTarifa: Record<"alpina" | "suite", number> = { alpina: 0, suite: 0 };
    const desde = rango.desde;
    const hasta = rango.hasta;
    const limiteMes = sumarDiasIso(hasta, 1);
    for (const r of activos) {
      const ini = r.check_in.slice(0, 10) > desde ? r.check_in.slice(0, 10) : desde;
      const fin = r.check_out.slice(0, 10) < limiteMes ? r.check_out.slice(0, 10) : limiteMes;
      const totalNoches = Math.max(1, Math.round((Date.parse(`${r.check_out.slice(0, 10)}T12:00:00Z`) - Date.parse(`${r.check_in.slice(0, 10)}T12:00:00Z`)) / 86400000));
      const parteNoches = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      if (!parteNoches || !ids.includes(r.unidad_id)) continue;
      for (let i = 0; i < parteNoches; i += 1) {
        const key = `${r.unidad_id}|${sumarDiasIso(ini, i)}`;
        comprometidas.add(key);
        cuentaPorNoche.set(key, (cuentaPorNoche.get(key) ?? 0) + 1);
      }
      const uni = unidadesLista.find((u) => u.id === r.unidad_id);
      const grupo: "alpina" | "suite" = `${r.unidad_id} ${uni?.nombre || ""}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      for (let i = 0; i < parteNoches; i += 1) vendidasPorTipo[grupo].add(`${r.unidad_id}|${sumarDiasIso(ini, i)}`);
      let totalArs = Number(r.precio_total || 0);
      if ((r.moneda || "ARS").toUpperCase() === "USD") totalArs *= Number(r.cotizacion_usd_ars || 0);
      if (totalArs > 0) {
        nochesTarifa[grupo] += parteNoches;
        ingresosTarifa[grupo] += (totalArs / totalNoches) * parteNoches;
      }
    }
    for (const b of bloqueos.data?.items ?? []) {
      if (b.tipo === "hold_pre_reserva" || !ids.includes(b.unidad_id)) continue;
      const ini = b.desde > desde ? b.desde : desde;
      const finBloqueo = sumarDiasIso(b.hasta, 1);
      const fin = finBloqueo < limiteMes ? finBloqueo : limiteMes;
      const n = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      const uni = unidadesLista.find((u) => u.id === b.unidad_id);
      const grupo: "alpina" | "suite" = `${uni?.nombre || ""}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      for (let i = 0; i < n; i += 1) {
        const key = `${b.unidad_id}|${sumarDiasIso(ini, i)}`;
        cerradas.add(key);
        cerradasPorTipo[grupo].add(key);
      }
    }
    for (const b of bloqueos.data?.items ?? []) {
      if (b.tipo !== "hold_pre_reserva" || !ids.includes(b.unidad_id)) continue;
      const ini = b.desde > desde ? b.desde : desde;
      const finBloqueo = sumarDiasIso(b.hasta, 1);
      const fin = finBloqueo < limiteMes ? finBloqueo : limiteMes;
      const n = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      for (let i = 0; i < n; i += 1) comprometidas.add(`${b.unidad_id}|${sumarDiasIso(ini, i)}`);
    }
    const capacidad = Math.max(0, ids.length * nochesMes - cerradas.size);
    const ocupadas = [...comprometidas].filter((x) => !cerradas.has(x)).length;
    const libre = Math.max(0, capacidad - ocupadas);
    const sobrevendidas = [...cuentaPorNoche.values()].reduce((sum, n) => sum + Math.max(0, n - 1), 0);
    return {
      capacidad, ocupadas, libre, sobrevendidas,
      porcentaje: capacidad ? Math.round((ocupadas / capacidad) * 100) : 0,
      recaudacion: ingresosTarifa.alpina + ingresosTarifa.suite,
      recaudacionAlpina: ingresosTarifa.alpina,
      recaudacionSuite: ingresosTarifa.suite,
      alpina: nochesTarifa.alpina ? ingresosTarifa.alpina / nochesTarifa.alpina : null,
      suite: nochesTarifa.suite ? ingresosTarifa.suite / nochesTarifa.suite : null,
      alpinaVendidas: [...vendidasPorTipo.alpina].filter((x) => !cerradas.has(x)).length,
      suiteVendidas: [...vendidasPorTipo.suite].filter((x) => !cerradas.has(x)).length,
      alpinaPosibles: Math.max(0, [...new Set(unidadesLista.filter((u) => !u.nombre.toLowerCase().includes("suite")).map((u) => u.id))].length * nochesMes - cerradasPorTipo.alpina.size),
      suitePosibles: Math.max(0, [...new Set(unidadesLista.filter((u) => u.nombre.toLowerCase().includes("suite")).map((u) => u.id))].length * nochesMes - cerradasPorTipo.suite.size),
    };
  }, [rango.desde, rango.hasta, rango.fechas.length, reservas.data?.items, bloqueos.data?.items, unidadesLista]);

  const comparacionMes = useMemo(() => {
    const sumas = { alpina: { ars: 0, noches: 0 }, suite: { ars: 0, noches: 0 } };
    for (const r of (reservasMesAnterior.data?.items ?? []) as RackReserva[]) {
      if (["cancelada", "no_show", "reprogramar"].includes(r.estado)) continue;
      const unidad = unidadesLista.find((u) => u.id === r.unidad_id);
      const tipo: "alpina" | "suite" = `${r.unidad_id} ${unidad?.nombre || ""}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      const nochesEstadia = Math.max(1, Math.round((Date.parse(`${r.check_out.slice(0, 10)}T12:00:00Z`) - Date.parse(`${r.check_in.slice(0, 10)}T12:00:00Z`)) / 86400000));
      const ini = r.check_in.slice(0, 10) > rangoMesAnterior.desde ? r.check_in.slice(0, 10) : rangoMesAnterior.desde;
      const fin = r.check_out.slice(0, 10) < sumarDiasIso(rangoMesAnterior.hasta, 1) ? r.check_out.slice(0, 10) : sumarDiasIso(rangoMesAnterior.hasta, 1);
      const noches = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      let totalArs = Number(r.precio_total || 0);
      if ((r.moneda || "ARS").toUpperCase() === "USD") totalArs *= Number(r.cotizacion_usd_ars || 0);
      if (noches > 0 && totalArs > 0) {
        sumas[tipo].ars += totalArs / nochesEstadia * noches;
        sumas[tipo].noches += noches;
      }
    }
    const pct = (actual: number | null, anterior: number | null) => actual != null && anterior != null && anterior > 0 ? Math.round((actual / anterior - 1) * 100) : null;
    const alpina = sumas.alpina.noches ? sumas.alpina.ars / sumas.alpina.noches : null;
    const suite = sumas.suite.noches ? sumas.suite.ars / sumas.suite.noches : null;
    return {
      alpinaPct: pct(resumenMes.alpina, alpina),
      suitePct: pct(resumenMes.suite, suite),
      alpinaAnterior: alpina,
      suiteAnterior: suite,
      ipc: inflacionMes.data?.inflacion?.interanual ?? null,
      ipcHasta: inflacionMes.data?.inflacion?.mes_texto ?? inflacionMes.data?.inflacion?.mes_pedido_texto ?? null,
    };
  }, [reservasMesAnterior.data?.items, unidadesLista, rangoMesAnterior.desde, rangoMesAnterior.hasta, resumenMes.alpina, resumenMes.suite, inflacionMes.data]);

  const resumenAnual = useMemo(() => {
    const ids = unidadesLista.map((u) => u.id);
    const disponiblesCerrados = new Set<string>();
    const ventas = new Map<string, number>();
    const porTipo = { alpina: new Set<string>(), suite: new Set<string>() };
    const recaudacion = { alpina: 0, suite: 0 };
    const cerradasPorTipo = { alpina: new Set<string>(), suite: new Set<string>() };
    const maxFin = sumarDiasIso(rangoAnual.hasta, 1);
    const dias = Math.round((Date.parse(`${maxFin}T12:00:00Z`) - Date.parse(`${rangoAnual.desde}T12:00:00Z`)) / 86400000);
    const activas = ((reservasAnuales.data?.items ?? []) as RackReserva[]).filter((r) => !["cancelada", "no_show", "reprogramar"].includes(r.estado));
    for (const r of activas) {
      if (!ids.includes(r.unidad_id)) continue;
      const unidad = unidadesLista.find((u) => u.id === r.unidad_id);
      const tipo = `${unidad?.nombre || ""}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      const ini = r.check_in.slice(0, 10) > rangoAnual.desde ? r.check_in.slice(0, 10) : rangoAnual.desde;
      const fin = r.check_out.slice(0, 10) < maxFin ? r.check_out.slice(0, 10) : maxFin;
      const n = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      const nochesEstadia = Math.max(1, Math.round((Date.parse(`${r.check_out.slice(0, 10)}T12:00:00Z`) - Date.parse(`${r.check_in.slice(0, 10)}T12:00:00Z`)) / 86400000));
      let totalArs = Number(r.precio_total || 0);
      if ((r.moneda || "ARS").toUpperCase() === "USD") totalArs *= Number(r.cotizacion_usd_ars || 0);
      if (n > 0 && totalArs > 0) recaudacion[tipo] += (totalArs / nochesEstadia) * n;
      for (let i = 0; i < n; i += 1) {
        const key = `${r.unidad_id}|${sumarDiasIso(ini, i)}`;
        ventas.set(key, (ventas.get(key) ?? 0) + 1);
        porTipo[tipo].add(key);
      }
    }
    for (const b of bloqueosAnuales.data?.items ?? []) {
      if (b.tipo === "hold_pre_reserva" || !ids.includes(b.unidad_id)) continue;
      const ini = b.desde > rangoAnual.desde ? b.desde : rangoAnual.desde;
      const finB = sumarDiasIso(b.hasta, 1);
      const fin = finB < maxFin ? finB : maxFin;
      const unidad = unidadesLista.find((u) => u.id === b.unidad_id);
      const tipo = `${unidad?.nombre || ""}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      const n = Math.max(0, Math.round((Date.parse(`${fin}T12:00:00Z`) - Date.parse(`${ini}T12:00:00Z`)) / 86400000));
      for (let i = 0; i < n; i += 1) {
        const key = `${b.unidad_id}|${sumarDiasIso(ini, i)}`;
        disponiblesCerrados.add(key);
        cerradasPorTipo[tipo].add(key);
      }
    }
    const totalesTipo = { alpina: 0, suite: 0 };
    const posiblesTipo = { alpina: 0, suite: 0 };
    for (const u of unidadesLista) {
      const tipo = `${u.nombre}`.toLowerCase().includes("suite") ? "suite" : "alpina";
      posiblesTipo[tipo] += dias;
    }
    const ventasAbiertas = [...ventas.entries()].filter(([key]) => !disponiblesCerrados.has(key));
    const ocupadas = ventasAbiertas.filter(([, cantidad]) => cantidad > 0).length;
    const vendidas = ventasAbiertas.reduce((sum, [, cantidad]) => sum + cantidad, 0);
    const sobrevendidas = ventasAbiertas.reduce((sum, [, n]) => sum + Math.max(0, n - 1), 0);
    posiblesTipo.alpina -= cerradasPorTipo.alpina.size;
    posiblesTipo.suite -= cerradasPorTipo.suite.size;
    // Las noches vendidas por tipo se limitan a días del año y excluyen cierres no vendibles.
    for (const key of porTipo.alpina) if (!disponiblesCerrados.has(key)) totalesTipo.alpina += Math.min(1, ventas.get(key) ?? 0);
    for (const key of porTipo.suite) if (!disponiblesCerrados.has(key)) totalesTipo.suite += Math.min(1, ventas.get(key) ?? 0);
    const cerradas = disponiblesCerrados.size;
    const posibles = Math.max(0, ids.length * dias - cerradas);
    return { posibles, ocupadas, vendidas, porcentaje: posibles ? Math.round((ocupadas / posibles) * 100) : 0, sobrevendidas, alpina: totalesTipo.alpina, suite: totalesTipo.suite, recaudacion: recaudacion.alpina + recaudacion.suite, recaudacionAlpina: recaudacion.alpina, recaudacionSuite: recaudacion.suite, posiblesAlpina: Math.max(0, posiblesTipo.alpina), posiblesSuite: Math.max(0, posiblesTipo.suite) };
  }, [reservasAnuales.data?.items, bloqueosAnuales.data?.items, rangoAnual.desde, rangoAnual.hasta, unidadesLista]);

  const loading = unidades.isLoading || reservas.isLoading;
  if (loading) return <LoadingPanel label="Planificación mensual" />;

  if (unidades.error) {
    return (
      <section className="tn-admin-panel rounded-xl border border-rose-200 bg-white p-4 text-sm text-slate-700" role="alert">
        <strong className="text-rose-700">No se pudieron cargar las unidades del calendario.</strong>
        <p className="mt-1 text-xs text-slate-500">{unidades.error instanceof Error ? unidades.error.message : "Revisá la conexión con el servidor."}</p>
        <button type="button" className="tn-admin-btn-secondary mt-3" onClick={() => void unidades.refetch()}>Reintentar</button>
      </section>
    );
  }

  const abrir = (id: string) => navigate(`/admin/pms/reservas/${id}`);

  return (
    <div
      className={cn(
        visualTheme === "v0" ? "tn-planificacion-screen" : "tn-planificacion-screen",
        ocultarFilaEventosMes ? "space-y-0" : "space-y-1.5"
      )}
    >
      {!ocultarBarraSuperior ? (
      <div className="tn-calendar-toolbar flex flex-wrap items-center justify-start gap-1">
        {periodo === "mes" ? <SelectorMes className="tn-calendar-month" mes={mes} onChange={setMes} /> : null}
        {(periodo === "dia" || periodo === "semana") && onAnclaChange ? (
          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/80 px-1 py-0.5">
            <button
              type="button"
              className="tn-admin-btn-secondary !min-h-8 !px-2 text-sm"
              aria-label={periodo === "dia" ? "Día anterior" : "Semana anterior"}
              onClick={() => moverAncla(periodo === "dia" ? -1 : -7)}
            >
              ←
            </button>
            <span className="min-w-[9rem] px-1 text-center text-xs font-semibold text-slate-200">{etiquetaVista}</span>
            <button
              type="button"
              className="tn-admin-btn-secondary !min-h-8 !px-2 text-sm"
              aria-label={periodo === "dia" ? "Día siguiente" : "Semana siguiente"}
              onClick={() => moverAncla(periodo === "dia" ? 1 : 7)}
            >
              →
            </button>
          </div>
        ) : null}
        {periodo === "mes" && !ocultarFilaEventosMes ? (
          <details className="group relative">
            <summary className="flex min-h-7 list-none cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-[9px] font-semibold text-slate-700 shadow-sm [&::-webkit-details-marker]:hidden" title="Mostrar u ocultar feriados y eventos"><CalendarDays className="h-3 w-3" aria-hidden />Eventos<ChevronDown className="h-3 w-3 transition group-open:rotate-180" aria-hidden /></summary>
            <div className="absolute left-0 top-8 z-30 flex max-h-[70dvh] w-[min(92vw,26rem)] flex-col gap-2 overflow-auto rounded-xl border border-slate-200 bg-white p-3 text-slate-800 shadow-xl sm:w-[min(60vw,34rem)]">
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={verFeriados} onChange={(e) => setVerFeriados(e.target.checked)} /> Feriados y temporada</label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={verEventos} onChange={(e) => setVerEventos(e.target.checked)} /> Eventos</label>
              {onAbrirEventosManual ? <CalendarioEventosMesPanel desde={rango.desde} hasta={rango.hasta} mes={mes} onNuevoEvento={onAbrirEventosManual} compacto /> : null}
              <CalendarioLeyendaCompacta mostrarMarcadores={verFeriados || verEventos} mostrarTarifas={mostrarTarifas} />
            </div>
          </details>
        ) : null}
        {toolbarExtras}
      {!onMostrarTarifasChange ? (
          <label className="flex cursor-pointer items-center gap-1 text-[9px] text-slate-600">
            <input type="checkbox" checked={mostrarTarifas} onChange={(e) => setMostrarTarifas(e.target.checked)} />
            $/noche
          </label>
        ) : null}
      </div>
      ) : null}
      {filtroReserva.trim() ? (
        <p className="px-1 text-xs text-slate-400" role="status">
          {lista.length
            ? `${lista.length} reserva(s) encontrada(s) para «${filtroReserva.trim()}» en ${mes}.`
            : `No hay reservas para «${filtroReserva.trim()}» en ${mes}.`}
        </p>
      ) : null}
      {periodo === "dia" && fechasVisibles?.[0] ? (
        <CalendarioVistaDia
          dia={fechasVisibles[0]}
          unidades={unidadesLista}
          reservas={lista}
          incluirCanceladas={!ocultarCanceladas}
          onAbrirReserva={abrir}
          mostrarTarifas={mostrarTarifas}
        />
      ) : periodo === "semana" && fechasVisibles?.length ? (
        <CalendarioVistaSemana
          dias={fechasVisibles}
          unidades={unidadesLista}
          reservas={lista}
          incluirCanceladas={!ocultarCanceladas}
          onAbrirReserva={abrir}
          mostrarTarifas={mostrarTarifas}
        />
      ) : (
        <>
          {periodo === "mes" ? <>
            <div className="grid grid-cols-3 gap-1 px-0.5 pb-0.5">
            <section className="flex h-8 min-w-0 flex-col justify-center overflow-hidden rounded border border-slate-200 bg-white px-1 text-slate-800 shadow-sm sm:px-1.5" aria-label="Ocupación y recaudación del complejo" title={`Recaudación estimada por estadías: mes ${dineroExacto(resumenMes.recaudacion)}; año ${dineroExacto(resumenAnual.recaudacion)}. Ocupación mes ${resumenMes.ocupadas} de ${resumenMes.capacidad}; año ${resumenAnual.ocupadas} de ${resumenAnual.posibles}.`}>
              <span className="truncate text-[7px] font-semibold uppercase leading-[9px] text-slate-600 sm:text-[8px]">Complejo · ocupación / recaudación</span>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Mes {resumenMes.ocupadas}/{resumenMes.capacidad} · {resumenMes.porcentaje}% · {dineroExacto(resumenMes.recaudacion)}</p>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Año {resumenAnual.ocupadas}/{resumenAnual.posibles} · {resumenAnual.porcentaje}% · {dineroExacto(resumenAnual.recaudacion)}</p>
            </section>
            <section className="flex h-8 min-w-0 flex-col justify-center overflow-hidden rounded border border-slate-200 bg-white px-1 text-slate-800 shadow-sm sm:px-1.5" aria-label="Alpina: tarifa promedio, comparación interanual e inflación" title={`Alpina · tarifa promedio mes ${resumenMes.alpina == null ? "sin datos" : dineroExacto(resumenMes.alpina) + "/noche"}; año anterior ${comparacionMes.alpinaAnterior == null ? "sin datos" : dineroExacto(comparacionMes.alpinaAnterior) + "/noche"}; variación ${variacionCorta(comparacionMes.alpinaPct)}. IPC interanual ${comparacionMes.ipc == null ? "no disponible" : `${comparacionMes.ipc}%`}${comparacionMes.ipcHasta ? ` al ${comparacionMes.ipcHasta}` : ""}. Recaudación mes ${dineroExacto(resumenMes.recaudacionAlpina)}; año ${dineroExacto(resumenAnual.recaudacionAlpina)}. Noches ocupadas mes ${resumenMes.alpinaVendidas}/${resumenMes.alpinaPosibles}; año ${resumenAnual.alpina}/${resumenAnual.posiblesAlpina}.`}>
              <span className="truncate text-[7px] font-semibold uppercase leading-[9px] text-slate-600 sm:text-[8px]">Alpina · prom. ${resumenMes.alpina == null ? "—" : Math.round(resumenMes.alpina).toLocaleString("es-AR")}/n · {variacionCorta(comparacionMes.alpinaPct)} · IPC {comparacionMes.ipc == null ? "—" : `${comparacionMes.ipc}%`}</span>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Mes {resumenMes.alpinaVendidas}/{resumenMes.alpinaPosibles} · {resumenMes.alpinaPosibles ? Math.round((resumenMes.alpinaVendidas / resumenMes.alpinaPosibles) * 100) : 0}% · {dineroExacto(resumenMes.recaudacionAlpina)}</p>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Año {resumenAnual.alpina}/{resumenAnual.posiblesAlpina} · {resumenAnual.posiblesAlpina ? Math.round((resumenAnual.alpina / resumenAnual.posiblesAlpina) * 100) : 0}% · {dineroExacto(resumenAnual.recaudacionAlpina)}</p>
            </section>
            <section className="flex h-8 min-w-0 flex-col justify-center overflow-hidden rounded border border-slate-200 bg-white px-1 text-slate-800 shadow-sm sm:px-1.5" aria-label="Suite: tarifa promedio, comparación interanual e inflación" title={`Suite · tarifa promedio mes ${resumenMes.suite == null ? "sin datos" : dineroExacto(resumenMes.suite) + "/noche"}; año anterior ${comparacionMes.suiteAnterior == null ? "sin datos" : dineroExacto(comparacionMes.suiteAnterior) + "/noche"}; variación ${variacionCorta(comparacionMes.suitePct)}. IPC interanual ${comparacionMes.ipc == null ? "no disponible" : `${comparacionMes.ipc}%`}${comparacionMes.ipcHasta ? ` al ${comparacionMes.ipcHasta}` : ""}. Recaudación mes ${dineroExacto(resumenMes.recaudacionSuite)}; año ${dineroExacto(resumenAnual.recaudacionSuite)}. Noches ocupadas mes ${resumenMes.suiteVendidas}/${resumenMes.suitePosibles}; año ${resumenAnual.suite}/${resumenAnual.posiblesSuite}.`}>
              <span className="truncate text-[7px] font-semibold uppercase leading-[9px] text-slate-600 sm:text-[8px]">Suite · prom. ${resumenMes.suite == null ? "—" : Math.round(resumenMes.suite).toLocaleString("es-AR")}/n · {variacionCorta(comparacionMes.suitePct)} · IPC {comparacionMes.ipc == null ? "—" : `${comparacionMes.ipc}%`}</span>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Mes {resumenMes.suiteVendidas}/{resumenMes.suitePosibles} · {resumenMes.suitePosibles ? Math.round((resumenMes.suiteVendidas / resumenMes.suitePosibles) * 100) : 0}% · {dineroExacto(resumenMes.recaudacionSuite)}</p>
              <p className="whitespace-nowrap text-[7px] font-bold leading-[9px] sm:text-[8px]">Año {resumenAnual.suite}/{resumenAnual.posiblesSuite} · {resumenAnual.posiblesSuite ? Math.round((resumenAnual.suite / resumenAnual.posiblesSuite) * 100) : 0}% · {dineroExacto(resumenAnual.recaudacionSuite)}</p>
            </section>
            </div>
          </> : null}
          <PmsMonthRack
          mes={mes}
          unidades={unidadesLista}
          reservas={lista}
          incluirCanceladas={!ocultarCanceladas}
          onAbrirReserva={abrir}
          marcadores={marcadores}
          mostrarMarcadores={mostrarMarcadoresForzado ?? (verFeriados || verEventos)}
          bloqueos={bloqueos.data?.items ?? []}
          fechasOverride={fechasVisibles}
          mostrarTarifas={mostrarTarifas}
          onTarifaClick={(ctx) => setTarifaCelda(ctx)}
          visualTheme={visualTheme}
        />
        </>
      )}
      <TarifaCeldaModal
        open={!!tarifaCelda}
        onOpenChange={(v) => {
          if (!v) setTarifaCelda(null);
        }}
        ctx={tarifaCelda}
        mes={mes}
      />
      {!ocultarPanelLimpieza ? (
      <PmsPanelColapsable titulo="Limpieza (entradas y salidas)" abiertoMovil={false}>
        <LimpiezaTurnosPanel
          reservas={lista}
          unidades={unidadesLista}
          desde={rangoLimpieza.desde}
          hasta={rangoLimpieza.hasta}
          incluirCanceladas={!ocultarCanceladas}
          onAbrirReserva={abrir}
        />
      </PmsPanelColapsable>
      ) : null}
    </div>
  );
}
