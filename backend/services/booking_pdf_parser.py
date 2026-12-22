"""Lee los campos del resumen impreso de una reserva en Booking.

Booking imprime una página con dos columnas. La extracción como texto corrido mezcla
el nombre, las fechas y los importes; por eso cada campo se busca bajo su etiqueta y
en la misma columna de la página.
"""
from __future__ import annotations

import io
import re
from typing import Any

import pdfplumber


def _lineas_por_posicion(page: Any) -> list[dict[str, Any]]:
    """Agrupa palabras por altura sin perder sus coordenadas horizontales."""
    palabras = sorted(page.extract_words() or [], key=lambda w: (float(w["top"]), float(w["x0"])))
    lineas: list[dict[str, Any]] = []
    for palabra in palabras:
        top = float(palabra["top"])
        linea = next((l for l in reversed(lineas[-3:]) if abs(l["top"] - top) <= 2.5), None)
        if linea is None:
            linea = {"top": top, "words": []}
            lineas.append(linea)
        linea["words"].append(palabra)
    for linea in lineas:
        linea["words"].sort(key=lambda w: float(w["x0"]))
        linea["x0"] = min(float(w["x0"]) for w in linea["words"])
        linea["text"] = " ".join(str(w["text"]) for w in linea["words"])
    return sorted(lineas, key=lambda l: l["top"])


def _rango_texto(linea: dict[str, Any], desde: float, hasta: float) -> str:
    return " ".join(
        str(w["text"])
        for w in linea["words"]
        if desde <= (float(w["x0"]) + float(w["x1"])) / 2 <= hasta
    ).strip()


def _debajo(
    lineas: list[dict[str, Any]], etiqueta: str, *, x_min: float | None = None,
    max_y: float = 45, ancho: float = 210,
) -> str:
    patron = re.compile(etiqueta, re.I)
    for etiqueta_linea in lineas:
        if not patron.search(etiqueta_linea["text"]):
            continue
        x = etiqueta_linea["x0"] if x_min is None else x_min
        desde, hasta = x - 8, x + ancho
        # Si el propio renglón tiene un valor a la derecha de la etiqueta, conservarlo.
        etiqueta_fin = max(float(w["x1"]) for w in etiqueta_linea["words"])
        mismo_renglon = " ".join(
            str(w["text"]) for w in etiqueta_linea["words"] if float(w["x0"]) >= etiqueta_fin - 2
        ).strip()
        if mismo_renglon and not patron.search(mismo_renglon):
            return mismo_renglon
        for linea in lineas:
            delta = float(linea["top"]) - float(etiqueta_linea["top"])
            if 2 <= delta <= max_y:
                valor = _rango_texto(linea, desde, hasta)
                if valor:
                    return valor
    return ""


def _numero(texto: str) -> float | None:
    match = re.search(r"(?:US\s*\$|USD\s*\$?|\$)\s*([\d.,]+)", texto, re.I)
    if not match:
        match = re.search(r"\b([\d.,]+)\b", texto)
    if not match:
        return None
    valor = match.group(1).strip()
    # Importes Booking del PDF usan punto de miles y coma decimal.
    if "," in valor and "." in valor:
        valor = valor.replace(".", "").replace(",", ".")
    elif "," in valor:
        valor = valor.replace(",", ".")
    elif re.search(r"\.\d{3}$", valor):
        valor = valor.replace(".", "")
    try:
        return float(valor)
    except ValueError:
        return None


def _telefono(texto: str) -> str:
    match = re.search(r"\+\s*\d[\d\s().-]{7,}\d", texto)
    if not match:
        return ""
    valor = re.sub(r"[^\d+]", "", match.group(0))
    return valor if len(re.sub(r"\D", "", valor)) >= 9 else ""


def extraer_datos_reserva_booking_pdf(contenido: bytes) -> dict[str, Any]:
    """Devuelve nombre, teléfono, totales y ocupación. Nunca guarda el PDF."""
    try:
        with pdfplumber.open(io.BytesIO(contenido)) as pdf:
            if not pdf.pages:
                raise ValueError("El PDF está vacío.")
            pagina = pdf.pages[0]
            lineas = _lineas_por_posicion(pagina)
            # Los valores del resumen Booking están bajo sus etiquetas en la página 1.
            nombre = _debajo(lineas, r"Nombre\s+del\s+cliente", x_min=165, ancho=220)
            telefono_zona = " ".join(
                _rango_texto(linea, 160, 350)
                for linea in lineas
                if 265 <= float(linea["top"]) <= 300
            )
            telefono = _telefono(telefono_zona)
            total_texto = _debajo(lineas, r"Precio\s+total", x_min=35, ancho=115)
            comision_texto = _debajo(lineas, r"Comisi.n\s+estimada", x_min=358, ancho=170)
            huespedes = _debajo(lineas, r"N.mero\s+de\s+hu.spedes", x_min=35, ancho=130)
            reserva = _debajo(lineas, r"N.mero\s+de\s+reserva", x_min=165, ancho=180)
            unidad = next(
                (linea["text"] for linea in lineas if re.search(r"(?:Casa|Habitaci.n|Suite)\s+con", linea["text"], re.I)),
                "",
            )
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("No pude abrir el PDF. Volvé a guardarlo desde «Imprimir esta página» de Booking.") from exc

    booking_id_match = re.search(r"\b\d{8,15}\b", reserva)
    adultos_match = re.search(r"(\d+)\s*adultos?", huespedes, re.I)
    menores_match = re.search(r"(\d+)\s*(?:niñ[oa]s?|menores?)", huespedes, re.I)
    nombre = nombre.strip(" :\t-")
    # No cargar fechas, correo ni unidades como nombre si la plantilla cambia.
    if not nombre or re.search(r"guest\.booking\.com|@|\b(?:ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\b|\d{4}", nombre, re.I):
        nombre = ""
    return {
        "nombre": nombre,
        "telefono": telefono,
        "total_usd": _numero(total_texto),
        "comision_usd": _numero(comision_texto),
        "adultos": int(adultos_match.group(1)) if adultos_match else None,
        "menores": int(menores_match.group(1)) if menores_match else 0,
        "booking_reservation_id": booking_id_match.group(0) if booking_id_match else "",
        "unidad_texto": unidad,
    }
