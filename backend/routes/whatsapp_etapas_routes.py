"""WhatsApp organizado por etapa — tablero, mensajes de la IA y lo ya mandado."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.config.database import get_db
from backend.config.seguridad import requiere_clave

# Nombres y teléfonos de huéspedes: siempre con la clave del programa.
router = APIRouter(
    prefix="/api/whatsapp-etapas",
    tags=["WhatsApp por etapa"],
    dependencies=[Depends(requiere_clave)],
)


class PedidoMensaje(BaseModel):
    tipo: str
    reserva_id: str | None = None
    telefono: str | None = None
    texto_enviado: str | None = None


class RegistrarSalidaBody(BaseModel):
    telefono: str
    texto: str
    reserva_id: str | None = None
    nombre: str | None = None


class PedidoCumple(BaseModel):
    reserva_id: str | None = None
    telefono: str | None = None
    cumple: str = ""


class ContactoEtiquetaBody(BaseModel):
    telefono: str
    etiqueta: str
    nombre: str = ""


class NuevaEtiquetaBody(BaseModel):
    id: str
    label: str
    ocultar_en_app: bool = False
    es_cliente: bool | None = None


class GustoRapidoBody(BaseModel):
    tag: str
    huesped_id: str | None = None
    reserva_id: str | None = None
    telefono: str | None = None
    nombre: str | None = None


class CampanaGustoBody(BaseModel):
    gusto: str = ""
    casillero: int | None = None
    plantilla_id: str = "promo_amigos_50"
    mensaje_custom: str = ""


@router.get("")
def tablero(db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    return whatsapp_etapas.tablero(db)


@router.post("/mensaje")
def redactar(body: PedidoMensaje, db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    if not body.reserva_id and not body.telefono:
        raise HTTPException(400, "Falta la reserva o el teléfono")
    try:
        return whatsapp_etapas.redactar(db, tipo=body.tipo, reserva_id=body.reserva_id, telefono=body.telefono)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/registrar-salida")
def registrar_salida(body: RegistrarSalidaBody, db: Session = Depends(get_db)):
    from backend.services import bandeja_service, whatsapp_hilo_service
    from backend.models.reserva import Reserva
    from backend.services import chat_crm_service, pms_chat_link

    reserva = None
    if body.reserva_id:
        try:
            bandeja_service.asegurar_chat_reserva_booking(
                db, reserva_id=body.reserva_id, telefono=body.telefono, nombre=body.nombre
            )
            reserva = db.get(Reserva, body.reserva_id)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e

    # Guardar también en el chat CRM/PMS: la bandeja prioriza estos mensajes
    # sobre el historial JSONL de WhatsApp, así que registrar solo allí los
    # deja invisibles dentro de una conversación que ya tiene mensajes.
    conversacion_id = pms_chat_link.buscar_conversacion_id(
        db,
        huesped_id=reserva.huesped_id if reserva else None,
        telefono=body.telefono,
    )
    conversacion = chat_crm_service.obtener_conversacion(db, conversacion_id) if conversacion_id else None
    if not conversacion:
        conversacion = chat_crm_service.obtener_o_crear(
            db, telefono=body.telefono, nombre=body.nombre, canal="WHATSAPP"
        )
    if reserva:
        conversacion.reserva_id = reserva.id
        if reserva.huesped_id:
            conversacion.huesped_id = reserva.huesped_id
    if body.nombre and not conversacion.nombre_contacto:
        conversacion.nombre_contacto = body.nombre[:160]
    chat_crm_service.registrar_mensaje(
        db,
        conversacion,
        direccion="out",
        texto=body.texto,
        remitente="ADMIN",
        meta={"via": "app_wa_me", "reserva_id": body.reserva_id} if body.reserva_id else {"via": "app_wa_me"},
    )
    db.commit()
    whatsapp_hilo_service.registrar_salida(body.telefono, body.texto, via="app_wa_me")
    return {"ok": True, "conversacion_id": conversacion.id}


@router.post("/enviado")
def enviado(body: PedidoMensaje):
    from ama.engine import whatsapp_etapas
    from backend.services import whatsapp_hilo_service

    if body.texto_enviado and body.telefono:
        whatsapp_hilo_service.registrar_salida(body.telefono, body.texto_enviado, via="app_wa_me")
    try:
        res = whatsapp_etapas.marcar_enviado(body.tipo, reserva_id=body.reserva_id, telefono=body.telefono)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    try:
        from ama.engine import medicion

        medicion.registrar_accion("whatsapp", body.tipo, detalle=body.reserva_id or body.telefono or "")
    except Exception:
        pass
    return res


@router.post("/cumple")
def cumple(body: PedidoCumple):
    from ama.engine import whatsapp_etapas

    if not body.reserva_id and not body.telefono:
        raise HTTPException(400, "Falta la reserva o el teléfono")
    try:
        return whatsapp_etapas.guardar_cumple(reserva_id=body.reserva_id, telefono=body.telefono, cumple=body.cumple)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/datos")
def datos(db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    return whatsapp_etapas.datos_complejo(db)


@router.post("/datos")
def guardar_datos(cambios: dict, db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    try:
        return whatsapp_etapas.guardar_datos_complejo(db, cambios)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/contactos-etiquetas")
def contactos_etiquetas_catalogo():
    from ama.engine import whatsapp_contactos

    return {"etiquetas": whatsapp_contactos.catalogo(), "agrupado": whatsapp_contactos.catalogo_agrupado()}


@router.post("/contacto-etiqueta")
def contacto_etiqueta(body: ContactoEtiquetaBody, db: Session = Depends(get_db)):
    from backend.services import bandeja_service

    try:
        return bandeja_service.aplicar_etiqueta_contacto(
            db, telefono=body.telefono, etiqueta=body.etiqueta, nombre=body.nombre
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/etiqueta-nueva")
def etiqueta_nueva(body: NuevaEtiquetaBody):
    from ama.engine import whatsapp_contactos

    try:
        meta = whatsapp_contactos.crear_etiqueta(
            body.id, body.label, body.ocultar_en_app, es_cliente=body.es_cliente
        )
        return {"ok": True, "etiqueta": meta}
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/gusto-rapido")
def gusto_rapido(body: GustoRapidoBody, db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    try:
        return whatsapp_etapas.toggle_gusto_rapido(
            db,
            tag=body.tag,
            huesped_id=body.huesped_id,
            reserva_id=body.reserva_id,
            telefono=body.telefono,
            nombre=body.nombre,
        )
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@router.post("/campana-gustos")
def campana_gustos(body: CampanaGustoBody, db: Session = Depends(get_db)):
    from ama.engine import whatsapp_etapas

    return whatsapp_etapas.armar_campana_por_gustos(
        db,
        gusto=body.gusto,
        casillero=body.casillero,
        plantilla_id=body.plantilla_id,
        mensaje_custom=body.mensaje_custom,
    )
