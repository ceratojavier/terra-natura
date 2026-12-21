"""PMS Administración — reservas y huéspedes."""
from datetime import date, datetime
import hashlib
import json
import secrets
from datetime import timedelta
import re
from typing import Annotated, Literal

from fastapi import APIRouter, Body, Depends, File, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.config.database import get_db
from backend.config.seguridad import requiere_clave
from backend.schemas.pms_admin import PmsHuespedCreate, PmsHuespedPatch, PmsReservaPatch
from backend.schemas.fecha_ar import FechaAR
from backend.schemas.reserva import ReservaOut
from backend.services import pms_admin_service, reserva_service
from backend.models.reserva import Reserva
from backend.models.config_sistema import ConfigSistema
from backend.models.unidad import Unidad
from backend.models.consulta_lead import ConsultaLead

router = APIRouter(
    prefix="/api/pms",
    tags=["PMS Administración"],
    dependencies=[Depends(requiere_clave)],
)

from backend.routes.marketing_fidelizacion_routes import router as marketing_fidelizacion_router
router.include_router(marketing_fidelizacion_router)


class LinkReservaSeniaIn(BaseModel):
    unidad_ids: list[str] = Field(min_length=1, max_length=5)
    check_in: date
    check_out: date
    precio_noche: float = Field(gt=0, le=10_000_000)
    total_estadia: float | None = Field(default=None, gt=0, le=100_000_000)
    tipo_promocion: Literal["ninguna", "noches", "descuento"] = "ninguna"
    noches_cobradas: int | None = Field(default=None, ge=1, le=365)
    descuento_porcentaje: float = Field(default=0, ge=0, le=100)
    adultos: int = Field(ge=1, le=20)
    menores: int = Field(default=0, ge=0, le=20)
    edades_menores: list[int] = Field(default_factory=list, max_length=12)
    sena_porcentaje: float = Field(default=50, gt=0, le=100)
    sena_monto: float | None = Field(default=None, gt=0)
    consulta_id: str | None = Field(default=None, max_length=36)


@router.post("/reservas/link-senia")
def crear_link_reserva_senia(body: LinkReservaSeniaIn, db: Session = Depends(get_db)):
    """Crea holds auditables y un enlace seguro para que el huésped complete la reserva."""
    from backend.services import disponibilidad_service
    from backend.services.datos_extra_service import asignar_grupo_estadia_reserva, guardar_extra_merge
    from backend.services.journey_state_machine import aplicar_reserva_seguro
    from backend.models.reserva import Reserva
    from backend.config import settings

    ids = list(dict.fromkeys(body.unidad_ids))
    consulta = db.get(ConsultaLead, body.consulta_id) if body.consulta_id else None
    if body.consulta_id and not consulta:
        raise HTTPException(404, "No encuentro la conversación seleccionada.")
    if len(ids) != len(body.unidad_ids):
        raise HTTPException(400, "No repitas una cabaña.")
    if body.check_out <= body.check_in:
        raise HTTPException(400, "La salida debe ser posterior al ingreso.")
    unidades = {u.id: u for u in db.query(Unidad).filter(Unidad.id.in_(ids)).all()}
    if len(unidades) != len(ids) or any(not unidades[x].disponible_para_reserva for x in ids):
        raise HTTPException(400, "Una cabaña seleccionada no está disponible para reservar.")
    noches = (body.check_out - body.check_in).days
    if body.tipo_promocion == "noches" and (body.noches_cobradas is None or body.noches_cobradas > noches):
        raise HTTPException(400, "Las noches cobradas deben estar entre 1 y las noches de la estadía.")
    total_base = float(body.precio_noche) * noches * len(ids)
    if body.total_estadia is not None:
        # Un total editado por la persona tiene prioridad sobre la tarifa y la promoción.
        total_grupo = round(float(body.total_estadia), 2)
    elif body.tipo_promocion == "noches":
        total_grupo = round(float(body.precio_noche) * int(body.noches_cobradas or noches) * len(ids), 2)
    elif body.tipo_promocion == "descuento":
        total_grupo = round(total_base * (100 - body.descuento_porcentaje) / 100, 2)
    else:
        total_grupo = round(total_base, 2)
    sena_grupo = float(body.sena_monto) if body.sena_monto is not None else round(total_grupo * body.sena_porcentaje / 100, 2)
    if sena_grupo > total_grupo:
        raise HTTPException(400, "La seña no puede superar el total de la estadía.")
    if body.adultos + body.menores > sum(int(unidades[x].capacidad_max or 0) for x in ids):
        raise HTTPException(400, "La cantidad de pasajeros supera la capacidad seleccionada.")

    # Lock and validate every selected unit before making any hold.
    token = secrets.token_urlsafe(32)
    grupo_id = secrets.token_urlsafe(18)
    vence = datetime.utcnow() + timedelta(hours=48)
    precio_noche_efectivo = total_grupo / (noches * len(ids))
    totales_por_unidad = [round(total_grupo / len(ids), 2) for _ in ids]
    if totales_por_unidad:
        totales_por_unidad[-1] = round(total_grupo - sum(totales_por_unidad[:-1]), 2)
    partes_sena = [round(sena_grupo / len(ids), 2) for _ in ids]
    if partes_sena:
        partes_sena[-1] = round(sena_grupo - sum(partes_sena[:-1]), 2)
    reservas = []
    adultos_pend, menores_pend = body.adultos, body.menores
    try:
        for uid in sorted(ids):
            disponibilidad_service.bloqueo_service.bloquear_unidad(db, uid)
            disponibilidad_service.asegurar_estadia_libre_con_bloqueo(db, uid, body.check_in, body.check_out)
        for indice, uid in enumerate(ids):
            unidad = unidades[uid]
            cupo = int(unidad.capacidad_max or 0)
            adultos = min(adultos_pend, cupo)
            menores = min(menores_pend, cupo - adultos)
            adultos_pend -= adultos
            menores_pend -= menores
            total = totales_por_unidad[indice]
            sena = partes_sena[indice]
            reserva = Reserva(
                unidad_id=uid, check_in=body.check_in, check_out=body.check_out,
                estado="pre_reserva", hold_expira_en=vence, origen="whatsapp",
                huesped_nombre=None, huesped_telefono=None, personas=adultos + menores,
                adultos=adultos, menores=menores,
                edades_menores=",".join(str(int(x)) for x in body.edades_menores[:12]) or None,
                precio_total=total, sena_monto=sena, sena_porcentaje=body.sena_porcentaje,
                saldo_monto=round(total - sena, 2),
            )
            asignar_grupo_estadia_reserva(reserva, grupo_id)
            reserva.datos_extra_json = guardar_extra_merge(reserva.datos_extra_json, {
                "reserva_link": {"token_sha256": hashlib.sha256(token.encode()).hexdigest(), "grupo_id": grupo_id,
                                 "precio_noche": round(precio_noche_efectivo, 2),
                                 "precio_noche_base": round(float(body.precio_noche), 2),
                                 "promocion": {"tipo": body.tipo_promocion, "noches_cobradas": body.noches_cobradas if body.tipo_promocion == "noches" else None,
                                               "descuento_porcentaje": body.descuento_porcentaje if body.tipo_promocion == "descuento" else 0},
                                 "creado_por": "bandeja" if consulta else "calendario",
                                 "consulta_id": consulta.id if consulta else None}
            })
            db.add(reserva)
            reservas.append(reserva)
        if adultos_pend or menores_pend:
            raise HTTPException(400, "No se pudieron distribuir las personas entre las cabañas.")
        db.commit()
        for reserva in reservas:
            db.refresh(reserva)
            aplicar_reserva_seguro(db, reserva)
    except Exception:
        db.rollback()
        raise
    base = (settings.PUBLIC_SITE_URL or "https://alpinasterranatura.com.ar").rstrip("/")
    primary = reservas[0]
    return {
        "ok": True, "reserva_id": primary.id,
        "codigo": reserva_service.codigo_reserva_amigable(primary.id), "token": token,
        "pagina_senia": f"{base}/reserva-sena.html?id={primary.id}&codigo={reserva_service.codigo_reserva_amigable(primary.id)}&token={token}",
        "noches": noches, "total": sum(float(r.precio_total or 0) for r in reservas),
        "sena": sum(float(r.sena_monto or 0) for r in reservas), "reservas": len(reservas),
    }


def _booking_comision_mes(db: Session, mes: str) -> dict:
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", mes):
        raise HTTPException(400, "El mes debe tener formato AAAA-MM")
    anio, numero_mes = map(int, mes.split("-"))
    inicio = date(anio, numero_mes, 1)
    fin = date(anio + (numero_mes == 12), 1 if numero_mes == 12 else numero_mes + 1, 1)
    filas = db.query(Reserva).filter(
        Reserva.check_in >= inicio,
        Reserva.check_in < fin,
        Reserva.estado != "cancelada",
    ).order_by(Reserva.check_in.asc(), Reserva.huesped_nombre.asc()).all()
    filas = [r for r in filas if "booking" in str(r.origen or "").lower() or r.booking_reservation_id]
    meses_db = db.query(Reserva.check_in, Reserva.origen, Reserva.booking_reservation_id).filter(Reserva.estado != "cancelada").distinct().all()
    meses = sorted({f"{d.year:04d}-{d.month:02d}" for d, origen, booking_id in meses_db if d and ("booking" in str(origen or "").lower() or booking_id)}, reverse=True)
    cfg = db.get(ConfigSistema, f"booking_comision_factura_{mes}")
    tipo_cambio_factura = None
    if cfg:
        try:
            import json
            tipo_cambio_factura = float(json.loads(cfg.valor).get("tipo_cambio_factura") or 0) or None
        except (ValueError, TypeError, AttributeError):
            tipo_cambio_factura = None

    reservas = []
    totales = {k: 0.0 for k in ("precio_usd", "bruto_ars", "comision_usd", "comision_cobrada_ars", "neto_estimado_ars", "noches")}
    for r in filas:
        noches = max(1, (r.check_out - r.check_in).days)
        total_usd = float(r.precio_usd or 0)
        cotizacion = float(r.cotizacion_usd_ars or 0)
        total_ars = float(r.precio_total or (total_usd * cotizacion))
        comision_usd = float(r.comision_usd if r.comision_usd is not None else total_usd * reserva_service.BOOKING_COMISION)
        comision_ars = comision_usd * cotizacion
        neto = total_ars - comision_ars
        item = {
            "id": r.id, "nombre": r.huesped_nombre or "Reserva Booking", "unidad_id": r.unidad_id,
            "check_in": r.check_in.isoformat(), "check_out": r.check_out.isoformat(), "noches": noches,
            "precio_usd": round(total_usd, 2), "cotizacion_usd_ars": cotizacion or None,
            "bruto_ars": round(total_ars, 2), "comision_usd": round(comision_usd, 2),
            "comision_cobrada_ars": round(comision_ars, 2), "neto_estimado_ars": round(neto, 2),
            "neto_noche_estimado_ars": round(neto / noches, 2),
        }
        reservas.append(item)
        for key, value in (("precio_usd", total_usd), ("bruto_ars", total_ars), ("comision_usd", comision_usd), ("comision_cobrada_ars", comision_ars), ("neto_estimado_ars", neto), ("noches", noches)):
            totales[key] += value

    gasto_real_ars = totales["comision_usd"] * tipo_cambio_factura if tipo_cambio_factura else None
    return {
        "mes": mes, "meses": meses, "reservas": reservas,
        "resumen": {
            "cantidad_reservas": len(reservas), "noches": int(totales["noches"]),
            "precio_usd": round(totales["precio_usd"], 2), "bruto_ars": round(totales["bruto_ars"], 2),
            "comision_usd": round(totales["comision_usd"], 2),
            "comision_cobrada_ars": round(totales["comision_cobrada_ars"], 2),
            "neto_estimado_ars": round(totales["neto_estimado_ars"], 2),
            "tipo_cambio_factura": tipo_cambio_factura,
            "comision_factura_ars": round(gasto_real_ars, 2) if gasto_real_ars is not None else None,
            "neto_real_ars": round(totales["bruto_ars"] - gasto_real_ars, 2) if gasto_real_ars is not None else None,
            "resultado_cambiario_ars": round(totales["comision_cobrada_ars"] - gasto_real_ars, 2) if gasto_real_ars is not None else None,
        },
    }


@router.get("/booking/comisiones")
def historial_comisiones_booking(mes: str = Query(..., description="Mes de check-in AAAA-MM"), db: Session = Depends(get_db)):
    return _booking_comision_mes(db, mes)


@router.put("/booking/comisiones/{mes}")
def guardar_cambio_booking(mes: str, body: dict, db: Session = Depends(get_db)):
    try:
        _booking_comision_mes(db, mes)
        tipo_cambio = float(body.get("tipo_cambio_factura") or 0)
    except (TypeError, ValueError):
        raise HTTPException(400, "Ingresá el tipo de cambio aplicado en la factura de Booking")
    if not 0 < tipo_cambio < 1_000_000:
        raise HTTPException(400, "El tipo de cambio debe ser mayor que cero")
    from backend.services.config_service import set_config
    set_config(db, f"booking_comision_factura_{mes}", {
        "tipo_cambio_factura": round(tipo_cambio, 4),
        "registrado_en": datetime.utcnow().isoformat(timespec="seconds") + "Z",
    }, merge=False)
    return _booking_comision_mes(db, mes)


@router.get("/reservas")
def listar_reservas(
    q: str = Query("", description="Código TN, nombre, teléfono"),
    desde: Annotated[FechaAR | None, Query()] = None,
    hasta: Annotated[FechaAR | None, Query()] = None,
    estado: str | None = None,
    origen: str | None = None,
    limite: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    if (desde is None) != (hasta is None):
        raise HTTPException(400, "Enviá ambos desde y hasta o ninguno")
    return pms_admin_service.listar_reservas_pms(
        db,
        q=q,
        desde=desde,
        hasta=hasta,
        estado=estado,
        origen=origen,
        limite=limite,
        offset=offset,
    )


@router.get("/reservas/{reserva_id}")
def detalle_reserva(reserva_id: str, db: Session = Depends(get_db)):
    out = pms_admin_service.detalle_reserva_pms(db, reserva_id)
    if not out:
        raise HTTPException(404, "Reserva no encontrada")
    return out


@router.patch("/reservas/{reserva_id}")
def patch_reserva(reserva_id: str, body: PmsReservaPatch, db: Session = Depends(get_db)):
    try:
        return pms_admin_service.patch_reserva_pms(db, reserva_id, body)
    except ValueError as e:
        msg = str(e)
        code = 409 if "solape" in msg.lower() or "bloqueo" in msg.lower() or "ocupad" in msg.lower() else 400
        raise HTTPException(code, msg) from e


@router.post("/reservas/{reserva_id}/ya-se-retiro")
def ya_se_retiro(reserva_id: str, db: Session = Depends(get_db)):
    """Marca la estadía como retirada y arma el saludo. No envía el WhatsApp."""
    from backend.services.retiro_huesped_service import marcar_ya_se_retiro

    try:
        return marcar_ya_se_retiro(db, reserva_id)
    except ValueError as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e


@router.post("/reservas/{reserva_id}/mensaje-encuesta-google")
def mensaje_encuesta_google_reserva(reserva_id: str, db: Session = Depends(get_db)):
    """Prepara una invitación editable para la reseña directa en Google Maps."""
    from backend.services.retiro_huesped_service import armar_mensaje_encuesta_google
    try:
        return armar_mensaje_encuesta_google(db, reserva_id)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


class EncuestaBeneficioBody(BaseModel):
    # Se conserva el campo para clientes de la app que aún lo envían; el beneficio
    # post-estadía ahora se ofrece igual, haya usado o no la guía.
    uso_guia: bool | None = None


@router.post("/reservas/{reserva_id}/encuesta-beneficio")
def encuesta_beneficio(reserva_id: str, body: EncuestaBeneficioBody, db: Session = Depends(get_db)):
    """Prepara encuesta y beneficio para la reserva, sin preguntar por el uso de la guía."""
    from backend.services.encuesta_beneficio_service import armar_encuesta_beneficio

    try:
        return armar_encuesta_beneficio(db, reserva_id, uso_guia=False)
    except ValueError as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e


@router.post("/beneficio-prueba")
def beneficio_prueba(db: Session = Depends(get_db)):
    """Crea un beneficio en el teléfono del dueño para probarlo. No se lo manda a un huésped."""
    from backend.services.encuesta_beneficio_service import crear_beneficio_prueba

    return crear_beneficio_prueba(db)


@router.post("/beneficio-prueba/enviar")
def enviar_beneficio_prueba(db: Session = Depends(get_db)):
    """Genera la prueba y la envía al WhatsApp del dueño para que vea el mensaje real."""
    from backend.services.encuesta_beneficio_service import crear_beneficio_prueba, telefono_dueno
    from backend.services.whatsapp_cloud_service import enviar_texto
    prueba = crear_beneficio_prueba(db)
    resultado = enviar_texto("5493541571190", prueba["mensaje"], via="app")
    if not resultado.get("ok"):
        return {"ok": False, "codigo": prueba.get("codigo"), "mensaje": prueba["mensaje"], "telefono": telefono_dueno(), "aviso": resultado.get("error") or "WhatsApp no confirmó el envío."}
    return {"ok": True, "codigo": prueba.get("codigo"), "telefono": "+54 9 3541 571190", "aviso": "Prueba enviada a tu WhatsApp."}


@router.post("/beneficio-prueba/sacar")
def sacar_beneficio_prueba(db: Session = Depends(get_db)):
    """Anula el beneficio de prueba. El código deja de servir."""
    from backend.services.encuesta_beneficio_service import sacar_beneficio_prueba

    return sacar_beneficio_prueba(db)


@router.get("/cumples-proximos")
def cumples_proximos(db: Session = Depends(get_db)):
    from backend.services.cumple_huesped_service import avisos_cumple

    items = avisos_cumple(db)
    return {"items": items, "total": len(items)}


@router.delete("/reservas/{reserva_id}")
def eliminar_reserva(reserva_id: str, db: Session = Depends(get_db)):
    """Borra la reserva y sus pagos (queda copia en data/reservas_borradas.jsonl)."""
    from backend.services import reserva_service

    try:
        return reserva_service.eliminar(db, reserva_id)
    except ValueError as e:
        db.rollback()
        raise HTTPException(404, str(e)) from e


class BloqueoLote(BaseModel):
    unidad_ids: list[str] = Field(min_length=1)
    desde: date
    hasta: date
    motivo: str = "otro"
    nota: str | None = None


class BloqueoQuitarLote(BaseModel):
    unidad_ids: list[str] = Field(min_length=1)
    desde: date
    hasta: date


class BloqueoPatch(BaseModel):
    motivo: str | None = None
    nota: str | None = None
    desde: date | None = None
    hasta: date | None = None
    unidad_id: str | None = None


class BloqueoContacto(BaseModel):
    nombre: str = Field(min_length=2, max_length=160)
    telefono: str = Field(min_length=8, max_length=40)
    consulta_id: str | None = Field(default=None, max_length=36)


class BloqueoReservaFirme(BaseModel):
    nombre: str = Field(min_length=2, max_length=80)
    telefono: str = Field(min_length=8, max_length=40)
    adultos: int = Field(default=2, ge=0, le=12)
    menores: int = Field(default=0, ge=0, le=12)
    total: float | None = Field(default=None, ge=0)
    huesped_id: str | None = Field(default=None, max_length=36)
    documento: str | None = Field(default=None, max_length=48)
    domicilio: str | None = Field(default=None, max_length=200)
    provincia: str | None = Field(default=None, max_length=80)
    ciudad: str | None = Field(default=None, max_length=120)


@router.get("/bloqueos")
def listar_bloqueos(desde: date, hasta: date, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    return {"items": bc.listar(db, desde, hasta)}


@router.post("/bloqueos")
def crear_bloqueos(body: BloqueoLote, db: Session = Depends(get_db)):
    """Saca de la venta esas noches en esas cabañas (las noches con reserva quedan como están)."""
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.crear_lote(db, body.unidad_ids, body.desde, body.hasta, body.motivo, body.nota)
    except ValueError as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e


@router.post("/bloqueos/quitar")
def quitar_bloqueos_lote(body: BloqueoQuitarLote, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.quitar_lote(db, body.unidad_ids, body.desde, body.hasta)
    except ValueError as e:
        db.rollback()
        raise HTTPException(400, str(e)) from e


@router.patch("/bloqueos/{bloqueo_id}")
def editar_bloqueo(bloqueo_id: str, body: BloqueoPatch, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.editar(db, bloqueo_id, **body.model_dump())
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e


@router.post("/bloqueos/{bloqueo_id}/desistir")
def desistir_hold(bloqueo_id: str, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.desistir_hold(db, bloqueo_id)
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


@router.post("/bloqueos/{bloqueo_id}/contacto")
def asociar_contacto_hold(bloqueo_id: str, body: BloqueoContacto, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.asociar_contacto_hold(db, bloqueo_id, **body.model_dump())
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e


@router.post("/bloqueos/{bloqueo_id}/confirmar-reserva")
def confirmar_hold_como_reserva(bloqueo_id: str, body: BloqueoReservaFirme, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    try:
        return bc.confirmar_hold_como_reserva(db, bloqueo_id, **body.model_dump())
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        db.rollback()
        raise HTTPException(409, str(e)) from e


@router.delete("/bloqueos/{bloqueo_id}")
def borrar_bloqueo(bloqueo_id: str, db: Session = Depends(get_db)):
    from backend.services import bloqueos_calendario_service as bc

    if not bc.quitar(db, bloqueo_id):
        raise HTTPException(404, "No encontré ese bloqueo.")
    return {"ok": True}


@router.get("/conciliacion")
def conciliacion_mp(db: Session = Depends(get_db)):
    from backend.services.conciliacion_mp_service import conciliar

    return conciliar(db)


class ConciliacionMpConfirmar(BaseModel):
    cobro_id: str = Field(min_length=1, max_length=36)
    mp_id: str = Field(min_length=1, max_length=120)


@router.post("/conciliacion/importar")
def importar_conciliacion_mp(archivo: UploadFile = File(...), db: Session = Depends(get_db)):
    from backend.services.conciliacion_mp_service import MAX_CSV_BYTES, importar_reporte

    try:
        return importar_reporte(db, archivo.file.read(MAX_CSV_BYTES + 1))
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/conciliacion/confirmar")
def confirmar_conciliacion_mp(body: ConciliacionMpConfirmar, db: Session = Depends(get_db)):
    from backend.services.conciliacion_mp_service import confirmar

    try:
        confirmar(db, body.cobro_id, body.mp_id)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"ok": True}


@router.get("/cobros/todos")
def listar_cobros_todos(
    db: Session = Depends(get_db),
    desde: str | None = None,
    hasta: str | None = None,
    metodo: str | None = None,
    limite: int = Query(3000, ge=1, le=5000),
):
    from backend.services.pms_cobros_list_service import listar_cobros
    from backend.services.fechas_es import parse_fecha_ar

    d = parse_fecha_ar(desde) if desde else None
    h = parse_fecha_ar(hasta) if hasta else None
    return {"items": listar_cobros(db, desde=d, hasta=h, metodo=metodo or None, limite=limite)}


@router.get("/caja/resumen")
def caja_resumen(
    desde: Annotated[FechaAR, Query()],
    hasta: Annotated[FechaAR, Query()],
    origen: str | None = None,
    db: Session = Depends(get_db),
):
    from backend.services.pms_caja_service import resumen_caja

    if hasta <= desde:
        raise HTTPException(400, "hasta debe ser posterior a desde")
    return resumen_caja(db, desde=desde, hasta=hasta, origen=origen)


@router.get("/caja/detalle")
def caja_detalle(
    desde: Annotated[FechaAR, Query()],
    hasta: Annotated[FechaAR, Query()],
    origen: str | None = None,
    limite: int = Query(2000, ge=1, le=2000),
    db: Session = Depends(get_db),
):
    from backend.services.pms_caja_service import detalle_caja

    if hasta <= desde:
        raise HTTPException(400, "hasta debe ser posterior a desde")
    return {"items": detalle_caja(db, desde=desde, hasta=hasta, origen=origen, limite=limite)}


@router.get("/caja/export-arca")
def caja_export_arca(
    desde: Annotated[FechaAR, Query()],
    hasta: Annotated[FechaAR, Query()],
    db: Session = Depends(get_db),
):
    from backend.models.reserva import Reserva
    from backend.services.pms_caja_service import detalle_caja, export_arca_fila
    from backend.services.pms_folio_service import folio_resumen_lectura

    items = detalle_caja(db, desde=desde, hasta=hasta, limite=300)
    filas = []
    for it in items:
        r = db.get(Reserva, it["reserva_id"])
        if not r:
            continue
        folio = folio_resumen_lectura(db, r)
        filas.append(export_arca_fila(r, folio))
    return {"desde": desde.isoformat(), "hasta": hasta.isoformat(), "filas": filas}


@router.get("/ocupacion")
def ocupacion_periodo(
    desde: Annotated[FechaAR, Query()],
    hasta: Annotated[FechaAR, Query()],
    db: Session = Depends(get_db),
):
    from backend.services.pms_ocupacion_service import resumen_ocupacion

    if hasta < desde:
        raise HTTPException(400, "hasta no puede ser anterior a desde")
    try:
        return resumen_ocupacion(db, desde, hasta)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


class GastoIn(BaseModel):
    fecha: date
    monto: float = Field(gt=0)
    moneda: str = "ARS"
    categoria: str = "otro"
    tipo_partida: str = "gasto"
    crear_regla: bool = False
    periodicidad: str = "mensual"
    proveedor: str | None = None
    descripcion: str | None = None
    nro_factura: str | None = None
    metodo_pago: str | None = None
    nota: str | None = None


class GastoPatch(BaseModel):
    fecha: date | None = None
    monto: float | None = Field(default=None, gt=0)
    moneda: str | None = None
    categoria: str | None = None
    tipo_partida: str | None = None
    proveedor: str | None = None
    descripcion: str | None = None
    nro_factura: str | None = None
    metodo_pago: str | None = None
    nota: str | None = None


class PresupuestoMesIn(BaseModel):
    mes: str = Field(pattern=r"^\d{4}-\d{2}$")
    monto_ars: float = Field(ge=0)


class PresupuestoPartidaIn(BaseModel):
    mes: str = Field(pattern=r"^\d{4}-\d{2}$")
    categoria: str = Field(min_length=1, max_length=32)
    monto_base_ars: float = Field(ge=0)
    inflacion_pct: float = Field(ge=0, le=1000)


class GastoReglaPatch(BaseModel):
    proveedor: str | None = Field(default=None, max_length=160)
    categoria: str | None = Field(default=None, max_length=32)
    tipo_partida: str | None = None
    periodicidad: str | None = None
    mes_referencia: int | None = Field(default=None, ge=1, le=12)
    activa: bool | None = None


@router.get("/gastos")
def listar_gastos(
    desde: Annotated[FechaAR | None, Query()] = None,
    hasta: Annotated[FechaAR | None, Query()] = None,
    categoria: str | None = None,
    db: Session = Depends(get_db),
):
    from backend.services import pms_gastos_service as gs

    return gs.listar(db, desde=desde, hasta=hasta, categoria=categoria)


@router.get("/gastos/reglas")
def listar_reglas_gastos(db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs
    return {"items": gs.listar_reglas(db)}


@router.patch("/gastos/reglas/{regla_id}")
def patch_regla_gasto(regla_id: str, body: GastoReglaPatch, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs
    try:
        return gs.actualizar_regla(db, regla_id, body.model_dump(exclude_unset=True))
    except ValueError as e:
        raise HTTPException(404 if "no encontrada" in str(e).lower() else 400, str(e)) from e


@router.post("/gastos/leer-resumen-tarjeta")
async def leer_resumen_tarjeta(archivos: list[UploadFile] = File(...), db: Session = Depends(get_db)):
    """Prepara consumos del PDF para que el dueño seleccione los que son del alojamiento."""
    from backend.services import pms_gastos_service as gs

    if len(archivos) != 1:
        raise HTTPException(400, "Subí un solo resumen PDF por vez.")
    contenido = await archivos[0].read(20_000_001)
    try:
        return gs.previsualizar_resumen_tarjeta(db, contenido)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/gastos/leer-egresos-mercadopago")
async def leer_egresos_mercadopago(archivos: list[UploadFile] = File(...), db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    if len(archivos) != 1:
        raise HTTPException(400, "Subí un solo reporte CSV por vez.")
    contenido = await archivos[0].read(20_000_001)
    try:
        return gs.previsualizar_egresos_mercadopago(db, contenido)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/gastos/registrar-resumen-tarjeta")
def registrar_resumen_tarjeta(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        return gs.registrar_items_resumen(db, body.get("items") or [])
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/gastos")
def crear_gasto(body: GastoIn, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        return gs.crear(db, body.model_dump())
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.patch("/gastos/{gasto_id}")
def patch_gasto(gasto_id: str, body: GastoPatch, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        data = body.model_dump(exclude_unset=True)
        return gs.actualizar(db, gasto_id, data)
    except ValueError as e:
        raise HTTPException(404 if "no encontrado" in str(e).lower() else 400, str(e)) from e


@router.delete("/gastos/{gasto_id}")
def borrar_gasto(gasto_id: str, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        return gs.eliminar(db, gasto_id)
    except ValueError as e:
        raise HTTPException(404, str(e)) from e


@router.post("/gastos/leer-factura")
def leer_factura_gasto(body: dict = Body(...)):
    from backend.services import pms_gastos_service as gs

    imgs = body.get("imagenes") or []
    return gs.leer_factura_imagenes(imgs)


@router.post("/gastos/desde-factura")
def registrar_gasto_factura(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    imgs = body.get("imagenes") or []
    overrides = body.get("ajustes") if isinstance(body.get("ajustes"), dict) else None
    out = gs.registrar_desde_factura(db, imgs, overrides)
    if not out.get("ok"):
        raise HTTPException(400, out.get("mensaje") or "No se pudo registrar")
    return out


@router.get("/gastos/presupuesto")
def presupuesto_gastos(mes: str = Query(..., pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        tabla = gs.presupuesto_tabla(db)
        resumen = gs.resumen_presupuesto(db, mes)
        return {"tabla": tabla, "resumen": resumen}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.put("/gastos/presupuesto")
def guardar_presupuesto_gastos(body: PresupuestoMesIn, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    return gs.guardar_presupuesto_mes(db, body.mes, body.monto_ars)


@router.get("/gastos/presupuesto-partidas")
def presupuesto_partidas_gastos(mes: str = Query(..., pattern=r"^\d{4}-\d{2}$"), db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    return gs.resumen_presupuestos_partidas(db, mes)


@router.put("/gastos/presupuesto-partidas")
def guardar_presupuesto_partida_gasto(body: PresupuestoPartidaIn, db: Session = Depends(get_db)):
    from backend.services import pms_gastos_service as gs

    try:
        return gs.guardar_presupuesto_partida(
            db, mes=body.mes, categoria=body.categoria,
            monto_base_ars=body.monto_base_ars, inflacion_pct=body.inflacion_pct,
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/huespedes/provincias")
def provincias_huespedes(db: Session = Depends(get_db)):
    from backend.models.huesped import Huesped

    rows = (
        db.query(Huesped.provincia)
        .filter(Huesped.provincia.isnot(None), Huesped.provincia != "")
        .distinct()
        .limit(300)
        .all()
    )
    items = sorted({str(r[0]).strip() for r in rows if r[0]})
    return {"items": items}


@router.get("/huespedes")
def listar_huespedes(
    q: str = Query(""),
    gusto: str | None = Query(None, description="Filtrar por texto/tags en gustos personales"),
    evento: str | None = None,
    evento_familia: str | None = Query(None, description="Id de familia CRM (vacaciones, festivales_convocatorias, …)"),
    coincidencias_evento: bool = False,
    ciclo: str | None = None,
    provincia: str | None = None,
    provincias: str | None = Query(None, description="Córdoba,CABA,..."),
    limite: int = Query(80, ge=1, le=300),
    offset: int = Query(0, ge=0),
    ocultar_pruebas: bool = Query(True),
    solo_planilla: bool = Query(False),
    lista_rapida: bool = Query(False, description="Paginación SQL; evita cargar todos los huéspedes"),
    enriquecer_crm: bool = Query(True, description="Perfil comercial en listado; false = más rápido"),
    solo_comercial: bool = Query(
        True, description="Oculta proveedor, personal y contactos ignorados"
    ),
    solo_con_estadia: bool = Query(
        False,
        description="Solo fichas con al menos una reserva no cancelada (CRM huéspedes históricos)",
    ),
    db: Session = Depends(get_db),
):
    return pms_admin_service.listar_huespedes_pms(
        db,
        q=q,
        gusto=gusto,
        evento=evento,
        evento_familia=evento_familia,
        coincidencias_evento=coincidencias_evento,
        ciclo=ciclo,
        provincia=provincia,
        provincias=provincias,
        limite=limite,
        offset=offset,
        ocultar_pruebas=ocultar_pruebas,
        solo_planilla=solo_planilla,
        lista_rapida=lista_rapida,
        enriquecer_crm=enriquecer_crm,
        solo_comercial=solo_comercial,
        solo_con_estadia=solo_con_estadia,
    )


@router.get("/comunicacion/reservas-whatsapp")
def reservas_whatsapp_pms(
    dias: int = Query(21, ge=1, le=90),
    db: Session = Depends(get_db),
):
    return {"items": pms_admin_service.reservas_whatsapp_recientes(db, dias=dias)}


@router.get("/comunicacion/estado")
def estado_comunicacion_pms(db: Session = Depends(get_db)):
    from backend.services.pms_comunicacion_service import estado_conexion_whatsapp

    return estado_conexion_whatsapp(db)


@router.get("/comunicacion/hilo")
def hilo_whatsapp_pms(
    telefono: str = Query(..., min_length=8),
    limite: int = Query(150, ge=1, le=400),
):
    from backend.services.pms_comunicacion_service import hilo_mensajes_por_telefono

    return {"telefono": telefono, "mensajes": hilo_mensajes_por_telefono(telefono, limite=limite)}


@router.get("/comunicacion/contacto/{huesped_id}")
def contacto_whatsapp_pms(huesped_id: str, db: Session = Depends(get_db)):
    from backend.services.pms_comunicacion_service import ficha_contacto_whatsapp

    out = ficha_contacto_whatsapp(db, huesped_id)
    if not out:
        raise HTTPException(404, "Huésped no encontrado")
    return out


@router.get("/comunicacion/contactos-whatsapp")
def contactos_whatsapp_pms(
    limite: int = Query(80, ge=1, le=200),
    solo_planilla: bool = False,
    db: Session = Depends(get_db),
):
    from backend.services.pms_chat_link import listar_contactos_whatsapp_pms

    return {"items": listar_contactos_whatsapp_pms(db, limite=limite, solo_planilla=solo_planilla)}


@router.post("/mantenimiento/vincular-chats-telefono")
def vincular_chats_telefono(
    limite: int = Query(2000, ge=1, le=5000),
    db: Session = Depends(get_db),
):
    from backend.services.pms_chat_link import vincular_chats_por_telefono

    return vincular_chats_por_telefono(db, limite=limite)


class VincularGrupoReservasIn(BaseModel):
    reserva_ids: list[str] = Field(min_length=2)


class CobroLoteItemIn(BaseModel):
    reserva_id: str = Field(min_length=8)
    monto: float = Field(gt=0)
    tipo: str | None = Field(default=None, max_length=24)
    metodo: str | None = Field(default=None, max_length=32)
    fecha: str | None = None
    titular_cuenta: str | None = Field(default=None, max_length=120)
    nro_operacion: str | None = Field(default=None, max_length=64)
    nota: str | None = Field(default=None, max_length=500)


class CobrosLoteIn(BaseModel):
    items: list[CobroLoteItemIn] = Field(min_length=1)


@router.post("/reservas/vincular-grupo")
def vincular_grupo_reservas(body: VincularGrupoReservasIn, db: Session = Depends(get_db)):
    try:
        return pms_admin_service.vincular_reservas_grupo(db, body.reserva_ids)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/reservas/cobros-lote")
def cobros_lote_reservas(body: CobrosLoteIn, db: Session = Depends(get_db)):
    try:
        payload = [it.model_dump() for it in body.items]
        return pms_admin_service.cobros_reservas_lote(db, payload)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/reservas/{reserva_id}/cobros")
def agregar_cobro_reserva(
    reserva_id: str,
    body: dict,
    db: Session = Depends(get_db),
):
    from backend.services.pms_folio_service import agregar_cobro

    try:
        folio = agregar_cobro(
            db,
            reserva_id,
            monto=float(body.get("monto") or 0),
            tipo=str(body.get("tipo") or "otro"),
            metodo=body.get("metodo"),
            nota=body.get("nota"),
            fecha=_fecha_cobro(body.get("fecha")),
            titular_cuenta=body.get("titular_cuenta"),
            nro_operacion=body.get("nro_operacion"),
            comprobante_ruta=body.get("comprobante_ruta"),
        )
        db.commit()
        return {"folio": folio}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.patch("/reservas/{reserva_id}/cobros/{cobro_id}")
def editar_cobro_reserva(
    reserva_id: str,
    cobro_id: str,
    body: dict,
    db: Session = Depends(get_db),
):
    from backend.services.pms_folio_service import editar_cobro

    try:
        folio = editar_cobro(
            db,
            reserva_id,
            cobro_id,
            monto=float(body["monto"]) if body.get("monto") is not None else None,
            tipo=body.get("tipo"),
            metodo=body.get("metodo"),
            nota=body.get("nota"),
            fecha=_fecha_cobro(body.get("fecha")),
            titular_cuenta=body.get("titular_cuenta"),
            nro_operacion=body.get("nro_operacion"),
        )
        db.commit()
        return {"folio": folio}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


def _fecha_cobro(raw) -> date | None:
    """DD/MM/YYYY o ISO; vacío = hoy (lo decide el servicio)."""
    if not raw:
        return None
    from backend.services.fechas_es import parse_fecha_ar

    return parse_fecha_ar(str(raw))


@router.delete("/reservas/{reserva_id}/cobros/{cobro_id}")
def borrar_cobro_reserva(
    reserva_id: str,
    cobro_id: str,
    db: Session = Depends(get_db),
):
    from backend.services.pms_folio_service import eliminar_cobro

    try:
        folio = eliminar_cobro(db, reserva_id, cobro_id)
        db.commit()
        return {"folio": folio, "ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


class FusionarHuespedesIn(BaseModel):
    principal_id: str = Field(min_length=8)
    fusionar_ids: list[str] = Field(min_length=1)


@router.get("/huespedes/sugerencias-duplicados")
def sugerencias_duplicados_huespedes(
    limite: int = Query(30, ge=1, le=80),
    db: Session = Depends(get_db),
):
    from backend.services.pms_huesped_dedup_service import sugerencias_duplicados

    return {"grupos": sugerencias_duplicados(db, limite_grupos=limite)}


@router.post("/huespedes/fusionar")
def fusionar_huespedes_manual(body: FusionarHuespedesIn, db: Session = Depends(get_db)):
    from backend.services.pms_huesped_dedup_service import fusionar_huespedes_manual

    try:
        out = fusionar_huespedes_manual(
            db, principal_id=body.principal_id, fusionar_ids=body.fusionar_ids
        )
        db.commit()
        return out
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/huespedes/{huesped_id}/guia-actividad")
def actividad_guia_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.models.guia_cuenta import GuiaEvento
    from backend.models.reserva import Reserva
    from backend.models.unidad import Unidad
    rows = db.query(GuiaEvento).filter(GuiaEvento.huesped_id == huesped_id).order_by(GuiaEvento.creado_en.desc()).limit(100).all()
    reserva_ids = {row.reserva_id for row in rows if row.reserva_id}
    reservas = {r.id: r for r in db.query(Reserva).filter(Reserva.id.in_(reserva_ids)).all()} if reserva_ids else {}
    unidades = {u.id: u for u in db.query(Unidad).filter(Unidad.id.in_({r.unidad_id for r in reservas.values()})).all()} if reservas else {}
    nombres = {"guia_open": "Abrió la guía", "section_open": "Abrió una sección", "place_open": "Vio un lugar", "maps_open": "Abrió Google Maps", "itinerary_saved": "Guardó el itinerario", "favorite_added": "Guardó un favorito", "voucher_requested": "Solicitó un beneficio", "wifi_open": "Abrió el Wi-Fi"}
    return {"eventos": [{"id": row.id, "tipo": row.tipo, "titulo": nombres.get(row.tipo, row.tipo), "detalle": row.item_nombre, "item_id": row.item_id, "creado_en": row.creado_en.isoformat() if row.creado_en else None, "reserva_id": row.reserva_id, "unidad": (unidades.get(reservas[row.reserva_id].unidad_id).nombre if row.reserva_id in reservas and unidades.get(reservas[row.reserva_id].unidad_id) else None)} for row in rows]}

@router.get("/encuestas-postventa")
def encuestas_postventa_resultados(db: Session = Depends(get_db)):
    from backend.models.encuesta_postventa import EncuestaPostventa, EncuestaRespuestaPostventa
    from backend.models.huesped import Huesped
    from backend.models.reserva import Reserva
    from backend.models.unidad import Unidad
    rows = db.query(EncuestaPostventa).filter(EncuestaPostventa.respondida_en.isnot(None)).order_by(EncuestaPostventa.respondida_en.desc()).limit(300).all()
    reserva_ids = {row.reserva_id for row in rows}
    guest_ids = {row.huesped_id for row in rows if row.huesped_id}
    reservas = {r.id: r for r in db.query(Reserva).filter(Reserva.id.in_(reserva_ids)).all()} if reserva_ids else {}
    guests = {h.id: h for h in db.query(Huesped).filter(Huesped.id.in_(guest_ids)).all()} if guest_ids else {}
    unit_ids = {r.unidad_id for r in reservas.values()}
    unidades = {u.id: u for u in db.query(Unidad).filter(Unidad.id.in_(unit_ids)).all()} if unit_ids else {}
    respuestas = {}
    for answer in db.query(EncuestaRespuestaPostventa).filter(EncuestaRespuestaPostventa.encuesta_id.in_({row.id for row in rows})).all() if rows else []:
        respuestas.setdefault(answer.encuesta_id, []).append({"pregunta": answer.pregunta, "respuesta": answer.respuesta})
    return {"items": [{"reserva_id": row.reserva_id, "huesped": ((guests[row.huesped_id].nombre or "") + " " + (guests[row.huesped_id].apellido or "")).strip() if row.huesped_id in guests else (reservas.get(row.reserva_id).huesped_nombre if row.reserva_id in reservas else "Huésped"), "unidad": unidades.get(reservas[row.reserva_id].unidad_id).nombre if row.reserva_id in reservas and unidades.get(reservas[row.reserva_id].unidad_id) else None, "satisfaccion": row.satisfaccion, "comentario": row.comentario, "respondida_en": row.respondida_en.isoformat() if row.respondida_en else None, "respuestas": respuestas.get(row.id, [])} for row in rows]}


@router.get("/huespedes/{huesped_id}/encuestas-postventa")
def encuestas_postventa_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.models.encuesta_postventa import EncuestaPostventa
    rows = db.query(EncuestaPostventa).filter(EncuestaPostventa.huesped_id == huesped_id).order_by(EncuestaPostventa.creado_en.desc()).limit(20).all()
    from backend.models.encuesta_postventa import EncuestaRespuestaPostventa
    respuestas = {}
    for answer in db.query(EncuestaRespuestaPostventa).filter(EncuestaRespuestaPostventa.encuesta_id.in_({x.id for x in rows})).all() if rows else []:
        respuestas.setdefault(answer.encuesta_id, []).append({"pregunta": answer.pregunta, "respuesta": answer.respuesta})
    return {"encuestas": [{"reserva_id": x.reserva_id, "satisfaccion": x.satisfaccion, "limpieza": x.limpieza, "comodidad": x.comodidad, "atencion": x.atencion, "recomendacion": x.recomendacion, "canal_conocimiento": x.canal_conocimiento, "dejo_resena_google": x.dejo_resena_google, "puntaje_google": x.puntaje_google, "comentario": x.comentario, "respondida_en": x.respondida_en.isoformat() if x.respondida_en else None, "respuestas": respuestas.get(x.id, [])} for x in rows]}


@router.get("/huespedes/{huesped_id}/ciclo-checklist")
def ciclo_checklist_huesped(
    huesped_id: str,
    reserva_id: str | None = Query(None),
    db: Session = Depends(get_db),
):
    from backend.services.pms_postventa_service import checklist_ciclo_huesped_id

    out = checklist_ciclo_huesped_id(db, huesped_id, reserva_id=reserva_id)
    if out is None:
        raise HTTPException(404, "Huésped no encontrado")
    return {"huesped_id": huesped_id, "pasos": out}


@router.get("/huespedes/{huesped_id}/historial-movimiento")
def historial_movimiento_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.services.historial_movimiento_huesped_service import historial_movimiento

    out = historial_movimiento(db, huesped_id)
    if out is None:
        raise HTTPException(404, "Huésped no encontrado")
    return out


@router.patch("/consultas/{consulta_id}/motivo-cierre")
def patch_motivo_cierre_consulta(
    consulta_id: str, body: dict = Body(...), db: Session = Depends(get_db)
):
    from backend.models.consulta_lead import ConsultaLead

    c = db.get(ConsultaLead, consulta_id)
    if not c:
        raise HTTPException(404, "Consulta no encontrada")
    motivo = str(body.get("motivo_no_cierre") or "").strip()
    if not motivo:
        raise HTTPException(400, "Falta motivo")
    import json

    base = {}
    if c.extra_json:
        try:
            base = json.loads(c.extra_json)
            if not isinstance(base, dict):
                base = {}
        except json.JSONDecodeError:
            base = {}
    base["motivo_no_cierre"] = motivo[:40]
    if body.get("motivo_nota"):
        base["motivo_no_cierre_nota"] = str(body.get("motivo_nota"))[:400]
    c.extra_json = json.dumps(base, ensure_ascii=False)[:8000]
    db.commit()
    return {"ok": True, "consulta_id": consulta_id}


@router.get("/mensajes-programados")
def listar_mensajes_programados(
    fase: str | None = None,
    due_today: bool = False,
    strict_hoy: bool = False,
    overdue: bool = False,
    needs_approval: bool = False,
    approval_solo_cuando_toca: bool = False,
    orden: str = "ejecutar_en",
    asc: bool = True,
    limite: int = Query(120, ge=1, le=300),
    db: Session = Depends(get_db),
):
    from backend.services import mensajes_programados_service

    return {
        "items": mensajes_programados_service.listar(
            db,
            fase=fase,
            due_today=due_today,
            strict_hoy=strict_hoy,
            overdue=overdue,
            needs_approval=needs_approval,
            approval_solo_cuando_toca=approval_solo_cuando_toca,
            orden=orden,
            asc=asc,
            limite=limite,
        )
    }


class MensajeProgramadoPatchIn(BaseModel):
    texto_override: str | None = None
    aprobar: bool | None = None
    cancelar: bool | None = None
    posponer_horas: int | None = Field(default=None, ge=1, le=720)


@router.patch("/mensajes-programados/{msg_id}")
def patch_mensaje_programado(msg_id: str, body: MensajeProgramadoPatchIn, db: Session = Depends(get_db)):
    from backend.services import mensajes_programados_service

    try:
        return mensajes_programados_service.patch_fila(
            db,
            msg_id,
            texto_override=body.texto_override,
            aprobar=body.aprobar,
            cancelar=body.cancelar,
            posponer_horas=body.posponer_horas,
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/mensajes-programados/{msg_id}/enviar-ahora")
def enviar_mensaje_programado_ahora(msg_id: str, db: Session = Depends(get_db)):
    from backend.services import mensajes_programados_service

    try:
        return mensajes_programados_service.enviar_ahora(db, msg_id)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/modo-envio-whatsapp-ciclo")
def get_modo_envio_whatsapp(db: Session = Depends(get_db)):
    from backend.services import mensaje_ciclo_config_service

    return {"items": mensaje_ciclo_config_service.listar_config_ui(db)}


@router.put("/modo-envio-whatsapp-ciclo")
def put_modo_envio_whatsapp(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import mensaje_ciclo_config_service

    cambios = body.get("modos") or body
    if not isinstance(cambios, dict):
        raise HTTPException(400, "Enviá un objeto modos")
    return {"modos": mensaje_ciclo_config_service.guardar_modos(db, cambios)}


@router.get("/calendario/min-noches")
def calendario_min_noches(
    desde: Annotated[FechaAR, Query()],
    hasta: Annotated[FechaAR, Query()],
    db: Session = Depends(get_db),
):
    from backend.services import estadia_minima_service

    try:
        return estadia_minima_service.mapa_min_noches_checkin(db, desde, hasta)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/campanas/grupos-gustos")
def campanas_grupos_gustos_get(db: Session = Depends(get_db)):
    from backend.services import gustos_grupos_campana_service

    return gustos_grupos_campana_service.leer(db)


@router.put("/campanas/grupos-gustos")
def campanas_grupos_gustos_put(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import gustos_grupos_campana_service

    try:
        return gustos_grupos_campana_service.guardar(db, body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/campanas/facetas")
def campanas_facetas(db: Session = Depends(get_db)):
    from backend.services import audiencias_campana_service

    return audiencias_campana_service.facetas_campana(db)


@router.get("/calendario/eventos-mes")
def calendario_eventos_mes(
    desde: Annotated[str, Query()],
    hasta: Annotated[str, Query()],
    db: Session = Depends(get_db),
):
    from datetime import date as date_cls
    from backend.services import calendario_pms_preferencias_service
    from backend.services.calendario_importante_service import listar_importantes

    d0 = date_cls.fromisoformat(desde[:10])
    d1 = date_cls.fromisoformat(hasta[:10])
    items = listar_importantes(
        db=db, desde=d0, hasta=d1, solo_confirmados=False, liviano=True, vista_calendario_pms=True
    )
    ocultos = calendario_pms_preferencias_service.leer_ocultos(db)
    out = []
    for it in items.get("items") or []:
        clave = calendario_pms_preferencias_service.clave_desde_item(it)
        out.append(
            {
                **it,
                "clave_pms": clave,
                "visible_en_calendario": clave.lower() not in ocultos and it.get("mostrar_en_calendario") is not False,
                "editable_manual": bool(it.get("dueño_manual") or it.get("editable")),
                "evento_id": it.get("id"),
            }
        )
    return {"total": len(out), "items": out, "ocultos": sorted(ocultos)}


@router.put("/calendario/eventos-visibilidad")
def calendario_eventos_visibilidad(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import calendario_pms_preferencias_service

    return calendario_pms_preferencias_service.set_visible(
        db, str(body.get("clave") or ""), bool(body.get("visible", True))
    )

@router.post("/campanas/preview")
def campanas_preview(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import audiencias_campana_service

    return audiencias_campana_service.preview_audiencia(
        db,
        gusto=str(body.get("gusto") or ""),
        gustos=str(body.get("gustos") or "") or None,
        provincia=body.get("provincia"),
        provincias=body.get("provincias"),
        min_estadias=body.get("min_estadias"),
        max_estadias=body.get("max_estadias"),
        min_consultas=body.get("min_consultas"),
        max_consultas=body.get("max_consultas"),
        alta_intencion=body.get("alta_intencion"),
        solo_sin_lugar=bool(body.get("solo_sin_lugar")),
        solo_consulta_sin_estadia=bool(body.get("solo_consulta_sin_estadia")),
        consulto_reciente_meses=body.get("consulto_reciente_meses"),
        motivo_no_cierre=str(body.get("motivo_no_cierre") or "") or None,
        motivos_no_cierre=str(body.get("motivos_no_cierre") or "") or None,
        motivo_viaje=str(body.get("motivo_viaje") or "") or None,
        motivos_viaje=str(body.get("motivos_viaje") or "") or None,
        mes_interes_consulta=str(body.get("mes_interes_consulta") or "") or None,
        incluir_consultas_sin_ficha=bool(body.get("incluir_consultas_sin_ficha")),
        solo_consultas_abiertas=bool(body.get("solo_consultas_abiertas")),
        solo_clientes_base=body.get("solo_clientes_base") is not False,
        etiqueta_crm=str(body.get("etiqueta_crm") or "") or None,
        etiquetas_crm=str(body.get("etiquetas_crm") or "") or None,
        solo_con_telefono=bool(body.get("solo_con_telefono")),
        excluir_sin_promos=bool(body.get("excluir_sin_promos")),
        plantilla_id=str(body.get("plantilla_id") or "promo_amigos_50"),
        mensaje_custom=str(body.get("mensaje_custom") or ""),
        orden=str(body.get("orden") or "nombre"),
        asc=body.get("asc") is not False,
        limite=int(body.get("limite") or 200),
    )


@router.get("/huespedes/{huesped_id}/mensajes-programados")
def mensajes_programados_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.services.pms_postventa_service import mensajes_programados_huesped_id

    out = mensajes_programados_huesped_id(db, huesped_id)
    if out is None:
        raise HTTPException(404, "Huésped no encontrado")
    return {"huesped_id": huesped_id, "mensajes": out}


@router.get("/huespedes/{huesped_id}/ofertas-postventa")
def ofertas_postventa_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.services.pms_postventa_service import ofertas_postventa_huesped_id

    out = ofertas_postventa_huesped_id(db, huesped_id)
    if out is None:
        raise HTTPException(404, "Huésped no encontrado")
    return {"huesped_id": huesped_id, "ofertas": out}


@router.get("/postventa/tablero")
def postventa_tablero(db: Session = Depends(get_db)):
    from backend.services.postventa_fidelizacion_service import tablero_postventa

    return tablero_postventa(db)


@router.get("/postventa/ideas")
def postventa_ideas(usar_ia: bool = True, db: Session = Depends(get_db)):
    from backend.services.postventa_fidelizacion_service import ideas_postventa

    return ideas_postventa(db, usar_ia=usar_ia)


@router.post("/postventa/sincronizar-agenda")
def postventa_sincronizar(db: Session = Depends(get_db)):
    from backend.services.postventa_fidelizacion_service import sincronizar_agenda

    return sincronizar_agenda(db)


@router.get("/plantillas-consulta-chats")
def get_plantillas_consulta_chats(db: Session = Depends(get_db)):
    from backend.services import plantillas_consulta_chats_service

    return plantillas_consulta_chats_service.leer(db)


@router.put("/plantillas-consulta-chats/{tipo}")
def put_plantillas_consulta_chats(tipo: str, body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import plantillas_consulta_chats_service

    try:
        return plantillas_consulta_chats_service.guardar(
            db,
            tipo,
            instrucciones=body.get("instrucciones"),
            activo=body.get("activo"),
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/borrador-tono-referencia")
def get_borrador_tono_referencia(db: Session = Depends(get_db)):
    from backend.services import borrador_tono_referencia_service

    return borrador_tono_referencia_service.leer(db)


@router.put("/borrador-tono-referencia")
def put_borrador_tono_referencia(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import borrador_tono_referencia_service

    return borrador_tono_referencia_service.guardar(
        db,
        mensaje=body.get("mensaje"),
        activo=body.get("activo"),
    )


@router.get("/plantillas-whatsapp-ciclo")
def get_plantillas_whatsapp(db: Session = Depends(get_db)):
    from backend.services import plantillas_whatsapp_ciclo_service

    return plantillas_whatsapp_ciclo_service.leer(db)


@router.put("/plantillas-whatsapp-ciclo/{tipo}")
def put_plantilla_whatsapp(tipo: str, body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import plantillas_whatsapp_ciclo_service

    try:
        return plantillas_whatsapp_ciclo_service.guardar(
            db,
            tipo,
            cuerpo=body.get("cuerpo"),
            activo=body.get("activo"),
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/plantillas-whatsapp-ciclo/{tipo}/preview")
def preview_plantilla_whatsapp(tipo: str, db: Session = Depends(get_db)):
    from backend.services import plantillas_whatsapp_ciclo_service

    if tipo not in plantillas_whatsapp_ciclo_service.TIPOS:
        raise HTTPException(404, "Tipo no encontrado")
    return {"tipo": tipo, "texto": plantillas_whatsapp_ciclo_service.preview_ejemplo(db, tipo)}


@router.get("/galeria-consultas")
def get_galeria_consultas(db: Session = Depends(get_db)):
    from backend.services import galeria_consultas_service

    ui = galeria_consultas_service.estado_ui(db)
    return {
        "config": ui["config"],
        "sections": ui["sections"],
        "catalogo": {
            "alpina": galeria_consultas_service.catalogo_fotos_tipo("alpina"),
            "suite": galeria_consultas_service.catalogo_fotos_tipo("suite"),
        },
    }


@router.put("/galeria-consultas")
def put_galeria_consultas(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import galeria_consultas_service

    return {"config": galeria_consultas_service.guardar(db, body)}


@router.post("/galeria-consultas/secciones")
def post_galeria_seccion(body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import galeria_consultas_service

    label = (body.get("label") or "").strip()
    if not label:
        raise HTTPException(400, "Falta nombre de la sección")
    try:
        cfg = galeria_consultas_service.crear_seccion(db, label)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return {**galeria_consultas_service.estado_ui(db), "section_id": cfg["sections_meta"][-1]["id"]}


@router.put("/galeria-consultas/secciones/{section_id}")
def put_galeria_seccion(section_id: str, body: dict = Body(...), db: Session = Depends(get_db)):
    from backend.services import galeria_consultas_service

    try:
        galeria_consultas_service.renombrar_seccion(db, section_id, body.get("label"))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return {**galeria_consultas_service.estado_ui(db), "section_id": section_id}


@router.delete("/galeria-consultas/secciones/{section_id}")
def delete_galeria_seccion(section_id: str, db: Session = Depends(get_db)):
    from backend.services import galeria_consultas_service

    try:
        return {"config": galeria_consultas_service.eliminar_seccion(db, section_id)}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/consultas/remarketing")
def consultas_remarketing_tablero(
    mes: str | None = Query(None, description="YYYY-MM"),
    sin_lugar: bool = Query(True),
    finde_largo: bool = Query(False),
    no_convertidas: bool = Query(False, description="Solo consultas sin reserva / no convertidas"),
    limite: int = Query(80, ge=1, le=300),
    db: Session = Depends(get_db),
):
    from backend.services import consulta_remarketing_service

    return consulta_remarketing_service.tablero(
        db,
        mes=mes,
        solo_sin_lugar=sin_lugar,
        solo_finde_largo=finde_largo,
        solo_no_convertidas=no_convertidas,
        limite=limite,
    )


@router.get("/huespedes/{huesped_id}")
def detalle_huesped(huesped_id: str, db: Session = Depends(get_db)):
    out = pms_admin_service.detalle_huesped_pms(db, huesped_id)
    if not out:
        raise HTTPException(404, "Huésped no encontrado")
    return out


@router.post("/huespedes")
def crear_huesped(body: PmsHuespedCreate, db: Session = Depends(get_db)):
    try:
        return pms_admin_service.crear_huesped_pms(db, body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.patch("/huespedes/{huesped_id}")
def patch_huesped(huesped_id: str, body: PmsHuespedPatch, db: Session = Depends(get_db)):
    try:
        return pms_admin_service.patch_huesped_pms(db, huesped_id, body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.delete("/huespedes/{huesped_id}")
def borrar_huesped(huesped_id: str, db: Session = Depends(get_db)):
    from backend.services.crm_ciclo_service import eliminar_huesped

    try:
        eliminar_huesped(db, huesped_id)
        return {"ok": True}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/alertas")
def alertas(db: Session = Depends(get_db)):
    return pms_admin_service.alertas_pms(db)


_MAX_IMPORT = 25 * 1024 * 1024


@router.post("/import/conformes-excel")
async def importar_conformes_excel(
    archivo: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    datos = await archivo.read(_MAX_IMPORT + 1)
    if len(datos) > _MAX_IMPORT:
        raise HTTPException(400, "Archivo muy grande (máx 25 MB)")
    from backend.services.pms_import_conformes_service import importar_conformes_excel

    try:
        return importar_conformes_excel(db, datos)
    except Exception as e:
        raise HTTPException(400, str(e)) from e


@router.post("/mantenimiento/import-conformes-bundled")
def importar_conformes_bundled(db: Session = Depends(get_db)):
    from pathlib import Path

    from backend.services.pms_import_conformes_service import importar_conformes_excel

    base = Path(__file__).resolve().parents[2]
    candidatos = [
        base / "data" / "import" / "clientes_conformes_terra_natura.xlsx",
        base / "data" / "import" / "base_clientes_conformes.xlsx",
    ]
    path = next((p for p in candidatos if p.is_file()), None)
    if not path:
        raise HTTPException(404, "No está la planilla en data/import/")
    return importar_conformes_excel(db, path.read_bytes())


@router.post("/mantenimiento/backfill-eventos-reservas")
def backfill_eventos_reservas(
    limite: int = Query(5000, ge=1, le=20_000),
    db: Session = Depends(get_db),
):
    from backend.services.crm_backfill_eventos_reservas_service import backfill_eventos_en_reservas

    return backfill_eventos_en_reservas(db, limite=limite, commit=True)


@router.post("/mantenimiento/backfill-huespedes")
def backfill_huespedes(
    limite: int = Query(5000, ge=1, le=20000),
    db: Session = Depends(get_db),
):
    return pms_admin_service.backfill_huesped_en_reservas(db, limite=limite)


@router.post("/mantenimiento/cancelar-reservas-prueba")
def cancelar_reservas_prueba_pms(db: Session = Depends(get_db)):
    from backend.services.pms_reserva_filter import cancelar_reservas_prueba

    out = cancelar_reservas_prueba(db, solo_pre_reserva=False)
    db.commit()
    return out


@router.post("/mantenimiento/enriquecer-clasificaciones-reservas")
def enriquecer_clasificaciones_reservas(db: Session = Depends(get_db)):
    """Por cada reserva: pareja/familia, finde largo + mes, evento del calendario, Cosquín en Carnaval."""
    from backend.services.crm_enriquecer_desde_reservas_service import (
        enriquecer_clientes_desde_reservas_calendario,
    )

    return enriquecer_clientes_desde_reservas_calendario(db, commit=True)


@router.post("/mantenimiento/recuperar-fichas-clientes")
def recuperar_fichas_clientes_route(db: Session = Depends(get_db)):
    from backend.services.crm_recuperar_fichas_service import recuperar_fichas_clientes

    return recuperar_fichas_clientes(db, limite=8000)


@router.post("/mantenimiento/restaurar-clasificaciones-clientes")
def restaurar_clasificaciones_clientes(
    fusionar: bool = Query(True),
    db: Session = Depends(get_db),
):
    from backend.services.crm_restaurar_clasificaciones_service import restaurar_clasificaciones_clientes

    return restaurar_clasificaciones_clientes(db, fusionar_duplicados=fusionar)


@router.post("/mantenimiento/fusionar-huespedes-duplicados")
def fusionar_huespedes_duplicados(
    db: Session = Depends(get_db),
):
    from backend.services.pms_huesped_dedup_service import (
        eliminar_reservas_duplicadas_misma_estadia,
        eliminar_reservas_planilla_duplicadas,
        fusionar_huespedes_duplicados,
        reparar_confirmada_vencida_solo_seña_retenida,
        reparar_confirmadas_fantasma_misma_estadia,
    )

    fus = fusionar_huespedes_duplicados(db)
    res = eliminar_reservas_planilla_duplicadas(db)
    dup = eliminar_reservas_duplicadas_misma_estadia(db)
    fant = reparar_confirmadas_fantasma_misma_estadia(db)
    sena = reparar_confirmada_vencida_solo_seña_retenida(db)
    db.commit()
    return {"fusion": fus, "reservas": res, "reservas_misma_estadia": dup, "fantasmas_canceladas": fant, "seña_cancelada": sena}


@router.post("/mantenimiento/backfill-ficha-columnas")
def backfill_ficha_columnas(
    limite: int = Query(5000, ge=1, le=20000),
    db: Session = Depends(get_db),
):
    from backend.services.pms_ficha_estandar import backfill_columnas_desde_extra

    return backfill_columnas_desde_extra(db, limite=limite)


@router.get("/canales/estado")
def canales_estado(db: Session = Depends(get_db)):
    from backend.services.control_overbooking import estado_control

    return estado_control(db)


@router.get("/canales/calendarios-export")
def canales_calendarios(db: Session = Depends(get_db)):
    from backend.services.control_overbooking import estado_control

    d = estado_control(db)
    return {"calendarios_para_booking": d.get("calendarios_para_booking") or []}


# ------------------------------------------------- listas de los desplegables


class OpcionListaIn(BaseModel):
    valor: str | None = Field(default=None, max_length=80)
    etiqueta: str = Field(max_length=80)


class ListaOpcionesIn(BaseModel):
    items: list[OpcionListaIn] = Field(max_length=200)


@router.get("/listas")
def listas_opciones(db: Session = Depends(get_db)):
    """Opciones de cada desplegable editable (origen, medio de pago, motivo del viaje…)."""
    from backend.services import listas_opciones_service as listas

    return {"listas": listas.todas(db)}


@router.put("/listas/{nombre}")
def guardar_lista_opciones(nombre: str, body: ListaOpcionesIn, db: Session = Depends(get_db)):
    """Reemplaza la lista: sumar, renombrar (mismo `valor`), borrar u ordenar."""
    from backend.services import listas_opciones_service as listas

    try:
        return listas.guardar(db, nombre, [it.model_dump() for it in body.items])
    except KeyError as e:
        raise HTTPException(404, "Esa lista no existe") from e
    except listas.ListaInvalida as e:
        raise HTTPException(400, str(e)) from e


@router.post("/listas/{nombre}/restaurar")
def restaurar_lista_opciones(nombre: str, db: Session = Depends(get_db)):
    from backend.services import listas_opciones_service as listas

    try:
        return listas.restaurar(db, nombre)
    except KeyError as e:
        raise HTTPException(404, "Esa lista no existe") from e
