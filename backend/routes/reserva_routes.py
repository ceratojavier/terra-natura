from typing import Annotated
import json
from datetime import date, datetime

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from sqlalchemy.orm import Session

from backend.config.database import get_db
from backend.config.seguridad import requiere_clave
from backend.models.unidad import Unidad
from backend.models.reserva import Reserva
from backend.schemas.fecha_ar import FechaAR
from backend.services.fechas_es import parse_fecha_ar
from backend.schemas.reserva import (
    CotizarRequest,
    ReservaCreate,
    ReservaOperacionCreate,
    ReservaOperacionGrupoCreate,
    ReservaOperacionOut,
    ReservaOut,
    ReservaPatch,
)
from backend.services import disponibilidad_service, pricing_engine, reserva_service
from backend.services.booking_pdf_parser import extraer_datos_reserva_booking_pdf

# Públicas (las usa la web de huéspedes, sin datos personales): /cotizar, /disponibilidad, /cotizacion/usd-ars.
# El resto devuelve o cambia datos de huéspedes → clave del programa.
_CON_CLAVE = [Depends(requiere_clave)]

router = APIRouter(tags=["Reservas y cotización"], prefix="/api")


@router.post("/cotizar")
def cotizar(payload: CotizarRequest, db: Session = Depends(get_db)):
    u = db.get(Unidad, payload.unidad_id)
    if not u:
        raise HTTPException(404, "Unidad no encontrada")
    if not u.disponible_para_reserva:
        raise HTTPException(400, "Unidad no reservable")

    disponible = disponibilidad_service.estadia_libre(
        db,
        payload.unidad_id,
        payload.check_in,
        payload.check_out,
    )

    cot = pricing_engine.cotizar(
        db,
        u,
        payload.check_in,
        payload.check_out,
        promo=payload.promo,
        aplicar_precio_efectivo=payload.aplicar_precio_efectivo,
    )
    from backend.services import estadia_minima_service

    minimo = estadia_minima_service.incumple(db, payload.unidad_id, payload.check_in, payload.check_out)
    disp = disponible and not minimo
    sugerencia = None
    if minimo:
        sugerencia = estadia_minima_service.sugerencia_estadia(
            payload.check_in, payload.check_out, int(minimo["min_noches"])
        )
    em_out = dict(minimo) if minimo else None
    if em_out and sugerencia:
        em_out["sugerencia"] = sugerencia
    return {
        "disponible": disp,
        "estadia_minima": em_out,
        "cotizacion": cot.model_dump(mode="json"),
    }


@router.get("/disponibilidad")
def disponibilidad(
    desde: Annotated[FechaAR, Query(description="Primera fecha (DD/MM/YYYY)")],
    hasta: Annotated[FechaAR, Query(description="Última fecha (DD/MM/YYYY)")],
    unidad_id: str | None = Query(None),
    db: Session = Depends(get_db),
):
    """Por día: lista `disponibles` o si filtrás `unidad_id`, campo `disponible` bool."""
    if hasta < desde:
        raise HTTPException(400, "hasta debe ser >= desde")
    if unidad_id and not db.get(Unidad, unidad_id):
        raise HTTPException(404, "Unidad no encontrada")
    dias = disponibilidad_service.vista_disponibilidad(db, desde, hasta, unidad_id)
    return {"desde": desde.isoformat(), "hasta": hasta.isoformat(), "dias": dias}


@router.post("/reservas/operacion", response_model=ReservaOperacionOut, dependencies=_CON_CLAVE)
def crear_reserva_operacion(body: ReservaOperacionCreate, db: Session = Depends(get_db)):
    """Alta manual confirmada — panel móvil / operación del complejo."""
    try:
        r, codigo, mensaje = reserva_service.crear_operacion(db, body)
    except ValueError as e:
        raise HTTPException(409 if "solape" in str(e).lower() else 400, str(e)) from e
    out = reserva_service.obtener(db, r.id)
    if not out:
        raise HTTPException(500, "Reserva creada pero no recuperable")
    return ReservaOperacionOut(**{**out, "codigo_reserva": codigo}, mensaje_huesped=mensaje)


@router.post("/reservas/operacion-grupo", dependencies=_CON_CLAVE)
def crear_reserva_operacion_grupo(body: ReservaOperacionGrupoCreate, db: Session = Depends(get_db)):
    """Alta manual de una estadía con varias cabañas (mismo huésped y fechas)."""
    try:
        return reserva_service.crear_operacion_grupo(db, body)
    except ValueError as e:
        raise HTTPException(409 if "solape" in str(e).lower() else 400, str(e)) from e


@router.post("/reservas", response_model=ReservaOut, dependencies=_CON_CLAVE)
def crear_reserva(body: ReservaCreate, db: Session = Depends(get_db)):
    try:
        r = reserva_service.crear(db, body)
    except ValueError as e:
        raise HTTPException(409 if "solape" in str(e).lower() else 400, str(e)) from e
    out = reserva_service.obtener(db, r.id)
    if not out:
        raise HTTPException(500, "Reserva creada pero no recuperable")
    return ReservaOut(**out)


@router.patch("/reservas/{reserva_id}", response_model=ReservaOut, dependencies=_CON_CLAVE)
def actualizar_reserva(reserva_id: str, body: ReservaPatch, db: Session = Depends(get_db)):
    try:
        r = reserva_service.patch(db, reserva_id, body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    if not r:
        raise HTTPException(404, "Reserva no encontrada")
    out = reserva_service.obtener(db, r.id)
    if not out:
        raise HTTPException(404, "Reserva no encontrada")
    return ReservaOut(**out)


@router.post(
    "/reservas/{reserva_id}/enriquecer-booking", response_model=ReservaOut, dependencies=_CON_CLAVE
)
def enriquecer_booking(
    reserva_id: str,
    body: dict,
    db: Session = Depends(get_db),
):
    """Nombre, teléfono y monto USD → ARS (Bloomberg / fallback oficial del día de la reserva)."""
    try:
        fecha = body.get("fecha_reserva_ota") or body.get("fecha_reserva")
        if isinstance(fecha, str) and fecha:
            fecha = parse_fecha_ar(fecha.strip()[:10])
        else:
            fecha = None
        out = reserva_service.enriquecer_desde_booking(
            db,
            reserva_id,
            huesped_nombre=body.get("huesped_nombre"),
            huesped_telefono=body.get("huesped_telefono"),
            precio_usd=float(body["precio_usd"]) if body.get("precio_usd") not in (None, "") else None,
            fecha_reserva_ota=fecha,
            personas=int(body["personas"]) if body.get("personas") not in (None, "") else None,
            adultos=int(body["adultos"]) if body.get("adultos") not in (None, "") else None,
            menores=int(body["menores"]) if body.get("menores") not in (None, "") else None,
            comision_usd=float(body["comision_usd"]) if body.get("comision_usd") not in (None, "") else None,
            cotizacion_usd_ars=float(body["cotizacion_usd_ars"]) if body.get("cotizacion_usd_ars") not in (None, "") else None,
            cotizacion_fuente=str(body["cotizacion_fuente"])[:40] if body.get("cotizacion_fuente") else None,
            cotizacion_fecha=body.get("cotizacion_fecha"),
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return ReservaOut(**out)


@router.post("/reservas/{reserva_id}/leer-booking-pdf", dependencies=_CON_CLAVE)
async def leer_booking_pdf(
    reserva_id: str,
    archivos: list[UploadFile] = File(...),
    db: Session = Depends(get_db),
):
    """Lee un PDF de Booking cargado por el dueño; no conserva el archivo."""
    reserva = db.get(Reserva, reserva_id)
    if not reserva:
        raise HTTPException(404, "No encontré la reserva del calendario.")
    if len(archivos) != 1:
        raise HTTPException(400, "Seleccioná un solo PDF de Booking.")
    archivo = archivos[0]
    if not (archivo.filename or "").lower().endswith(".pdf") and archivo.content_type != "application/pdf":
        raise HTTPException(400, "El archivo tiene que ser un PDF.")
    contenido = await archivo.read(10_000_001)
    if len(contenido) > 10_000_000:
        raise HTTPException(413, "El PDF supera el límite de 10 MB.")
    try:
        datos = extraer_datos_reserva_booking_pdf(contenido)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    esperado = str(getattr(reserva, "booking_reservation_id", "") or "").strip()
    extraido = str(datos.get("booking_reservation_id") or "").strip()
    if esperado and extraido and esperado != extraido:
        raise HTTPException(409, "El número de reserva del PDF no coincide con la reserva seleccionada.")
    return {"datos": datos, "pdf_guardado": False}


@router.get("/reservas/{reserva_id}/mensaje-booking", dependencies=_CON_CLAVE)
def mensaje_booking(
    reserva_id: str,
    ia: bool = Query(True, description="Pedir a la IA el WhatsApp para el huésped"),
    db: Session = Depends(get_db),
):
    """Seña 50 % / saldo / alias calculados + WhatsApp para el huésped redactado por la IA de la app."""
    from backend.models.reserva import Reserva
    from backend.services import mensaje_booking_service

    reserva = db.get(Reserva, reserva_id)
    if not reserva:
        raise HTTPException(404, "Reserva no encontrada")
    return mensaje_booking_service.preparar(db, reserva, con_ia=ia)


@router.get("/reservas/{reserva_id}/guia-link", dependencies=_CON_CLAVE)
def enlace_guia_booking(reserva_id: str, db: Session = Depends(get_db)):
    """Enlace firmado y personalizado para abrir la guía en la unidad de esta reserva."""
    from backend.models.reserva import Reserva
    from backend.services import guia_reservas_public_service

    reserva = db.get(Reserva, reserva_id)
    if not reserva or reserva.estado in ("cancelada", "no_show"):
        raise HTTPException(404, "No encontramos una reserva vigente para compartir la guía.")
    unidad = db.get(Unidad, reserva.unidad_id)
    token = guia_reservas_public_service.emitir_token_reserva(reserva)
    return {
        "url": f"https://alpinasterranatura.com.ar/guia/?reserva={token}&v=c62ai8YFtr1Mb7DaE_mb2",
        "unidad_nombre": unidad.nombre if unidad else reserva.unidad_id,
    }


@router.get("/reservas/{reserva_id}/flujo-reserva", dependencies=_CON_CLAVE)
def flujo_reserva(reserva_id: str, db: Session = Depends(get_db)):
    """Estado operativo de mensajes, seña y registro del huésped en la guía."""
    from backend.models.reserva import Reserva
    from backend.models.reserva_cobro import ReservaCobro
    from backend.models.huesped import Huesped
    from backend.models.guia_cuenta import GuiaEvento

    reserva = db.get(Reserva, reserva_id)
    if not reserva:
        raise HTTPException(404, "Reserva no encontrada")
    try:
        extra = json.loads(reserva.datos_extra_json or "{}")
    except (TypeError, json.JSONDecodeError):
        extra = {}
    flujo = extra.get("flujo_reserva") if isinstance(extra.get("flujo_reserva"), dict) else {}
    pagos = db.query(ReservaCobro).filter(ReservaCobro.reserva_id == reserva.id).all()
    sena_pagada = sum(float(p.monto or 0) for p in pagos if (p.tipo or "").strip().lower() in {"seña", "sena", "senia"})
    objetivo = round(float(reserva.precio_total or 0) / 2)
    huesped = db.get(Huesped, reserva.huesped_id) if reserva.huesped_id else None
    apertura = db.query(GuiaEvento).filter(GuiaEvento.reserva_id == reserva.id, GuiaEvento.tipo == "guia_open").order_by(GuiaEvento.creado_en.desc()).first()
    return {
        "solicitud_sena_enviada_en": flujo.get("solicitud_sena_enviada_en"),
        "guia_enviada_en": flujo.get("guia_enviada_en"),
        "sena_pagada": sena_pagada,
        "sena_objetivo": objetivo,
        "sena_registrada": objetivo > 0 and sena_pagada >= objetivo - 1,
        "guia_abierta": apertura is not None,
        "guia_abierta_en": apertura.creado_en.isoformat() if apertura else None,
        "datos_cliente_cargados": bool(huesped and huesped.documento_numero),
        "dni": huesped.documento_numero if huesped else None,
    }


@router.post("/reservas/{reserva_id}/flujo-reserva/marcar", dependencies=_CON_CLAVE)
def marcar_flujo_reserva(reserva_id: str, body: dict, db: Session = Depends(get_db)):
    """Guarda la confirmación manual de que el mensaje se envió realmente por WhatsApp."""
    from backend.models.reserva import Reserva

    reserva = db.get(Reserva, reserva_id)
    if not reserva:
        raise HTTPException(404, "Reserva no encontrada")
    etapa = str(body.get("etapa") or "").strip()
    campo = {
        "solicitud_sena": "solicitud_sena_enviada_en",
        "guia": "guia_enviada_en",
        "formulario": "formulario_enviado_en",
    }.get(etapa)
    if not campo:
        raise HTTPException(400, "Etapa inválida")
    try:
        extra = json.loads(reserva.datos_extra_json or "{}")
    except (TypeError, json.JSONDecodeError):
        extra = {}
    if not isinstance(extra, dict):
        extra = {}
    flujo = extra.get("flujo_reserva")
    if not isinstance(flujo, dict):
        flujo = {}
    flujo[campo] = datetime.utcnow().isoformat(timespec="seconds") + "Z"
    extra["flujo_reserva"] = flujo
    reserva.datos_extra_json = json.dumps(extra, ensure_ascii=False)
    db.commit()
    return {"ok": True, campo: flujo[campo]}


@router.get("/reservas/formularios-pendientes", dependencies=_CON_CLAVE)
def formularios_pendientes(db: Session = Depends(get_db)):
    """Reservas vigentes con enlace de formulario enviado y datos aún incompletos."""
    from backend.models.reserva import Reserva
    from backend.models.huesped import Huesped
    from backend.models.chat_conversacion import ChatMensaje

    hoy = date.today()
    reservas = db.query(Reserva).filter(
        Reserva.check_out >= hoy,
        Reserva.estado.notin_(("cancelada", "no_show")),
    ).order_by(Reserva.check_in.asc()).all()
    pendientes = []
    for reserva in reservas:
        try:
            extra = json.loads(reserva.datos_extra_json or "{}")
        except (TypeError, json.JSONDecodeError):
            continue
        flujo = extra.get("flujo_reserva") if isinstance(extra, dict) else None
        flujo = flujo if isinstance(flujo, dict) else {}
        enviado = flujo.get("formulario_enviado_en")
        if not enviado:
            mensaje = db.query(ChatMensaje).filter(
                ChatMensaje.direccion == "out",
                ChatMensaje.texto.contains(f"reserva-sena.html?id={reserva.id}"),
            ).order_by(ChatMensaje.creado_en.desc()).first()
            enviado = mensaje.creado_en.isoformat() if mensaje else None
        if not enviado:
            continue
        huesped = db.get(Huesped, reserva.huesped_id) if reserva.huesped_id else None
        if huesped and str(huesped.documento_numero or "").strip():
            continue
        pendientes.append({
            "id": reserva.id,
            "codigo": reserva.codigo_reserva,
            "nombre": reserva.huesped_nombre or "Huésped sin nombre",
            "unidad_id": reserva.unidad_id,
            "check_in": reserva.check_in.isoformat(),
            "check_out": reserva.check_out.isoformat(),
            "enviado_en": enviado,
        })
    return pendientes


@router.get("/cotizacion/usd-ars")
def cotizacion_usd_ars(
    fecha: Annotated[FechaAR | None, Query(description="Día de la reserva (DD/MM/YYYY)")] = None,
):
    from backend.services.bloomberg_usdars import cotizacion_usd_ars as _cot

    return _cot(fecha, solo_bloomberg=True)


@router.get("/reservas", response_model=list[ReservaOut], dependencies=_CON_CLAVE)
def listar_reservas(
    unidad_id: str | None = None,
    desde: Annotated[FechaAR | None, Query()] = None,
    hasta: Annotated[FechaAR | None, Query()] = None,
    estado: str | None = Query(None),
    origen: str | None = Query(None),
    db: Session = Depends(get_db),
):
    if (desde is None) != (hasta is None):
        raise HTTPException(400, "Enviá ambos desde y hasta o ninguno")
    rows = reserva_service.listar(
        db,
        unidad_id=unidad_id,
        desde=desde,
        hasta=hasta,
        estado=estado,
        origen=origen,
    )
    return [ReservaOut(**x) for x in rows]


@router.get("/reservas-resumen", dependencies=_CON_CLAVE)
def resumen_recaudacion(
    desde: Annotated[FechaAR, Query(description="Inicio del período (DD/MM/YYYY)")],
    hasta: Annotated[FechaAR, Query(description="Fin del período, inclusive (DD/MM/YYYY)")],
    origen: str | None = Query(
        None, description="booking | manual | todos (vacío = todos)"
    ),
    db: Session = Depends(get_db),
):
    """Totales de recaudación y comisiones para el panel del dueño."""
    return reserva_service.resumen_recaudacion(
        db, desde=desde, hasta=hasta, origen=origen
    )


@router.get("/reservas/{reserva_id}", response_model=ReservaOut, dependencies=_CON_CLAVE)
def obtener_reserva(reserva_id: str, db: Session = Depends(get_db)):
    row = reserva_service.obtener(db, reserva_id)
    if not row:
        raise HTTPException(404, "Reserva no encontrada")
    return ReservaOut(**row)
