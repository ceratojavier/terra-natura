import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, ClipboardPaste, ExternalLink, FileUp, LoaderCircle, Save, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, apiClientes } from "@/api/client";
import { Button } from "@/components/ui/button";
import { BotonesWhatsApp } from "@/features/asesora/comun";
import { pmsApi } from "@/modules/pms-admin/api/pms-client";
import { useOperacionesStore } from "./store";
import type { Reserva } from "./types";

const BOOKING_HOTEL_ID = "1938180";

interface MensajeBooking {
  resumen: string;
  datos: { faltan: string[]; telefono: string };
  mensaje: {
    texto: string | null;
    proveedor: string | null;
    montos_verificados?: boolean;
    error: string | null;
  } | null;
}

interface DatosBookingPdf {
  nombre?: string;
  telefono?: string;
  total_usd?: number | null;
  comision_usd?: number | null;
  adultos?: number | null;
  menores?: number | null;
  booking_reservation_id?: string;
  unidad_texto?: string;
}

const inputCls =
  "mt-1.5 h-10 w-full rounded-xl border border-app-border bg-app-surface-2 px-3 text-sm font-semibold text-app-text outline-none focus:ring-2 focus:ring-app-accent-blue/30";

function parsearNumeroLocal(valor: string): number {
  let normalizado = valor.trim().replace(/\s/g, "");
  if (normalizado.includes(",") && normalizado.includes(".")) {
    normalizado = normalizado.replace(/\./g, "").replace(",", ".");
  } else if (normalizado.includes(",")) {
    normalizado = normalizado.replace(",", ".");
  } else if (/\.\d{3}$/.test(normalizado)) {
    normalizado = normalizado.replace(".", "");
  }
  return Number(normalizado) || 0;
}

function extraerBloque(texto: string, etiqueta: RegExp): string {
  const lineas = texto.split(/\r?\n/).map((linea) => linea.trim()).filter(Boolean);
  const indice = lineas.findIndex((linea) => etiqueta.test(linea));
  if (indice < 0) return "";
  const mismaLinea = lineas[indice].replace(etiqueta, "").replace(/^\s*[:：-]?\s*/, "").trim();
  return mismaLinea || lineas[indice + 1] || "";
}

function aplicarTextoCopiadoBooking(texto: string) {
  const nombre = extraerBloque(texto, /nombre\s+del\s+cliente/i);
  const totalMatch = texto.match(/(?:precio\s+total|total\s+precio|importe\s+total)[\s\S]{0,100}?(?:US\$|USD\s*)([\d.,]+)/i);
  const comisionMatch = texto.match(/(?:comisi[oó]n(?:\s+estimada)?|importe\s+sujeto\s+a\s+comisi[oó]n)[\s\S]{0,100}?(?:US\$|USD\s*)([\d.,]+)/i);
  const huespedes = extraerBloque(texto, /n[uú]mero\s+de\s+hu[eé]spedes/i);
  const adultosMatch = (huespedes || texto).match(/(\d+)\s*adultos?/i);
  const menoresMatch = (huespedes || texto).match(/(\d+)\s*(?:niñ[oa]s?|menores?)/i);
  const telefonoBloque = extraerBloque(texto, /(?:mostrar\s+el\s+n[uú]mero\s+de\s+tel[eé]fono|tel[eé]fono\s+del\s+cliente|tel[eé]fono)/i);
  const telefonoMatch = telefonoBloque.match(/[+\d][\d\s().-]{7,}/);
  return {
    nombre: nombre && !/mostrar|nombre del cliente/i.test(nombre) ? nombre : "",
    telefono: telefonoMatch?.[0]?.replace(/[\s().-]/g, "") || "",
    usd: totalMatch?.[1] || "",
    comision: comisionMatch?.[1] || "",
    adultos: adultosMatch?.[1] || "",
    menores: menoresMatch?.[1] || "",
  };
}

export function BookingDatosForm({ reserva, prepararGuiaAlAbrir = false }: { reserva: Reserva; prepararGuiaAlAbrir?: boolean }) {
  const queryClient = useQueryClient();
  const seleccionar = useOperacionesStore((s) => s.seleccionarReserva);
  const [nombre, setNombre] = useState(reserva.huesped_nombre || "");
  const [telefono, setTelefono] = useState(reserva.huesped_telefono || "");
  const [usd, setUsd] = useState(reserva.precio_usd ? String(reserva.precio_usd) : "");
  const [comision, setComision] = useState(reserva.comision_usd ? String(reserva.comision_usd) : "");
  const [adultos, setAdultos] = useState(String(reserva.adultos ?? reserva.personas ?? 2));
  const [menores, setMenores] = useState(String(reserva.menores ?? 0));
  const [cotizacionManual, setCotizacionManual] = useState("");
  const [texto, setTexto] = useState("");
  const [textoGuia, setTextoGuia] = useState("");
  const [metodoSena, setMetodoSena] = useState("transferencia");
  const [referenciaSena, setReferenciaSena] = useState("");
  const [textoBookingPegado, setTextoBookingPegado] = useState("");
  const [estadoImportacionBooking, setEstadoImportacionBooking] = useState("");
  const [mostrarPegadoBooking, setMostrarPegadoBooking] = useState(false);
  const [resultadoPdfBooking, setResultadoPdfBooking] = useState("");
  const [pdfBookingSeleccionado, setPdfBookingSeleccionado] = useState<File | null>(null);
  const pdfBookingRef = useRef<HTMLInputElement>(null);
  const [esperaMarcarSena, setEsperaMarcarSena] = useState(false);
  const [bookingEnVentana, setBookingEnVentana] = useState(false);
  const [esperaMarcarGuia, setEsperaMarcarGuia] = useState(false);
  const cotizacionActual = useQuery({
    queryKey: ["booking-cotizacion-actual", reserva.id],
    queryFn: () => api.getLong<{ ok: boolean; fecha: string; valor: number; fuente: string; url?: string; error?: string }>("/api/cotizacion/usd-ars", 120_000),
    staleTime: Infinity,
    refetchOnMount: false,
    retry: 2,
  });
  const personas = Math.max(0, Number(adultos) || 0) + Math.max(0, Number(menores) || 0);
  const noches = Math.max(1, Math.round((Date.parse(`${reserva.check_out.slice(0, 10)}T12:00:00Z`) - Date.parse(`${reserva.check_in.slice(0, 10)}T12:00:00Z`)) / 86_400_000));
  const totalUsd = Number(usd.replace(",", ".")) || 0;
  const cotizacionFijada = reserva.cotizacion_usd_ars || (cotizacionActual.data?.ok ? cotizacionActual.data.valor : 0);
  const cotizacion = cotizacionFijada || parsearNumeroLocal(cotizacionManual);
  const cotizacionFuente = reserva.cotizacion_usd_ars ? (reserva.cotizacion_fuente || "Bloomberg (fijada)") : (cotizacionActual.data?.ok ? cotizacionActual.data.fuente : "Carga manual desde Bloomberg");
  const cotizacionFecha = reserva.cotizacion_fecha || cotizacionActual.data?.fecha || new Date().toLocaleDateString("en-CA");
  const totalArs = totalUsd * cotizacion;
  const señaArs = Math.round(totalArs / 2);

  const importarTextoBooking = (texto: string) => {
    const datos = aplicarTextoCopiadoBooking(texto);
    const cargados: string[] = [];
    if (datos.nombre) { setNombre(datos.nombre); cargados.push("nombre"); }
    if (datos.telefono) { setTelefono(datos.telefono); cargados.push("teléfono"); }
    if (datos.usd) { setUsd(datos.usd); cargados.push("total USD"); }
    if (datos.comision) { setComision(datos.comision); cargados.push("comisión"); }
    if (datos.adultos) { setAdultos(datos.adultos); cargados.push("adultos"); }
    if (datos.menores) { setMenores(datos.menores); cargados.push("menores"); }
    setEstadoImportacionBooking(
      cargados.length
        ? `Leí ${cargados.join(", ")}. Revisá los campos antes de guardar.`
        : "No encontré datos reconocibles. Copiá el bloque «Datos de la reserva» de Booking y pegalo acá.",
    );
  };

  const pegarDesdePortapapeles = async () => {
    try {
      const textoCopiado = await navigator.clipboard.readText();
      if (!textoCopiado.trim()) {
        setMostrarPegadoBooking(true);
        setEstadoImportacionBooking("El portapapeles está vacío. Pegá el bloque de la reserva en el cuadro de abajo.");
        return;
      }
      importarTextoBooking(textoCopiado);
    } catch {
      setMostrarPegadoBooking(true);
      setEstadoImportacionBooking("El navegador no dio acceso al portapapeles. Pegá el bloque de la reserva en el cuadro de abajo.");
    }
  };

  const leerPdfBooking = useMutation({
    mutationFn: async () => {
      if (!pdfBookingSeleccionado) throw new Error("Primero adjuntá el PDF que guardaste desde Booking.");
      const respuesta = await apiClientes.upload(
        `/api/reservas/${encodeURIComponent(reserva.id)}/leer-booking-pdf`,
        [pdfBookingSeleccionado],
      ) as { datos: DatosBookingPdf; pdf_guardado: false };
      return respuesta;
    },
    onSuccess: ({ datos }) => {
      const cargados: string[] = [];
      if (datos.nombre) { setNombre(datos.nombre); cargados.push("nombre"); }
      if (datos.telefono) { setTelefono(datos.telefono); cargados.push("teléfono"); }
      if (datos.total_usd) { setUsd(String(datos.total_usd)); cargados.push("total USD"); }
      if (datos.comision_usd) { setComision(String(datos.comision_usd)); cargados.push("comisión"); }
      if (datos.adultos) { setAdultos(String(datos.adultos)); cargados.push("adultos"); }
      if (datos.menores !== undefined && datos.menores !== null) { setMenores(String(datos.menores)); cargados.push("menores"); }
      const id = datos.booking_reservation_id ? ` Reserva Booking ${datos.booking_reservation_id} verificada.` : "";
      setResultadoPdfBooking(
        cargados.length
          ? `Leí ${cargados.join(", ")}.${id} Revisá los campos y tocá «Guardar datos». El PDF no se guarda.`
          : `El PDF se abrió, pero no reconocí campos para completar.${id} Revisá que sea la impresión de «Datos de la reserva» de Booking.`,
      );
      setPdfBookingSeleccionado(null);
    },
  });

  const linkExtranet = reserva.booking_reservation_id
    ? `https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=${reserva.booking_reservation_id}&hotel_id=${BOOKING_HOTEL_ID}&lang=es`
    : null;

  const guardar = useMutation({
    mutationFn: () =>
      api.post<Reserva>(`/api/reservas/${encodeURIComponent(reserva.id)}/enriquecer-booking`, {
        huesped_nombre: nombre.trim() || undefined,
        huesped_telefono: telefono.trim() || undefined,
        precio_usd: usd.trim() ? Number(usd.replace(",", ".")) : undefined,
        comision_usd: comision.trim() ? Number(comision.replace(",", ".")) : undefined,
        personas: personas || undefined,
        adultos: adultos.trim() ? Number(adultos) : undefined,
        menores: menores.trim() ? Number(menores) : undefined,
        cotizacion_usd_ars: cotizacion || undefined,
        cotizacion_fuente: cotizacionFuente,
        cotizacion_fecha: cotizacionFecha,
      }),
    onSuccess: async (actualizada) => {
      seleccionar(actualizada);
      await queryClient.invalidateQueries({ queryKey: ["operaciones"] });
    },
  });

  const confirmarSena = useMutation({
    mutationFn: async () => {
      if (!nombre.trim() || nombre.trim().split(/\s+/).length < 2) throw new Error("Ingresá nombre y apellido del huésped.");
      if (!telefono.trim()) throw new Error("Ingresá el celular del huésped.");
      if (totalUsd <= 0) throw new Error("Ingresá el total de la estadía en dólares.");
      if (señaArs <= 0) throw new Error("No pude calcular el importe de la seña.");

      // Primero guarda y sincroniza nombre/teléfono con la ficha CRM; después registra el pago.
      const actualizada = await guardar.mutateAsync();
      const objetivoSena = Math.round(Number(actualizada.precio_total || 0) / 2);
      if (objetivoSena <= 0) throw new Error("La reserva quedó guardada, pero no tiene un total en pesos para calcular la seña.");
      const detalle = await pmsApi.reserva(reserva.id);
      const senasRegistradas = (detalle.reserva.folio?.movimientos || [])
        .filter((m) => ["seña", "sena", "senia"].includes((m.tipo || "").toLowerCase()))
        .reduce((suma, m) => suma + Number(m.monto || 0), 0);
      if (senasRegistradas >= objetivoSena - 1) {
        throw new Error("La seña del 50 % ya figura registrada en esta reserva.");
      }
      const restante = Math.max(0, objetivoSena - senasRegistradas);
      const resultado = await pmsApi.agregarCobro(reserva.id, {
        monto: restante,
        tipo: "seña",
        metodo: metodoSena,
        nro_operacion: referenciaSena.trim() || undefined,
        nota: "Seña Booking confirmada desde calendario",
        fecha: new Date().toLocaleDateString("en-CA"),
      });
      return { actualizada, resultado };
    },
    onSuccess: async ({ actualizada }) => {
      seleccionar(actualizada);
      await queryClient.invalidateQueries({ queryKey: ["operaciones"] });
      await queryClient.invalidateQueries({ queryKey: ["pms"] });
    },
  });

  const marcarEnviado = useMutation({
    mutationFn: (etapa: "solicitud_sena" | "guia") => api.post(`/api/reservas/${encodeURIComponent(reserva.id)}/flujo-reserva/marcar`, { etapa }),
    onSuccess: async () => {
      setEsperaMarcarSena(false);
      setEsperaMarcarGuia(false);
      await queryClient.invalidateQueries({ queryKey: ["flujo-reserva", reserva.id] });
      await queryClient.invalidateQueries({ queryKey: ["operaciones"] });
      await queryClient.invalidateQueries({ queryKey: ["pms"] });
    },
  });

  const mensaje = useMutation({
    mutationFn: () =>
      api.getLong<MensajeBooking>(`/api/reservas/${encodeURIComponent(reserva.id)}/mensaje-booking`, 150_000),
    onSuccess: (data) => {
      setTexto(data.mensaje?.texto || "");
    },
  });

  const guiaPersonalizada = useMutation({
    mutationFn: () => api.get<{ url: string; unidad_nombre: string }>(`/api/reservas/${encodeURIComponent(reserva.id)}/guia-link`),
    onSuccess: (data) => {
      const primerNombre = nombre.trim().split(/\s+/)[0] || "";
      setTextoGuia(
        `Hola${primerNombre ? ` ${primerNombre}` : ""}, te comparto la guía del huésped de tu estadía en ${data.unidad_nombre}. Al abrir el enlace vas a ver la información de tu cabaña:\n\n${data.url}`,
      );
    },
  });

  const [guiaAutoPreparada, setGuiaAutoPreparada] = useState(false);
  useEffect(() => {
    if (!prepararGuiaAlAbrir || guiaAutoPreparada || reserva.estado !== "confirmada") return;
    setGuiaAutoPreparada(true);
    guiaPersonalizada.mutate();
  }, [prepararGuiaAlAbrir, guiaAutoPreparada, reserva.estado, reserva.id]);

  return (
    <section className="mt-5 border-t border-app-border pt-5">
      <h3 className="font-black text-app-text">Datos de Booking</h3>
      <p className="mt-1 text-xs leading-relaxed text-app-muted">
        El mail de Booking no trae el monto. Abrí la reserva en Booking, copiá el total en USD y el
        teléfono, y guardalos acá: el programa calcula los pesos solo.
      </p>

      {(reserva.estado === "confirmada" || confirmarSena.isSuccess) && (
        <div className="mt-4 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 shadow-sm dark:border-emerald-800 dark:bg-emerald-950/40">
          <p className="text-sm font-black text-emerald-950 dark:text-emerald-100">Enviar la guía del huésped</p>
          <p className="mt-1 text-xs leading-relaxed text-emerald-900 dark:text-emerald-200">Preparo un WhatsApp con el enlace directo a {reserva.unidad_id}. Revisalo y tocá «Enviar por WhatsApp».</p>
          {!textoGuia ? <Button type="button" className="mt-3 w-full justify-center bg-emerald-700 text-white hover:bg-emerald-800" onClick={() => guiaPersonalizada.mutate()} disabled={guiaPersonalizada.isPending}>
            {guiaPersonalizada.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <ExternalLink className="h-4 w-4" aria-hidden />}
            {guiaPersonalizada.isPending ? "Preparando WhatsApp…" : "Preparar WhatsApp con la guía"}
          </Button> : null}
          {guiaPersonalizada.isError && <p className="mt-2 text-xs text-red-700" role="alert">{guiaPersonalizada.error instanceof Error ? guiaPersonalizada.error.message : "No pude preparar el enlace personalizado."}</p>}
          {textoGuia && (
            <div className="mt-3 space-y-2">
              <textarea value={textoGuia} onChange={(e) => setTextoGuia(e.target.value)} rows={3} aria-label="Mensaje de WhatsApp con la guía" className="w-full rounded-xl border border-emerald-200 bg-white p-3 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-emerald-300" />
              <BotonesWhatsApp texto={textoGuia} telefono={telefono} reservaId={reserva.id} bookingId={reserva.booking_reservation_id} nombre={nombre} onTelefonoGuardado={setTelefono} onEnviado={() => setEsperaMarcarGuia(true)} />
              {esperaMarcarGuia ? <Button type="button" className="w-full justify-center bg-emerald-700 text-white" disabled={marcarEnviado.isPending} onClick={() => marcarEnviado.mutate("guia")}>Ya envié la guía</Button> : null}
            </div>
          )}
        </div>
      )}

      {linkExtranet && (
        <div className="mt-3 rounded-xl border border-app-border bg-app-surface-2 p-3">
          <input
            ref={pdfBookingRef}
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            onChange={(event) => {
              const archivo = event.target.files?.[0];
              if (archivo) {
                setResultadoPdfBooking("");
                setPdfBookingSeleccionado(archivo);
              }
              event.currentTarget.value = "";
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setBookingEnVentana(true)}>
              <ExternalLink className="h-4 w-4" aria-hidden />
              Abrir en ventana de la app
            </Button>
            <a href={linkExtranet} target="_blank" rel="noopener" className="inline-flex min-h-10 items-center rounded-xl border border-app-border bg-app-surface px-3 text-sm font-bold text-app-accent-blue hover:bg-app-surface-2">Abrir en pestaña</a>
            <Button type="button" variant="outline" onClick={() => pdfBookingRef.current?.click()} disabled={leerPdfBooking.isPending}>
              <FileUp className="h-4 w-4" aria-hidden />
              {pdfBookingSeleccionado ? "Cambiar PDF" : "Adjuntar PDF"}
            </Button>
            <Button type="button" onClick={() => leerPdfBooking.mutate()} disabled={!pdfBookingSeleccionado || leerPdfBooking.isPending}>
              {leerPdfBooking.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
              {leerPdfBooking.isPending ? "Cargando datos…" : "Cargar datos de reserva Booking"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-app-muted">Abrí la ficha de Booking, tocá «Imprimir esta página» y guardá el PDF. Volvé acá, adjuntalo y tocá «Cargar datos de reserva Booking». Revisá y guardá los datos; después prepará el mensaje para el huésped.</p>
          {pdfBookingSeleccionado && <p className="mt-1 text-xs font-semibold text-app-text" role="status">PDF adjunto: {pdfBookingSeleccionado.name}</p>}
          {leerPdfBooking.isError && <p className="mt-2 text-xs font-semibold text-red-700" role="alert">{leerPdfBooking.error instanceof Error ? leerPdfBooking.error.message : "No pude leer ese PDF."}</p>}
          {bookingEnVentana && (
            <div className="fixed inset-0 z-[140] grid place-items-center bg-slate-950/70 p-2 sm:p-5" role="dialog" aria-modal="true" aria-label="Reserva de Booking">
              <section className="flex h-[96dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-app-border bg-app-surface shadow-2xl">
                <header className="flex items-center justify-between gap-3 border-b border-app-border px-3 py-2">
                  <strong className="text-sm">Reserva de Booking · {reserva.booking_reservation_id}</strong>
                  <div className="flex items-center gap-2">
                    <a href={linkExtranet} target="_blank" rel="noopener" className="rounded-lg border border-app-border px-3 py-2 text-xs font-bold">Abrir en pestaña</a>
                    <button type="button" onClick={() => setBookingEnVentana(false)} className="rounded-lg p-2 hover:bg-app-surface-2" aria-label="Cerrar Booking"><X className="size-4" /></button>
                  </div>
                </header>
                <p className="m-0 border-b border-app-border bg-app-surface-2 px-3 py-1.5 text-xs text-app-muted">Si Booking bloquea la vista integrada, usá «Abrir en pestaña»; la sesión segura depende de tu navegador.</p>
                <iframe src={linkExtranet} title={`Reserva Booking ${reserva.booking_reservation_id}`} className="min-h-0 flex-1 border-0 bg-white" allow="clipboard-read; clipboard-write" />
              </section>
            </div>
          )}
          {resultadoPdfBooking && <p className="mt-2 text-xs font-semibold text-app-text" role="status">{resultadoPdfBooking}</p>}
          <p className="text-xs text-app-muted">En Booking, copiá el bloque «Datos de la reserva» (incluí el teléfono si lo mostrás) y pegalo acá. Terra Natura completa los campos que reconoce; revisalos antes de guardar.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void pegarDesdePortapapeles()}>
              <ClipboardPaste className="h-4 w-4" aria-hidden />
              Pegar datos copiados de Booking
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMostrarPegadoBooking((visible) => !visible)}>
              {mostrarPegadoBooking ? "Ocultar pegado manual" : "Pegar texto manualmente"}
            </Button>
          </div>
          {mostrarPegadoBooking && (
            <div className="mt-2 space-y-2">
              <textarea value={textoBookingPegado} onChange={(e) => setTextoBookingPegado(e.target.value)} rows={5} placeholder="Pegá acá el bloque Datos de la reserva de Booking…" aria-label="Texto copiado de la reserva de Booking" className="w-full rounded-xl border border-app-border bg-app-surface px-3 py-2 text-sm text-app-text outline-none focus:ring-2 focus:ring-app-accent-blue/30" />
              <Button type="button" size="sm" onClick={() => importarTextoBooking(textoBookingPegado)}>Leer los datos pegados</Button>
            </div>
          )}
          {estadoImportacionBooking && <p className="mt-2 text-xs font-semibold text-app-text" role="status">{estadoImportacionBooking}</p>}
        </div>
      )}

      <div className="mt-4 grid gap-3 sm:grid-cols-5">
        <label className="text-xs font-bold text-app-muted">
          Nombre
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} className={inputCls} />
        </label>
        <label className="text-xs font-bold text-app-muted">
          Teléfono
          <input
            inputMode="tel"
            value={telefono}
            onChange={(e) => setTelefono(e.target.value)}
            placeholder="54911..."
            className={inputCls}
          />
        </label>
        <label className="text-xs font-bold text-app-muted">
          Total en USD
          <input
            inputMode="decimal"
            value={usd}
            onChange={(e) => setUsd(e.target.value)}
            placeholder="160"
            className={inputCls}
          />
        </label>
        <label className="text-xs font-bold text-app-muted">
          Comisión Booking USD
          <input
            inputMode="decimal"
            value={comision}
            onChange={(e) => setComision(e.target.value)}
            placeholder="Opcional"
            className={inputCls}
          />
        </label>
        <label className="text-xs font-bold text-app-muted">
          Adultos
          <input type="number" min={1} max={12} inputMode="numeric" value={adultos} onChange={(e) => setAdultos(e.target.value)} className={inputCls} />
        </label>
        <label className="text-xs font-bold text-app-muted">
          Menores
          <input type="number" min={0} max={12} inputMode="numeric" value={menores} onChange={(e) => setMenores(e.target.value)} className={inputCls} />
        </label>
      </div>
      <p className="mt-2 text-xs font-semibold text-app-text">{personas} {personas === 1 ? "persona" : "personas"} · {adultos || 0} {Number(adultos) === 1 ? "adulto" : "adultos"} + {menores || 0} {Number(menores) === 1 ? "menor" : "menores"}</p>
      <p className="mt-2 text-[11px] text-app-muted">
        Si no cargás la comisión, se estima en 18 % del total USD (el XLS de Booking trae la exacta).
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-bold text-app-muted">Medio donde verificaste la seña
          <select value={metodoSena} onChange={(e) => setMetodoSena(e.target.value)} className={inputCls}>
            <option value="transferencia">Transferencia</option><option value="mercado_pago">Mercado Pago</option><option value="efectivo">Efectivo</option><option value="otro">Otro</option>
          </select>
        </label>
        <label className="text-xs font-bold text-app-muted">N.º de operación / comprobante (opcional)
          <input value={referenciaSena} onChange={(e) => setReferenciaSena(e.target.value)} maxLength={64} placeholder="Referencia de Mercado Pago o transferencia" className={inputCls} />
        </label>
      </div>
      <div className="mt-3 rounded-xl border border-app-border bg-app-surface-2 p-3 text-xs text-app-text">
        <p><strong>{noches} noches</strong>{totalUsd > 0 ? ` · USD ${(totalUsd / noches).toFixed(2)} por noche` : ""}</p>
        <div className="mt-2 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200">
          <p className="font-bold">Cotización USD/ARS · {cotizacionFuente}</p>
          {cotizacion > 0 ? <p className="mt-1">Fijada el {cotizacionFecha}: <strong>{new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(cotizacion)}</strong> <span className="text-[10px]">(no editable)</span></p> : <p className="mt-1">{cotizacionActual.isLoading ? "Consultando Bloomberg…" : "No se pudo leer automáticamente. Consultá Bloomberg abajo y cargá el valor para fijarlo en esta reserva."}</p>}
        </div>
        {!cotizacionFijada && (
          <div className="mt-2 space-y-2">
            <iframe title="Cotización USD/ARS de Bloomberg" src="https://www.bloomberg.com/quote/USDARS:CUR" className="h-56 w-full rounded-lg border border-app-border bg-white" loading="lazy" />
            <a href="https://www.bloomberg.com/quote/USDARS:CUR" target="_blank" rel="noopener noreferrer" className="font-semibold text-app-accent-blue underline">Si Bloomberg no se muestra acá, abrir la cotización</a>
            <label className="block text-xs font-bold text-app-muted">Valor USD/ARS leído en Bloomberg
              <input inputMode="decimal" value={cotizacionManual} onChange={(e) => setCotizacionManual(e.target.value)} placeholder="Ej.: 1.450,00" className={inputCls} />
            </label>
          </div>
        )}
        {cotizacion > 0 && totalUsd > 0 ? <p className="mt-1">Total estimado: <strong>{new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(totalArs)}</strong> · Seña 50 %: <strong>{new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(señaArs)}</strong></p> : null}
      </div>

      {guardar.isError && (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-900 dark:bg-red-950/40 dark:text-red-200" role="alert">
          {guardar.error instanceof Error ? guardar.error.message : "No pude guardar los datos."}
        </p>
      )}
      {guardar.isSuccess && (
        <p className="mt-3 text-xs font-semibold text-emerald-700 dark:text-emerald-300" role="status">
          Guardado. Total en pesos recalculado con la cotización del día de la reserva.
        </p>
      )}
      {confirmarSena.isError && (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-900 dark:bg-red-950/40 dark:text-red-200" role="alert">
          {confirmarSena.error instanceof Error ? confirmarSena.error.message : "No pude confirmar la seña."}
        </p>
      )}
      {confirmarSena.isSuccess && (
        <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" role="status">
          Seña registrada en Caja. Los datos del huésped quedaron guardados en su ficha.
        </p>
      )}

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <Button type="button" variant="outline" onClick={() => guardar.mutate()} disabled={guardar.isPending}>
          {guardar.isPending ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Save className="h-4 w-4" aria-hidden />
          )}
          Guardar datos
        </Button>
        <Button type="button" variant="outline" onClick={() => confirmarSena.mutate()} disabled={confirmarSena.isPending || guardar.isPending}>
          {confirmarSena.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> : <Banknote className="h-4 w-4" aria-hidden />}
          Confirmar seña recibida (50 %)
        </Button>
        <Button type="button" onClick={() => mensaje.mutate()} disabled={mensaje.isPending}>
          {mensaje.isPending ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden />
          )}
          Preparar mensaje para el huésped
        </Button>
      </div>

      {mensaje.isError && (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-900 dark:bg-red-950/40 dark:text-red-200" role="alert">
          {mensaje.error instanceof Error ? mensaje.error.message : "La IA no respondió. Probá de nuevo."}
        </p>
      )}

      {mensaje.data && (
        <div className="mt-4 space-y-3">
          <pre className="whitespace-pre-wrap rounded-xl bg-app-surface-2 p-3 text-xs text-app-text">
            {mensaje.data.resumen}
          </pre>
          {mensaje.data.mensaje?.error && (
            <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {mensaje.data.mensaje.error}
            </p>
          )}
          {texto && (
            <>
              <textarea
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                rows={10}
                className="w-full rounded-xl border border-app-border bg-app-surface-2 p-3 text-sm text-app-text outline-none focus:ring-2 focus:ring-app-accent-blue/30"
              />
              {mensaje.data.mensaje && !mensaje.data.mensaje.montos_verificados && (
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Revisá que la seña y el alias del texto coincidan con los datos de arriba.
                </p>
              )}
              <BotonesWhatsApp
                texto={texto}
                telefono={telefono}
                reservaId={reserva.id}
                bookingId={reserva.booking_reservation_id}
                nombre={nombre}
                onTelefonoGuardado={setTelefono}
                onAbierto={() => setEsperaMarcarSena(true)}
              />
              <Button
                type="button"
                variant="outline"
                className="w-full justify-center"
                onClick={() => {
                  marcarEnviado.reset();
                  setEsperaMarcarSena(true);
                }}
              >
                Ya lo envié antes · registrar envío sin reenviar
              </Button>
            </>
          )}
        </div>
      )}
      {esperaMarcarSena ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-wa-confirm-title"
            className="w-full max-w-md rounded-2xl border border-app-border bg-app-surface p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="booking-wa-confirm-title" className="text-base font-bold text-app-text">Registrar envío de datos de seña</h2>
                <p className="mt-2 text-sm text-app-muted">Si ya mandaste el mensaje por WhatsApp, confirmalo acá. Esto no abre WhatsApp ni vuelve a enviar el mensaje: solo pasa la reserva a naranja y la deja pendiente de pago.</p>
              </div>
              <button type="button" aria-label="Cerrar" onClick={() => setEsperaMarcarSena(false)} className="rounded-lg p-1 text-app-muted hover:bg-app-surface-2"><X className="h-5 w-5" /></button>
            </div>
            {marcarEnviado.isError ? <p role="alert" className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-800">No pude guardar el envío. Revisá la conexión e intentá confirmar otra vez.</p> : null}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setEsperaMarcarSena(false)} disabled={marcarEnviado.isPending}>Todavía no lo envié</Button>
              <Button type="button" className="justify-center bg-emerald-700 text-white" disabled={marcarEnviado.isPending} onClick={() => marcarEnviado.mutate("solicitud_sena")}>
                {marcarEnviado.isPending ? <><LoaderCircle className="h-4 w-4 animate-spin" /> Guardando envío…</> : "Sí, ya lo envié · pasar a naranja"}
              </Button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
