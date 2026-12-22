"""
Chats: una consulta por número con su charla completa, tareas y respuesta lista.

Entradas: mensaje de WhatsApp (webhook), mensaje que salió (API, wa.me, celular), llamada que anota el dueño.
Salidas: borrador de respuesta, alarma al dueño, la única respuesta automática del programa, tareas.

clasificacion: cliente | dudoso | personal (pestaña «Otros») | spam (pestaña «Archivo»).
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

from sqlalchemy import case, func, or_
from sqlalchemy.orm import Session

from backend.models.consulta_lead import ConsultaLead, ConsultaTarea
from backend.services import alarma_dueno, borrador_respuesta, galeria_consultas_service, galeria_unidades
from backend.services.consulta_extraccion import DatosConsulta, extraer_todo, normalizar_telefono
from backend.services.fechas_es import _sin_tildes, fecha_legible, hoy_cordoba

logger = logging.getLogger(__name__)
_ultimo_scan_hilos: datetime | None = None

ABIERTA = "abierta"
DIAS_CONSULTA_VIVA = 7
NO_CLIENTE = ("personal", "spam")
MAX_AUTOMATICOS_SEGUIDOS = 2
HORARIOS = "Entrada desde las 12:00 y salida hasta las 10:00."
TAREA_LABEL = {
    "enviar_fotos": "Mandar fotos",
    "enviar_info": "Mandar info y precio",
    "enviar_link_sena": "Mandar datos para la seña",
    "enviar_ubicacion": "Mandar la ubicación",
    "enviar_horarios": "Mandar cómo llegar y horarios",
    "llamar": "Llamar",
    "recontactar": "Recontactar (no contestó)",
    "pedir_telefono": "Conseguir el teléfono",
    "responder": "Responder",
}
# Lo que el dueño le prometió en una llamada → tarea
PROMETIDO = {
    "fotos": "enviar_fotos",
    "ubicacion": "enviar_ubicacion",
    "precio": "enviar_info",
    "sena": "enviar_link_sena",
    "horarios": "enviar_horarios",
}
CATEGORIA_ETIQUETA = {
    "cliente": "potencial",
    "proveedor": "proveedor",
    "institucion": "institucion",
    "amigo": "amigo",
    "personal": "personal",
    "spam": "spam",
}
_PIDE_RESERVAR = re.compile(
    r"\b(?:alias|cbu|cvu|datos\s+bancarios|datos\s+para\s+transferir|datos\s+de\s+transferencia|"
    r"pasame\s+(?:el\s+)?(?:alias|cbu|cvu)|mandame\s+(?:el\s+)?(?:alias|cbu|cvu)|"
    r"(?:me\s+pasas|me\s+mandas|pod(?:es|rias)\s+pasarme)\s+(?:el\s+)?(?:alias|cbu|cvu|datos\s+bancarios)|"
    r"a\s+donde\s+transfiero|como\s+transfiero|te\s+transfiero|transferi\w*|"
    r"quiero\s+reservar|queremos\s+reservar|vamos\s+a\s+reservar|me\s+interesa\s+reservar|"
    r"reservame|reservamela|la\s+reservo|lo\s+reservo|me\s+la\s+guard\w*|nos\s+la\s+guard\w*|la\s+tomamos)\b"
)
_SALIDA = re.compile(r"\b(salimos|saldriamos|saliendo|salir|nos\s+vamos|nos\s+iriamos|nos\s+iremos|dejamos)\s+el\s+(\d{1,2})\b")
_INCLUSIVE = re.compile(r"\b(?:hasta\s+el\s+)?(\d{1,2})\s+inclusive\b")
_SI = re.compile(r"^\W*(si|exacto|correcto|tal\s+cual|asi\s+es|eso|perfecto|dale|ok|okey|claro|afirmativo)\b")
_MENCION_MASCOTA = re.compile(r"\b(?:mascot\w*|perr(?:it[oa]|[oa])s?|gat(?:it[oa]|[oa])s?|animal(?:es)?)\b")


def _extra(c: ConsultaLead) -> dict[str, Any]:
    try:
        data = json.loads(c.extra_json or "{}")
    except (TypeError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def etiquetar_mascotas_por_mensaje(c: ConsultaLead, texto: str | None) -> bool:
    """Agrega la etiqueta CRM Mascotas cuando el huésped las menciona en un mensaje."""
    if not _MENCION_MASCOTA.search(_sin_tildes(texto or "")):
        return False
    etiquetas = [
        str(x).strip().lower().replace(" ", "_")
        for x in (_extra(c).get("etiquetas_crm") or [])
        if str(x).strip()
    ]
    if "mascotas" in etiquetas:
        return False
    etiquetas.append("mascotas")
    _set_extra(c, etiquetas_crm=etiquetas)
    return True


def _set_extra(c: ConsultaLead, **cambios: Any) -> None:
    data = _extra(c)
    for k, v in cambios.items():
        if v is None:
            data.pop(k, None)
        else:
            data[k] = v
    c.extra_json = json.dumps(data, ensure_ascii=False) if data else None


# ---------------------------------------------------------------- utilidades

def clave_tel(tel: str | None) -> str:
    from ama.engine.whatsapp_etapas import _clave_tel

    return _clave_tel(tel or "")


def tel_wa(tel: str | None) -> str:
    from ama.engine.whatsapp_etapas import telefono_wa

    return telefono_wa(tel or "") or normalizar_telefono(tel or "")


def sin_responder(c: ConsultaLead) -> bool:
    if not c.ultimo_entrante_en:
        return False
    return not c.ultimo_saliente_en or c.ultimo_saliente_en < c.ultimo_entrante_en


def _sena_solicitada_manualmente(c: ConsultaLead) -> bool:
    """Solo cuenta como seña solicitada cuando el operador envió el formulario."""
    return bool(_extra(c).get("formulario_reserva_enviado_por_dueno"))


def _salimos_con_precio(hist: list[dict[str, Any]]) -> bool:
    for m in reversed(hist):
        if m.get("dir") != "out":
            continue
        tx = (m.get("text") or "").lower()
        if "$" in tx or "por noche" in tx or "total" in tx and "queda" in tx:
            return True
    return False


def _texto_pide_reservar(texto: str) -> bool:
    t = _sin_tildes(texto or "")
    if _PIDE_RESERVAR.search(t):
        return True
    if "🎤" in (texto or ""):
        return bool(_PIDE_RESERVAR.search(_sin_tildes(texto.split("🎤", 1)[-1])))
    return False


def recalcular_etapa_consulta(c: ConsultaLead, *, ultimo_texto: str | None = None, hist: list[dict[str, Any]] | None = None) -> None:
    """Etapa según charla real (no todo en «negociación»)."""
    if c.estado != ABIERTA:
        return
    if c.reserva_id:
        c.etapa = "reservada"
        return
    h = hist if hist is not None else (_historial(c.telefono) if c.telefono else [])
    pide = _sena_solicitada_manualmente(c)
    ya_cotizamos = bool(c.precio_noche_cotizado) or _salimos_con_precio(h) or c.etapa == "cotizada"

    if pide:
        # La consulta solo espera nuestra respuesta hasta que enviamos los datos.
        # Después sigue pendiente de seña y no se convierte en reserva/cliente.
        c.etapa = "esperando_nosotros" if sin_responder(c) else "esperando_cliente"
    elif sin_responder(c):
        c.etapa = "nueva" if not ya_cotizamos else "cotizada"
    else:
        c.etapa = "esperando_cliente" if ya_cotizamos else "nueva"


def columna_embudo(db: Session, c: ConsultaLead) -> str:
    """Columna Kanban (6 pasos) derivada de etapa + contenido."""
    if c.clasificacion in NO_CLIENTE or c.clasificacion == "spam":
        return "finalizado"
    if c.estado != ABIERTA:
        return "finalizado"
    mom = (momento(db, c) or "").lower()
    if any(x in mom for x in ("cabaña", "estadía", "estadia", "ocupad", "en la cab")):
        return "estadia"
    if c.reserva_id or c.etapa == "reservada":
        return "senado"
    ult = c.ultimo_entrante_texto or ""
    listo_pago = _sena_solicitada_manualmente(c)
    if listo_pago and sin_responder(c):
        return "te_pidieron"
    if listo_pago:
        return "esperan_decidir"
    if c.etapa == "esperando_nosotros" and sin_responder(c):
        return "te_pidieron"
    if c.etapa == "cotizada" or c.precio_noche_cotizado:
        return "cotizado" if sin_responder(c) else "esperan_decidir"
    if c.etapa == "esperando_cliente":
        return "esperan_decidir"
    if c.etapa == "nueva" or sin_responder(c):
        return "entrante"
    return "esperan_decidir"


def sincronizar_consulta_desde_hilo(
    db: Session, c: ConsultaLead, *, usar_ia: bool | None = None
) -> None:
    if not c.telefono or c.clasificacion in NO_CLIENTE:
        return
    try:
        from backend.services import bandeja_charla_inteligente
        from backend.services import borrador_respuesta

        ia = borrador_respuesta.ia_habilitada() if usar_ia is None else bool(usar_ia)
        bandeja_charla_inteligente.actualizar_consulta_desde_charla(db, c, usar_ia=ia)
    except Exception as e:
        logger.debug("sincronizar hilo: %s", e)


def marcar_sync_hilo(db: Session, c: ConsultaLead) -> None:
    _set_extra(c, bandeja_sync_en=datetime.utcnow().isoformat() + "Z")


def _estado_comercial(c: ConsultaLead, hist: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Cómo terminó (si terminó) o en qué quedó la charla, en palabras del dueño."""
    from backend.services import consulta_cierre_service as cierre

    info = cierre.info(c)
    if info:
        return {"cierre": info, "estado_comercial": f"Finalizada · {info['label']}"}
    if c.estado != ABIERTA or c.reserva_id:
        return {"cierre": None, "estado_comercial": None}
    try:
        v = cierre.evaluar(c, hist, hoy=hoy_cordoba())
    except Exception:
        v = {}
    if v.get("finalizada"):
        return {"cierre": None, "estado_comercial": f"Por finalizar · {v['label']}"}
    return {"cierre": None, "estado_comercial": v.get("label") or None}


def _etapa_label(c: ConsultaLead) -> str:
    labels = {
        "nueva": "Consulta nueva",
        "cotizada": "Ya le pasaste precio",
        "esperando_nosotros": "Te pidieron algo (respondé vos)",
        "esperando_cliente": "Esperás que te contesten",
        "reservada": "Reserva / seña",
        "perdida": "Cerrada",
    }
    extra = _extra(c)
    if _sena_solicitada_manualmente(c):
        return "Formulario de seña enviado" if sin_responder(c) else "Esperando que complete el formulario"
    if c.estado == ABIERTA and extra.get("etapa_detalle") and sin_responder(c):
        return str(extra["etapa_detalle"])
    return labels.get(c.etapa or "nueva", c.etapa or "Consulta")


def _borrador_si_pide_pago(db: Session, c: ConsultaLead) -> bool:
    """Una intención de pago puede retener fechas 48 h, pero no crea una reserva."""
    if not _sena_solicitada_manualmente(c):
        return False
    if not c.reserva_id:
        # Las retenciones de calendario son siempre manuales. Una conversación,
        # incluso un mensaje de un familiar, nunca debe bloquear noches en rojo.
        from backend.models.bloqueo_temporal import BloqueoTemporal

        extra = _extra(c)
        hold = db.get(BloqueoTemporal, extra.get("hold_pago_id")) if extra.get("hold_pago_id") else None
        if hold and hold.activo and hold.origen == "whatsapp":
            hold.cancelado_en = datetime.utcnow()
            hold.actualizado_en = datetime.utcnow()
        _set_extra(c, hold_pago_id=None, hold_pago_expira=None)
        c.borrador_seguro = False
        c.borrador_fotos = False
        c.borrador_motivo = "El sistema no retiene fechas automáticamente; registrá manualmente la seña o reserva desde el calendario."
        return False
    if not c.fecha_desde or not c.fecha_hasta:
        c.borrador_seguro = False
        c.borrador_motivo = "Pidió los datos para pagar, pero faltan fechas exactas para cotizar y validar disponibilidad."
        return False
    try:
        from backend.services import whatsapp_pago_service

        info = whatsapp_pago_service.adjuntar_instrucciones_pago(db, c.reserva_id or "")
        txt = info.get("texto_whatsapp") or ""
        if txt:
            c.borrador_respuesta = txt
            # Los datos de pago siempre requieren una acción explícita del operador.
            c.borrador_seguro = False
            c.borrador_motivo = "Datos de seña (revisá montos antes de mandar)"
            c.borrador_fotos = False
            return True
    except ValueError as e:
        c.borrador_motivo = str(e)[:300]
    except Exception as e:
        logger.warning("borrador pago consulta %s: %s", c.id[:8], e)
    return False


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


def _mismo_telefono_consulta(tel_db: str, telefono: str) -> bool:
    if not tel_db or not telefono:
        return False
    wa = tel_wa(telefono)
    if wa and tel_wa(tel_db) == wa:
        return True
    k = clave_tel(telefono)
    kd = clave_tel(tel_db)
    return bool(k and kd and k == kd)


def consulta_abierta_de(db: Session, telefono: str) -> ConsultaLead | None:
    k = clave_tel(telefono)
    wa = tel_wa(telefono)
    if not k and not wa:
        return None
    limite = datetime.utcnow() - timedelta(days=DIAS_CONSULTA_VIVA)
    tel_filters = [ConsultaLead.telefono == wa] if wa else []
    if k:
        tel_filters.append(ConsultaLead.telefono.endswith(k))
    candidatos = (
        db.query(ConsultaLead)
        .filter(ConsultaLead.estado == ABIERTA)
        .filter(or_(*tel_filters) if tel_filters else ConsultaLead.id.is_(None))
        .filter(func.coalesce(ConsultaLead.actualizado_en, ConsultaLead.creado_en) >= limite)
        .order_by(ConsultaLead.creado_en.desc())
        .limit(20)
        .all()
    )
    for c in candidatos:
        if _mismo_telefono_consulta(c.telefono, telefono):
            return c
    return None


def obtener_o_reabrir_consulta(
    db: Session, *, telefono: str, nombre: str | None, origen: str
) -> tuple[ConsultaLead, bool]:
    """Reutiliza consulta del mismo WhatsApp; reabre si estaba cerrada. Devuelve (fila, es_nueva)."""
    wa = tel_wa(telefono) or telefono
    c = consulta_abierta_de(db, telefono)
    if c:
        if wa:
            c.telefono = wa[:40]
        if nombre and not c.nombre:
            c.nombre = nombre[:160]
        if not c.huesped_id:
            from backend.services.whatsapp_intent_pipeline import buscar_huesped_por_telefono

            h, _ = buscar_huesped_por_telefono(db, telefono)
            if h:
                c.huesped_id = h.id
        return c, False
    recientes = (
        db.query(ConsultaLead)
        .order_by(ConsultaLead.actualizado_en.desc(), ConsultaLead.creado_en.desc())
        .limit(400)
        .all()
    )
    for row in recientes:
        if not _mismo_telefono_consulta(row.telefono, telefono):
            continue
        c = row
        if wa:
            c.telefono = wa[:40]
        if nombre and (not c.nombre or len((c.nombre or "").strip()) < 2):
            c.nombre = nombre[:160]
        if not c.huesped_id:
            from backend.services.whatsapp_intent_pipeline import buscar_huesped_por_telefono

            h, _ = buscar_huesped_por_telefono(db, telefono)
            if h:
                c.huesped_id = h.id
        if c.estado != ABIERTA and c.clasificacion == "cliente":
            c.estado = ABIERTA
            c.etapa = "nueva"
            c.cerrado_en = None
        c.actualizado_en = datetime.utcnow()
        return c, False
    c = _nueva_consulta(db, telefono=wa or telefono, nombre=nombre, origen=origen)
    return c, True


def consulta_para_telefono(db: Session, telefono: str) -> ConsultaLead | None:
    """Abierta si hay; si no, la más reciente del número (para ecos del celular y etiquetas)."""
    c = consulta_abierta_de(db, telefono)
    if c:
        return c
    k = clave_tel(telefono)
    if not k:
        return None
    limite = datetime.utcnow() - timedelta(days=DIAS_CONSULTA_VIVA)
    return (
        db.query(ConsultaLead)
        .filter(ConsultaLead.telefono.endswith(k))
        .filter(func.coalesce(ConsultaLead.actualizado_en, ConsultaLead.creado_en) >= limite)
        .order_by(ConsultaLead.actualizado_en.desc(), ConsultaLead.creado_en.desc())
        .first()
    )


def _nueva_consulta(db: Session, *, telefono: str, nombre: str | None, origen: str) -> ConsultaLead:
    tel_norm = (tel_wa(telefono) or telefono or "")[:40]
    c = ConsultaLead(
        telefono=tel_norm,
        nombre=(nombre or "")[:160] or None,
        estado=ABIERTA,
        etapa="nueva",
        origen=origen,
        actualizado_en=datetime.utcnow(),
    )
    db.add(c)
    db.flush()
    from backend.services.whatsapp_intent_pipeline import buscar_huesped_por_telefono

    h, _ = buscar_huesped_por_telefono(db, telefono)
    if h:
        c.huesped_id = h.id
    try:
        from backend.services import crm_ciclo_service

        if telefono:
            crm_ciclo_service.marcar_consulta_abierta(db, telefono=clave_tel(telefono), nombre=nombre)
    except Exception as e:
        logger.debug("crm ciclo consulta: %s", e)
    return c


def _aplicar_datos(c: ConsultaLead, d: DatosConsulta, *, desde_dueno: bool) -> None:
    if d.fechas.ok:
        c.fecha_desde = d.fechas.check_in
        c.fecha_hasta = d.fechas.check_out
        c.interes_fechas = d.fechas.texto()[:120]
        if d.fechas.exacto:
            _set_extra(c, noches_ok=True)
    if d.pax:
        c.pax = d.pax
    if d.menores is not None:
        c.menores = d.menores
    if d.tipo_unidad:
        c.tipo_unidad = d.tipo_unidad
        if d.unidad_id:
            c.unidad_id = d.unidad_id
        elif c.unidad_id and galeria_unidades.tipo_de_unidad(c.unidad_id) != d.tipo_unidad:
            c.unidad_id = None
    if desde_dueno:
        if d.nombre and not c.nombre:
            c.nombre = d.nombre
        if d.precio_noche:
            c.precio_noche_cotizado = d.precio_noche
            c.cotizado_en = datetime.utcnow()
            c.etapa = "cotizada"


def _historial(telefono: str) -> list[dict[str, Any]]:
    try:
        from backend.services import whatsapp_hilo_service

        return whatsapp_hilo_service.historial_completo(telefono, max_mensajes=60)
    except Exception:
        return []


def _historial_contexto(telefono: str | None, ultimo: str = "") -> list[dict[str, Any]]:
    """Hilo in+out alineado al mensaje entrante que se está procesando."""
    from backend.services import whatsapp_hilo_service

    return whatsapp_hilo_service.historial_para_contexto(telefono, ultimo_entrante=ultimo or None, max_mensajes=60)


def _sincronizar_noches_ok(
    c: ConsultaLead,
    texto: str,
    historial: list[dict[str, Any]] | None = None,
) -> None:
    """Si el último mensaje trae un rango claro (del 4 al 8 de…), no seguir pidiendo confirmación."""
    t = (texto or "").strip()
    if not t:
        return
    from backend.services.consulta_extraccion import extraer_todo_conversacion

    d = extraer_todo_conversacion(
        t,
        historial,
        contexto=(c.fecha_desde, c.fecha_hasta) if c.fecha_desde else None,
    )
    if d.fechas.exacto:
        _set_extra(c, noches_ok=True)
    elif d.fechas.ok and not d.fechas.exacto:
        _set_extra(c, noches_ok=False)


def _traza_borrador(decision: dict[str, Any] | None, traza_redaccion: dict[str, Any] | None) -> dict[str, Any] | None:
    """Qué entendió el programa y qué IA trabajó (entender y redactar) — para la línea «IA: …» del borrador."""
    if not decision and not traza_redaccion:
        return None
    entender = (decision or {}).get("ia")
    principal = traza_redaccion if traza_redaccion and traza_redaccion.get("proveedor") else entender
    return {
        "nombre": (principal or {}).get("nombre") or "Reglas del programa",
        "explicacion": (principal or {}).get("explicacion") or "No se usó IA: el borrador salió de las reglas del programa.",
        "entender": entender,
        "redactar": traza_redaccion,
        "accion": (decision or {}).get("accion"),
        "accion_legible": (decision or {}).get("accion_legible"),
        "intencion": (decision or {}).get("intencion"),
        "fuente": (decision or {}).get("fuente"),
        "confianza": (decision or {}).get("confianza"),
        "resumen": (decision or {}).get("resumen"),
        "notas": (decision or {}).get("notas") or [],
    }


def _clave_borrador(e: Any, intro: str | None) -> str:
    import hashlib

    extra = hashlib.sha1((intro or "").encode("utf-8")).hexdigest()[:6] if intro else "-"
    return f"{e.ultimo_mensaje_clave or ''}:{e.version or 0}:{extra}"[:80]


def _regenerar_borrador(
    db: Session, c: ConsultaLead, *, ultimo_texto: str, intro: str | None = None, forzar: bool = False
) -> None:
    """Un borrador por mensaje: si ni el mensaje ni la memoria cambiaron, no se rehace (salvo «Rehacer»)."""
    ultimo = (ultimo_texto or c.ultimo_entrante_texto or "").strip()
    from ama.engine import llm_proveedores
    from backend.services import charla_cerebro, whatsapp_hilo_service

    hist = _historial_contexto(c.telefono, ultimo)
    turno = whatsapp_hilo_service.estado_turno_charla(hist)
    decision: dict[str, Any] | None = None
    estado = None
    if ultimo:
        leer = charla_cerebro.releer_charla if forzar else charla_cerebro.decision_vigente
        decision, estado = leer(db, c, ultimo, hist, usar_ia=borrador_respuesta.ia_habilitada())
        clave = _clave_borrador(estado, intro)
        if not forzar and estado.borrador_clave == clave and c.borrador_respuesta:
            return
        _set_extra(c, etapa_detalle=decision.get("etapa_detalle"))
    primer_turno = bool(turno.get("primer_turno")) and c.origen != "telefono" and not (estado and estado.ya_se_presento)
    if decision and estado is not None and not intro:
        corta, traza_resp = charla_cerebro.armar_respuesta(
            db, c, estado, decision, ultimo, hist, primer_turno=primer_turno
        )
        if corta is not None:
            c.borrador_respuesta = corta.texto
            c.borrador_seguro = corta.seguro
            c.borrador_motivo = (corta.motivo or "")[:300]
            c.borrador_fotos = corta.fotos
            c.borrador_generado_en = datetime.utcnow()
            _set_extra(
                c,
                borrador_pulido_ia=corta.pulido_ia,
                borrador_metodo=f"cerebro_{decision.get('accion', '').lower()}",
                borrador_ia=_traza_borrador(decision, traza_resp),
            )
            estado.borrador_clave = _clave_borrador(estado, intro)
            c.accion_token = alarma_dueno.nuevo_token()
            return
    if decision and decision.get("accion") == "CONSTRUIR":
        _sincronizar_noches_ok(c, ultimo, hist)
    llm_proveedores._intentos_reset()
    salidas = [m for m in hist if m.get("dir") == "out"]
    reciente = False
    if salidas:
        try:
            ts = datetime.fromisoformat(str(salidas[-1].get("ts"))[:19])
            reciente = datetime.now() - ts < timedelta(hours=6)
        except ValueError:
            reciente = False
    with llm_proveedores.tiempo_maximo(25):
        b = borrador_respuesta.construir(
            db,
            c,
            ultimo_texto=ultimo_texto,
            es_primer_contacto=primer_turno,
            hubo_respuesta_reciente=reciente,
            historial=hist,
            intro=intro,
            confirmar_noches=_extra(c).get("noches_ok") is False,
        )
    c.borrador_respuesta = b.texto
    c.borrador_seguro = b.seguro
    c.borrador_motivo = b.motivo[:300]
    c.borrador_fotos = b.fotos
    c.borrador_generado_en = datetime.utcnow()
    intentos_redaccion = llm_proveedores.ultimos_intentos()
    traza_redaccion = None
    if intentos_redaccion:
        from ama.engine import ia_modelos

        pid_ok = next((x["pid"] for x in intentos_redaccion if x.get("estado") == "ok"), None)
        traza_redaccion = ia_modelos.resumen_intentos(intentos_redaccion, pid_ok)
    if estado is not None:
        charla_cerebro.despues_de_cotizar(estado, c, b, decision)
        estado.borrador_clave = _clave_borrador(estado, intro)
    _set_extra(c, borrador_ia=_traza_borrador(decision, traza_redaccion))
    disp_extra: dict[str, Any] = {}
    ddat = b.datos or {}
    if ddat.get("libres_alpina") is not None:
        suites = list(ddat.get("libres_suite") or [])
        disp_extra = {
            "libres_alpina": list(ddat.get("libres_alpina") or []),
            "suite_planta_alta": [u for u in suites if u == "suite-5"],
            "suite_planta_baja": [u for u in suites if u == "suite-4"],
            "suite_ofrecida": ddat.get("suite_preferida"),
        }
    _set_extra(
        c,
        borrador_pulido_ia=b.pulido_ia,
        borrador_metodo="plantilla_pulida" if b.pulido_ia else "plantilla",
        ultima_disponibilidad=disp_extra or _extra(c).get("ultima_disponibilidad"),
    )
    c.accion_token = alarma_dueno.nuevo_token()
    try:
        from backend.services import consulta_remarketing_service

        consulta_remarketing_service.marcar_desde_borrador(db, c, b.datos)
    except Exception:
        pass


# ---------------------------------------------------------------- mensajes

def procesar_entrante(
    db: Session,
    *,
    telefono: str,
    texto: str,
    nombre: str | None = None,
    referral: dict | None = None,
    alarmar: bool = True,
    tipo: str | None = None,
) -> ConsultaLead | None:
    """Alguien escribió. `tipo` viene del filtro de entrada (cliente | dudoso | otro | spam); si falta, lo decide él."""
    from ama.engine import whatsapp_contactos
    from backend.services import whatsapp_intent_pipeline as pipe

    if (
        telefono
        and not whatsapp_contactos.es_del_negocio(telefono)
        and tipo != "cliente"
        and not pipe._consulta_comercial_probable(texto)
    ):
        fila = whatsapp_contactos.contacto(telefono) or {}
        eid = (fila.get("etiqueta") or "").strip()
        cat = whatsapp_contactos.categoria(telefono)
        return registrar_otro(
            db,
            telefono=telefono,
            texto=texto,
            nombre=nombre or fila.get("nombre"),
            categoria="spam" if cat == "spam" else "otro",
            etiqueta=eid,
            motivo=f"etiqueta guardada ({eid or 'personal'})",
            alarmar=False,
        )

    etiqueta = ""
    motivo = ""
    if tipo is None:
        d_in = pipe.clasificar(
            db, telefono, texto, nombre=nombre or "", referral=referral, usar_ia=borrador_respuesta.ia_habilitada()
        )
        tipo, etiqueta, motivo = d_in.categoria, d_in.etiqueta, d_in.motivo
    if tipo in ("otro", "spam"):
        return registrar_otro(
            db, telefono=telefono, texto=texto, nombre=nombre, categoria=tipo, etiqueta=etiqueta, motivo=motivo,
            alarmar=alarmar,
        )

    posible = None
    c, nueva = obtener_o_reabrir_consulta(db, telefono=telefono, nombre=nombre, origen="whatsapp")
    if tipo == "cliente" and c.estado != ABIERTA:
        c.estado = ABIERTA
        c.etapa = "nueva"
        c.cerrado_en = None
    if nueva:
        posible = _llamada_por_nombre(db, telefono, texto, nombre)
    if nombre and not c.nombre:
        c.nombre = nombre[:160]
    if c.clasificacion == "dudoso" and _ya_saludo(c):
        from backend.services.clasificador_contacto import _SALUDO_SOLO

        # Un segundo «hola» no confirma intención comercial ni habilita una
        # nueva respuesta automática solo porque el primer saludo dejó el
        # número etiquetado como potencial.
        if _SALUDO_SOLO.match(_sin_tildes(texto or "").strip()):
            tipo = "dudoso"
    if c.clasificacion != "cliente":
        c.clasificacion = "cliente" if tipo == "cliente" else "dudoso"

    from backend.services import charla_cerebro, charla_estado
    from backend.services.consulta_extraccion import extraer_acciones

    hist_previo = _historial_contexto(c.telefono, texto)
    hasta_antes = c.fecha_hasta
    confirmo = _confirmar_noches(c, texto)
    hasta_confirmada = c.fecha_hasta if confirmo and c.fecha_hasta != hasta_antes else None
    decision, _estado = charla_cerebro.procesar_mensaje(
        db, c, texto, hist_previo, usar_ia=borrador_respuesta.ia_habilitada()
    )
    if hasta_confirmada:
        c.fecha_hasta = hasta_confirmada
        charla_estado.aplicar_cambios_dueno(
            db, c, {"fecha_hasta": hasta_confirmada}, fuente="cliente", detalle="confirmó las noches"
        )
        charla_estado.sincronizar_consulta(c, _estado)
    cierre_cliente = decision.get("accion") == charla_cerebro.CERRAR
    _set_extra(c, ultimo_mensaje_cierre=cierre_cliente)
    if cierre_cliente:
        recalcular_etapa_consulta(c, ultimo_texto=texto, hist=hist_previo)
    elif "enviar_fotos" in extraer_acciones(texto):
        c.borrador_fotos = True
    if posible is not None:
        _set_extra(c, posible_llamada={"id": posible.id, "nombre": posible.nombre or ""})

    ahora = datetime.utcnow()
    repetido_rapido = bool(
        not nueva and sin_responder(c) and c.alarma_enviada_en and ahora - c.alarma_enviada_en < timedelta(seconds=90)
    )
    c.ultimo_entrante_en = ahora
    c.ultimo_entrante_texto = texto[:2000]
    etiquetar_mascotas_por_mensaje(c, texto)
    recalcular_etapa_consulta(c, ultimo_texto=texto)
    c.actualizado_en = ahora
    if not repetido_rapido:
        c.alarma_repeticiones = 0
    _regenerar_borrador(db, c, ultimo_texto=texto)
    pago_listo = _borrador_si_pide_pago(db, c)
    if pago_listo:
        pass
    elif c.clasificacion == "dudoso":
        if _ya_saludo(c):
            c.borrador_seguro = False
            c.borrador_motivo = "todavía no sabemos quién es: miralo vos"
        else:
            c.borrador_respuesta = pipe.SALUDO_NEUTRO
            c.borrador_seguro = True
            c.borrador_motivo = "no sabemos quién es: solo un saludo corto"
            c.borrador_fotos = False
    pide_reservar = _texto_pide_reservar(texto)
    if pide_reservar and not pago_listo:
        c.borrador_seguro = False
        c.borrador_motivo = (
            "pidió datos para pagar: verificá fechas y disponibilidad; no crear reserva "
            "hasta que la seña esté acreditada"
        )
    if posible is not None:
        c.borrador_seguro = False
        c.borrador_motivo = f"¿es {posible.nombre or 'el que te llamó'}, que te llamó por teléfono?"
    try:
        from backend.services import bandeja_charla_inteligente

        bandeja_charla_inteligente.actualizar_consulta_desde_charla(db, c, usar_ia=borrador_respuesta.ia_habilitada())
    except Exception as e:
        logger.debug("charla inteligente entrante: %s", e)
    db.commit()

    if mandar_lo_prometido(db, c):
        return c

    tomado = c.dueno_toma_hasta and c.dueno_toma_hasta > ahora
    if alarmar and not repetido_rapido and not tomado:
        alarma_dueno.avisar_cliente_esperando(db, c, fuerte=c.clasificacion == "cliente")
        c.alarma_enviada_en = datetime.utcnow()
        db.commit()
    return c


def _ya_saludo(c: ConsultaLead) -> bool:
    from backend.services import whatsapp_hilo_service
    from backend.services.whatsapp_intent_pipeline import SALUDO_NEUTRO

    return bool(c.telefono) and whatsapp_hilo_service.ya_le_mando(c.telefono, SALUDO_NEUTRO)


def _confirmar_noches(c: ConsultaLead, texto: str) -> bool:
    """Si le preguntamos «¿salen el 22 o duermen la noche del 22?», leer lo que contestó."""
    if _extra(c).get("noches_ok") is not False or not (c.fecha_desde and c.fecha_hasta):
        return False
    t = _sin_tildes(texto or "")
    m = _SALIDA.search(t)
    dia = None
    if m:
        dia = int(m.group(2))
    else:
        m2 = _INCLUSIVE.search(t)
        if m2:
            dia = int(m2.group(1)) + 1
    if dia:
        base = c.fecha_hasta
        for delta in range(0, 40):
            cand = base + timedelta(days=delta - 5)
            if cand.day == dia and cand > c.fecha_desde:
                c.fecha_hasta = cand
                c.interes_fechas = f"{c.fecha_desde:%d/%m} al {c.fecha_hasta:%d/%m}"
                break
        _set_extra(c, noches_ok=True)
        return True
    if _SI.match(t):
        _set_extra(c, noches_ok=True)
        return True
    return False


def registrar_otro(
    db: Session,
    *,
    telefono: str,
    texto: str,
    nombre: str | None = None,
    categoria: str = "otro",
    etiqueta: str = "",
    motivo: str = "",
    alarmar: bool = True,
) -> ConsultaLead | None:
    """Proveedor, institución, personal o spam: queda en Chats → Otros / Archivo. El bot no contesta."""
    k = clave_tel(telefono)
    if not k:
        return None
    clasif = "spam" if categoria == "spam" else "personal"
    c, _ = obtener_o_reabrir_consulta(db, telefono=telefono, nombre=nombre, origen="whatsapp")
    nuevo = c.clasificacion not in NO_CLIENTE
    ahora = datetime.utcnow()
    if c.clasificacion not in NO_CLIENTE:
        for t in _tareas_pendientes(db, c.id):
            t.hecha_en = ahora
    c.clasificacion = clasif
    c.estado = "cerrada"
    c.etapa = "perdida"
    c.cerrado_en = c.cerrado_en or ahora
    if nombre and not c.nombre:
        c.nombre = nombre[:160]
    c.ultimo_entrante_en = ahora
    c.ultimo_entrante_texto = (texto or "")[:2000]
    c.borrador_respuesta = None
    c.borrador_seguro = False
    c.borrador_motivo = (motivo or "no es cliente")[:300]
    c.actualizado_en = ahora
    if etiqueta:
        _set_extra(c, etiqueta=etiqueta)
    db.commit()
    if alarmar and nuevo and clasif == "personal" and "empezaste vos" not in (motivo or ""):
        alarma_dueno.avisar_simple(
            db,
            f"Te escribió {c.nombre or c.telefono}",
            f"No parece un cliente ({motivo or 'otro tema'}). Lo dejé en Chats → Otros:\n\n«{(texto or '')[:300]}»",
            consulta_id=c.id,
        )
    return c


def registrar_otro_async(
    telefono: str, texto: str, nombre: str | None, categoria: str, etiqueta: str, motivo: str
) -> None:
    def _run() -> None:
        from backend.config.database import SessionLocal

        db = SessionLocal()
        try:
            registrar_otro(
                db, telefono=telefono, texto=texto, nombre=nombre, categoria=categoria, etiqueta=etiqueta, motivo=motivo
            )
        except Exception as e:
            db.rollback()
            logger.warning("chats otro: %s", e)
        finally:
            db.close()

    threading.Thread(target=_run, daemon=True).start()


def clasificar_manual(db: Session, c: ConsultaLead, categoria: str) -> None:
    """Botones Cliente / Proveedor / Institución / Personal / Spam. Queda guardado para ese número."""
    from ama.engine import whatsapp_contactos

    if categoria not in CATEGORIA_ETIQUETA:
        raise ValueError("Elegí cliente, proveedor, institución, amigo, personal o spam.")
    eid = CATEGORIA_ETIQUETA[categoria]
    if c.telefono:
        try:
            whatsapp_contactos.clasificar(c.telefono, eid, c.nombre or "")
        except ValueError:
            pass
    ahora = datetime.utcnow()
    _set_extra(c, clasificacion_manual=True, etiqueta=eid if categoria != "cliente" else None)
    if categoria == "cliente":
        c.clasificacion = "cliente"
        if c.estado != ABIERTA and not c.reserva_id:
            c.estado = ABIERTA
            c.etapa = "esperando_nosotros" if sin_responder(c) else "esperando_cliente"
            c.cerrado_en = None
        _regenerar_borrador(db, c, ultimo_texto=c.ultimo_entrante_texto or "", forzar=True)
    else:
        c.clasificacion = "spam" if categoria == "spam" else "personal"
        c.estado = "cerrada"
        c.etapa = "perdida"
        c.cerrado_en = c.cerrado_en or ahora
        c.borrador_respuesta = None
        c.borrador_seguro = False
        for t in _tareas_pendientes(db, c.id):
            t.hecha_en = ahora
    c.actualizado_en = ahora
    from backend.models.huesped import Huesped
    from backend.models.perfil_viaje import (
        CATEGORIA_IGNORADO,
        CATEGORIA_LEAD,
        CATEGORIA_PERSONAL,
        CATEGORIA_PROVEEDOR,
        categoria_desde_etiqueta_whatsapp,
    )
    from backend.services.huesped_crm_contacto import aplicar_categoria_contacto

    map_cat = {
        "proveedor": CATEGORIA_PROVEEDOR,
        "institucion": CATEGORIA_PROVEEDOR,
        "personal": CATEGORIA_PERSONAL,
        "spam": CATEGORIA_IGNORADO,
        "cliente": CATEGORIA_LEAD,
    }
    cat_crm = map_cat.get(categoria) or categoria_desde_etiqueta_whatsapp(eid)
    hid = _huesped_id(db, c)
    if hid and cat_crm:
        h = db.get(Huesped, hid)
        if h:
            aplicar_categoria_contacto(h, cat_crm)
    db.commit()


def marcar_leida(db: Session, c: ConsultaLead) -> dict[str, Any]:
    """Registra que el operador abrió la consulta; no marca como respondido al huésped."""
    if c.ultimo_entrante_en and (not c.leida_en or c.leida_en < c.ultimo_entrante_en):
        c.leida_en = datetime.utcnow()
        db.commit()
    return {"ok": True, "leida_en": _iso(c.leida_en)}


def aplicar_etiqueta_contacto(
    db: Session,
    *,
    telefono: str,
    etiqueta: str,
    nombre: str = "",
) -> dict[str, Any]:
    """Etiqueta desde Chats u otro lugar: memoria del número + bandeja alineada."""
    from ama.engine import whatsapp_contactos

    row = whatsapp_contactos.clasificar(telefono, etiqueta, nombre)
    meta = whatsapp_contactos.catalogo().get(etiqueta) or {}
    es_cli = whatsapp_contactos._es_cliente_etiqueta(etiqueta, meta)
    ahora = datetime.utcnow()

    for lead in db.query(ConsultaLead).filter(ConsultaLead.estado == ABIERTA).all():
        if clave_tel(lead.telefono) == clave_tel(telefono) and not es_cli:
            lead.estado = "cerrada"
            lead.cerrado_en = lead.cerrado_en or ahora

    c = consulta_para_telefono(db, telefono)
    if c:
        _set_extra(c, clasificacion_manual=True, etiqueta=etiqueta)
        if es_cli and etiqueta != "spam":
            c.clasificacion = "cliente"
            if c.estado != ABIERTA and not c.reserva_id:
                c.estado = ABIERTA
                c.etapa = "esperando_nosotros" if sin_responder(c) else "esperando_cliente"
                c.cerrado_en = None
            try:
                sincronizar_consulta_desde_hilo(db, c)
                _regenerar_borrador(db, c, ultimo_texto=c.ultimo_entrante_texto or "", forzar=True)
            except Exception as e:
                logger.debug("etiqueta cliente sync: %s", e)
        else:
            c.clasificacion = "spam" if etiqueta == "spam" else "personal"
            c.estado = "cerrada"
            c.etapa = "perdida"
            c.cerrado_en = c.cerrado_en or ahora
            c.borrador_respuesta = None
            c.borrador_seguro = False
            for t in _tareas_pendientes(db, c.id):
                t.hecha_en = ahora
        c.actualizado_en = ahora
        db.commit()
    return row if isinstance(row, dict) else {"telefono": clave_tel(telefono), "etiqueta": etiqueta}


def procesar_saliente(db: Session, *, telefono: str, texto: str, via: str) -> ConsultaLead | None:
    """Salió un mensaje al cliente (desde el programa, la API, el celular o la respuesta automática)."""
    c = consulta_para_telefono(db, telefono)
    if not c:
        return None
    if c.clasificacion in NO_CLIENTE and via != "eco_celular":
        return c
    ahora = datetime.utcnow()
    c.ultimo_saliente_en = ahora
    c.actualizado_en = ahora
    if "/reserva-sena.html" in (texto or "").lower():
        _set_extra(c, listo_reservar=True, formulario_reserva_enviado_por_dueno=True, formulario_reserva_enviado_en=ahora.isoformat() + "Z")
    if c.etapa in (None, "nueva", "esperando_nosotros"):
        recalcular_etapa_consulta(c, ultimo_texto=texto)
    if via != "auto":
        c.auto_respuesta_en = None
        c.recontactos = c.recontactos or 0
    t = texto.lower()
    hechas = []
    if "[foto]" in t or "cabana.html" in t or "/media/" in t:
        hechas.append("enviar_fotos")
    if "$" in texto or "seña" in t or len(texto) > 220:
        hechas.append("enviar_info")
    if "alias" in t or "cbu" in t or "mercadopago" in t:
        hechas.append("enviar_link_sena")
    hechas.append("responder")
    for tarea in _tareas_pendientes(db, c.id):
        if tarea.tipo in hechas or (tarea.tipo == "recontactar" and via != "auto"):
            tarea.hecha_en = ahora
    try:
        from backend.services import charla_cerebro

        charla_cerebro.marcar_saliente(db, c)
    except Exception as e:
        logger.debug("memoria charla saliente: %s", e)
    try:
        from backend.services import bandeja_charla_inteligente
        from backend.services import borrador_respuesta

        if c.clasificacion not in NO_CLIENTE:
            bandeja_charla_inteligente.actualizar_consulta_desde_charla(db, c, usar_ia=borrador_respuesta.ia_habilitada())
    except Exception as e:
        logger.debug("charla inteligente saliente: %s", e)
    db.commit()
    return c


def asegurar_chat_reserva_booking(
    db: Session, *, reserva_id: str, telefono: str, nombre: str | None = None
) -> ConsultaLead:
    """Crea o vincula el chat del huésped Booking a su reserva antes de registrar el WhatsApp saliente."""
    from backend.models.reserva import Reserva

    reserva = db.get(Reserva, reserva_id)
    if not reserva:
        raise ValueError("No encontramos la reserva de Booking")
    tel = (telefono or reserva.huesped_telefono or "").strip()
    if not tel:
        raise ValueError("Falta el celular del huésped")
    nombre_final = (nombre or reserva.huesped_nombre or "").strip() or None
    c, _ = obtener_o_reabrir_consulta(db, telefono=tel, nombre=nombre_final, origen="booking")
    ahora = datetime.utcnow()
    reserva.huesped_telefono = tel[:40]
    if nombre_final:
        reserva.huesped_nombre = nombre_final[:160]
        c.nombre = nombre_final[:160]
    c.telefono = (tel_wa(tel) or tel)[:40]
    c.reserva_id = reserva.id
    c.huesped_id = reserva.huesped_id or c.huesped_id
    c.origen = "booking"
    c.clasificacion = "cliente"
    c.estado = ABIERTA
    c.etapa = "reservada"
    c.cerrado_en = None
    c.unidad_id = reserva.unidad_id
    c.fecha_desde = reserva.check_in
    c.fecha_hasta = reserva.check_out
    c.pax = reserva.personas
    c.menores = getattr(reserva, "menores", None)
    c.actualizado_en = ahora
    db.commit()
    db.refresh(c)
    return c


def registrar_saliente_async(telefono: str, texto: str, via: str) -> None:
    """Llamado desde el hilo de WhatsApp: corre aparte para no trabar la base del que envía."""

    def _run() -> None:
        from backend.config.database import SessionLocal

        for intento in range(3):
            db = SessionLocal()
            try:
                procesar_saliente(db, telefono=telefono, texto=texto, via=via)
                return
            except Exception as e:
                db.rollback()
                logger.debug("bandeja saliente (intento %s): %s", intento, e)
                time.sleep(1.5)
            finally:
                db.close()

    threading.Thread(target=_run, daemon=True).start()


def procesar_entrante_async(
    telefono: str, texto: str, nombre: str | None, referral: dict | None, tipo: str | None = None,
    adjunto: dict[str, Any] | None = None,
) -> None:
    def _run() -> None:
        from backend.config.database import SessionLocal

        db = SessionLocal()
        try:
            procesar_entrante(db, telefono=telefono, texto=texto, nombre=nombre, referral=referral, tipo=tipo)
            # La consulta/retención se persiste primero; después interpretamos el adjunto
            # con el historial completo para poder enlazarlo con su estadía real.
            if adjunto:
                from backend.services import comprobante_pago_service

                comprobante_pago_service.registrar_desde_mensaje(db, {**adjunto, "from": telefono, "text": texto})
        except Exception as e:
            db.rollback()
            logger.warning("bandeja entrante: %s", e)
        finally:
            db.close()

    threading.Thread(target=_run, daemon=True).start()


# ---------------------------------------------------------------- tareas

def _tareas_pendientes(db: Session, consulta_id: str) -> list[ConsultaTarea]:
    return (
        db.query(ConsultaTarea)
        .filter(ConsultaTarea.consulta_id == consulta_id, ConsultaTarea.hecha_en.is_(None))
        .all()
    )


def crear_tarea(db: Session, c: ConsultaLead, tipo: str, descripcion: str = "", *,
                vence_en: datetime | None = None) -> ConsultaTarea:
    for t in _tareas_pendientes(db, c.id):
        if t.tipo == tipo:
            return t
    quien = c.nombre or c.telefono or "el cliente"
    desc = descripcion or f"{TAREA_LABEL.get(tipo, tipo)} a {quien}"
    t = ConsultaTarea(
        consulta_id=c.id,
        tipo=tipo,
        descripcion=desc[:400],
        vence_en=vence_en or (datetime.utcnow() + timedelta(hours=2)),
    )
    db.add(t)
    db.flush()
    return t


def marcar_tarea(db: Session, tarea_id: str, hecha: bool = True) -> ConsultaTarea | None:
    t = db.get(ConsultaTarea, tarea_id)
    if not t:
        return None
    t.hecha_en = datetime.utcnow() if hecha else None
    db.commit()
    return t


# ---------------------------------------------------------------- llamada del dueño

def registrar_llamada(db: Session, texto: str, campos: dict[str, Any] | None = None) -> dict[str, Any]:
    """
    «Me llamó Juan 3541…, quiere info para este finde, le pasé 100000 por noche, quedé en mandarle fotos de la alpina».
    Crea/actualiza la consulta, las tareas y deja la respuesta lista para mandar.
    """
    campos = campos or {}
    d = extraer_todo(texto or "")
    tel = normalizar_telefono(campos.get("telefono") or "") or d.telefono
    c = consulta_abierta_de(db, tel) if tel else None
    if c is not None and c.fecha_desde:
        d = extraer_todo(texto or "", contexto=(c.fecha_desde, c.fecha_hasta))
    if c is None:
        c = _nueva_consulta(db, telefono=tel, nombre=campos.get("nombre") or d.nombre, origen="telefono")
    c.origen = c.origen or "telefono"
    _aplicar_datos(c, d, desde_dueno=True)
    for k in ("nombre",):
        if campos.get(k):
            c.nombre = str(campos[k])[:160]
    if campos.get("precio_noche"):
        c.precio_noche_cotizado = int(campos["precio_noche"])
        c.cotizado_en = datetime.utcnow()
        c.etapa = "cotizada"
    if campos.get("pax"):
        c.pax = int(campos["pax"])
    if campos.get("tipo_unidad") in ("alpina", "suite"):
        c.tipo_unidad = campos["tipo_unidad"]
    for k in ("fecha_desde", "fecha_hasta"):
        if campos.get(k):
            from datetime import date as _date

            setattr(c, k, _date.fromisoformat(str(campos[k])[:10]))
    if c.etapa in (None, "nueva"):
        c.etapa = "cotizada" if c.precio_noche_cotizado else "esperando_nosotros"
    nota = f"[{datetime.now():%d/%m %H:%M}] Llamada: {texto.strip()[:600]}"
    c.notas = ((c.notas or "") + "\n" + nota).strip()[-4000:]
    c.clasificacion = "cliente"
    c.actualizado_en = datetime.utcnow()

    c.clasificacion = "cliente"
    c.estado = ABIERTA
    _set_extra(c, noches_ok=True)

    leido = leer_llamada(texto or "")
    prometido = [p for p in (campos.get("prometido") or leido["prometido"]) if p in PROMETIDO]
    if not prometido and not campos.get("prometido"):
        prometido = ["precio"]
    cerre = bool(campos.get("cerre")) if "cerre" in campos else leido["cerre"]
    if cerre and "sena" not in prometido:
        prometido.append("sena")
    if "llamar" in leido["acciones"]:
        crear_tarea(db, c, "llamar", f"Volver a llamar a {c.nombre or 'el cliente'}")

    tipo_txt = galeria_unidades.nombre_publico(c.tipo_unidad) if c.tipo_unidad else "las cabañas"
    quien = c.nombre or "el cliente"
    if not c.telefono:
        crear_tarea(db, c, "pedir_telefono", f"Anotar el teléfono de {quien} para mandarle la info")
    for p in prometido:
        tarea = PROMETIDO[p]
        desc = f"Mandar fotos de {tipo_txt} a {quien}" if p == "fotos" else f"{TAREA_LABEL[tarea]} a {quien}"
        crear_tarea(db, c, tarea, desc)
    if "fotos" in prometido and "precio" not in prometido:
        crear_tarea(db, c, "enviar_info", f"Mandar info, fechas y precio a {quien}")

    aviso_reserva = ""
    if cerre:
        if campos.get("unidad_id"):
            c.unidad_id = str(campos["unidad_id"])[:32]
        c.etapa = "esperando_cliente"
        aviso_reserva = "Anoté el interés, pero no creé una reserva. Se registra cuando la seña esté verificada."

    _set_extra(
        c,
        llamada={
            "prometido": prometido,
            "auto": campos.get("auto", True) is not False,
            "nota": (campos.get("nota") or "").strip()[:600] or None,
            "en": datetime.utcnow().isoformat(timespec="seconds") + "Z",
            "enviado_en": None,
        },
    )
    c.borrador_respuesta = mensaje_llamada(db, c)
    c.borrador_seguro = False
    c.borrador_motivo = "lo que le prometiste por teléfono"
    c.borrador_fotos = "fotos" in prometido
    c.borrador_generado_en = datetime.utcnow()
    db.commit()

    faltan = []
    if not c.telefono:
        faltan.append("teléfono")
    if not c.fecha_desde:
        faltan.append("fechas")
    resumen = [f"Anoté la consulta de {c.nombre or 'el cliente'}"]
    if c.fecha_desde and c.fecha_hasta:
        resumen.append(f"para {fecha_legible(c.fecha_desde)} al {fecha_legible(c.fecha_hasta)}")
    if c.precio_noche_cotizado:
        resumen.append(f"a ${c.precio_noche_cotizado:,} por noche".replace(",", "."))
    if c.tipo_unidad:
        resumen.append(f"({tipo_txt})")
    txt = " ".join(resumen) + "."
    pend = _tareas_pendientes(db, c.id)
    if pend:
        txt += " Tareas: " + "; ".join(t.descripcion for t in pend) + "."
    if faltan:
        txt += " Me falta: " + ", ".join(faltan) + "."
    if aviso_reserva:
        txt += " " + aviso_reserva
    if c.telefono and _extra(c)["llamada"]["auto"]:
        txt += " Cuando te escriba por WhatsApp, le mando esto solo."
    return {"ok": True, "respuesta": txt, "consulta": serializar(db, c), "faltan": faltan}


_UBICACION = re.compile(r"\b(ubicacion|como\s+llegar|direccion|maps?|mapa|donde\s+(estan|queda))\b")
_HORARIOS = re.compile(r"\b(horarios?|check\s*-?\s*(in|out)|hora\s+de\s+(entrada|salida)|a\s+que\s+hora)\b")
_CERRE = re.compile(
    r"\b(le\s+cerre|cerramos|cerre\s+(la|el)|quedo\s+reservad\w*|quedo\s+confirmad\w*|reservo|reservamos|"
    r"la\s+reservo|confirmo\s+la\s+reserva|le\s+guarde)\b"
)


def leer_llamada(texto: str) -> dict[str, Any]:
    """Lo que entendió el programa de lo que dictaste. No guarda nada."""
    d = extraer_todo(texto or "")
    t = _sin_tildes(texto or "")
    prometido: list[str] = []
    if "enviar_fotos" in d.acciones:
        prometido.append("fotos")
    if "enviar_info" in d.acciones or d.precio_noche or re.search(r"\b(precio|cuanto\s+sale|tarifa)\b", t):
        prometido.append("precio")
    if _UBICACION.search(t):
        prometido.append("ubicacion")
    if _HORARIOS.search(t):
        prometido.append("horarios")
    if "enviar_link_sena" in d.acciones:
        prometido.append("sena")
    cerre = bool(_CERRE.search(t))
    if cerre and "sena" not in prometido:
        prometido.append("sena")
    return {
        "nombre": d.nombre,
        "telefono": d.telefono,
        "fecha_desde": d.fechas.check_in.isoformat() if d.fechas.ok and d.fechas.check_in else None,
        "fecha_hasta": d.fechas.check_out.isoformat() if d.fechas.ok and d.fechas.check_out else None,
        "pax": d.pax,
        "tipo_unidad": d.tipo_unidad,
        "unidad_id": d.unidad_id,
        "precio_noche": d.precio_noche,
        "prometido": prometido,
        "cerre": cerre,
        "acciones": d.acciones,
    }


def _total_estadia(db: Session, c: ConsultaLead) -> float | None:
    if not (c.fecha_desde and c.fecha_hasta and c.fecha_hasta > c.fecha_desde):
        return None
    noches = (c.fecha_hasta - c.fecha_desde).days
    if c.precio_noche_cotizado:
        return float(c.precio_noche_cotizado * noches)
    if c.reserva_id:
        from backend.models.reserva import Reserva

        r = db.get(Reserva, c.reserva_id)
        if r and r.precio_total:
            return float(r.precio_total)
    uid = c.unidad_id
    if not uid:
        libres = borrador_respuesta._unidades_libres(db, c.fecha_desde, c.fecha_hasta, c.tipo_unidad)
        uid = libres[0] if libres else None
    if not uid:
        return None
    cot = borrador_respuesta._cotizar(db, uid, c.fecha_desde, c.fecha_hasta)
    return cot[0] if cot and cot[0] > 0 else None


def mensaje_llamada(db: Session, c: ConsultaLead) -> str:
    """Lo que el dueño prometió por teléfono, en tono de charla. Solo eso."""
    from backend.services.mensaje_booking_service import ALIAS_COBRO, TITULAR_COBRO

    ll = _extra(c).get("llamada") or {}
    prometido = ll.get("prometido") or []
    nombre = borrador_respuesta._primer_nombre(c.nombre)
    nombres = {"fotos": "las fotos", "ubicacion": "la ubicación", "precio": "el precio", "sena": "los datos para la seña",
               "horarios": "los horarios"}
    lista = [nombres[p] for p in prometido if p in nombres]
    if len(lista) > 1:
        que = ", ".join(lista[:-1]) + " y " + lista[-1]
    else:
        que = lista[0] if lista else "la info"
    lineas = [f"¡Hola{' ' + nombre if nombre else ''}! 😊 Como hablamos por teléfono, te paso {que}."]
    total = _total_estadia(db, c) if ("precio" in prometido or "sena" in prometido) else None
    tipo = c.tipo_unidad or galeria_unidades.tipo_de_unidad(c.unidad_id)
    if "precio" in prometido:
        if c.fecha_desde and c.fecha_hasta and total:
            n = (c.fecha_hasta - c.fecha_desde).days
            quienes = f" para {c.pax}" if c.pax else ""
            precio = (
                f"Como te comenté, queda en {borrador_respuesta._pesos(c.precio_noche_cotizado)} por noche: "
                if c.precio_noche_cotizado
                else ""
            )
            lineas.append(
                f"{precio}del {fecha_legible(c.fecha_desde)} al {fecha_legible(c.fecha_hasta)} "
                f"({n} noche{'s' if n != 1 else ''}){quienes} son {borrador_respuesta._pesos(total)} en total."
            )
        elif c.precio_noche_cotizado:
            lineas.append(f"Como te comenté, queda en {borrador_respuesta._pesos(c.precio_noche_cotizado)} por noche.")
    if "fotos" in prometido:
        lineas.append(f"📷 Fotos de la {galeria_unidades.nombre_publico(tipo) if tipo else 'cabaña'}: "
                      f"{galeria_unidades.link_galeria(tipo, c.unidad_id)}")
    if "ubicacion" in prometido:
        lineas.append(borrador_respuesta._ubicacion_corta())
    if "horarios" in prometido:
        lineas.append(f"{HORARIOS} Estamos en Los Talas 759, Bialet Massé.")
    if "sena" in prometido:
        sena = f" ({borrador_respuesta._pesos(total * 0.5)})" if total else ""
        lineas.append(
            f"Para reservar se deja una seña del 50 %{sena}. Alias *{ALIAS_COBRO}*, a nombre de {TITULAR_COBRO}. "
            "Cuando transfieras, mandame el comprobante por acá."
        )
    lineas.append("Cualquier duda me escribís por acá.")
    return "\n\n".join(lineas)


def llamada_abierta(db: Session, telefono: str) -> ConsultaLead | None:
    """La consulta de una llamada que anotaste con ese teléfono (últimos 14 días)."""
    k = clave_tel(telefono)
    if not k:
        return None
    desde = datetime.utcnow() - timedelta(days=14)
    for c in (
        db.query(ConsultaLead)
        .filter(ConsultaLead.estado == ABIERTA, ConsultaLead.telefono.endswith(k), ConsultaLead.creado_en >= desde)
        .order_by(ConsultaLead.creado_en.desc())
        .limit(5)
    ):
        if _extra(c).get("llamada"):
            return c
    return None


def _llamada_por_nombre(db: Session, telefono: str, texto: str, nombre: str | None) -> ConsultaLead | None:
    """«Hola, soy Gabriel» desde un número que no anotaste: ¿es la llamada de Gabriel de hoy?"""
    k = clave_tel(telefono)
    blob = _sin_tildes(f"{texto or ''} {nombre or ''}")
    desde = datetime.utcnow() - timedelta(days=4)
    for c in (
        db.query(ConsultaLead)
        .filter(ConsultaLead.estado == ABIERTA, ConsultaLead.creado_en >= desde)
        .order_by(ConsultaLead.creado_en.desc())
        .limit(40)
    ):
        if not _extra(c).get("llamada"):
            continue
        if c.telefono and k and clave_tel(c.telefono) == k:
            continue
        primer = _sin_tildes(borrador_respuesta._primer_nombre(c.nombre))
        if len(primer) >= 3 and re.search(rf"\b{re.escape(primer)}\b", blob):
            return c
    return None


def mandar_lo_prometido(db: Session, c: ConsultaLead) -> bool:
    """El cliente de la llamada escribió: se le manda solo lo prometido, una vez, si dejaste tildado «mandárselo solo»."""
    from backend.services import whatsapp_cloud_service, whatsapp_hilo_service

    ll = _extra(c).get("llamada") or {}
    if not ll or not ll.get("auto") or ll.get("enviado_en") or not c.telefono:
        return False
    if not whatsapp_cloud_service.whatsapp_configurado():
        return False
    if whatsapp_hilo_service.automaticos_seguidos(c.telefono) >= MAX_AUTOMATICOS_SEGUIDOS:
        return False
    texto = mensaje_llamada(db, c)
    r = enviar(db, c, texto=texto, con_fotos="fotos" in (ll.get("prometido") or []), via="auto")
    if not r.get("enviado"):
        return False
    ll["enviado_en"] = datetime.utcnow().isoformat(timespec="seconds") + "Z"
    _set_extra(c, llamada=ll)
    c.auto_respuesta_en = datetime.utcnow()
    db.commit()
    alarma_dueno.avisar_simple(
        db,
        f"Le mandé a {c.nombre or c.telefono} lo que le prometiste",
        texto[:900],
        consulta_id=c.id,
    )
    return True


def confirmar_llamada(db: Session, c: ConsultaLead, *, es_la_misma: bool) -> ConsultaLead:
    """Respuesta a «¿Es el Gabriel que te llamó?». Si sí, se une todo a la llamada y se manda lo prometido."""
    pos = _extra(c).get("posible_llamada") or {}
    llamada = db.get(ConsultaLead, pos.get("id")) if pos.get("id") else None
    _set_extra(c, posible_llamada=None)
    if not es_la_misma or llamada is None:
        _regenerar_borrador(db, c, ultimo_texto=c.ultimo_entrante_texto or "", forzar=True)
        db.commit()
        return c
    llamada.telefono = c.telefono
    llamada.ultimo_entrante_en = c.ultimo_entrante_en
    llamada.ultimo_entrante_texto = c.ultimo_entrante_texto
    llamada.actualizado_en = datetime.utcnow()
    for t in _tareas_pendientes(db, llamada.id):
        if t.tipo == "pedir_telefono":
            t.hecha_en = datetime.utcnow()
    c.estado = "cerrada"
    c.etapa = "perdida"
    c.cerrado_en = datetime.utcnow()
    _set_extra(c, unida_a=llamada.id)
    llamada.borrador_respuesta = mensaje_llamada(db, llamada)
    db.commit()
    mandar_lo_prometido(db, llamada)
    return llamada


def mandado_desde_mi_whatsapp(db: Session, c: ConsultaLead, texto: str) -> None:
    """El dueño confirma que ya mandó el mensaje desde el celular (wa.me o app WhatsApp). No usa la API."""
    from backend.services import whatsapp_hilo_service

    t = (texto or "").strip()
    if c.telefono and t:
        whatsapp_hilo_service.registrar_salida(c.telefono, t, via="app_wa_me")
        procesar_saliente(db, telefono=c.telefono, texto=t, via="manual")
    ll = _extra(c).get("llamada")
    if ll and not ll.get("enviado_en"):
        ll["enviado_en"] = datetime.utcnow().isoformat(timespec="seconds") + "Z"
        _set_extra(c, llamada=ll)
    c.ultimo_saliente_en = datetime.utcnow()
    db.commit()


def crear_ficha(db: Session, c: ConsultaLead) -> None:
    from backend.services import huesped_service

    if _huesped_id(db, c):
        return
    h = huesped_service.buscar_o_crear(
        db, nombre=(c.nombre or "Cliente WhatsApp").strip() or "Cliente WhatsApp", telefono=c.telefono or None,
        origen="whatsapp",
    )
    c.huesped_id = h.id
    db.commit()


def _huesped_id_lectura(db: Session, c: ConsultaLead) -> str | None:
    """Solo lectura — no persiste huesped_id (evita commits en listados)."""
    if c.huesped_id:
        return c.huesped_id
    if c.reserva_id:
        from backend.models.reserva import Reserva

        r = db.get(Reserva, c.reserva_id)
        if r and r.huesped_id:
            return r.huesped_id
    if not c.telefono:
        return None
    from backend.services.whatsapp_intent_pipeline import buscar_huesped_por_telefono

    h, _ = buscar_huesped_por_telefono(db, c.telefono)
    return h.id if h else None


def _huesped_id(db: Session, c: ConsultaLead) -> str | None:
    if c.huesped_id:
        return c.huesped_id
    hid = _huesped_id_lectura(db, c)
    if hid:
        c.huesped_id = hid
    return hid


def _resumen_historial_contacto(
    db: Session,
    c: ConsultaLead,
    huesped_id: str | None,
    *,
    liviano: bool = False,
) -> dict[str, Any]:
    """Resumen de interacciones previas; una consulta nueva nunca crea una reserva ni otra ficha."""
    from sqlalchemy import or_
    from backend.models.consulta_lead import ConsultaLead
    from backend.models.reserva import Reserva

    clave = normalizar_telefono(c.telefono or "")
    sufijo = clave[-10:] if len(clave) >= 10 else clave
    consultas_q = db.query(ConsultaLead.id).filter(ConsultaLead.id != c.id)
    consultas_filtros = []
    if huesped_id:
        consultas_filtros.append(ConsultaLead.huesped_id == huesped_id)
    if sufijo:
        consultas_filtros.append(ConsultaLead.telefono.endswith(sufijo))
    consultas_previas = (
        consultas_q.filter(or_(*consultas_filtros)).distinct().count() if consultas_filtros else 0
    )

    reservas_q = db.query(Reserva).filter(~Reserva.estado.in_(("cancelada", "no_show")))
    reservas_filtros = []
    if huesped_id:
        reservas_filtros.append(Reserva.huesped_id == huesped_id)
    if sufijo:
        reservas_filtros.append(Reserva.huesped_telefono.endswith(sufijo))
    filas = (
        reservas_q.with_entities(Reserva.id, Reserva.check_in, Reserva.check_out, Reserva.estado)
        .filter(or_(*reservas_filtros))
        .all()
        if reservas_filtros
        else []
    )
    hoy = hoy_cordoba()
    reservas_previas = len(filas)
    filas = [r for r in filas if r.estado != "pre_reserva"]
    alojado = next(
        (r for r in filas if r.estado != "cerrada" and r.check_in and r.check_out and r.check_in <= hoy <= r.check_out),
        None,
    )
    proxima = min(
        (r for r in filas if r.check_in and r.check_in > hoy and r.estado != "cerrada"),
        key=lambda r: r.check_in,
        default=None,
    )
    estadias_pasadas = sum(1 for r in filas if r.check_out and r.check_out <= hoy and r is not alojado)
    return {
        "consultas_previas": consultas_previas,
        "reservas_previas": reservas_previas,
        "es_reconsulta": consultas_previas > 0 or reservas_previas > 0,
        "es_cliente": any(r.id != c.reserva_id for r in filas) or estadias_pasadas > 0,
        "estadias_previas": estadias_pasadas,
        "alojado_ahora": bool(alojado),
        "alojado_hasta": alojado.check_out.isoformat() if alojado else None,
        "llega_el": proxima.check_in.isoformat() if proxima else None,
    }


def _batch_tareas_por_consulta(db: Session, consulta_ids: list[str]) -> dict[str, list[ConsultaTarea]]:
    if not consulta_ids:
        return {}
    filas = (
        db.query(ConsultaTarea)
        .filter(ConsultaTarea.consulta_id.in_(consulta_ids))
        .order_by(ConsultaTarea.hecha_en.isnot(None), ConsultaTarea.vence_en)
        .all()
    )
    out: dict[str, list[ConsultaTarea]] = {}
    for t in filas:
        lst = out.setdefault(t.consulta_id, [])
        if len(lst) < 20:
            lst.append(t)
    return out


MOMENTOS = {
    "PRE_INQUIRY": "Consultando",
    "PRE_ARRIVAL": "Reservó, falta llegar",
    "IN_HOUSE": "En la cabaña",
    "POST_STAY": "Ya se fue",
}


def momento(db: Session, c: ConsultaLead, *, buscar: bool = False) -> str:
    """En qué momento está: sale de la reserva si hay, si no es «Consultando». Lo mismo en Hoy, Chats y Clientes."""
    from backend.models.reserva import Reserva
    from backend.services.journey_state_machine import etapa_desde_reserva

    r = db.get(Reserva, c.reserva_id) if c.reserva_id else None
    if r is None and buscar:
        hid = _huesped_id(db, c)
        if hid:
            r = (
                db.query(Reserva)
                .filter(Reserva.huesped_id == hid, Reserva.estado.notin_(("cancelada", "no_show")))
                .order_by(Reserva.check_in.desc())
                .first()
            )
    etapa = etapa_desde_reserva(r) if r else None
    return MOMENTOS.get(etapa or "PRE_INQUIRY", "Consultando")


def momento_de_huesped(db: Session, huesped_id: str) -> str:
    from backend.models.reserva import Reserva
    from backend.services.journey_state_machine import etapa_desde_reserva

    r = (
        db.query(Reserva)
        .filter(Reserva.huesped_id == huesped_id, Reserva.estado.notin_(("cancelada", "no_show")))
        .order_by(Reserva.check_in.desc())
        .first()
    )
    etapa = etapa_desde_reserva(r) if r else None
    return MOMENTOS.get(etapa or "PRE_INQUIRY", "Consultando")


def por_telefono(db: Session, telefono: str) -> ConsultaLead | None:
    k = clave_tel(telefono)
    if not k:
        return None
    return (
        db.query(ConsultaLead)
        .filter(ConsultaLead.telefono.endswith(k))
        .order_by(ConsultaLead.actualizado_en.desc(), ConsultaLead.creado_en.desc())
        .first()
    )


# ---------------------------------------------------------------- acciones del dueño


def section_envio_consulta(c: ConsultaLead, section_id: str | None = None) -> str:
    if section_id and str(section_id).strip():
        return str(section_id).strip()
    ex = _extra(c)
    sid = str(ex.get("fotos_envio_section_id") or "").strip()
    if sid:
        return sid
    return galeria_consultas_service.section_id_para_consulta(c.tipo_unidad, c.unidad_id)


def enviar(db: Session, c: ConsultaLead, *, texto: str | None = None, con_fotos: bool | None = None,
           via: str = "app") -> dict[str, Any]:
    """Manda solo el texto (las fotos van por enviar_fotos_whatsapp)."""
    from backend.services import whatsapp_cloud_service

    cuerpo = (texto if texto is not None else c.borrador_respuesta or "").strip()
    if not cuerpo:
        return {"ok": False, "error": "No hay texto para mandar."}
    if not c.telefono:
        return {"ok": False, "error": "Falta el teléfono del cliente."}
    # Las fotos ya no se adjuntan al mismo envío que el texto (evita «hola» + álbum accidental).
    _ = con_fotos
    tel = tel_wa(c.telefono)
    puede_api = whatsapp_cloud_service.whatsapp_configurado() and alarma_dueno.ventana_24h_abierta(c.ultimo_entrante_en)
    if puede_api:
        r = whatsapp_cloud_service.enviar_texto(tel, cuerpo, via=via if via in ("auto", "app") else "cloud_api")
        if r.get("ok") and r.get("message_id"):
            procesar_saliente(db, telefono=tel, texto=cuerpo, via=via)
            c.borrador_respuesta = None
            c.dueno_toma_hasta = None
            db.commit()
            return {
                "ok": True,
                "enviado": True,
                "fotos_enviadas": 0,
                "via": "whatsapp",
                "message_id": r.get("message_id"),
            }
        logger.warning("bandeja enviar api: %s", r.get("error"))
        err = (r.get("error") or "").strip()
        return {
            "ok": True,
            "enviado": False,
            "wa_link": f"https://wa.me/{tel}?text={quote(cuerpo)}",
            "fotos": [],
            "motivo": err
            or "WhatsApp no confirmó el envío. Probá de nuevo o mandalo desde tu celular.",
            "error_api": err or None,
        }
    return {
        "ok": True,
        "enviado": False,
        "wa_link": f"https://wa.me/{tel}?text={quote(cuerpo)}",
        "fotos": [],
        "motivo": "Pasaron más de 24 h desde su último mensaje: WhatsApp solo deja escribirle desde tu celular."
        if whatsapp_cloud_service.whatsapp_configurado()
        else "WhatsApp no está conectado al programa.",
    }


def enviar_fotos_whatsapp(
    db: Session, c: ConsultaLead, *, section_id: str | None = None,
    media_rutas: list[str] | None = None, via: str = "app",
    incluir_servicios: bool = True, incluir_ubicacion: bool = True,
) -> dict[str, Any]:
    """Envía los medios elegidos y, si se solicitó, sus datos y ubicación al final."""
    from backend.services import whatsapp_cloud_service

    if not c.telefono:
        return {"ok": False, "error": "Falta el teléfono del cliente."}
    sid = section_envio_consulta(c, section_id)
    cfg_gal = galeria_consultas_service.leer(db)
    max_fotos = galeria_consultas_service.max_fotos_envio(cfg_gal)
    todos = galeria_consultas_service.fotos_para_envio(
        db, c.tipo_unidad, c.unidad_id, max_n=None, section_id=sid, respetar_limite_config=False
    )
    if media_rutas is None:
        preview = todos[:max_fotos]
    else:
        seleccionadas = list(dict.fromkeys(str(r).replace("\\", "/").lstrip("/") for r in media_rutas if str(r).strip()))
        if len(seleccionadas) > 40:
            return {"ok": False, "error": "Podés mandar hasta 40 elementos por vez."}
        por_ruta = {str(f.get("ruta") or "").replace("\\", "/").lstrip("/"): f for f in todos}
        if any(r not in por_ruta for r in seleccionadas):
            return {"ok": False, "error": "La selección tiene archivos que no pertenecen a esta sección. Actualizá el álbum y volvé a elegir."}
        preview = [por_ruta[r] for r in seleccionadas]
    if not preview:
        return {"ok": False, "error": "Elegí al menos una foto o un video para enviar."}
    label = galeria_consultas_service._label_seccion(cfg_gal, sid)
    tel = tel_wa(c.telefono)
    puede_api = whatsapp_cloud_service.whatsapp_configurado() and alarma_dueno.ventana_24h_abierta(c.ultimo_entrante_en)
    if not puede_api:
        return {
            "ok": False,
            "error": "WhatsApp no permite enviar ahora (ventana 24 h o API sin conectar). Mandalas desde el celular.",
            "fotos": preview,
            "section_id": sid,
        }
    fotos_enviadas = 0
    videos_enviados = 0
    fallidas: list[str] = []
    for i, f in enumerate(preview):
        cap = label if i == 0 else ""
        ruta = str(f.get("ruta") or "")
        extension = ruta.rsplit(".", 1)[-1].lower() if "." in ruta else ""
        if extension in {"mp4", "webm", "3gp"}:
            if extension != "mp4":
                fallidas.append(f"{f.get('nombre') or ruta}: WhatsApp necesita video MP4 compatible.")
                continue
            try:
                from backend.services.sitio_contenido_service import ruta_media_cms_segura

                archivo = ruta_media_cms_segura(ruta)
                if not archivo or not archivo.is_file():
                    fallidas.append(f"{f.get('nombre') or ruta}: no se encontró el video cargado.")
                    continue
            except OSError:
                fallidas.append(f"{f.get('nombre') or ruta}: no se pudo verificar el archivo.")
                continue
            if archivo.stat().st_size > 16 * 1024 * 1024:
                resultado = whatsapp_cloud_service.enviar_video_archivo(tel, archivo, caption=cap)
            else:
                resultado = whatsapp_cloud_service.enviar_video(tel, f["url"], caption=cap)
            if resultado.get("ok"):
                videos_enviados += 1
            else:
                fallidas.append(f"{f.get('nombre') or ruta}: {resultado.get('error') or 'WhatsApp no confirmó el envío.'}")
        else:
            resultado = whatsapp_cloud_service.enviar_imagen(tel, f["url"], caption=cap)
            if resultado.get("ok"):
                fotos_enviadas += 1
            else:
                fallidas.append(f"{f.get('nombre') or ruta}: {resultado.get('error') or 'WhatsApp no confirmó el envío.'}")
    enviadas = fotos_enviadas + videos_enviados
    if enviadas <= 0:
        detalle = fallidas[0] if fallidas else "WhatsApp no confirmó el envío."
        return {"ok": False, "error": detalle, "section_id": sid}
    partes = []
    if fotos_enviadas:
        partes.append(f"📷 {fotos_enviadas} foto(s)")
    if videos_enviados:
        partes.append(f"🎥 {videos_enviados} video(s)")
    registro = f"{' + '.join(partes)} enviados ({label})"
    procesar_saliente(db, telefono=tel, texto=registro, via=via)
    textos_enviados = 0
    if incluir_servicios or incluir_ubicacion:
        from backend.services.config_service import get_config

        row = get_config(db, "bandeja_plantillas_rapidas")
        plantillas = row.get("valor") if row and isinstance(row.get("valor"), dict) else {}
        servicios = plantillas.get("servicios") if isinstance(plantillas.get("servicios"), dict) else {}
        unidad = str(c.unidad_id or "").strip().lower()
        tipo = str(c.tipo_unidad or "").strip().lower()
        etiqueta = label.lower().replace("—", "-")
        # Si la consulta no tiene unidad concreta, la sección elegida permite distinguir las suites.
        if unidad not in {"suite-4", "suite-5"}:
            unidad = sid.lower() if sid.lower() in {"suite-4", "suite-5"} else ""
        suite_baja = unidad == "suite-4" or "suite-planta-baja" in sid.lower() or ("suite" in etiqueta and ("baja" in etiqueta or "pb" in etiqueta))
        suite_alta = unidad == "suite-5" or "suite-planta-alta" in sid.lower() or ("suite" in etiqueta and ("alta" in etiqueta or "pa" in etiqueta))
        if suite_baja:
            clave_servicios = "suite_pb"
        elif suite_alta:
            clave_servicios = "suite_pa"
        elif tipo == "suite" or "suite" in etiqueta or sid.lower() == "suite":
            clave_servicios = "suite_pa" if str(c.unidad_id or "").strip().lower() == "suite-5" else "suite_pb"
        else:
            clave_servicios = "alpina"
        defaults = {
            "alpina": "La cabaña cuenta con WiFi, Smart TV, ropa blanca, baño completo, cocina equipada con horno y freezer, pérgola privada con mesa, bancos y asador, y estacionamiento techado.",
            "suite_pb": "La Suite de planta baja tiene WiFi, Smart TV, ropa blanca, baño completo, cocina equipada, pérgola privada con mesa, bancos y asador, y estacionamiento techado. Cuenta con ventilador de techo.",
            "suite_pa": "La Suite de planta alta tiene WiFi, Smart TV, ropa blanca, baño completo, cocina equipada, pérgola privada con mesa, bancos y asador, y estacionamiento techado. Cuenta con aire acondicionado.",
        }
        plantillas_ubicacion = str(plantillas.get("ubicacion") or "").strip()
        mensajes = []
        if incluir_servicios:
            mensaje_servicios = str(servicios.get(clave_servicios) or defaults[clave_servicios]).strip()
            if mensaje_servicios:
                mensajes.append(mensaje_servicios)
        if incluir_ubicacion:
            mensajes.append(plantillas_ubicacion or "Estamos en el barrio Mirador del Lago, Bialet Massé (Los Talas 759), a 600 m del lago San Roque y de la rotonda de la autovía. 📍 https://maps.app.goo.gl/enAUK1opv8mQmuYq9")
        for indice, mensaje in enumerate(mensajes):
            resultado_texto = whatsapp_cloud_service.enviar_texto(tel, mensaje, via=via if via in ("auto", "app") else "cloud_api")
            if resultado_texto.get("ok"):
                procesar_saliente(db, telefono=tel, texto=mensaje, via=via)
                textos_enviados += 1
            else:
                es_ubicacion = not incluir_servicios or indice > 0
                fallidas.append(f"No se pudo enviar {'la ubicación' if es_ubicacion else 'la descripción'}: {resultado_texto.get('error') or 'WhatsApp no confirmó el envío.'}")
    db.commit()
    return {
        "ok": True,
        "enviado": True,
        "elementos_enviados": enviadas,
        "fotos_enviadas": fotos_enviadas,
        "videos_enviados": videos_enviados,
        "textos_enviados": textos_enviados,
        "fallidas": fallidas,
        "section_id": sid,
        "section_label": label,
    }


def marcar_respondido(db: Session, c: ConsultaLead) -> None:
    procesar_saliente(db, telefono=c.telefono, texto="(respondido desde el celular)", via="manual")
    c.ultimo_saliente_en = datetime.utcnow()
    db.commit()


def lo_contesto_yo(db: Session, c: ConsultaLead, horas: int = 2) -> None:
    c.dueno_toma_hasta = datetime.utcnow() + timedelta(hours=horas)
    db.commit()


def no_es_cliente(db: Session, c: ConsultaLead, etiqueta: str = "personal") -> None:
    clasificar_manual(db, c, etiqueta if etiqueta in CATEGORIA_ETIQUETA else "personal")


def es_cliente(db: Session, c: ConsultaLead) -> None:
    clasificar_manual(db, c, "cliente")


def _merge_extra(c: ConsultaLead, patch: dict) -> None:
    import json

    base = {}
    if c.extra_json:
        try:
            base = json.loads(c.extra_json)
            if not isinstance(base, dict):
                base = {}
        except json.JSONDecodeError:
            base = {}
    base.update(patch)
    c.extra_json = json.dumps(base, ensure_ascii=False)[:8000]


def cerrar(
    db: Session,
    c: ConsultaLead,
    *,
    motivo: str,
    motivo_no_cierre: str | None = None,
    motivo_nota: str | None = None,
) -> None:
    if motivo == "reservada":
        from backend.models.reserva import Reserva

        reserva = db.get(Reserva, c.reserva_id) if c.reserva_id else None
        if not reserva or reserva.estado != "confirmada":
            raise ValueError("La consulta solo se cierra como reserva con una reserva vinculada y confirmada.")
    c.estado = "cerrada" if motivo == "reservada" else "perdida"
    c.etapa = "reservada" if motivo == "reservada" else "perdida"
    c.cerrado_en = datetime.utcnow()
    if motivo != "reservada":
        mnc = (motivo_no_cierre or "").strip() or "sin_datos"
        patch: dict = {"motivo_no_cierre": mnc[:40]}
        if motivo_nota and str(motivo_nota).strip():
            patch["motivo_no_cierre_nota"] = str(motivo_nota).strip()[:400]
        _merge_extra(c, patch)
        if not c.huesped_id and c.telefono:
            try:
                from backend.services.whatsapp_intent_pipeline import buscar_huesped_por_telefono

                h, _ = buscar_huesped_por_telefono(db, c.telefono)
                if h:
                    c.huesped_id = h.id
            except Exception:
                pass
    for t in _tareas_pendientes(db, c.id):
        t.hecha_en = datetime.utcnow()
    db.commit()


def actualizar_etiquetas_crm(db: Session, c: ConsultaLead, etiquetas: list[str]) -> None:
    """Reemplaza etiquetas CRM de la consulta (editables desde bandeja)."""
    limpias: list[str] = []
    for t in etiquetas:
        v = (t or "").strip().lower().replace(" ", "_")[:32]
        if v and v not in limpias:
            limpias.append(v)
    patch: dict = {"etiquetas_crm": limpias}
    if any(x in limpias for x in ("sin_lugar", "no_hay_lugar", "no_tengo_lugar")):
        patch["sin_lugar"] = True
    _merge_extra(c, patch)
    db.commit()


def reabrir(db: Session, c: ConsultaLead) -> None:
    c.estado = ABIERTA
    c.etapa = "esperando_nosotros" if sin_responder(c) else "esperando_cliente"
    c.cerrado_en = None
    db.commit()


def convertir_en_pre_reserva(
    db: Session, c: ConsultaLead, *, unidad_id: str | None = None, fecha_hasta: str | None = None
) -> dict[str, Any]:
    from datetime import date as _date

    from backend.schemas.reserva import ReservaCreate
    from backend.services import reserva_service

    if fecha_hasta:
        c.fecha_hasta = _date.fromisoformat(str(fecha_hasta)[:10])
    if not c.fecha_desde:
        raise ValueError("Falta el día que entra.")
    if not c.fecha_hasta:
        raise ValueError("Falta el día que se va.")
    if c.fecha_hasta <= c.fecha_desde:
        raise ValueError("La salida tiene que ser después de la entrada.")
    uid = unidad_id or c.unidad_id
    if not uid:
        libres = borrador_respuesta._unidades_libres(db, c.fecha_desde, c.fecha_hasta, c.tipo_unidad)
        if not libres:
            raise ValueError("No hay unidades libres para esas fechas.")
        uid = libres[0]
    r = reserva_service.crear(
        db,
        ReservaCreate(
            unidad_id=uid,
            check_in=c.fecha_desde,
            check_out=c.fecha_hasta,
            origen="whatsapp" if c.origen != "telefono" else "otro",
            huesped_nombre=c.nombre,
            huesped_telefono=c.telefono or None,
            personas=c.pax or 2,
            estado="pre_reserva",
            notas_internas=f"Desde bandeja de clientes (consulta {c.id[:8]})",
        ),
    )
    if c.precio_noche_cotizado:
        r.precio_total = c.precio_noche_cotizado * (c.fecha_hasta - c.fecha_desde).days
    c.reserva_id = r.id
    c.unidad_id = uid
    c.etapa = "reservada"
    if r.huesped_id:
        c.huesped_id = r.huesped_id
    _set_extra(c, listo_reservar=None)
    db.commit()
    return {"reserva_id": r.id, "unidad_id": uid, "hold_expira_en": _iso(r.hold_expira_en)}


def registrar_reserva_con_sena_verificada(
    db: Session,
    c: ConsultaLead,
    *,
    monto: float,
    fecha: date,
    metodo: str,
    referencia: str,
) -> dict[str, Any]:
    """Crea una reserva confirmada solo tras la verificación humana de la seña."""
    from datetime import date as _date

    from backend.models.bloqueo_temporal import BloqueoTemporal
    from backend.schemas.reserva import CobroAlta, ReservaOperacionCreate
    from backend.services import reserva_service

    if c.reserva_id:
        raise ValueError("Esta conversación ya tiene una reserva vinculada.")
    if not c.nombre or len(c.nombre.strip()) < 2 or not c.telefono:
        raise ValueError("Falta el nombre o teléfono del huésped.")
    if not c.fecha_desde or not c.fecha_hasta or c.fecha_hasta <= c.fecha_desde:
        raise ValueError("Confirmá fechas de ingreso y salida antes de registrar el pago.")
    if metodo not in ("transferencia", "mercadopago"):
        raise ValueError("Elegí transferencia o Mercado Pago.")
    if not referencia.strip():
        raise ValueError("Anotá el número o referencia del pago verificado.")

    extra = _extra(c)
    hold = db.get(BloqueoTemporal, extra.get("hold_pago_id")) if extra.get("hold_pago_id") else None
    if hold and hold.activo:
        hold.cancelado_en = datetime.utcnow()
        hold.actualizado_en = datetime.utcnow()
    _set_extra(c, hold_pago_id=None, hold_pago_expira=None)
    # SessionLocal usa autoflush=False: persistir la cancelación del hold
    # antes de consultar disponibilidad para que no bloquee su propia reserva.
    db.flush()

    libres = borrador_respuesta._unidades_libres(db, c.fecha_desde, c.fecha_hasta, c.tipo_unidad)
    uid = c.unidad_id if c.unidad_id in libres else (libres[0] if libres else None)
    if not uid:
        raise ValueError("Las fechas ya no están disponibles. Volvé a cotizar antes de registrar la seña.")
    c.unidad_id = uid
    total = _total_estadia(db, c)
    if not total or total <= 0:
        raise ValueError("No pude validar el total de la estadía; volvé a cotizar.")
    monto = float(monto)
    if monto + 0.5 < total * 0.5:
        raise ValueError(f"La seña ingresada no alcanza el 50 % requerido ({borrador_respuesta._pesos(total * 0.5)}).")
    if monto > total + 0.5:
        raise ValueError("El monto de la seña no puede superar el total cotizado.")

    cobro = CobroAlta(
        tipo="seña",
        monto=monto,
        metodo=metodo,
        fecha=fecha,
        nota=f"Seña verificada por el titular · referencia {referencia.strip()[:100]}",
    )
    body = ReservaOperacionCreate(
        unidad_id=uid,
        check_in=c.fecha_desde,
        check_out=c.fecha_hasta,
        origen="whatsapp",
        huesped_nombre=c.nombre.strip()[:80],
        huesped_telefono=c.telefono,
        huesped_id=c.huesped_id,
        personas=max(1, min(12, int(c.pax or 2))),
        precio_total=total,
        sena_monto=monto,
        sena_fecha=fecha,
        sena_metodo=metodo,
        cobros=[cobro],
        notas_internas=f"Desde conversación {c.id[:8]}. Seña verificada manualmente antes de registrar.",
    )
    reserva, codigo, mensaje = reserva_service.crear_operacion(db, body)
    c.reserva_id = reserva.id
    c.huesped_id = reserva.huesped_id
    c.etapa = "reservada"
    c.estado = "cerrada"
    c.cerrado_en = datetime.utcnow()
    c.actualizado_en = datetime.utcnow()
    _set_extra(c, listo_reservar=None, hold_pago_id=None, hold_pago_expira=None)
    db.commit()
    return {"ok": True, "reserva_id": reserva.id, "codigo": codigo, "mensaje_huesped": mensaje, "consulta": serializar(db, c, con_mensajes=True)}


def actualizar(db: Session, c: ConsultaLead, cambios: dict[str, Any]) -> None:
    from datetime import date as _date

    if "nombre" in cambios:
        c.nombre = (cambios["nombre"] or "")[:160] or None
    if "telefono" in cambios and cambios["telefono"]:
        tel = normalizar_telefono(cambios["telefono"]) or str(cambios["telefono"])
        c.telefono = tel
        for t in _tareas_pendientes(db, c.id):
            if t.tipo == "pedir_telefono":
                t.hecha_en = datetime.utcnow()
    for k in ("fecha_desde", "fecha_hasta"):
        if k in cambios:
            setattr(c, k, _date.fromisoformat(str(cambios[k])[:10]) if cambios[k] else None)
    for k in ("pax", "menores", "precio_noche_cotizado"):
        if k in cambios:
            setattr(c, k, int(cambios[k]) if cambios[k] not in (None, "") else None)
    if cambios.get("precio_noche_cotizado"):
        c.cotizado_en = datetime.utcnow()
    if "tipo_unidad" in cambios:
        c.tipo_unidad = cambios["tipo_unidad"] or None
    if "unidad_id" in cambios:
        c.unidad_id = cambios["unidad_id"] or None
    if "notas" in cambios:
        c.notas = (cambios["notas"] or "")[:4000]
    if "borrador_respuesta" in cambios:
        c.borrador_respuesta = (cambios["borrador_respuesta"] or "")[:4000]
        c.borrador_seguro = False
        c.borrador_motivo = "editado por vos"
    if "bandeja_opciones" in cambios and isinstance(cambios["bandeja_opciones"], dict):
        ex = _extra(c)
        bo = cambios["bandeja_opciones"]
        sid_nuevo = bo.get("fotos_envio_section_id")
        if sid_nuevo:
            from backend.services.galeria_consultas_service import _SUGERIDAS_WHATSAPP, asegurar_seccion

            label = next((lb for s, lb in _SUGERIDAS_WHATSAPP if s == str(sid_nuevo)), str(sid_nuevo))
            asegurar_seccion(db, str(sid_nuevo), label)
        for k, v in bo.items():
            if v is None or v == "":
                ex.pop(k, None)
            else:
                ex[k] = v
        c.extra_json = json.dumps(ex, ensure_ascii=False)
    if c.fecha_desde and c.fecha_hasta:
        c.interes_fechas = f"{c.fecha_desde:%d/%m} al {c.fecha_hasta:%d/%m}"
    if any(k in cambios for k in ("fecha_desde", "fecha_hasta", "pax", "menores", "tipo_unidad")):
        from backend.services import charla_estado

        charla_estado.aplicar_cambios_dueno(db, c, cambios)
    c.actualizado_en = datetime.utcnow()
    db.commit()


def regenerar(db: Session, c: ConsultaLead) -> None:
    _regenerar_borrador(db, c, ultimo_texto=c.ultimo_entrante_texto or "", forzar=True)
    db.commit()


def _tono_referencia_activo(db: Session, c: ConsultaLead) -> bool:
    from backend.services import borrador_tono_referencia_service

    return bool(borrador_tono_referencia_service.texto_para_consulta(db, c))


# ---------------------------------------------------------------- simulador integrado (bandeja)

ORIGEN_SIMULADOR = "simulador_band"


def es_simulador(c: ConsultaLead) -> bool:
    return (c.origen or "") == ORIGEN_SIMULADOR


def _telefono_simulador() -> str:
    import uuid

    from ama.engine.whatsapp_etapas import telefono_wa

    raw = f"549351{int(uuid.uuid4().hex[:7], 16) % 10_000_000:07d}"
    return telefono_wa(raw) or raw


def debug_disponibilidad_consulta(db: Session, c: ConsultaLead) -> dict[str, Any]:
    """Unidades libres por tipo (Alpina / Suite alta / Suite baja) con las fechas ya guardadas en la consulta."""
    if not c.fecha_desde or not c.fecha_hasta or c.fecha_hasta <= c.fecha_desde:
        return {
            "fechas_ok": False,
            "check_in": c.fecha_desde.isoformat() if c.fecha_desde else None,
            "check_out": c.fecha_hasta.isoformat() if c.fecha_hasta else None,
            "noches": None,
            "pax": c.pax,
            "libres_alpina": [],
            "suite_planta_alta": [],
            "suite_planta_baja": [],
            "suite_ofrecida": None,
        }
    from backend.services.borrador_respuesta import _suite_preferida

    alpina, suite = borrador_respuesta._libres_alpina_suite(db, c.fecha_desde, c.fecha_hasta)
    noches = (c.fecha_hasta - c.fecha_desde).days
    return {
        "fechas_ok": True,
        "check_in": c.fecha_desde.isoformat(),
        "check_out": c.fecha_hasta.isoformat(),
        "noches": noches,
        "pax": c.pax,
        "libres_alpina": alpina,
        "suite_planta_alta": [u for u in suite if u == "suite-5"],
        "suite_planta_baja": [u for u in suite if u == "suite-4"],
        "libres_suite": suite,
        "suite_ofrecida": _suite_preferida(suite),
    }


def crear_simulacion(db: Session, *, nombre: str = "Cliente de Prueba") -> dict[str, Any]:
    tel = _telefono_simulador()
    c = _nueva_consulta(db, telefono=tel, nombre=(nombre or "Cliente de Prueba")[:160], origen=ORIGEN_SIMULADOR)
    c.clasificacion = "cliente"
    c.estado = ABIERTA
    c.etapa = "nueva"
    _set_extra(c, debug_sim_turnos=[])
    db.commit()
    return serializar(db, c, con_mensajes=True)


def mensaje_simulacion(db: Session, c: ConsultaLead, texto: str) -> dict[str, Any]:
    if not es_simulador(c):
        raise ValueError("Esta consulta no es del simulador integrado.")
    t = (texto or "").strip()
    if not t:
        raise ValueError("Escribí el mensaje del cliente.")
    from backend.services import whatsapp_hilo_service

    whatsapp_hilo_service.registrar_entrada(c.telefono or "", t, nombre=c.nombre or "", via="simulador")
    nueva = procesar_entrante(
        db,
        telefono=c.telefono or "",
        texto=t,
        nombre=c.nombre,
        alarmar=False,
        tipo="cliente",
    )
    if nueva:
        c = nueva
    db.refresh(c)
    debug = debug_disponibilidad_consulta(db, c)
    respuesta = (c.borrador_respuesta or "").strip()
    turno = {"ts": datetime.utcnow().isoformat() + "Z", "debug": debug, "borrador_motivo": c.borrador_motivo}
    historial_dbg = list((_extra(c).get("debug_sim_turnos") or []))
    historial_dbg.append(turno)
    _set_extra(c, debug_sim_turnos=historial_dbg[-30:], ultimo_debug_sim=debug)
    if respuesta:
        from backend.services import charla_cerebro

        whatsapp_hilo_service.registrar_salida(c.telefono or "", respuesta, via="simulador_bandeja")
        c.ultimo_saliente_en = datetime.utcnow()
        charla_cerebro.marcar_saliente(db, c)
    db.commit()
    return {
        "ok": True,
        "respuesta_bot": respuesta,
        "debug": debug,
        "consulta": serializar(db, c, con_mensajes=True),
    }


def reiniciar_simulacion(db: Session, c: ConsultaLead) -> dict[str, Any]:
    if not es_simulador(c):
        raise ValueError("Esta consulta no es del simulador integrado.")
    from backend.services import whatsapp_hilo_service

    whatsapp_hilo_service.limpiar_hilo(c.telefono)
    from backend.services import charla_estado

    charla_estado.borrar(db, c.id)
    c.fecha_desde = None
    c.fecha_hasta = None
    c.pax = None
    c.menores = None
    c.tipo_unidad = None
    c.unidad_id = None
    c.precio_noche_cotizado = None
    c.borrador_respuesta = None
    c.borrador_seguro = True
    c.borrador_motivo = None
    c.borrador_fotos = False
    c.ultimo_entrante_texto = None
    c.ultimo_entrante_en = None
    c.ultimo_saliente_en = None
    c.etapa = "nueva"
    _set_extra(
        c, noches_ok=None, debug_sim_turnos=[], ultimo_debug_sim=None, borrador_pulido_ia=False,
        borrador_ia=None, ultimo_mensaje_cierre=None,
    )
    c.actualizado_en = datetime.utcnow()
    db.commit()
    return serializar(db, c, con_mensajes=True)


# ---------------------------------------------------------------- listados

def serializar(
    db: Session,
    c: ConsultaLead,
    *,
    con_mensajes: bool = False,
    liviano: bool = False,
    tareas_precargadas: list[ConsultaTarea] | None = None,
    ultimo_mensaje_hilo: dict[str, Any] | None = None,
    contexto_liviano_precargado: tuple[str | None, dict[str, Any]] | None = None,
    tono_referencia_global: bool | None = None,
) -> dict[str, Any]:
    if tareas_precargadas is not None:
        tareas = tareas_precargadas
    elif liviano:
        tareas = []
    else:
        tareas = (
            db.query(ConsultaTarea)
            .filter(ConsultaTarea.consulta_id == c.id)
            .order_by(ConsultaTarea.hecha_en.isnot(None), ConsultaTarea.vence_en)
            .limit(20)
            .all()
        )
    ahora = datetime.utcnow()
    esperando_min = int((ahora - c.ultimo_entrante_en).total_seconds() // 60) if sin_responder(c) else None
    no_leida = bool(
        sin_responder(c)
        and c.ultimo_entrante_en
        and (not c.leida_en or c.leida_en < c.ultimo_entrante_en)
    )
    historial_detalle = _historial_largo(c.telefono) if con_mensajes and c.telefono else None
    if liviano and contexto_liviano_precargado is not None:
        huesped_id, historial = contexto_liviano_precargado
    else:
        huesped_id = _huesped_id_lectura(db, c) if liviano else _huesped_id(db, c)
        historial = _resumen_historial_contacto(db, c, huesped_id, liviano=liviano)
    tel = tel_wa(c.telefono) if c.telefono else ""
    out: dict[str, Any] = {
        "id": c.id,
        "telefono": c.telefono,
        "nombre": c.nombre,
        "estado": c.estado,
        "etapa": c.etapa or "nueva",
        "origen": c.origen,
        "es_simulador": es_simulador(c),
        "ultimo_debug_sim": _extra(c).get("ultimo_debug_sim"),
        "debug_sim_turnos": list(_extra(c).get("debug_sim_turnos") or []) if es_simulador(c) else [],
        "clasificacion": c.clasificacion,
        "fecha_desde": c.fecha_desde.isoformat() if c.fecha_desde else None,
        "fecha_hasta": c.fecha_hasta.isoformat() if c.fecha_hasta else None,
        "fechas_texto": (
            f"{fecha_legible(c.fecha_desde)} al {fecha_legible(c.fecha_hasta)}" if c.fecha_desde and c.fecha_hasta else None
        ),
        "pax": c.pax,
        "menores": c.menores,
        "tipo_unidad": c.tipo_unidad,
        "unidad_id": c.unidad_id,
        "precio_noche_cotizado": c.precio_noche_cotizado,
        "cotizado_en": _iso(c.cotizado_en),
        "borrador_respuesta": c.borrador_respuesta,
        "borrador_seguro": bool(c.borrador_seguro),
        "borrador_motivo": c.borrador_motivo,
        "borrador_fotos": bool(c.borrador_fotos),
        "borrador_pulido_ia": bool(_extra(c).get("borrador_pulido_ia")),
        "borrador_metodo": (_extra(c).get("borrador_metodo") or "plantilla"),
        "tono_referencia_activo": (
            _tono_referencia_activo(db, c)
            if tono_referencia_global is None
            else bool(
                _extra(c).get("usar_tono_referencia") is not False
                and (_extra(c).get("mensaje_tono_referencia") or tono_referencia_global)
            )
        ),
        "ultimo_entrante_en": _iso(c.ultimo_entrante_en),
        "ultimo_entrante_texto": c.ultimo_entrante_texto,
        "ultimo_saliente_en": _iso(c.ultimo_saliente_en),
        "ultimo_mensaje_texto": (
            str(ultimo_mensaje_hilo.get("text") or "")[:2000]
            if ultimo_mensaje_hilo is not None else c.ultimo_entrante_texto
        ),
        "ultimo_mensaje_direccion": (
            ultimo_mensaje_hilo.get("dir") if ultimo_mensaje_hilo is not None else "in"
        ),
        "sin_responder": sin_responder(c),
        "leida_en": _iso(c.leida_en),
        "no_leida": no_leida,
        "esperando_min": esperando_min,
        "auto_respuesta_en": _iso(c.auto_respuesta_en),
        "dueno_toma_hasta": _iso(c.dueno_toma_hasta) if c.dueno_toma_hasta and c.dueno_toma_hasta > ahora else None,
        "ventana_24h": alarma_dueno.ventana_24h_abierta(c.ultimo_entrante_en),
        "reserva_id": c.reserva_id,
        "notas": c.notas,
        "creado_en": _iso(c.creado_en),
        "actualizado_en": _iso(c.actualizado_en),
        "wa_link": f"https://wa.me/{tel}" if tel else None,
        "galeria_link": galeria_unidades.link_galeria(c.tipo_unidad, c.unidad_id),
        "coleccion_fotos_url": galeria_consultas_service.url_coleccion_publica(
            section_envio_consulta(c)
        ),
        "fotos": (
            []
            if liviano
            else galeria_consultas_service.fotos_para_envio(
                db,
                c.tipo_unidad,
                c.unidad_id,
                max_n=30,
                section_id=section_envio_consulta(c),
            )
        ),
        "fotos_secciones": [] if liviano else galeria_consultas_service.listar_secciones_envio(db),
        "tareas": [
            {
                "id": t.id,
                "tipo": t.tipo,
                "descripcion": t.descripcion,
                "vence_en": _iso(t.vence_en),
                "hecha": t.hecha_en is not None,
                "vencida": t.hecha_en is None and bool(t.vence_en and t.vence_en < ahora),
            }
            for t in tareas
        ],
    }
    ex = _extra(c)
    hold_expira_en = None
    if not liviano and ex.get("hold_pago_id"):
        from backend.models.bloqueo_temporal import BloqueoTemporal

        hold = db.get(BloqueoTemporal, ex["hold_pago_id"])
        if hold and hold.activo:
            hold_expira_en = _iso(hold.expira_en)
    etiqueta = ex.get("etiqueta")
    etiqueta_label = None
    if not etiqueta and c.telefono:
        from ama.engine import whatsapp_contactos

        etiqueta = (whatsapp_contactos.contacto(c.telefono) or {}).get("etiqueta")
    meta_etiqueta = None
    if etiqueta:
        from ama.engine import whatsapp_contactos

        meta_etiqueta = whatsapp_contactos.catalogo().get(etiqueta or "", {})
        etiqueta_label = meta_etiqueta.get("label")
    categoria_serializada = (
        "spam" if c.clasificacion == "spam" or etiqueta == "spam"
        else "otro" if c.clasificacion == "personal" or (etiqueta and not whatsapp_contactos._es_cliente_etiqueta(etiqueta, meta_etiqueta or {}))
        else "cliente"
    )
    out.update(
        {
            "categoria": categoria_serializada,
            "etiqueta": etiqueta or None,
            "etiqueta_label": etiqueta_label,
            "momento": momento(db, c, buscar=con_mensajes),
            "listo_para_reservar": _sena_solicitada_manualmente(c) and not c.reserva_id,
            "unidades_solicitadas": ex.get("unidades_solicitadas") or [],
            "cantidad_cabanas": len(ex.get("unidades_solicitadas") or []),
            "hold_expira_en": hold_expira_en,
            "noches_por_confirmar": ex.get("noches_ok") is False,
            "bandeja_opciones": {
                k: ex[k]
                for k in (
                    "borrador_estilo",
                    "promo_tarifa",
                    "promo_linea",
                    "aplicar_descuento_borrador",
                    "adjuntar_link_album",
                    "fotos_envio_section_id",
                    "beneficios_borrador",
                    "mensaje_tono_referencia",
                    "usar_tono_referencia",
                )
                if k in ex
            },
            "fotos_envio_section_id": section_envio_consulta(c),
            "posible_llamada": ex.get("posible_llamada"),
            "llamada": ex.get("llamada"),
            "huesped_id": huesped_id,
            **historial,
            "embudo_columna": columna_embudo(db, c),
            "etapa_label": _etapa_label(c),
            **_estado_comercial(
                c,
                None if liviano else (
                    historial_detalle[-60:] if historial_detalle is not None else _historial(c.telefono or "")
                ),
            ),
            "etiquetas_crm": list(ex.get("etiquetas_crm") or []),
            "sin_lugar": bool(ex.get("sin_lugar")),
            "motivo_no_cierre": ex.get("motivo_no_cierre"),
            "borrador_ia": ex.get("borrador_ia"),
        }
    )
    if not liviano:
        from backend.services import charla_estado

        out["memoria"] = charla_estado.serializar(charla_estado.obtener(db, c))
    if con_mensajes and c.telefono:
        from backend.models.reserva import Reserva

        lectura_operativa_chat = (_extra(c).get("lectura_operativa_chat") or {})
        reserva_estado = None
        if c.reserva_id:
            reserva_vinculada = db.get(Reserva, c.reserva_id)
            reserva_estado = reserva_vinculada.estado if reserva_vinculada else None
        out["lectura_operativa_chat"] = lectura_operativa_chat
        out["reserva_estado"] = reserva_estado
        out["mensajes"] = [
            {
                "ts": m.get("ts"),
                "dir": m.get("dir"),
                "texto": m.get("text"),
                "via": m.get("via"),
                "message_id": m.get("message_id") or None,
                "tipo": m.get("tipo") or "text",
                "tiene_adjunto": bool(m.get("media_id")),
                "adjunto_url": (
                    f"/api/bandeja/{c.id}/mensajes/{m.get('message_id')}/media"
                    if m.get("media_id") and m.get("message_id") else None
                ),
                "mime": m.get("mime") or "",
                "confirmado_whatsapp": m.get("via") != "app_wa_me"
                and (
                    bool(m.get("message_id"))
                    or m.get("via") in ("cloud_api", "auto", "app", "eco_celular", "simulador_bandeja")
                ),
            }
            for m in (historial_detalle or [])
        ]
    return out


def _historial_largo(telefono: str) -> list[dict[str, Any]]:
    try:
        from backend.services import whatsapp_hilo_service

        return whatsapp_hilo_service.historial_completo(telefono, max_mensajes=400)
    except Exception:
        return []


def _contexto_liviano_en_lote(
    db: Session, contactos: list[ConsultaLead]
) -> dict[str, tuple[str | None, dict[str, Any]]]:
    """Arma insignias e historial del listado con lecturas por lote, no por contacto."""
    from backend.models.huesped import Huesped
    from backend.models.reserva import Reserva

    def tel_key(raw: str | None) -> str:
        normalized = normalizar_telefono(raw or "")
        return normalized[-10:] if len(normalized) >= 10 else normalized

    guest_phone: dict[str, str] = {}
    for guest_id, telefono in db.query(Huesped.id, Huesped.telefono).filter(Huesped.telefono.isnot(None)):
        key = tel_key(telefono)
        if key:
            guest_phone.setdefault(key, guest_id)

    reservas = db.query(
        Reserva.id, Reserva.huesped_id, Reserva.huesped_telefono,
        Reserva.check_in, Reserva.check_out, Reserva.estado,
    ).filter(~Reserva.estado.in_(("cancelada", "no_show"))).all()
    reserva_por_id = {r.id: r for r in reservas}
    reservas_tel: dict[str, list[Any]] = {}
    reservas_huesped: dict[str, list[Any]] = {}
    for reserva in reservas:
        key = tel_key(reserva.huesped_telefono)
        if key:
            reservas_tel.setdefault(key, []).append(reserva)
            if reserva.huesped_id:
                guest_phone.setdefault(key, reserva.huesped_id)
        if reserva.huesped_id:
            reservas_huesped.setdefault(reserva.huesped_id, []).append(reserva)

    otras_consultas = db.query(ConsultaLead.id, ConsultaLead.telefono, ConsultaLead.huesped_id).all()
    consultas_tel: dict[str, list[Any]] = {}
    consultas_huesped: dict[str, list[Any]] = {}
    for consulta_id, telefono, guest_id in otras_consultas:
        key = tel_key(telefono)
        if key:
            consultas_tel.setdefault(key, []).append((consulta_id, guest_id))
        if guest_id:
            consultas_huesped.setdefault(guest_id, []).append((consulta_id, guest_id))

    hoy = hoy_cordoba()
    salida: dict[str, tuple[str | None, dict[str, Any]]] = {}
    for c in contactos:
        key = tel_key(c.telefono)
        linked = reserva_por_id.get(c.reserva_id) if c.reserva_id else None
        guest_id = c.huesped_id or (linked.huesped_id if linked else None) or guest_phone.get(key)
        consultas = {row[0] for row in consultas_tel.get(key, [])}
        if guest_id:
            consultas.update(row[0] for row in consultas_huesped.get(guest_id, []))
        consultas.discard(c.id)

        filas_by_id = {r.id: r for r in reservas_tel.get(key, [])}
        if guest_id:
            filas_by_id.update({r.id: r for r in reservas_huesped.get(guest_id, [])})
        filas = list(filas_by_id.values())
        reservas_previas = len(filas)
        filas = [r for r in filas if r.estado != "pre_reserva"]
        alojado = next(
            (r for r in filas if r.estado != "cerrada" and r.check_in and r.check_out and r.check_in <= hoy <= r.check_out),
            None,
        )
        proxima = min(
            (r for r in filas if r.check_in and r.check_in > hoy and r.estado != "cerrada"),
            key=lambda r: r.check_in,
            default=None,
        )
        pasadas = sum(1 for r in filas if r.check_out and r.check_out <= hoy and r is not alojado)
        resumen = {
            "consultas_previas": len(consultas),
            "reservas_previas": reservas_previas,
            "es_reconsulta": bool(consultas or reservas_previas),
            "es_cliente": any(r.id != c.reserva_id for r in filas) or pasadas > 0,
            "estadias_previas": pasadas,
            "alojado_ahora": bool(alojado),
            "alojado_hasta": alojado.check_out.isoformat() if alojado else None,
            "llega_el": proxima.check_in.isoformat() if proxima else None,
        }
        salida[c.id] = (guest_id, resumen)
    return salida


def listar(db: Session, tab: str = "sin_responder") -> list[dict[str, Any]]:
    q = db.query(ConsultaLead)
    # Ordenar por el mensaje más reciente, no por cambios de etiquetas, estado o ficha.
    actividad_mensaje = func.coalesce(
        case(
            (ConsultaLead.ultimo_entrante_en >= ConsultaLead.ultimo_saliente_en, ConsultaLead.ultimo_entrante_en),
            else_=ConsultaLead.ultimo_saliente_en,
        ),
        ConsultaLead.ultimo_entrante_en,
        ConsultaLead.ultimo_saliente_en,
        ConsultaLead.creado_en,
    )
    from backend.services import whatsapp_hilo_service
    ultimos = whatsapp_hilo_service.ultimas_actividades_por_peer()

    def sincronizar_actividad_hilo(contactos: list[ConsultaLead]) -> None:
        for contacto in contactos:
            actividad = ultimos.get(whatsapp_hilo_service.peer_normalizado(contacto.telefono or ""))
            if not actividad:
                continue
            for direccion, campo in (("in", "ultimo_entrante_en"), ("out", "ultimo_saliente_en")):
                mensaje = actividad.get(direccion)
                if not mensaje:
                    continue
                try:
                    marca = datetime.fromisoformat(str(mensaje.get("ts") or "").replace("Z", "+00:00"))
                    if marca.tzinfo is not None:
                        marca = marca.astimezone(timezone.utc).replace(tzinfo=None)
                    setattr(contacto, campo, marca)
                    if direccion == "in":
                        contacto.ultimo_entrante_texto = str(mensaje.get("text") or "")[:2000]
                except (TypeError, ValueError):
                    continue

    if tab == "todas":
        # WhatsApp muestra todos los chats. La bandeja también debe permitir
        # revisar en una sola lista clientes, contactos personales y spam;
        # los filtros específicos siguen disponibles en sus pestañas.
        filas = q.order_by(actividad_mensaje.desc(), ConsultaLead.creado_en.desc()).all()
    elif tab == "otros":
        from ama.engine import whatsapp_contactos

        telefonos_marcados = whatsapp_contactos.telefonos_no_cliente()
        filtros_contacto = [ConsultaLead.telefono.endswith(tel) for tel in telefonos_marcados if tel]
        filas = (
            q.filter(or_(ConsultaLead.clasificacion == "personal", *filtros_contacto))
            .order_by(actividad_mensaje.desc(), ConsultaLead.creado_en.desc())
            .all()
        )
    elif tab == "archivo":
        filas = (
            q.filter(ConsultaLead.clasificacion == "spam")
            .order_by(actividad_mensaje.desc(), ConsultaLead.creado_en.desc())
            .all()
        )
    elif tab == "cerradas":
        from ama.engine import whatsapp_contactos

        telefonos_marcados = whatsapp_contactos.telefonos_no_cliente(incluir_spam=True)
        filtros_contacto = [ConsultaLead.telefono.endswith(tel) for tel in telefonos_marcados if tel]
        q = q.filter(
            ConsultaLead.estado != ABIERTA,
            or_(ConsultaLead.clasificacion.is_(None), ConsultaLead.clasificacion.notin_(NO_CLIENTE)),
        ).order_by(actividad_mensaje.desc(), ConsultaLead.creado_en.desc())
        if filtros_contacto:
            q = q.filter(~or_(*filtros_contacto))
        filas = q.all()
    else:
        from ama.engine import whatsapp_contactos

        telefonos_marcados = whatsapp_contactos.telefonos_no_cliente(incluir_spam=True)
        filtros_contacto = [ConsultaLead.telefono.endswith(tel) for tel in telefonos_marcados if tel]
        orden_actividad = actividad_mensaje.desc()
        filas = (
            q.filter(ConsultaLead.estado == ABIERTA)
            .filter(or_(ConsultaLead.clasificacion.is_(None), ConsultaLead.clasificacion.notin_(NO_CLIENTE)))
            .filter(~or_(*filtros_contacto) if filtros_contacto else True)
            .order_by(orden_actividad, ConsultaLead.creado_en.desc())
            .all()
        )
        sincronizar_actividad_hilo(filas)
        ahora = datetime.utcnow()
        if tab == "sin_responder":
            filas = [c for c in filas if sin_responder(c)]
        elif tab == "tareas":
            con_tareas = {
                t.consulta_id
                for t in db.query(ConsultaTarea.consulta_id).filter(ConsultaTarea.hecha_en.is_(None))
            }
            filas = [c for c in filas if c.id in con_tareas]
        elif tab == "esperando":
            filas = [c for c in filas if not sin_responder(c) and c.etapa in ("cotizada", "esperando_cliente")]
        elif tab in ("activos", ""):
            pass
    # Los tabs cerrados y de archivo también siguen la hora del hilo real.
    sincronizar_actividad_hilo(filas)

    def ultima_actividad(c: ConsultaLead) -> datetime:
        candidatos = [x for x in (c.ultimo_entrante_en, c.ultimo_saliente_en, c.creado_en) if x]
        return max(candidatos) if candidatos else datetime.min

    filas.sort(key=ultima_actividad, reverse=True)

    def marca_hilo(mensaje: dict[str, Any]) -> datetime:
        try:
            marca = datetime.fromisoformat(str(mensaje.get("ts") or "").replace("Z", "+00:00"))
            return marca.replace(tzinfo=timezone.utc) if marca.tzinfo is None else marca
        except (TypeError, ValueError):
            return datetime.min.replace(tzinfo=timezone.utc)

    ultimo_mensaje_por_id: dict[str, dict[str, Any]] = {}
    for contacto in filas:
        actividad = ultimos.get(whatsapp_hilo_service.peer_normalizado(contacto.telefono or ""), {})
        mensajes = [actividad.get("in"), actividad.get("out")]
        mensajes = [mensaje for mensaje in mensajes if mensaje and (mensaje.get("text") or "").strip()]
        if mensajes:
            ultimo_mensaje_por_id[contacto.id] = max(mensajes, key=marca_hilo)

    ids = [c.id for c in filas]
    tareas_map = _batch_tareas_por_consulta(db, ids)
    contexto_map = _contexto_liviano_en_lote(db, filas)
    try:
        from backend.services import borrador_tono_referencia_service

        tono_global = bool(borrador_tono_referencia_service.leer(db).get("activo"))
    except Exception:
        tono_global = False
    return [
        serializar(
            db,
            c,
            liviano=True,
            tareas_precargadas=tareas_map.get(c.id, []),
            ultimo_mensaje_hilo=ultimo_mensaje_por_id.get(c.id),
            contexto_liviano_precargado=contexto_map.get(c.id),
            tono_referencia_global=tono_global,
        )
        for c in filas
    ]


def contadores(db: Session) -> dict[str, int]:
    base = db.query(ConsultaLead).filter(
        ConsultaLead.estado == ABIERTA,
        or_(ConsultaLead.clasificacion.is_(None), ConsultaLead.clasificacion.notin_(NO_CLIENTE)),
    )
    abiertas_total = int(base.count())
    tareas = int(
        db.query(ConsultaTarea)
        .join(ConsultaLead, ConsultaLead.id == ConsultaTarea.consulta_id)
        .filter(ConsultaTarea.hecha_en.is_(None), ConsultaLead.estado == ABIERTA)
        .count()
    )
    # Aproximación barata: escaneo acotado (misma lógica que antes, sin cargar todo el ORM por consulta).
    muestra = base.order_by(ConsultaLead.ultimo_entrante_en.desc()).limit(300).all()
    sin_resp = sum(1 for c in muestra if sin_responder(c) and c.clasificacion != "personal")
    esperando = sum(
        1 for c in muestra if not sin_responder(c) and c.etapa in ("cotizada", "esperando_cliente")
    )
    if abiertas_total > len(muestra):
        ratio = len(muestra) / abiertas_total
        sin_resp = int(sin_resp / ratio) if ratio > 0 else sin_resp
        esperando = int(esperando / ratio) if ratio > 0 else esperando
    return {
        "sin_responder": sin_resp,
        "tareas": tareas,
        "esperando": esperando,
        "abiertas": abiertas_total,
    }


# ---------------------------------------------------------------- vigía (cada minuto)

def _puede_responder_solo(c: ConsultaLead, conf: dict[str, Any]) -> bool:
    """Respuesta automática: prendida en Ajustes (o la llamada dice «mandárselo solo»), texto seguro y freno de 2 seguidos."""
    from backend.services import whatsapp_hilo_service
    from backend.services.whatsapp_intent_pipeline import SALUDO_NEUTRO

    ll = _extra(c).get("llamada") or {}
    prendida = bool(conf.get("auto_respuesta_activa")) or bool(ll.get("auto") and ll.get("enviado_en"))
    if not prendida or alarma_dueno.en_pausa(conf):
        return False
    if not (c.borrador_seguro and c.borrador_respuesta and c.telefono):
        return False
    if c.clasificacion == "dudoso":
        if c.borrador_respuesta.strip() != SALUDO_NEUTRO or _ya_saludo(c):
            return False
    elif c.clasificacion != "cliente":
        return False
    seguidos = whatsapp_hilo_service.automaticos_seguidos(c.telefono, minutos=60 * 24 * 3)
    if ll.get("enviado_en"):
        seguidos = max(0, seguidos - 1)
    return seguidos < MAX_AUTOMATICOS_SEGUIDOS


_ULTIMA_REVISION_CIERRES: list[datetime] = []
_CADA_CUANTO_REVISAR_CIERRES = timedelta(minutes=10)


def _toca_revisar_cierres(ahora: datetime) -> bool:
    """Leer el hilo de cada consulta abierta es caro: se hace cada 10 min, no en cada tick."""
    if _ULTIMA_REVISION_CIERRES and ahora - _ULTIMA_REVISION_CIERRES[0] < _CADA_CUANTO_REVISAR_CIERRES:
        return False
    _ULTIMA_REVISION_CIERRES[:] = [ahora]
    return True


def tick(db: Session) -> dict[str, Any]:
    from backend.services import whatsapp_cloud_service

    conf = alarma_dueno.cfg(db)
    ahora = datetime.utcnow()
    res: dict[str, Any] = {"alarmas": 0, "auto": 0, "recontactos": 0, "tareas": 0, "vencidas": 0}
    try:
        from backend.services import bandeja_charla_inteligente
        from backend.services import borrador_respuesta

        res["charla"] = bandeja_charla_inteligente.revisar_consultas_abiertas(
            db, limite=35, usar_ia=borrador_respuesta.ia_habilitada()
        )
    except Exception as e:
        logger.debug("vigia charla: %s", e)
    from backend.services import consulta_cierre_service as cierre

    abiertas = db.query(ConsultaLead).filter(ConsultaLead.estado == ABIERTA).all()
    revisar_cierre = _toca_revisar_cierres(ahora)
    for c in abiertas:
        if c.fecha_hasta and c.fecha_hasta < hoy_cordoba() and not c.reserva_id:
            cierre.aplicar(c, {"finalizada": True, "motivo": "FECHAS_PASADAS", "label": cierre.MOTIVOS["FECHAS_PASADAS"],
                               "detalle": "Las fechas que pidió ya pasaron sin reserva."}, ahora=ahora)
            res["vencidas"] += 1
            continue
        if revisar_cierre and c.clasificacion not in NO_CLIENTE and c.telefono:
            try:
                hist_c = _historial(c.telefono)
                veredicto = cierre.evaluar(c, hist_c, ahora=ahora, hoy=hoy_cordoba())
                if (
                    not veredicto.get("finalizada")
                    and borrador_respuesta.ia_habilitada()
                    and cierre.interpretar_con_ia(c, hist_c, ahora=ahora)
                ):
                    veredicto = cierre.evaluar(c, hist_c, ahora=ahora, hoy=hoy_cordoba())
            except Exception as e:
                logger.debug("cierre consulta %s: %s", c.id, e)
                veredicto = {}
            if cierre.aplicar(c, veredicto, ahora=ahora):
                for t in _tareas_pendientes(db, c.id):
                    t.hecha_en = ahora
                res["finalizadas"] = res.get("finalizadas", 0) + 1
                continue
        if c.clasificacion in NO_CLIENTE:
            continue
        tomado = bool(c.dueno_toma_hasta and c.dueno_toma_hasta > ahora)
        if sin_responder(c) and not tomado:
            espera = ahora - (c.ultimo_entrante_en or ahora)
            # La única respuesta automática del programa
            if (
                _puede_responder_solo(c, conf)
                and espera >= timedelta(minutes=int(conf.get("minutos_auto", 10)))
                and whatsapp_cloud_service.whatsapp_configurado()
                and alarma_dueno.ventana_24h_abierta(c.ultimo_entrante_en)
            ):
                texto = c.borrador_respuesta
                r = enviar(db, c, via="auto")
                if r.get("enviado"):
                    c.auto_respuesta_en = datetime.utcnow()
                    db.commit()
                    res["auto"] += 1
                    alarma_dueno.avisar_simple(
                        db,
                        f"Le respondí solo a {c.nombre or c.telefono}",
                        f"Pasaron {conf.get('minutos_auto', 10)} min sin respuesta y le mandé:\n\n{texto[:900]}",
                        consulta_id=c.id,
                    )
                    continue
            # repetir alarma
            reps = c.alarma_repeticiones or 0
            ultima = c.alarma_enviada_en or c.ultimo_entrante_en or ahora
            if (
                c.clasificacion == "cliente"
                and reps < int(conf.get("repeticiones_max", 2))
                and ahora - ultima >= timedelta(minutes=int(conf.get("minutos_repetir", 5)))
            ):
                alarma_dueno.avisar_cliente_esperando(db, c, fuerte=True, repeticion=reps + 1)
                c.alarma_repeticiones = reps + 1
                c.alarma_enviada_en = ahora
                res["alarmas"] += 1
        # recontacto: le respondimos y no volvió a escribir en 24 h
        if (
            not sin_responder(c)
            and c.ultimo_saliente_en
            and c.etapa in ("cotizada", "esperando_cliente")
            and ahora - c.ultimo_saliente_en >= timedelta(hours=24)
            and (c.recontactos or 0) < 2
            and c.telefono
        ):
            pend = [t for t in _tareas_pendientes(db, c.id) if t.tipo == "recontactar"]
            if not pend:
                crear_tarea(db, c, "recontactar", f"Recontactar a {c.nombre or c.telefono} (no contestó)",
                            vence_en=ahora)
                c.borrador_respuesta = borrador_respuesta.borrador_recontacto(c)
                c.borrador_seguro = False
                c.borrador_motivo = "recontacto: lo mandás vos"
                c.borrador_fotos = False
                c.recontactos = (c.recontactos or 0) + 1
                res["recontactos"] += 1
                alarma_dueno.avisar_simple(
                    db,
                    f"{c.nombre or c.telefono} no contestó",
                    "Pasó un día desde tu último mensaje. Te dejé un recontacto listo en la bandeja.",
                    consulta_id=c.id,
                )
        # cierre: ya se le escribió dos veces más y pasaron 48 h desde el último mensaje sin respuesta
        elif (
            not sin_responder(c)
            and not c.reserva_id
            and c.ultimo_saliente_en
            and c.etapa in ("cotizada", "esperando_cliente")
            and (c.recontactos or 0) >= 2
            and ahora - c.ultimo_saliente_en >= timedelta(hours=48)
            and not [t for t in _tareas_pendientes(db, c.id) if t.tipo == "recontactar"]
        ):
            cierre.aplicar(c, {"finalizada": True, "motivo": "GHOSTING", "label": cierre.MOTIVOS["GHOSTING"],
                               "detalle": "No respondió después de 2 recontactos."}, ahora=ahora)
            c.notas = ((c.notas or "") + "\nCerrada: no respondió después de 2 recontactos.").strip()
            res["perdidas_sin_respuesta"] = res.get("perdidas_sin_respuesta", 0) + 1
    # tareas vencidas
    vencidas = (
        db.query(ConsultaTarea)
        .join(ConsultaLead, ConsultaLead.id == ConsultaTarea.consulta_id)
        .filter(
            ConsultaTarea.hecha_en.is_(None),
            ConsultaTarea.aviso_enviado_en.is_(None),
            ConsultaTarea.vence_en.isnot(None),
            ConsultaTarea.vence_en <= ahora,
            ConsultaTarea.tipo != "recontactar",
            ConsultaLead.estado == ABIERTA,
        )
        .all()
    )
    for t in vencidas:
        t.aviso_enviado_en = ahora
        alarma_dueno.avisar_simple(db, "Tarea pendiente", t.descripcion, consulta_id=t.consulta_id, importante=True)
        res["tareas"] += 1

    global _ultimo_scan_hilos
    if _ultimo_scan_hilos is None or (ahora - _ultimo_scan_hilos) >= timedelta(minutes=10):
        try:
            from backend.services import whatsapp_lector_service

            res["hilos"] = whatsapp_lector_service.revisar_hilos_recientes(db, dias=21, usar_ia=False)
            _ultimo_scan_hilos = ahora
        except Exception as e:
            logger.debug("lector hilos: %s", e)
    db.commit()
    return res


def reclasificar_abiertas(db: Session, *, usar_ia: bool = False) -> dict[str, Any]:
    """Revisión única: relee toda la charla (dueño + cliente) y reclasifica etapa y contactos."""
    from backend.services import bandeja_charla_inteligente
    from backend.services import borrador_respuesta

    ia = usar_ia or borrador_respuesta.ia_habilitada()
    res = bandeja_charla_inteligente.revisar_consultas_abiertas(db, limite=120, usar_ia=ia)
    res["revisados"] = res.pop("revisadas", 0)
    return res


def estado_whatsapp(db: Session) -> dict[str, Any]:
    from backend.services import config_service, whatsapp_cloud_service, whatsapp_hilo_service

    ult_in = None
    ult_eco = None
    try:
        for m in reversed(whatsapp_hilo_service.listar_entrantes_global(1)):
            ult_in = m.get("recibido")
    except Exception:
        pass
    row = config_service.get_config(db, "bandeja_wa_estado")
    est = row["valor"] if row and isinstance(row.get("valor"), dict) else {}
    ult_eco = est.get("ultimo_eco_en")
    return {
        "conectado": whatsapp_cloud_service.whatsapp_configurado(),
        "ultimo_mensaje_recibido": ult_in,
        "ultimo_webhook_en": est.get("ultimo_webhook_en"),
        "ve_mensajes_del_celular": bool(ult_eco),
        "ultimo_eco_en": ult_eco,
    }


def anotar_webhook(db: Session, *, eco: bool) -> None:
    from backend.services import config_service

    ahora = datetime.utcnow().isoformat(timespec="seconds") + "Z"
    cambios = {"ultimo_webhook_en": ahora}
    if eco:
        cambios["ultimo_eco_en"] = ahora
    try:
        config_service.set_config(db, "bandeja_wa_estado", cambios)
        db.commit()
    except Exception:
        db.rollback()
