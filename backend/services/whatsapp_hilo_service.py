"""
Hilo completo de WhatsApp por contacto — entrantes (webhook) y salientes (API / app).
Un solo archivo para que la IA lea toda la conversación, no solo los últimos mensajes del cliente.
"""
from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from ama.engine.whatsapp_conversacion import claves_tel_equivalentes
from ama.engine.whatsapp_etapas import telefono_wa

logger = logging.getLogger(__name__)

_REPO = Path(__file__).resolve().parents[2]
_HILO = _REPO / "ama" / "data" / "whatsapp_hilo.jsonl"
_LEGACY = _REPO / "ama" / "data" / "whatsapp_entrantes.jsonl"
_LOCK = threading.Lock()
_LEGACY_IMPORTADO = False
_ACTIVIDAD_CACHE: dict[str, dict[str, dict[str, Any]]] | None = None
_ACTIVIDAD_OFFSET = 0
_ACTIVIDAD_INODE: int | None = None

Via = Literal["webhook", "cloud_api", "app", "app_wa_me", "legacy_import", "eco_celular", "auto", "simulador", "simulador_bandeja"]


def _peer(raw: str | None) -> str:
    return telefono_wa(raw or "") or re.sub(r"\D", "", raw or "")


def _append(fila: dict[str, Any]) -> None:
    _HILO.parent.mkdir(parents=True, exist_ok=True)
    with _HILO.open("a", encoding="utf-8") as f:
        f.write(json.dumps(fila, ensure_ascii=False) + "\n")


def _importar_legacy_si_hace_falta() -> None:
    global _LEGACY_IMPORTADO
    if _LEGACY_IMPORTADO or not _LEGACY.is_file():
        _LEGACY_IMPORTADO = True
        return
    vistos: set[str] = set()
    if _HILO.is_file():
        for linea in _HILO.read_text(encoding="utf-8").splitlines():
            try:
                r = json.loads(linea)
                mid = r.get("message_id") or ""
                if mid:
                    vistos.add(mid)
            except json.JSONDecodeError:
                continue
    try:
        for linea in _LEGACY.read_text(encoding="utf-8").splitlines():
            try:
                r = json.loads(linea)
            except json.JSONDecodeError:
                continue
            mid = r.get("message_id") or ""
            if mid and mid in vistos:
                continue
            registrar_entrada(
                r.get("from") or "",
                r.get("text") or "",
                nombre=r.get("nombre") or "",
                message_id=mid or None,
                via="legacy_import",
                ts=r.get("recibido"),
            )
            if mid:
                vistos.add(mid)
    except OSError as e:
        logger.warning("whatsapp hilo legacy import: %s", e)
    _LEGACY_IMPORTADO = True


def registrar_entrada(
    telefono: str,
    texto: str,
    *,
    nombre: str = "",
    message_id: str | None = None,
    via: Via = "webhook",
    ts: str | None = None,
    media_id: str | None = None,
    mime: str | None = None,
    tipo: str | None = None,
) -> None:
    t = (texto or "").strip()
    # WhatsApp suele enviar los adjuntos como un mensaje sin texto. Hay que
    # conservar la referencia multimedia para poder leerla en el chat y luego.
    if (not t and not media_id) or not _peer(telefono):
        return
    fila = {
        "ts": ts or datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "peer": _peer(telefono),
        "dir": "in",
        "text": t[:8000],
        "nombre": (nombre or "")[:120],
        "message_id": message_id or "",
        "via": via,
        "media_id": media_id or "",
        "mime": mime or "",
        "tipo": tipo or "text",
    }
    with _LOCK:
        if message_id and _HILO.is_file():
            for linea in _HILO.read_text(encoding="utf-8").splitlines()[-500:]:
                try:
                    if json.loads(linea).get("message_id") == message_id:
                        return
                except json.JSONDecodeError:
                    continue
        _append(fila)


def registrar_salida(
    telefono: str,
    texto: str,
    *,
    via: Via = "cloud_api",
    message_id: str | None = None,
) -> None:
    t = (texto or "").strip()
    if not t or not _peer(telefono):
        return
    fila = {
        "ts": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "peer": _peer(telefono),
        "dir": "out",
        "text": t[:8000],
        "nombre": "",
        "message_id": message_id or "",
        "via": via,
    }
    with _LOCK:
        if message_id and _HILO.is_file():
            for linea in _HILO.read_text(encoding="utf-8").splitlines()[-300:]:
                try:
                    if json.loads(linea).get("message_id") == message_id:
                        return
                except json.JSONDecodeError:
                    continue
        _append(fila)
    try:
        from backend.services import bandeja_service

        bandeja_service.registrar_saliente_async(telefono, t, via)
    except Exception as e:
        logger.debug("bandeja hook salida: %s", e)


def _coincide_peer(peer_guardado: str, telefono: str | None) -> bool:
    keys_bus = claves_tel_equivalentes(telefono)
    keys_peer = claves_tel_equivalentes(peer_guardado)
    return bool(keys_bus and keys_peer and keys_bus & keys_peer)


def limpiar_hilo(telefono: str | None) -> int:
    """Quita del archivo las líneas de un contacto (p. ej. reiniciar simulador). Devuelve cuántas se borraron."""
    _importar_legacy_si_hace_falta()
    if not telefono or not _HILO.is_file():
        return 0
    try:
        lineas = _HILO.read_text(encoding="utf-8").splitlines()
    except OSError:
        return 0
    conservar: list[str] = []
    omitidas = 0
    for linea in lineas:
        try:
            r = json.loads(linea)
        except json.JSONDecodeError:
            conservar.append(linea)
            continue
        if _coincide_peer(r.get("peer") or "", telefono):
            omitidas += 1
            continue
        conservar.append(linea)
    if omitidas:
        with _LOCK:
            _HILO.write_text("\n".join(conservar) + ("\n" if conservar else ""), encoding="utf-8")
    return omitidas


def historial_completo(
    telefono: str | None,
    *,
    max_mensajes: int | None = None,
) -> list[dict[str, Any]]:
    """Cronológico (viejo → nuevo); al pedir límite, lee el archivo desde el final."""
    _importar_legacy_si_hace_falta()
    if not telefono or not _HILO.is_file():
        return []
    if max_mensajes is not None:
        limite = max(0, int(max_mensajes))
        if limite == 0:
            return []
        encontrados: list[dict[str, Any]] = []
        resto = b""
        try:
            with _HILO.open("rb") as archivo:
                posicion = archivo.seek(0, 2)
                while posicion > 0 and len(encontrados) < limite:
                    tamano = min(128 * 1024, posicion)
                    posicion -= tamano
                    archivo.seek(posicion)
                    partes = (archivo.read(tamano) + resto).split(b"\n")
                    resto = partes[0]
                    for linea in reversed(partes[1:]):
                        if not linea:
                            continue
                        try:
                            fila = json.loads(linea.decode("utf-8"))
                        except (json.JSONDecodeError, UnicodeDecodeError):
                            continue
                        if _coincide_peer(fila.get("peer") or "", telefono):
                            encontrados.append(fila)
                            if len(encontrados) >= limite:
                                break
                if posicion == 0 and resto and len(encontrados) < limite:
                    try:
                        fila = json.loads(resto.decode("utf-8"))
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        fila = None
                    if fila and _coincide_peer(fila.get("peer") or "", telefono):
                        encontrados.append(fila)
        except OSError:
            return []
        encontrados.reverse()
        encontrados.sort(key=lambda x: x.get("ts") or "")
        return encontrados

    filas: list[dict[str, Any]] = []
    try:
        lineas = _HILO.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    for linea in lineas:
        try:
            r = json.loads(linea)
        except json.JSONDecodeError:
            continue
        if _coincide_peer(r.get("peer") or "", telefono):
            filas.append(r)
    filas.sort(key=lambda x: x.get("ts") or "")
    if max_mensajes is not None and len(filas) > max_mensajes:
        filas = filas[-max_mensajes:]
    return filas



def peer_normalizado(telefono: str | None) -> str:
    """Normaliza el teléfono para relacionar la conversación con su ficha."""
    return _peer(telefono)


def ultimas_actividades_por_peer() -> dict[str, dict[str, dict[str, Any]]]:
    """Lee una vez el historial y obtiene el último mensaje entrante y saliente por chat."""
    global _ACTIVIDAD_CACHE, _ACTIVIDAD_OFFSET, _ACTIVIDAD_INODE
    _importar_legacy_si_hace_falta()
    if not _HILO.is_file():
        return {}
    ultimas: dict[str, dict[str, dict[str, Any]]] = {}
    try:
        stat = _HILO.stat()
        inode = getattr(stat, "st_ino", None)
        incremental = (
            _ACTIVIDAD_CACHE is not None
            and inode == _ACTIVIDAD_INODE
            and stat.st_size >= _ACTIVIDAD_OFFSET
        )
        if incremental:
            ultimas = _ACTIVIDAD_CACHE or {}
            offset = _ACTIVIDAD_OFFSET
        else:
            offset = 0
        with _HILO.open("rb") as archivo:
            archivo.seek(offset)
            contenido = archivo.read()
            fin = contenido.rfind(b"\n") + 1
            completo = contenido[:fin]
            nuevo_offset = offset + fin
        if not completo:
            _ACTIVIDAD_CACHE = ultimas
            _ACTIVIDAD_OFFSET = offset
            _ACTIVIDAD_INODE = inode
            return ultimas
        for linea in completo.splitlines():
            try:
                fila = json.loads(linea.decode("utf-8"))
                peer = _peer(fila.get("peer") or "")
                direccion = fila.get("dir")
                ts = str(fila.get("ts") or "")
                if not peer or not ts or direccion not in ("in", "out"):
                    continue
                marca = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                if marca.tzinfo is None:
                    marca = marca.replace(tzinfo=timezone.utc)
                anterior = ultimas.get(peer, {}).get(direccion)
                ts_anterior = str((anterior or {}).get("ts") or "")
                marca_anterior = datetime.fromisoformat(ts_anterior.replace("Z", "+00:00")) if ts_anterior else None
                if marca_anterior and marca_anterior.tzinfo is None:
                    marca_anterior = marca_anterior.replace(tzinfo=timezone.utc)
                if anterior is None or marca_anterior is None or marca > marca_anterior:
                    ultimas.setdefault(peer, {})[direccion] = fila
            except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError):
                continue
        _ACTIVIDAD_CACHE = ultimas
        _ACTIVIDAD_OFFSET = nuevo_offset
        _ACTIVIDAD_INODE = inode
    except OSError:
        return {}
    return ultimas

def historial_reciente_cliente(telefono: str | None, limite: int = 500) -> list[dict[str, Any]]:
    """Como listar_entrantes: solo entrantes del cliente, más reciente primero."""
    todos = historial_completo(telefono)
    ent = [m for m in todos if m.get("dir") == "in"]
    ent.reverse()
    out: list[dict[str, Any]] = []
    for m in ent[:limite]:
        out.append(
            {
                "recibido": m.get("ts"),
                "from": m.get("peer"),
                "text": m.get("text"),
                "message_id": m.get("message_id"),
                "nombre": m.get("nombre") or "",
            }
        )
    return out


def mensajes_de(telefono: str | None, limite: int = 200) -> list[dict[str, Any]]:
    """Últimos N mensajes del hilo (cronológico). Alias usado por el clasificador."""
    msgs = historial_completo(telefono)
    if limite and len(msgs) > limite:
        return msgs[-limite:]
    return msgs


def dueno_arranco_la_charla(telefono: str | None) -> bool:
    """True si el primer mensaje del hilo lo mandó Javier (reclamo a internet, médico, familia…)."""
    msgs = historial_completo(telefono)
    if not msgs:
        return False
    return (msgs[0].get("dir") or "") == "out"


def automaticos_seguidos(telefono: str | None, *, minutos: int = 30) -> int:
    """Mensajes que el programa mandó solo en los últimos `minutos`, desde la última vez que escribió una persona de este lado."""
    msgs = historial_completo(telefono)
    desde = datetime.now(timezone.utc) - timedelta(minutes=minutos)
    n = 0
    for m in reversed(msgs):
        if m.get("dir") != "out":
            continue
        if m.get("via") != "auto":
            break
        try:
            valor_ts = str(m.get("ts") or "").replace("Z", "+00:00")
            ts = datetime.fromisoformat(valor_ts)
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            else:
                ts = ts.astimezone(timezone.utc)
        except ValueError:
            break
        if ts < desde:
            break
        n += 1
    return n


def ya_le_mando(telefono: str | None, texto: str) -> bool:
    t = (texto or "").strip()
    return any(m.get("dir") == "out" and (m.get("text") or "").strip() == t for m in historial_completo(telefono))


def listar_conversaciones_recientes(*, dias: int = 21, max_peers: int = 400) -> list[dict[str, Any]]:
    """
    Un registro por número con actividad en los últimos `dias` (mira todo el hilo, no solo 500 mensajes).
    Sirve para releer charlas de esta semana y las anteriores.
    """
    _importar_legacy_si_hace_falta()
    if not _HILO.is_file():
        return []
    try:
        lineas = _HILO.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    corte = datetime.now(timezone.utc)
    try:
        from datetime import timedelta as _td

        corte = datetime.now(timezone.utc) - _td(days=max(1, dias))
    except Exception:
        pass
    corte_iso = corte.isoformat(timespec="seconds")
    por_peer: dict[str, dict[str, Any]] = {}
    for linea in reversed(lineas):
        try:
            r = json.loads(linea)
        except json.JSONDecodeError:
            continue
        ts = r.get("ts") or ""
        if ts and ts < corte_iso:
            # jsonl es cronológico: al ir al revés, cuando aparece algo más viejo
            # igual puede haber peers intercalados, así que no cortamos el archivo entero.
            if len(por_peer) >= max_peers:
                continue
        peer = r.get("peer") or ""
        if not peer:
            continue
        fila = por_peer.get(peer)
        if fila is None:
            por_peer[peer] = {
                "peer": peer,
                "nombre": r.get("nombre") or "",
                "ultimo_ts": ts,
                "ultimo_dir": r.get("dir"),
                "ultimo_text": r.get("text") or "",
                "ultimo_in_text": (r.get("text") or "") if r.get("dir") == "in" else "",
                "mensajes": 1,
            }
        else:
            fila["mensajes"] += 1
            if r.get("nombre") and not fila.get("nombre"):
                fila["nombre"] = r.get("nombre")
            if r.get("dir") == "in" and not fila.get("ultimo_in_text"):
                fila["ultimo_in_text"] = r.get("text") or ""
        if len(por_peer) >= max_peers and ts and ts < corte_iso:
            break
    out = [v for v in por_peer.values() if not v.get("ultimo_ts") or v["ultimo_ts"] >= corte_iso]
    out.sort(key=lambda x: x.get("ultimo_ts") or "", reverse=True)
    return out


def listar_entrantes_global(limite: int = 100) -> list[dict[str, Any]]:
    """Últimos mensajes entrantes de todos los contactos (tablero)."""
    _importar_legacy_si_hace_falta()
    if not _HILO.is_file():
        return []
    ent: list[dict[str, Any]] = []
    try:
        lineas = _HILO.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    for linea in reversed(lineas):
        try:
            r = json.loads(linea)
        except json.JSONDecodeError:
            continue
        if r.get("dir") != "in":
            continue
        ent.append(
            {
                "recibido": r.get("ts"),
                "from": r.get("peer"),
                "text": r.get("text"),
                "message_id": r.get("message_id"),
                "nombre": r.get("nombre") or "",
            }
        )
        if len(ent) >= limite:
            break
    return ent


def ultimo_mensaje_cliente(telefono: str | None) -> dict[str, Any] | None:
    rec = historial_reciente_cliente(telefono, limite=1)
    return rec[0] if rec else None


def formato_transcript(
    mensajes: list[dict[str, Any]],
    *,
    max_chars: int = 28_000,
) -> str:
    lineas: list[str] = []
    for m in mensajes:
        quien = "Huésped" if m.get("dir") == "in" else "Terra Natura"
        ts = (m.get("ts") or "")[:16].replace("T", " ")
        lineas.append(f"{ts} | {quien}: {m.get('text') or ''}")
    blob = "\n".join(lineas)
    if len(blob) <= max_chars:
        return blob
    omitidos = len(lineas) - 1
    while len(blob) > max_chars and len(lineas) > 5:
        lineas.pop(0)
        omitidos += 1
        blob = "\n".join(lineas)
    return f"(… {omitidos} mensajes anteriores omitidos por tamaño …)\n" + blob


def asegurar_ultimo_entrante(
    mensajes: list[dict[str, Any]] | None,
    ultimo: str | None,
) -> list[dict[str, Any]]:
    """
    Hilo cronológico entrantes + salientes. Si el mensaje actual del cliente aún no figura al final, lo agrega.
    """
    msgs = list(mensajes or [])
    u = (ultimo or "").strip()
    if not u:
        return msgs
    if msgs and msgs[-1].get("dir") == "in" and (msgs[-1].get("text") or "").strip() == u:
        return msgs
    if any(
        m.get("dir") == "in" and (m.get("text") or "").strip() == u for m in msgs[-3:]
    ):
        return msgs
    return msgs + [{"dir": "in", "text": u, "ts": "", "via": "turno_actual"}]


def historial_para_contexto(
    telefono: str | None,
    *,
    ultimo_entrante: str | None = None,
    max_mensajes: int = 60,
) -> list[dict[str, Any]]:
    """Carga el hilo completo (in + out) y alinea el mensaje entrante que se está procesando."""
    base = historial_completo(telefono, max_mensajes=max_mensajes) if telefono else []
    return asegurar_ultimo_entrante(base, ultimo_entrante)


def estado_turno_charla(mensajes: list[dict[str, Any]] | None) -> dict[str, Any]:
    """
    Clasifica primer contacto vs conversación en curso.
    Cuenta entrantes y salientes (hilo completo). Entrante actual ya suele estar en el hilo:
    2+ mensajes del cliente => seguimiento aunque todavía no haya salida registrada por WhatsApp.
    También seguimiento si Terra Natura ya mandó al menos un saliente.
    """
    msgs = mensajes or []
    ins = [m for m in msgs if m.get("dir") == "in" and (m.get("text") or "").strip()]
    outs = [m for m in msgs if m.get("dir") == "out" and (m.get("text") or "").strip()]
    asistente_hablo = len(outs) > 0
    en_curso = asistente_hablo or len(ins) >= 2
    return {
        "message_count": len(ins) + len(outs),
        "inbound_count": len(ins),
        "outbound_count": len(outs),
        "assistant_replied": asistente_hablo,
        "conversacion_en_curso": en_curso,
        "primer_turno": not en_curso,
    }


def historial_turnos_ia(mensajes: list[dict[str, Any]], *, max_turnos: int = 24) -> list[dict[str, str]]:
    """Últimos mensajes del hilo (entrantes y salientes) como roles user/assistant para chat completions."""
    out: list[dict[str, str]] = []
    for m in (mensajes or [])[-max_turnos:]:
        t = (m.get("text") or "").strip()
        if not t:
            continue
        rol = "usuario" if m.get("dir") == "in" else "assistant"
        out.append({"rol": rol, "texto": t})
    return out


def turnos_para_gemini(telefono: str, *, max_turnos: int = 40) -> list[dict[str, str]]:
    """Alterna usuario / modelo para el recepcionista."""
    msgs = historial_completo(telefono)
    out: list[dict[str, str]] = []
    for m in msgs:
        rol = "usuario" if m.get("dir") == "in" else "modelo"
        t = (m.get("text") or "").strip()
        if t:
            out.append({"rol": rol, "texto": t})
    return out[-max_turnos * 2 :]
