import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Film, ImageIcon, MapPin, Pencil, Plus, Send, Trash2, Upload, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiUpload } from "@/api/client";
import { cn } from "@/lib/utils";
import type { Consulta, Foto } from "../api/bandeja-api";
import { bandejaApi } from "../api/bandeja-api";
import { pmsApi, type GaleriaConsultasResp } from "../api/pms-client";
import { BandejaFotoThumb } from "./bandeja-foto-thumb";

type Props = {
  open: boolean;
  consulta: Consulta;
  consultaId: string;
  onClose: () => void;
  layoutOmni?: boolean;
  onConsultaActualizada?: (c: Consulta) => void;
  onAviso?: (msg: string) => void;
};

type Modo = "enviar" | "editar" | "nuevo";
type FiltroBanco = "seccion" | "todas" | "alpina" | "suite";

function esVideo(foto: Pick<Foto, "ruta" | "url">): boolean {
  return /\.(mp4|webm|3gp)$/i.test(foto.ruta || foto.url || "");
}

function videoWhatsAppCompatible(foto: Pick<Foto, "ruta" | "url">): boolean {
  return /\.mp4$/i.test(foto.ruta || foto.url || "");
}

function puedeEnviar(foto: Foto): boolean {
  return !esVideo(foto) || videoWhatsAppCompatible(foto);
}

function unionBanco(data: GaleriaConsultasResp | undefined): Foto[] {
  if (!data) return [];
  const map = new Map<string, Foto>();
  const push = (f: Foto) => {
    const r = (f.ruta || "").replace(/^\//, "");
    if (r && !map.has(r)) map.set(r, { ...f, ruta: r });
  };
  for (const f of data.catalogo?.alpina ?? []) push(f);
  for (const f of data.catalogo?.suite ?? []) push(f);
  for (const s of data.sections ?? []) {
    for (const f of s.catalogo ?? []) push(f);
    for (const ex of s.fotos_extra ?? []) {
      if (ex.ruta) push({ ruta: ex.ruta, url: "", nombre: ex.nombre || ex.ruta.split("/").pop() || ex.ruta });
    }
  }
  return [...map.values()];
}

function catalogoRutas(data: GaleriaConsultasResp | undefined): Set<string> {
  const s = new Set<string>();
  for (const f of data?.catalogo?.alpina ?? []) s.add((f.ruta || "").replace(/^\//, ""));
  for (const f of data?.catalogo?.suite ?? []) s.add((f.ruta || "").replace(/^\//, ""));
  return s;
}

export function BandejaFotosEnvioDialog({
  open,
  consulta,
  consultaId,
  onClose,
  layoutOmni,
  onConsultaActualizada,
  onAviso,
}: Props) {
  const qc = useQueryClient();
  const [sectionId, setSectionId] = useState(consulta.fotos_envio_section_id || "alpina");
  const [modo, setModo] = useState<Modo>("enviar");
  const [tituloAlbum, setTituloAlbum] = useState("");
  const [editSectionId, setEditSectionId] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [seleccionEnvio, setSeleccionEnvio] = useState<string[]>([]);
  const [incluirServicios, setIncluirServicios] = useState(true);
  const [incluirUbicacion, setIncluirUbicacion] = useState(true);
  const [filtro, setFiltro] = useState<FiltroBanco>("todas");
  const [subiendo, setSubiendo] = useState(false);
  const [fotosSubidas, setFotosSubidas] = useState<Foto[]>([]);
  const [progresoSubida, setProgresoSubida] = useState("");
  const [errorSubida, setErrorSubida] = useState("");
  const inputFotosRef = useRef<HTMLInputElement>(null);
  const fotosConsultaRef = useRef(consulta.fotos || []);
  fotosConsultaRef.current = consulta.fotos || [];

  const galeria = useQuery({
    queryKey: ["pms", "galeria-consultas"],
    queryFn: () => pmsApi.galeriaConsultas(),
    enabled: open,
    staleTime: 30_000,
  });

  const sections = galeria.data?.sections ?? [];
  const banco = useMemo(() => {
    const map = new Map(unionBanco(galeria.data).map((foto) => [foto.ruta, foto]));
    for (const foto of fotosSubidas) map.set(foto.ruta, foto);
    return [...map.values()];
  }, [galeria.data, fotosSubidas]);
  const rutasCatalogo = useMemo(() => catalogoRutas(galeria.data), [galeria.data]);

  const bancoFiltrado = useMemo(() => {
    if (filtro === "seccion") {
      const sec = sections.find((item) => item.id === editSectionId);
      if (!sec) return [];
      const rutas = new Set([
        ...(sec.rutas_activas || []).map((ruta) => ruta.replace(/^\//, "")),
        ...(sec.fotos_extra || []).map((foto) => foto.ruta.replace(/^\//, "")),
      ]);
      // Las secciones base usan su catálogo del alojamiento si aún no tienen selección manual.
      if (!rutas.size) for (const foto of sec.catalogo || []) rutas.add(foto.ruta.replace(/^\//, ""));
      return banco.filter((foto) => rutas.has(foto.ruta.replace(/^\//, "")));
    }
    if (filtro === "todas") return banco;
    const pref =
      filtro === "alpina"
        ? /alpina|pileta|parque|complejo/i
        : /suite|loft|planta/i;
    return banco.filter((f) => pref.test(f.ruta || "") || pref.test(f.nombre || ""));
  }, [banco, filtro, sections, editSectionId]);

  useEffect(() => {
    if (!open) return;
    setModo("enviar");
    setSectionId(consulta.fotos_envio_section_id || consulta.tipo_unidad || "alpina");
    setSeleccionEnvio(fotosConsultaRef.current.filter(puedeEnviar).map((f) => f.ruta.replace(/^\//, "")));
    setIncluirServicios(true);
    setIncluirUbicacion(true);
    setFotosSubidas([]);
  }, [open, consulta.fotos_envio_section_id, consulta.tipo_unidad]);

  const refrescarConsulta = async () => {
    const c = await bandejaApi.ver(consultaId, { sincronizar: false });
    onConsultaActualizada?.(c);
    return c;
  };

  const cambiarSeccion = useMutation({
    mutationFn: async (sid: string) => {
      await bandejaApi.actualizar(consultaId, {
        bandeja_opciones: { fotos_envio_section_id: sid },
      });
      return bandejaApi.ver(consultaId, { sincronizar: false });
    },
    onSuccess: (c) => {
      onConsultaActualizada?.(c);
      setSeleccionEnvio((c.fotos || []).filter(puedeEnviar).map((f) => f.ruta.replace(/^\//, "")));
    },
    onError: (e) => onAviso?.(e instanceof Error ? e.message : "No se pudo cambiar el álbum."),
  });

  const enviarFotos = useMutation({
    mutationFn: () => bandejaApi.enviarFotos(consultaId, sectionId, seleccionEnvio, incluirServicios, incluirUbicacion),
    onSuccess: (r) => {
      const partes = [
        r.fotos_enviadas ? `${r.fotos_enviadas} foto(s)` : "",
        r.videos_enviados ? `${r.videos_enviados} video(s)` : "",
        r.textos_enviados ? `${r.textos_enviados} mensaje(s) informativo(s)` : "",
      ].filter(Boolean);
      const fallidas = r.fallidas?.length ? ` ${r.fallidas.length} no se pudieron enviar.` : "";
      onAviso?.(`✅ Envié ${partes.join(" y ")} de ${r.section_label || sectionId}.${fallidas}`);
      if (r.consulta) onConsultaActualizada?.(r.consulta);
      onClose();
    },
    onError: (e) => onAviso?.(e instanceof Error ? e.message : "No se pudieron enviar las fotos."),
  });

  const guardarAlbum = useMutation({
    mutationFn: async () => {
      const title = tituloAlbum.trim();
      if (!title) throw new Error("Poné un nombre al álbum.");

      let sid = editSectionId;
      if (modo === "nuevo") {
        const created = await api.post<GaleriaConsultasResp & { section_id: string }>(
          "/api/pms/galeria-consultas/secciones",
          { label: title },
        );
        sid = created.section_id;
      } else if (modo === "editar" && sid) {
        const sec = sections.find((s) => s.id === sid);
        if (sec && title !== sec.label) {
          await api.put(`/api/pms/galeria-consultas/secciones/${encodeURIComponent(sid)}`, {
            label: title,
          });
        }
      }
      if (!sid) throw new Error("Álbum inválido.");

      const nombres = new Map(fotosSubidas.map((f) => [f.ruta, f.nombre]));
      const extras = seleccion
        .filter((r) => !rutasCatalogo.has(r) || r.startsWith("media/cms/"))
        .map((r) => ({ ruta: r, nombre: nombres.get(r) || r.split("/").pop() || r }));

      await pmsApi.putGaleriaConsultas({
        [sid]: {
          rutas_activas: seleccion.slice(0, 40),
          seleccion_manual: true,
          titulo_coleccion: title,
          titulo_manual: true,
          fotos_extra: extras,
        },
      });

      await bandejaApi.actualizar(consultaId, {
        bandeja_opciones: { fotos_envio_section_id: sid },
      });
      await qc.invalidateQueries({ queryKey: ["pms", "galeria-consultas"] });
      return { sid, title };
    },
    onSuccess: async ({ sid, title }) => {
      setSectionId(sid);
      setModo("enviar");
      const c = await refrescarConsulta();
      setSeleccionEnvio((c.fotos || []).filter(puedeEnviar).map((f) => f.ruta.replace(/^\//, "")));
      onAviso?.(`Álbum «${title}» guardado (${seleccion.length} elementos multimedia).`);
    },
    onError: (e) => onAviso?.(e instanceof Error ? e.message : "No se pudo guardar el álbum."),
  });

  const eliminarAlbum = useMutation({
    mutationFn: async (sid: string) => {
      await api.delete(`/api/pms/galeria-consultas/secciones/${encodeURIComponent(sid)}`);
      if (sectionId === sid) {
        await bandejaApi.actualizar(consultaId, { bandeja_opciones: { fotos_envio_section_id: "alpina" } });
      }
      await qc.invalidateQueries({ queryKey: ["pms", "galeria-consultas"] });
      return sid;
    },
    onSuccess: async (sid) => {
      if (sectionId === sid) setSectionId("alpina");
      if (editSectionId === sid) {
        setEditSectionId(null);
        setModo("enviar");
      }
      await refrescarConsulta();
      onAviso?.("Álbum eliminado.");
    },
    onError: (e) => onAviso?.(e instanceof Error ? e.message : "No se pudo eliminar el álbum."),
  });

  const abrirEditar = (sid: string) => {
    const sec = sections.find((s) => s.id === sid);
    if (!sec) return;
    const activas =
      sec.rutas_activas?.length > 0
        ? [...sec.rutas_activas]
        : sec.catalogo.slice(0, 8).map((f) => f.ruta);
    setEditSectionId(sid);
    setTituloAlbum(sec.label);
    setSeleccion(activas.map((r) => r.replace(/^\//, "")));
    setModo("editar");
    setFiltro("seccion");
  };

  const abrirNuevo = () => {
    setEditSectionId(null);
    setTituloAlbum("");
    setSeleccion([]);
    setModo("nuevo");
    setFiltro("todas");
  };

  const toggleFoto = (ruta: string) => {
    const r = ruta.replace(/^\//, "");
    setSeleccion((prev) => {
      if (prev.includes(r)) return prev.filter((x) => x !== r);
      if (prev.length >= 40) {
        onAviso?.("Máximo 40 fotos por álbum.");
        return prev;
      }
      return [...prev, r];
    });
  };

  const subirFotos = async (files: FileList | null) => {
    const seleccionadas = Array.from(files || []);
    const lista = seleccionadas.slice(0, 20);
    if (!lista.length) return;
    setSubiendo(true);
    setErrorSubida("");
    setProgresoSubida(`Preparando ${lista.length} archivo(s)…`);
    const agregadas: Foto[] = [];
    const fallidas: string[] = [];
    try {
      for (const [index, file] of lista.entries()) {
        setProgresoSubida(`Subiendo ${index + 1} de ${lista.length}: ${file.name}`);
        const esVideoMp4 = /\.mp4$/i.test(file.name) && (!file.type || file.type === "video/mp4" || file.type === "application/octet-stream");
        const esFoto = file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name);
        if (!esFoto && !esVideoMp4) {
          fallidas.push(`${file.name} (usá una foto o un video MP4)`);
          continue;
        }
        if (esVideoMp4 && file.size > 150 * 1024 * 1024) {
          fallidas.push(`${file.name} (el video supera el máximo de 150 MB)`);
          continue;
        }
        try {
          const form = new FormData();
          form.append("archivo", file);
          const result = await apiUpload<{ archivo?: string; url?: string }>("/api/sitio/media", form);
          const ruta = (result.archivo || result.url || "").replace(/^\//, "");
          if (!ruta) throw new Error("El servidor no devolvió la ruta de la foto.");
          agregadas.push({ ruta, url: result.url || "", nombre: file.name });
        } catch (error) {
          fallidas.push(`${file.name}: ${error instanceof Error ? error.message : "falló la carga"}`);
        }
      }
      if (agregadas.length) {
        setFotosSubidas((prev) => [...new Map([...prev, ...agregadas].map((foto) => [foto.ruta, foto])).values()]);
        setSeleccion((prev) => [...new Set([...prev, ...agregadas.map((foto) => foto.ruta)])].slice(0, 40));
        await qc.invalidateQueries({ queryKey: ["pms", "galeria-consultas"] });
      }
      if (seleccionadas.length > 20) fallidas.push(`${seleccionadas.length - 20} archivo(s) no procesados: el máximo por carga es 20.`);
      const cuentaFotos = agregadas.filter((f) => !esVideo(f)).length;
      const cuentaVideos = agregadas.length - cuentaFotos;
      const tipos = [cuentaFotos ? `${cuentaFotos} foto(s)` : "", cuentaVideos ? `${cuentaVideos} video(s)` : ""].filter(Boolean).join(" y ");
      const resumen = `${agregadas.length} de ${lista.length} archivo(s) cargados${tipos ? `: ${tipos}` : ""}${agregadas.length ? " y seleccionados para este álbum" : ""}.`;
      setProgresoSubida(resumen);
      if (fallidas.length) {
        const detalle = fallidas.join(" · ");
        setErrorSubida(detalle);
        onAviso?.(`${resumen} ${detalle}`);
      } else if (agregadas.length) onAviso?.(resumen);
    } catch (error) {
      const detalle = error instanceof Error ? error.message : "No se pudo actualizar la biblioteca de fotos.";
      setErrorSubida(detalle);
      setProgresoSubida("");
      onAviso?.(detalle);
    } finally {
      setSubiendo(false);
    }
  };

  if (!open) return null;

  const seccionesLista = sections.length
      ? sections.map((s) => ({
          id: s.id,
          label: s.label,
          fotos_activas: s.rutas_activas?.length || s.catalogo.length || 0,
        }))
      : consulta.fotos_secciones || [];

  const label =
    seccionesLista.find((s) => s.id === sectionId)?.label ||
    sections.find((s) => s.id === sectionId)?.label ||
    sectionId;
  const fotos = consulta.fotos || [];
  const fotosSeleccionadas = fotos.filter((f) => seleccionEnvio.includes(f.ruta.replace(/^\//, "")) && !esVideo(f)).length;
  const videosSeleccionados = fotos.filter((f) => seleccionEnvio.includes(f.ruta.replace(/^\//, "")) && esVideo(f)).length;

  const toggleEnvio = (foto: Foto) => {
    const ruta = foto.ruta.replace(/^\//, "");
    if (esVideo(foto) && !videoWhatsAppCompatible(foto)) {
      onAviso?.("Este video no es MP4 y WhatsApp no lo puede enviar. Usá un MP4 compatible.");
      return;
    }
    setSeleccionEnvio((prev) => prev.includes(ruta) ? prev.filter((r) => r !== ruta) : [...prev, ruta]);
  };

  const panel = layoutOmni
    ? "border-slate-200 bg-white text-slate-900"
    : "border-slate-600 bg-slate-900 text-slate-100";

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-3"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && modo === "enviar") onClose();
      }}
    >
      <section
        className={cn(
          "flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border shadow-2xl",
          panel,
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tn-fotos-envio-title"
      >
        {modo === "enviar" ? (
          <>
            <header className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
              <div className="min-w-0 flex-1">
                <h3 id="tn-fotos-envio-title" className="text-sm font-semibold">
                  Fotos por WhatsApp
                </h3>
                <p className="mt-0.5 text-xs opacity-80">
                  Elegí un álbum y tocá los elementos que querés incluir. Podés combinar fotos y videos.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="min-w-0 flex-1 text-xs">
                    Álbum
                    <select
                      className="mt-1 w-full max-w-md rounded-md border p-2 text-sm"
                      value={sectionId}
                      disabled={cambiarSeccion.isPending}
                      onChange={(e) => {
                        const sid = e.target.value;
                        setSectionId(sid);
                        setSeleccionEnvio([]);
                        cambiarSeccion.mutate(sid);
                      }}
                    >
                      {seccionesLista.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.label}
                          {s.fotos_activas ? ` · ${s.fotos_activas} fotos` : " · (armar)"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="tn-admin-btn-secondary mt-5 shrink-0 text-xs"
                    title="Editar este álbum"
                    onClick={() => abrirEditar(sectionId)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="tn-admin-btn-secondary mt-5 shrink-0 text-xs"
                    title="Crear una sección nueva sin modificar los álbumes existentes"
                    onClick={abrirNuevo}
                  >
                    <Plus className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                    Crear sección
                  </button>
                  {!(["alpina", "suite", "cualquiera"].includes(sectionId)) ? (
                    <button
                      type="button"
                      className="mt-5 inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      title={`Eliminar la sección «${label}»`}
                      aria-label={`Eliminar la sección ${label}`}
                      disabled={eliminarAlbum.isPending}
                      onClick={() => {
                        if (window.confirm(`¿Eliminar la sección «${label}»? Las fotos originales del banco no se borran.`)) eliminarAlbum.mutate(sectionId);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      <span>{eliminarAlbum.isPending ? "Eliminando…" : "Eliminar sección"}</span>
                    </button>
                  ) : null}
                </div>
              </div>
              <button type="button" className="tn-admin-btn-secondary text-xs" onClick={onClose}>
                Cerrar
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <p className="mb-2 text-xs font-medium opacity-80">
                <strong>{label}</strong> · {seleccionEnvio.length} seleccionados de {fotos.length}. Tocá cada elemento para incluirlo o quitarlo.
              </p>
              <div className="mb-3 flex flex-wrap gap-x-4 gap-y-2 rounded-lg border bg-slate-50 px-3 py-2 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={incluirServicios} onChange={(e) => setIncluirServicios(e.target.checked)} />
                  <Wrench className="h-3.5 w-3.5" aria-hidden />
                  Enviar características de {sectionId === "suite-4" || /suite.*(baja|pb)/i.test(label) ? "Suite planta baja" : sectionId === "suite-5" || /suite.*(alta|pa)/i.test(label) ? "Suite planta alta" : sectionId === "alpina" ? "Cabaña Alpina" : "la cabaña"}
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input type="checkbox" checked={incluirUbicacion} onChange={(e) => setIncluirUbicacion(e.target.checked)} />
                  <MapPin className="h-3.5 w-3.5" aria-hidden />
                  Enviar ubicación
                </label>
                <span className="basis-full text-[11px] opacity-70">Se envían después de las fotos y videos, en ese orden.</span>
              </div>
              {fotos.length ? (
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                  {fotos.map((f) => (
                    <li key={f.ruta}>
                      <button
                        type="button"
                        className={cn(
                          "relative w-full overflow-hidden rounded-lg border-2 text-left",
                          seleccionEnvio.includes(f.ruta.replace(/^\//, "")) ? "border-emerald-500 ring-2 ring-emerald-400/40" : "border-transparent opacity-60",
                          !puedeEnviar(f) && "cursor-not-allowed opacity-40",
                        )}
                        disabled={!puedeEnviar(f)}
                        aria-pressed={seleccionEnvio.includes(f.ruta.replace(/^\//, ""))}
                        title={esVideo(f) ? (videoWhatsAppCompatible(f) ? "Video MP4" : "WhatsApp requiere MP4 compatible") : "Foto"}
                        onClick={() => toggleEnvio(f)}
                      >
                        <BandejaFotoThumb foto={f} className="aspect-[4/3] w-full bg-slate-200 object-cover" />
                        <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-white">
                          {esVideo(f) ? <><Film className="mr-1 inline h-3 w-3" aria-hidden />Video</> : "Foto"}
                        </span>
                        {seleccionEnvio.includes(f.ruta.replace(/^\//, "")) ? (
                          <span className="absolute right-1 top-1 rounded-full bg-emerald-600 p-0.5 text-white"><Check className="h-3 w-3" aria-hidden /></span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm opacity-80">
                  Este álbum no tiene elementos. Tocá <strong>✏️</strong> para agregar fotos o videos MP4.
                </p>
              )}
            </div>
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
              <button
                type="button"
                className="tn-admin-btn-primary text-xs"
                disabled={!seleccionEnvio.length || enviarFotos.isPending || !consulta.telefono || cambiarSeccion.isPending}
                onClick={() => enviarFotos.mutate()}
              >
                <Send className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                {enviarFotos.isPending ? "Enviando…" : `Enviar ${fotosSeleccionadas ? `${fotosSeleccionadas} foto(s)` : ""}${fotosSeleccionadas && videosSeleccionados ? " + " : ""}${videosSeleccionados ? `${videosSeleccionados} video(s)` : ""} por WhatsApp`}
              </button>
            </footer>
          </>
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h3 className="text-sm font-semibold">
                  {modo === "nuevo" ? "Crear sección de fotos" : "Editar sección existente"}
                </h3>
                <p className="text-xs opacity-80">{modo === "editar"
                  ? `Estás editando solo «${sections.find((s) => s.id === editSectionId)?.label || tituloAlbum}». Agregá, quitá o reemplazá sus fotos y videos; guardar no cambia las demás secciones. Elegí «Todas» para buscar contenido de otras galerías.`
                  : "Esta acción crea una sección nueva sin cambiar los álbumes existentes. Poné un nombre y elegí o subí fotos y videos. Una misma foto puede estar en varias secciones."}</p>
              </div>
              <button
                type="button"
                className="tn-admin-btn-secondary text-xs"
                onClick={() => setModo("enviar")}
              >
                Cancelar
              </button>
              {modo === "editar" && editSectionId && !["alpina", "suite", "cualquiera"].includes(editSectionId) ? (
                <button type="button" className="tn-admin-btn-secondary text-xs text-rose-600" disabled={eliminarAlbum.isPending} onClick={() => {
                  const nombre = sections.find((s) => s.id === editSectionId)?.label || tituloAlbum;
                  if (window.confirm(`¿Eliminar la sección «${nombre}» y su configuración? Las fotos originales del banco no se borran.`)) eliminarAlbum.mutate(editSectionId);
                }}>
                  <Trash2 className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                  {eliminarAlbum.isPending ? "Eliminando…" : "Eliminar sección"}
                </button>
              ) : null}
            </header>
            <div className="space-y-3 border-b px-4 py-3">
              <label className="block text-xs font-medium">
                {modo === "nuevo" ? "Nombre de la sección nueva" : "Nombre de esta sección"}
                <input
                  className="mt-1 w-full rounded-md border px-3 py-2 text-sm"
                  maxLength={100}
                  placeholder="Ej. Parque y pileta, Excursiones…"
                  value={tituloAlbum}
                  onChange={(e) => setTituloAlbum(e.target.value)}
                />
              </label>
              <p className="text-xs opacity-80">
                Seleccionadas: <strong>{seleccion.length}</strong> / 40
              </p>
              <div className="flex flex-wrap gap-1">
                {(["seccion", "todas", "alpina", "suite"] as FiltroBanco[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-[11px]",
                      filtro === f ? "border-emerald-500 bg-emerald-500/15" : "opacity-70",
                    )}
                    onClick={() => setFiltro(f)}
                  >
                    {f === "seccion" ? "Solo esta sección" : f === "todas" ? "Todas" : f === "alpina" ? "Alpinas / parque" : "Suites"}
                  </button>
                ))}
                <input
                  ref={inputFotosRef}
                  type="file"
                  accept="image/*,.heic,.heif,video/mp4,.mp4"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void subirFotos(e.currentTarget.files);
                    e.currentTarget.value = "";
                  }}
                />
                <button
                  type="button"
                  className="rounded-full border px-2.5 py-1 text-[11px] font-medium"
                  disabled={subiendo || seleccion.length >= 40}
                  onClick={() => inputFotosRef.current?.click()}
                >
                  <Upload className="mr-1 inline h-3 w-3" aria-hidden />
                  {subiendo ? "Subiendo…" : "Subir fotos o video MP4"}
                </button>
              </div>
              <p className="text-[11px] opacity-75">Podés subir MP4 de hasta 150 MB. Si supera el límite de WhatsApp, el sistema lo achica al enviarlo.</p>
              {progresoSubida ? <p className={cn("w-full text-[11px]", layoutOmni ? "text-emerald-800" : "text-emerald-300")} role="status">{progresoSubida}</p> : null}
              {errorSubida ? <p className={cn("w-full break-words text-[11px]", layoutOmni ? "text-rose-700" : "text-rose-300")} role="alert">{errorSubida}</p> : null}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {galeria.isLoading ? (
                <p className="text-sm opacity-70">Cargando fotos…</p>
              ) : (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                  {bancoFiltrado.map((f) => {
                    const r = (f.ruta || "").replace(/^\//, "");
                    const on = seleccion.includes(r);
                    return (
                      <li key={r}>
                        <button
                          type="button"
                          className={cn(
                            "relative w-full overflow-hidden rounded-lg border-2 text-left",
                            on ? "border-emerald-500 ring-2 ring-emerald-400/40" : "border-transparent opacity-90",
                          )}
                          onClick={() => toggleFoto(r)}
                        >
                          <BandejaFotoThumb foto={f} className="aspect-square w-full object-cover" />
                          {on ? (
                            <span className="absolute right-1 top-1 rounded-full bg-emerald-600 p-0.5 text-white">
                              <Check className="h-3 w-3" aria-hidden />
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
              <button
                type="button"
                className="tn-admin-btn-secondary text-xs"
                disabled={guardarAlbum.isPending}
                onClick={() => setModo("enviar")}
              >
                <X className="mr-1 inline h-3.5 w-3.5" />
                Volver
              </button>
              <button
                type="button"
                className="tn-admin-btn-primary text-xs"
                disabled={guardarAlbum.isPending}
                onClick={() => guardarAlbum.mutate()}
              >
                <ImageIcon className="mr-1 inline h-3.5 w-3.5" />
                {guardarAlbum.isPending ? "Guardando…" : "Guardar álbum"}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
