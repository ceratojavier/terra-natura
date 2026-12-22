import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { CalendarCheck, Copy, DollarSign, ExternalLink, FileText, Lock, MessageCircle, Moon, Unlock, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/api/client";
import { OpcionesSelect } from "@/components/opciones-select";
import { fechaCorta } from "@/features/operaciones/api";
import { NewReservationDialog } from "@/features/operaciones/new-reservation-dialog";
import { parseMoney } from "@/features/operaciones/pagos";
import { waMeUrl } from "./wa-link";

export type BloqueoRack = {
  id: string;
  unidad_id: string;
  desde: string;
  hasta: string;
  motivo: string;
  nota: string;
  tipo: string;
  expira_en?: string | null;
  consulta_id?: string | null;
  conversacion_id?: string | null;
  huesped_nombre?: string | null;
  telefono?: string | null;
  fecha_desde?: string | null;
  fecha_hasta?: string | null;
  personas?: number | null;
  precio_noche?: number | null;
  total_estimado?: number | null;
};

type Unidad = { id: string; nombre: string };

type RespuestaLote = {
  creados: BloqueoRack[];
  salteadas: Array<{ unidad: string; noches: string[] }>;
};

const campo = "mt-1 block w-full rounded-lg border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

function dineroExacto(valor: number): string {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(Number(valor) || 0);
}

function noches(desde: string, hasta: string): number {
  if (!desde || !hasta || hasta < desde) return 0;
  return Math.round((Date.parse(`${hasta}T12:00:00`) - Date.parse(`${desde}T12:00:00`)) / 86_400_000) + 1;
}

function diaSiguiente(fecha: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return "";
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["pms", "bloqueos"] });
    void qc.invalidateQueries({ queryKey: ["pms", "reservas-plan"] });
  };
}

/** Hoja fija abajo (celular) o tarjeta abajo a la derecha (PC), así no se pierde al hacer scroll. */
function Hoja({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: ReactNode }) {
  return createPortal((
    <div className="fixed inset-x-0 bottom-0 z-40 max-h-[80vh] overflow-y-auto rounded-t-2xl border border-slate-600 bg-slate-900 p-3 shadow-2xl md:inset-x-auto md:bottom-4 md:right-4 md:w-[26rem] md:rounded-2xl">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-bold text-slate-100">{titulo}</p>
        <button type="button" className="rounded p-1 text-slate-400 hover:bg-slate-800" onClick={onCerrar} aria-label="Cerrar">
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  ), document.body);
}

export function SeleccionBloqueo({
  unidades,
  unidadIds,
  desde: desde0,
  hasta: hasta0,
  adultosIniciales = 2,
  menoresIniciales = 0,
  precioNocheInicial = "",
  consultaId,
  telefono,
  nombre,
  ayudaTactil,
  onCerrar,
}: {
  unidades: Unidad[];
  unidadIds: string[];
  desde: string;
  hasta: string;
  adultosIniciales?: number;
  menoresIniciales?: number;
  precioNocheInicial?: string;
  consultaId?: string;
  telefono?: string | null;
  nombre?: string | null;
  ayudaTactil: boolean;
  onCerrar: () => void;
}) {
  const refrescar = useRefrescar();
  const qc = useQueryClient();
  const [sel, setSel] = useState<string[]>(unidadIds);
  const [desde, setDesde] = useState(desde0);
  const [hasta, setHasta] = useState(hasta0);
  const [motivo, setMotivo] = useState("vacaciones");
  const [nota, setNota] = useState("");
  const [accion, setAccion] = useState<"menu" | "tarifa" | "minimo" | "bloqueo" | "enlace">("menu");
  const [precio, setPrecio] = useState("");
  const [minNoches, setMinNoches] = useState(2);
  const [nombreMinimo, setNombreMinimo] = useState("Estadía mínima");
  const [adultos, setAdultos] = useState(adultosIniciales);
  const [menores, setMenores] = useState(menoresIniciales);
  const [edadesMenores, setEdadesMenores] = useState("");
  const [porNoche, setPorNoche] = useState(precioNocheInicial);
  const [precioNocheEditado, setPrecioNocheEditado] = useState(Boolean(precioNocheInicial));
  const [modoImporte, setModoImporte] = useState<"noche" | "total">("noche");
  const [totalManual, setTotalManual] = useState("");
  const [tipoPromocion, setTipoPromocion] = useState<"ninguna" | "noches" | "descuento">("ninguna");
  // Keep editable numeric fields as text while typing: clamping each keystroke
  // turns replacing a value (for example 8 -> 6) into surprising results on mobile.
  const [nochesCobradas, setNochesCobradas] = useState("1");
  const [descuentoPorcentaje, setDescuentoPorcentaje] = useState("10");
  const [porcentajeSena, setPorcentajeSena] = useState(50);
  const [montoSena, setMontoSena] = useState("");
  const [senaEditada, setSenaEditada] = useState(false);
  const [enlaceCreado, setEnlaceCreado] = useState<{ reserva_id?: string; pagina_senia: string; total: number; sena: number; noches: number; reservas: number } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [envioLinkMensaje, setEnvioLinkMensaje] = useState("");
  const [waFallback, setWaFallback] = useState<string | null>(null);
  const cuerpo = { unidad_ids: sel, desde, hasta };

  const bloquear = useMutation({
    mutationFn: () => api.post<RespuestaLote>("/api/pms/bloqueos", { ...cuerpo, motivo, nota: nota || null }),
    onSuccess: refrescar,
  });
  const liberar = useMutation({
    mutationFn: () => api.post<{ noches_liberadas: number }>("/api/pms/bloqueos/quitar", cuerpo),
    onSuccess: refrescar,
  });
  const tarifa = useMutation({
    mutationFn: () => api.post("/api/config/tarifas/override-lote", {
      unidad_ids: sel,
      desde,
      hasta,
      modo: "precio",
      precio_noche_ars: parseMoney(precio),
      porcentaje: null,
    }),
    onSuccess: () => {
      void refrescar();
      void qc.invalidateQueries({ queryKey: ["operaciones", "tarifas"] });
      setAccion("menu");
    },
  });
  const minimo = useMutation({
    mutationFn: async () => {
      const actual = await api.get<{ activo?: boolean; rangos_fechas?: Array<Record<string, unknown>> }>("/api/v1/rules/min-stay");
      const rangos = actual.rangos_fechas ?? [];
      return api.put("/api/v1/rules/min-stay", {
        ...actual,
        activo: true,
        rangos_fechas: [...rangos.filter((r) => !(r.desde === desde && r.hasta === hasta && JSON.stringify(r.unidades ?? null) === JSON.stringify(sel))), {
          nombre: nombreMinimo.trim() || "Estadía mínima",
          desde,
          hasta,
          min_noches: minNoches,
          prioridad: 50,
          unidades: sel,
        }],
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["pms", "calendario", "min-noches"] });
      void qc.invalidateQueries({ queryKey: ["tarifas", "min-stay"] });
      setAccion("menu");
    },
  });

  const n = noches(desde, hasta);
  const listo = sel.length > 0 && n > 0;
  const cantidadNochesGrupo = Math.max(1, n * sel.length);
  const nochesPagables = Math.max(1, Math.min(Math.max(1, n), Number(nochesCobradas) || 1));
  const descuentoAplicado = Math.max(0, Math.min(100, Number(String(descuentoPorcentaje).replace(",", ".")) || 0));
  const factorPromocion = tipoPromocion === "noches"
    ? nochesPagables / Math.max(1, n)
    : tipoPromocion === "descuento"
      ? Math.max(0, 1 - descuentoAplicado / 100)
      : 1;
  useEffect(() => {
    if (tipoPromocion === "noches" && n > 0) {
      setNochesCobradas((actual) => String(Math.max(1, Math.min(n, Number(actual) || 1))));
    }
  }, [n, tipoPromocion]);
  const tarifasRango = useQuery({
    queryKey: ["operaciones", "tarifas", "link-senia", desde, hasta, [...sel].sort().join(",")],
    enabled: accion === "enlace" && listo,
    staleTime: 60_000,
    queryFn: () => api.get<{ unidades: Array<{ unidad_id: string; unidad_nombre: string; dias: Array<{ fecha: string; precio_noche_ars: number; manual?: boolean }> }> }>(`/api/config/tarifas/calendario?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`),
  });
  const preciosPorNoche = (tarifasRango.data?.unidades ?? [])
    .filter((unidad) => sel.includes(unidad.unidad_id))
    .flatMap((unidad) => unidad.dias.filter((dia) => dia.fecha >= desde && dia.fecha <= hasta).map((dia) => ({ ...dia, unidad: unidad.unidad_nombre })));
  const preciosUnicos = [...new Set(preciosPorNoche.map((dia) => Number(dia.precio_noche_ars)).filter((precio) => precio > 0))];
  const tarifaPromedioSugerida = preciosPorNoche.length
    ? preciosPorNoche.reduce((suma, dia) => suma + Number(dia.precio_noche_ars || 0), 0) / preciosPorNoche.length
    : null;
  const tarifaVariable = preciosUnicos.length > 1;
  const tarifasFaltantes = tarifasRango.isSuccess && preciosPorNoche.length < sel.length * n;
  useEffect(() => {
    if (precioNocheEditado || precioNocheInicial || tarifaPromedioSugerida == null) return;
    setPorNoche(String(Math.round(tarifaPromedioSugerida)));
  }, [precioNocheEditado, precioNocheInicial, tarifaPromedioSugerida]);
  const totalCalculado = Math.max(0, Math.round((parseMoney(porNoche) ?? 0) * cantidadNochesGrupo * factorPromocion));
  const totalLink = Math.max(0, modoImporte === "total" ? (parseMoney(totalManual) ?? 0) : totalCalculado);
  const precioNocheEfectivo = cantidadNochesGrupo ? totalLink / cantidadNochesGrupo : 0;
  const precioBaseParaApi = modoImporte === "total" && factorPromocion > 0
    ? totalLink / (cantidadNochesGrupo * factorPromocion)
    : parseMoney(porNoche) ?? 0;
  useEffect(() => {
    if (!senaEditada) setMontoSena(String(Math.round(totalLink * porcentajeSena / 100)));
  }, [totalLink, porcentajeSena, senaEditada]);
  const linkReserva = useMutation({
    mutationFn: () => api.post<{ reserva_id: string; pagina_senia: string; total: number; sena: number; noches: number; reservas: number }>("/api/pms/reservas/link-senia", {
      unidad_ids: sel, check_in: desde, check_out: diaSiguiente(hasta), precio_noche: precioBaseParaApi, total_estadia: totalLink,
      tipo_promocion: modoImporte === "total" ? "ninguna" : tipoPromocion,
      noches_cobradas: modoImporte !== "total" && tipoPromocion === "noches" ? nochesPagables : null,
      descuento_porcentaje: modoImporte !== "total" && tipoPromocion === "descuento" ? descuentoAplicado : 0, adultos, menores,
      edades_menores: edadesMenores.split(/[ ,]+/).filter(Boolean).map(Number), sena_porcentaje: porcentajeSena, sena_monto: parseMoney(montoSena),
      consulta_id: consultaId || null,
    }),
    onSuccess: (data) => { setEnlaceCreado(data); setCopiado(false); void refrescar(); },
  });
  const enviarLink = useMutation({
    mutationFn: () => api.post<{ enviado?: boolean; wa_link?: string; motivo?: string }>(`/api/bandeja/${encodeURIComponent(consultaId || "")}/enviar`, {
      texto: `Hola${nombre ? ` ${nombre.split(" ")[0]}` : ""}, completá tus datos de la estadía y adjuntá el comprobante de la seña en este formulario: ${enlaceCreado?.pagina_senia}`,
      fotos: false,
    }),
    onSuccess: async (resultado) => {
      if (resultado.enviado) {
        setEnvioLinkMensaje("Formulario enviado por WhatsApp y guardado en esta conversación.");
        setWaFallback(null);
        if (enlaceCreado?.reserva_id) await api.post(`/api/reservas/${encodeURIComponent(enlaceCreado.reserva_id)}/flujo-reserva/marcar`, { etapa: "formulario" });
      } else {
        setEnvioLinkMensaje(resultado.motivo || "El programa no pudo enviarlo directamente; abrí WhatsApp para terminar el envío.");
        setWaFallback(resultado.wa_link || null);
      }
    },
    onError: (error) => {
      setEnvioLinkMensaje(error instanceof Error ? error.message : "No pude enviar el formulario desde la bandeja.");
      const base = waMeUrl(telefono);
      if (base && enlaceCreado) {
        setWaFallback(`${base}?text=${encodeURIComponent(`Hola${nombre ? ` ${nombre.split(" ")[0]}` : ""}, completá tus datos de la estadía y adjuntá el comprobante de la seña en este formulario: ${enlaceCreado.pagina_senia}`)}`);
      }
    },
  });
  const marcarFormularioEnviado = useMutation({
    mutationFn: () => {
      if (!enlaceCreado?.reserva_id) throw new Error("No encontré la reserva de este enlace.");
      return api.post(`/api/reservas/${encodeURIComponent(enlaceCreado.reserva_id)}/flujo-reserva/marcar`, { etapa: "formulario" });
    },
    onSuccess: () => { setEnvioLinkMensaje("Enlace marcado como enviado. Te avisaré mientras falten los datos del huésped."); setWaFallback(null); },
  });
  const enlaceVistaPrevia = enlaceCreado ? (() => {
    try {
      const url = new URL(enlaceCreado.pagina_senia, window.location.origin);
      url.searchParams.set("vista_previa", "1");
      return url.toString();
    } catch {
      return `${enlaceCreado.pagina_senia}${enlaceCreado.pagina_senia.includes("?") ? "&" : "?"}vista_previa=1`;
    }
  })() : "";
  const error = (bloquear.error || liberar.error) as Error | null;

  if (bloquear.isSuccess) {
    const d = bloquear.data;
    return (
      <Hoja titulo="Listo" onCerrar={onCerrar}>
        <p className="text-sm text-emerald-300">
          Sin disponibilidad del {fechaCorta(desde)} al {fechaCorta(hasta)} en{" "}
          {unidades.filter((u) => sel.includes(u.id)).map((u) => u.nombre).join(", ")}. La web, el chat y Booking/Airbnb ya
          no las ofrecen.
        </p>
        {d.salteadas.map((s) => (
          <p key={s.unidad} className="mt-1 text-xs text-amber-300">
            {s.unidad}: {s.noches.map((f) => fechaCorta(f)).join(", ")} ya {s.noches.length === 1 ? "tenía" : "tenían"} reserva o
            bloqueo, no lo toqué.
          </p>
        ))}
        <button type="button" className="tn-admin-btn-primary mt-3" onClick={onCerrar}>
          Cerrar
        </button>
      </Hoja>
    );
  }

  const volver = () => setAccion("menu");
  const botonesAccion = (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <NewReservationDialog
        triggerClassName="tn-admin-btn-primary inline-flex min-h-10 w-full items-center justify-center gap-2"
        rangoInicial={{ checkIn: desde, checkOut: diaSiguiente(hasta), unidadIds: sel }}
      />
      <button type="button" className="tn-admin-btn-secondary inline-flex min-h-10 w-full items-center justify-center gap-2" onClick={() => { setEnlaceCreado(null); setSenaEditada(false); setAccion("enlace"); }}><FileText className="h-4 w-4" />Enviar datos para reservar</button>
      <button type="button" className="tn-admin-btn-secondary inline-flex min-h-10 items-center justify-center gap-2" onClick={() => setAccion("tarifa")}><DollarSign className="h-4 w-4" />Cambiar tarifas</button>
      <button type="button" className="tn-admin-btn-secondary inline-flex min-h-10 items-center justify-center gap-2" onClick={() => setAccion("minimo")}><Moon className="h-4 w-4" />Estadía mínima</button>
      <button type="button" className="tn-admin-btn-secondary inline-flex min-h-10 items-center justify-center gap-2" onClick={() => setAccion("bloqueo")}><Lock className="h-4 w-4" />Bloquear / liberar</button>
    </div>
  );

  return (
    <Hoja titulo={accion === "menu" ? "¿Qué querés hacer con estos días?" : accion === "tarifa" ? "Cambiar tarifa" : accion === "minimo" ? "Definir estadía mínima" : accion === "enlace" ? "Preparar datos de reserva" : "Bloquear fechas"} onCerrar={onCerrar}>
      {ayudaTactil ? (
        <p className="mb-2 rounded-lg bg-slate-800 px-2 py-1.5 text-xs text-slate-300">
          Tocá otra celda para agrandar la selección (otro día u otra cabaña).
        </p>
      ) : null}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
        <label className="text-xs text-slate-400">
          Primera noche
          <input type="date" className={campo} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="text-xs text-slate-400">
          Última noche
          <input type="date" min={desde} className={campo} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
      </div>
      <p className="mt-1 text-xs text-slate-400">
        {n} noche{n === 1 ? "" : "s"} · {sel.length} cabaña{sel.length === 1 ? "" : "s"}
      </p>
      {accion === "menu" ? <div className="mt-3">{botonesAccion}</div> : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {unidades.map((u) => (
          <label key={u.id} className="flex items-center gap-1.5 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={sel.includes(u.id)}
              onChange={() => setSel((s) => (s.includes(u.id) ? s.filter((x) => x !== u.id) : [...s, u.id]))}
            />
            {u.nombre}
          </label>
        ))}
        <button
          type="button"
          className="text-xs text-cyan-300 hover:underline"
          onClick={() => setSel(sel.length === unidades.length ? [] : unidades.map((u) => u.id))}
        >
          {sel.length === unidades.length ? "Ninguna" : "Todas"}
        </button>
      </div>
      {accion === "bloqueo" ? <>
      <label className="mt-2 block text-xs text-slate-400">
        Motivo
        <OpcionesSelect lista="motivo_bloqueo" value={motivo} onChange={setMotivo} vacio={false} className={campo} />
      </label>
      <label className="mt-2 block text-xs text-slate-400">
        Anotación (opcional, solo la ves vos)
        <textarea
          rows={2}
          className={campo}
          placeholder="Ej.: Casamiento de la familia Pérez · Pintura del deck"
          value={nota}
          onChange={(e) => setNota(e.target.value)}
        />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="tn-admin-btn-primary inline-flex items-center gap-1.5"
          disabled={!listo || bloquear.isPending}
          onClick={() => bloquear.mutate()}
        >
          <Lock className="h-4 w-4" />
          {bloquear.isPending ? "Bloqueando…" : "Sin disponibilidad"}
        </button>
        <button
          type="button"
          className="tn-admin-btn-secondary inline-flex items-center gap-1.5"
          disabled={!listo || liberar.isPending}
          onClick={() => liberar.mutate()}
        >
          <Unlock className="h-4 w-4" />
          {liberar.isPending ? "Liberando…" : "Liberar bloqueos"}
        </button>
      </div>
      </> : null}
      {accion === "enlace" ? (enlaceCreado ? (
        <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800">
          <p className="rounded-lg bg-emerald-50 p-2 text-xs font-medium text-slate-800">{enlaceCreado.noches} noches · {enlaceCreado.reservas} cabaña(s) · Total ${Math.round(enlaceCreado.total).toLocaleString("es-AR")} · seña ${Math.round(enlaceCreado.sena).toLocaleString("es-AR")}</p>
          <p className="text-xs text-emerald-800">Enlace listo. Las fechas quedan en pre-reserva mientras el huésped completa sus datos y envía la seña.</p>
          <label className="block text-xs font-medium text-slate-700">Enlace para el huésped
            <input readOnly className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900" value={enlaceCreado.pagina_senia} aria-label="Enlace para enviar al huésped" />
          </label>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
            <button type="button" className="tn-admin-btn-secondary inline-flex items-center justify-center gap-1.5" onClick={() => { void navigator.clipboard.writeText(enlaceCreado.pagina_senia).then(() => setCopiado(true)); }}><Copy className="h-4 w-4" />{copiado ? "Copiado" : "Copiar enlace"}</button>
            <button type="button" disabled={!consultaId || enviarLink.isPending} className="tn-admin-btn-primary inline-flex items-center justify-center gap-1.5 disabled:opacity-50" onClick={() => { setEnvioLinkMensaje(""); setWaFallback(null); enviarLink.mutate(); }}><MessageCircle className="h-4 w-4" />{enviarLink.isPending ? "Enviando…" : "Enviar por WhatsApp"}</button>
          </div>
          {!consultaId ? <p className="text-[11px] text-amber-800">No hay una conversación seleccionada. Copiá el enlace para compartirlo.</p> : null}
          {envioLinkMensaje ? <div role="status" className="space-y-2 rounded-lg bg-slate-100 p-2 text-xs text-slate-700"><p className="m-0">{envioLinkMensaje}{waFallback ? <> <a className="font-semibold text-emerald-800 underline" target="_blank" rel="noreferrer" href={waFallback}>Abrir WhatsApp</a></> : null}</p>{waFallback ? <button type="button" disabled={marcarFormularioEnviado.isPending} onClick={() => marcarFormularioEnviado.mutate()} className="rounded-lg border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-sky-900">Ya lo envié · avisarme si faltan los datos</button> : null}{marcarFormularioEnviado.isError ? <p role="alert" className="m-0 text-rose-700">No pude registrar el envío del enlace.</p> : null}</div> : null}
          <a className="tn-admin-btn-secondary inline-flex w-full items-center justify-center gap-1.5" target="_blank" rel="noreferrer" href={enlaceVistaPrevia}><ExternalLink className="h-4 w-4" />Ver formulario como huésped</a>
          <button type="button" className="tn-admin-btn-secondary w-full" onClick={onCerrar}>Cerrar</button>
        </div>
      ) : <>
        <div className="mt-2 grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
          <label className="text-xs font-medium text-slate-100">Adultos<input type="number" min={1} max={20} className={`${campo} !border-slate-400 !bg-slate-800 !text-white placeholder:!text-slate-300`} value={adultos} onChange={(e) => setAdultos(Math.max(1, Number(e.target.value) || 1))} /></label>
          <label className="text-xs font-medium text-slate-100">Menores<input type="number" min={0} max={20} className={`${campo} !border-slate-400 !bg-slate-800 !text-white placeholder:!text-slate-300`} value={menores} onChange={(e) => setMenores(Math.max(0, Number(e.target.value) || 0))} /></label>
        </div>
        {menores > 0 ? <label className="mt-2 block text-xs font-medium text-slate-100">Edades de menores<input className={`${campo} !border-slate-400 !bg-slate-800 !text-white placeholder:!text-slate-300`} value={edadesMenores} onChange={(e) => setEdadesMenores(e.target.value)} placeholder="Ej. 5, 9" /></label> : null}
        <div className="mt-2 grid grid-cols-1 min-[420px]:grid-cols-2 gap-2">
          <label className="text-xs font-medium text-slate-100">Precio por noche<input inputMode="numeric" className={`${campo} !border-slate-400 !bg-slate-800 !text-white placeholder:!text-slate-300`} value={modoImporte === "total" && factorPromocion > 0 ? Math.round(precioBaseParaApi).toLocaleString("es-AR") : porNoche} onFocus={() => { if (modoImporte === "total" && factorPromocion > 0) { setPorNoche(Math.round(precioBaseParaApi).toLocaleString("es-AR")); setModoImporte("noche"); setPrecioNocheEditado(true); } }} onChange={(e) => { setModoImporte("noche"); setPorNoche(e.target.value); setPrecioNocheEditado(true); }} placeholder="$ ARS" /></label>
          <label className="text-xs font-medium text-slate-100">Seña (%)<input type="number" min={1} max={100} className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={porcentajeSena} onChange={(e) => { setPorcentajeSena(Math.max(1, Math.min(100, Number(e.target.value) || 1))); setSenaEditada(false); }} /></label>
        </div>
        {tarifasRango.isLoading ? <p className="mt-1 text-[10px] text-slate-300">Buscando las tarifas cargadas para estas fechas…</p> : null}
        {tarifaVariable ? <div className="mt-2 rounded-lg border border-amber-400/70 bg-amber-950/40 p-2 text-[10px] text-amber-100"><strong>Atención: cambia el precio durante la estadía o entre cabañas.</strong> El enlace usa un único precio por noche; revisá el campo y el total antes de crearlo.<ul className="mt-1 space-y-0.5">{preciosPorNoche.slice(0, 5).map((dia) => <li key={`${dia.unidad}-${dia.fecha}`}>{fechaCorta(dia.fecha)} · {dia.unidad}: {dineroExacto(dia.precio_noche_ars)}</li>)}{preciosPorNoche.length > 5 ? <li>y {preciosPorNoche.length - 5} noche(s) más</li> : null}</ul></div> : null}
        <label className="mt-2 block text-xs font-medium text-slate-100">Promoción
          <select className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={tipoPromocion} onChange={(e) => { const next = e.target.value as "ninguna" | "noches" | "descuento"; setTipoPromocion(next); setModoImporte("noche"); setTotalManual(""); setSenaEditada(false); if (next === "noches") setNochesCobradas(String(Math.max(1, n - 1))); }}>
            <option value="ninguna">Sin promoción</option><option value="noches">Bonificar noches (ej. 7 por 6)</option><option value="descuento">Descuento porcentual</option>
          </select>
        </label>
        {tipoPromocion === "noches" ? <label className="mt-2 block text-xs font-medium text-slate-100">Noches que se quedan: {n} · Noches que se cobran<input type="text" inputMode="numeric" pattern="[0-9]*" className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={nochesCobradas} onChange={(e) => { setNochesCobradas(e.target.value.replace(/\D/g, "")); setModoImporte("noche"); setTotalManual(""); setSenaEditada(false); }} onBlur={() => setNochesCobradas(String(Math.max(1, Math.min(Math.max(1, n), Number(nochesCobradas) || 1))))} /></label> : null}
        {tipoPromocion === "descuento" ? <label className="mt-2 block text-xs font-medium text-slate-100">Descuento (%)<input type="text" inputMode="decimal" className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={descuentoPorcentaje} onChange={(e) => { setDescuentoPorcentaje(e.target.value.replace(/[^\d.,]/g, "")); setModoImporte("noche"); setTotalManual(""); setSenaEditada(false); }} onBlur={() => setDescuentoPorcentaje(String(Math.max(0, Math.min(100, Number(String(descuentoPorcentaje).replace(",", ".")) || 0))))} /></label> : null}
        {tarifasFaltantes ? <p className="mt-2 rounded-lg border border-amber-400/70 bg-amber-950/40 p-2 text-[10px] text-amber-100">Hay noches sin tarifa cargada. Completá o corregí el precio por noche antes de crear el enlace.</p> : null}
        {tarifasRango.isSuccess && !preciosUnicos.length ? <p className="mt-2 text-[10px] text-slate-300">No hay una tarifa cargada para este rango; ingresá el precio acordado.</p> : null}
        <label className="mt-2 block text-xs font-medium text-slate-100">Total estadía (editable)<input inputMode="numeric" className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={modoImporte === "total" ? totalManual : String(Math.round(totalCalculado))} onFocus={() => { if (modoImporte !== "total") { setTotalManual(String(Math.round(totalCalculado))); setModoImporte("total"); } }} onChange={(e) => { setModoImporte("total"); setTotalManual(e.target.value); setSenaEditada(false); }} /></label>
        <p className="mt-1 text-[10px] text-slate-300">Tarifa efectiva promedio: {dineroExacto(precioNocheEfectivo)} por noche{sel.length > 1 ? ` en ${sel.length} cabañas` : ""}{modoImporte === "total" ? " · el total que escribiste manda" : tipoPromocion !== "ninguna" ? " · promoción aplicada" : " · total calculado desde la tarifa"}.</p>
        <label className="mt-2 block text-xs font-medium text-slate-100">Seña a solicitar (editable)<input inputMode="numeric" className={`${campo} !border-slate-400 !bg-slate-800 !text-white`} value={montoSena} onChange={(e) => { setMontoSena(e.target.value); setSenaEditada(true); }} /></label>
        <p className="mt-2 text-[11px] text-slate-200">El enlace muestra los datos bancarios configurados y deja la reserva pendiente para revisar el comprobante y acreditar la transferencia.</p>
        <button type="button" className="tn-admin-btn-primary mt-3 inline-flex w-full items-center justify-center gap-2" disabled={!sel.length || !desde || !hasta || hasta < desde || precioBaseParaApi <= 0 || totalLink <= 0 || (parseMoney(montoSena) ?? 0) <= 0 || adultos + menores < 1 || (tarifasRango.isLoading && modoImporte !== "total" && !porNoche) || (tarifasFaltantes && !precioNocheEditado && modoImporte !== "total") || linkReserva.isPending} onClick={() => linkReserva.mutate()}><CalendarCheck className="h-4 w-4" />{linkReserva.isPending ? "Creando enlace…" : "Crear enlace para el huésped"}</button>
        {linkReserva.isError ? <p className="mt-2 text-xs text-rose-400">{(linkReserva.error as Error).message || "No se pudo crear el enlace."}</p> : null}
        <button type="button" className="tn-admin-btn-secondary mt-2 w-full" onClick={volver}>Volver</button>
      </>) : null}
      {accion === "tarifa" ? <>
        <label className="mt-2 block text-xs text-slate-400">Precio por noche
          <input inputMode="numeric" className={campo} value={precio} onChange={(e) => setPrecio(e.target.value)} placeholder="$ por noche" />
        </label>
        <div className="mt-3 flex gap-2"><button type="button" className="tn-admin-btn-primary flex-1" disabled={!sel.length || !desde || !hasta || hasta < desde || (parseMoney(precio) ?? 0) <= 0 || tarifa.isPending} onClick={() => tarifa.mutate()}>{tarifa.isPending ? "Guardando…" : "Aplicar tarifa al rango"}</button><button type="button" className="tn-admin-btn-secondary" onClick={volver}>Volver</button></div>
        {tarifa.isError ? <p className="mt-2 text-xs text-rose-400">{(tarifa.error as Error).message || "No se pudo guardar la tarifa"}</p> : null}
      </> : null}
      {accion === "minimo" ? <>
        <label className="mt-2 block text-xs text-slate-400">Nombre de la regla
          <input className={campo} value={nombreMinimo} onChange={(e) => setNombreMinimo(e.target.value)} />
        </label>
        <label className="mt-2 block text-xs text-slate-400">Mínimo de noches
          <input type="number" min={1} max={14} className={campo} value={minNoches} onChange={(e) => setMinNoches(Math.max(1, Math.min(14, Number(e.target.value) || 1)))} />
        </label>
        <p className="mt-1 text-[11px] text-slate-500">Se aplica a las fechas y unidades seleccionadas para reservas online. Activa la regla de estadía mínima.</p>
        <div className="mt-3 flex gap-2"><button type="button" className="tn-admin-btn-primary flex-1" disabled={!sel.length || !desde || !hasta || hasta < desde || minimo.isPending} onClick={() => minimo.mutate()}>{minimo.isPending ? "Guardando…" : "Guardar estadía mínima"}</button><button type="button" className="tn-admin-btn-secondary" onClick={volver}>Volver</button></div>
        {minimo.isError ? <p className="mt-2 text-xs text-rose-400">{(minimo.error as Error).message || "No se pudo guardar el mínimo"}</p> : null}
      </> : null}
      {liberar.isSuccess ? (
        <p className="mt-2 text-xs text-emerald-300">
          {liberar.data.noches_liberadas
            ? `Listo: liberé ${liberar.data.noches_liberadas} noche${liberar.data.noches_liberadas === 1 ? "" : "s"}.`
            : "En esos días no había bloqueos."}
        </p>
      ) : null}
      {error ? <p className="mt-2 text-xs text-rose-400">{error.message || "No se pudo guardar"}</p> : null}
      <p className="mt-2 text-[11px] text-slate-500">Las noches que ya tienen reserva no se tocan.</p>
    </Hoja>
  );
}

export function EditarBloqueo({
  bloqueo,
  unidad,
  onCerrar,
}: {
  bloqueo: BloqueoRack;
  unidad: string;
  onCerrar: () => void;
}) {
  const refrescar = useRefrescar();
  const [motivo, setMotivo] = useState(bloqueo.motivo || "otro");
  const [nota, setNota] = useState(bloqueo.nota);
  const [desde, setDesde] = useState(bloqueo.desde);
  const [hasta, setHasta] = useState(bloqueo.hasta);
  const guardar = useMutation({
    mutationFn: () => api.patch(`/api/pms/bloqueos/${bloqueo.id}`, { motivo, nota, desde, hasta }),
    onSuccess: () => {
      refrescar();
      onCerrar();
    },
  });
  const quitar = useMutation({
    mutationFn: () => api.delete(`/api/pms/bloqueos/${bloqueo.id}`),
    onSuccess: () => {
      refrescar();
      onCerrar();
    },
  });
  const error = (guardar.error || quitar.error) as Error | null;

  return (
    <Hoja titulo={`${unidad} · sin disponibilidad`} onCerrar={onCerrar}>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-slate-400">
          Primera noche
          <input type="date" className={campo} value={desde} onChange={(e) => setDesde(e.target.value)} />
        </label>
        <label className="text-xs text-slate-400">
          Última noche
          <input type="date" min={desde} className={campo} value={hasta} onChange={(e) => setHasta(e.target.value)} />
        </label>
      </div>
      <label className="mt-2 block text-xs text-slate-400">
        Motivo
        <OpcionesSelect lista="motivo_bloqueo" value={motivo} onChange={setMotivo} vacio={false} className={campo} />
      </label>
      <label className="mt-2 block text-xs text-slate-400">
        Anotación
        <textarea rows={2} className={campo} value={nota} onChange={(e) => setNota(e.target.value)} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="tn-admin-btn-primary"
          disabled={guardar.isPending || noches(desde, hasta) === 0}
          onClick={() => guardar.mutate()}
        >
          {guardar.isPending ? "Guardando…" : "Guardar"}
        </button>
        <button
          type="button"
          className="tn-admin-btn-secondary inline-flex items-center gap-1.5 text-rose-300"
          disabled={quitar.isPending}
          onClick={() => {
            if (window.confirm("¿Quitar el bloqueo? Esas noches vuelven a estar a la venta.")) quitar.mutate();
          }}
        >
          <Unlock className="h-4 w-4" />
          Quitar bloqueo
        </button>
      </div>
      {error ? <p className="mt-2 text-xs text-rose-400">{error.message || "No se pudo guardar"}</p> : null}
    </Hoja>
  );
}
