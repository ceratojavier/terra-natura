import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing, ExternalLink, X } from "lucide-react";
import { api } from "@/api/client";
import { ComprobantesPanel, useComprobantesPendientes } from "@/modules/pms-admin/components/comprobantes-panel";
import { MercadoPagoMovimientosDialog } from "@/modules/pms-admin/components/mercadopago-movimientos-panel";

const avisoKey = (id: string) => `tn-aviso-comprobante-global:${id}`;
const formularioAvisoKey = (id: string) => `tn-aviso-formulario-global:${id}`;

interface FormularioPendiente {
  id: string;
  codigo?: string | null;
  nombre: string;
  unidad_id: string;
  check_in: string;
  check_out: string;
  enviado_en: string;
}

/** Avisos de señas que permanecen disponibles aunque se navegue a otra pantalla. */
export function GlobalComprobantesPendientes() {
  const q = useComprobantesPendientes(null, null, 200);
  const [abierto, setAbierto] = useState(false);
  const [mercadoPago, setMercadoPago] = useState(false);
  const [formulariosAbiertos, setFormulariosAbiertos] = useState(false);
  const pendientes = q.data ?? [];
  const formularios = useQuery({
    queryKey: ["formularios-pendientes-global"],
    queryFn: () => api.get<FormularioPendiente[]>("/api/reservas/formularios-pendientes"),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const formulariosPendientes = formularios.data ?? [];

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (pendientes.some((item) => !window.sessionStorage.getItem(avisoKey(item.id)))) setAbierto(true);
  }, [pendientes]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (formulariosPendientes.some((item) => !window.sessionStorage.getItem(formularioAvisoKey(item.id)))) setFormulariosAbiertos(true);
  }, [formulariosPendientes]);

  const posponerFormularios = () => {
    if (typeof window !== "undefined") formulariosPendientes.forEach((item) => window.sessionStorage.setItem(formularioAvisoKey(item.id), "1"));
    setFormulariosAbiertos(false);
  };

  const posponer = () => {
    if (typeof window !== "undefined") pendientes.forEach((item) => window.sessionStorage.setItem(avisoKey(item.id), "1"));
    setAbierto(false);
  };

  if (!pendientes.length && !formulariosPendientes.length) return null;

  return <>
    {!abierto && pendientes.length ? <button
      type="button"
      onClick={() => setAbierto(true)}
      className="fixed bottom-4 right-4 z-[70] inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-950 shadow-xl hover:bg-amber-100"
      aria-label={`${pendientes.length} comprobantes pendientes de revisar`}
    ><BellRing className="h-4 w-4" aria-hidden /> Señas para revisar · {pendientes.length}</button> : null}

    {abierto ? <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 p-2 sm:p-5" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) posponer(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="global-comprobante-title" className="flex max-h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-emerald-300 bg-slate-950 text-white shadow-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700 px-4 py-3">
          <div>
            <h2 id="global-comprobante-title" className="m-0 text-base font-bold">Comprobantes recibidos · {pendientes.length} por revisar</h2>
            <p className="m-0 mt-1 text-xs text-slate-300">Podés estar en cualquier pantalla. Revisá el comprobante y verificá el ingreso en Mercado Pago antes de confirmar.</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setMercadoPago(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500 px-3 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-950"><ExternalLink className="h-3.5 w-3.5" aria-hidden /> Abrir Mercado Pago</button>
            <button type="button" onClick={posponer} className="rounded-lg p-2 text-slate-300 hover:bg-slate-800" aria-label="Cerrar aviso"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </header>
        <div className="min-h-0 overflow-y-auto p-3 sm:p-4">
          <ComprobantesPanel compacto mostrarAviso={false} limite={200} />
        </div>
      </section>
    </div> : null}

    {mercadoPago ? <MercadoPagoMovimientosDialog onCerrar={() => setMercadoPago(false)} /> : null}

    {!formulariosAbiertos && formulariosPendientes.length ? <button
      type="button"
      onClick={() => setFormulariosAbiertos(true)}
      className="fixed bottom-20 right-4 z-[70] inline-flex items-center gap-2 rounded-full border border-sky-300 bg-sky-50 px-4 py-3 text-sm font-semibold text-sky-950 shadow-xl hover:bg-sky-100"
    ><BellRing className="h-4 w-4" aria-hidden /> Formularios incompletos · {formulariosPendientes.length}</button> : null}
    {formulariosAbiertos ? <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/65 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) posponerFormularios(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="global-formulario-title" className="w-full max-w-xl overflow-hidden rounded-2xl border border-sky-300 bg-white text-slate-900 shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div>
            <h2 id="global-formulario-title" className="m-0 text-base font-bold">Faltan datos del huésped · {formulariosPendientes.length}</h2>
            <p className="m-0 mt-1 text-xs text-slate-600">Se envió el enlace, pero todavía no llegó el formulario completo. El aviso desaparece cuando el huésped carga su DNI.</p>
          </div>
          <button type="button" onClick={posponerFormularios} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Cerrar aviso"><X className="h-4 w-4" /></button>
        </header>
        <div className="max-h-[65vh] space-y-2 overflow-y-auto p-3">
          {formulariosPendientes.map((item) => <article key={item.id} className="rounded-xl border border-sky-200 bg-sky-50 p-3">
            <p className="m-0 text-sm font-bold">{item.nombre} · {item.unidad_id}</p>
            <p className="m-0 mt-1 text-xs text-slate-700">{item.codigo ? `${item.codigo} · ` : ""}{item.check_in} → {item.check_out}</p>
            <p className="m-0 mt-1 text-xs text-sky-900">Formulario enviado; faltan los datos del titular.</p>
          </article>)}
        </div>
        <footer className="border-t border-slate-200 p-3 text-right">
          <button type="button" onClick={posponerFormularios} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">Cerrar por ahora</button>
        </footer>
      </section>
    </div> : null}
  </>;
}
