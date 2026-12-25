import { r as api } from "./assets/client-BNKo07qo.js";

let dialog = null;
let opening = false;

const todayAr = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Argentina/Cordoba", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const argentinaClock = () => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Cordoba", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const part = (type) => Number(parts.find((item) => item.type === type)?.value || 0);
  return part("hour") * 60 + part("minute");
};
const money = (value) => Number(value || 0).toLocaleString("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const numeric = (value) => {
  if (typeof value === "number") return value;
  const raw = String(value ?? "").trim().replace(/[^\d,.-]/g, "");
  if (!raw) return 0;
  return raw.includes(",") ? Number(raw.replace(/\./g, "").replace(",", ".")) : Number(raw.replace(/\.(?=\d{3}(?:\D|$))/g, ""));
};
const balance = (item) => {
  const current = item?.folio?.saldo ?? item?.saldo_pendiente ?? item?.saldo_monto ?? item?.saldo;
  const due = current == null ? Math.max(0, numeric(item?.folio?.total ?? item?.precio_total) - numeric(item?.folio?.cobrado)) : numeric(current);
  return Math.max(0, due);
};
const dateOnly = (value) => String(value || "").trim().slice(0, 10);

function reservationsFrom(data) {
  const queue = [data];
  const seen = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) return current;
    for (const key of ["items", "reservas", "rows", "results", "registros"]) {
      if (Array.isArray(current[key])) return current[key];
    }
    for (const key of ["data", "payload", "result", "response"]) {
      if (current[key] && typeof current[key] === "object") queue.push(current[key]);
    }
  }
  return [];
}

function reservationTotal(data) {
  const queue = [data];
  const seen = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current)) continue;
    const total = Number(current.total ?? current.total_count ?? current.cantidad_total);
    if (Number.isFinite(total) && total >= 0) return total;
    for (const key of ["data", "payload", "result", "response"]) {
      if (current[key] && typeof current[key] === "object") queue.push(current[key]);
    }
  }
  return null;
}

async function loadReservations() {
  const pageSize = 500;
  const all = [];
  let expected = null;
  const signatures = new Set();
  for (let offset = 0, pageNumber = 0; pageNumber < 20; offset += pageSize, pageNumber += 1) {
    // The API requires desde and hasta together. Load pages without date filters;
    // check-in timing is filtered locally below.
    const params = new URLSearchParams({ limite: String(pageSize), offset: String(offset) });
    const data = await api.getLong(`/api/pms/reservas?${params}`, 120000);
    const page = reservationsFrom(data);
    if (expected == null) expected = reservationTotal(data);
    if (!page.length) break;
    const signature = JSON.stringify(page.map((item) => item.id || item.reserva_id || item.codigo_reserva || item));
    if (signatures.has(signature)) break;
    signatures.add(signature);
    all.push(...page);
    if ((expected != null && all.length >= expected) || page.length < pageSize) break;
  }
  return all;
}

function checkInReached(item, today) {
  const rawDate = item.check_in || item.fecha_ingreso || item.fecha_entrada || item.ingreso;
  const date = dateOnly(rawDate);
  if (!date || date > today) return false;
  if (date < today) return true;
  const rawTime = item.check_in_time ?? item.checkin_time ?? item.hora_check_in ?? item.check_in_hora ?? item.hora_ingreso ?? item.ingreso_hora ?? item.hora_entrada;
  const match = String(rawTime ?? "12:00").match(/(?:^|\D)(\d{1,2})(?:\s*[:.]\s*(\d{1,2}))?/);
  const dueAt = match ? Number(match[1]) * 60 + Number(match[2] || 0) : 12 * 60;
  return argentinaClock() >= dueAt;
}

function ensureStyles() {
  if (document.getElementById("tn-saldos-hoy-style")) return;
  const style = document.createElement("style");
  style.id = "tn-saldos-hoy-style";
  style.textContent = `
    .tn-sh-trigger{display:inline-flex;align-items:center;gap:5px;margin-top:8px;padding:5px 8px;border:1px solid #d97706;border-radius:7px;background:#fffbeb;color:#78350f;font:600 11px/1.2 Inter,system-ui,sans-serif;cursor:pointer}
    .tn-sh-trigger:hover{background:#fef3c7}.tn-sh-trigger:focus-visible{outline:2px solid #047857;outline-offset:2px}
    #tn-saldos-hoy-backdrop{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:16px;background:#0f172a99;font:14px Inter,system-ui,sans-serif}
    #tn-saldos-hoy-dialog{width:min(620px,100%);max-height:88vh;overflow:auto;border:1px solid #cbd5e1;border-radius:16px;background:white;color:#172033;box-shadow:0 24px 70px #0f172a55}
    .tn-sh-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:17px 19px;border-bottom:1px solid #e2e8f0}.tn-sh-head h2{margin:0;font-size:18px}.tn-sh-head p{margin:5px 0 0;color:#64748b;font-size:12px}.tn-sh-total{margin:13px 17px 4px;padding:12px;border-radius:10px;background:#fffbeb;color:#78350f;font-size:17px;font-weight:700}
    .tn-sh-list{display:grid;gap:8px;padding:12px 17px}.tn-sh-row{display:grid;grid-template-columns:1fr auto;gap:5px 12px;padding:11px;border:1px solid #dbe5e9;border-radius:10px}.tn-sh-row small{grid-column:1;color:#64748b}.tn-sh-row b{grid-column:2;grid-row:1/3;align-self:center;color:#92400e}.tn-sh-note{margin:0;padding:0 17px 12px;color:#92400e;font-size:12px}.tn-sh-foot{display:flex;justify-content:flex-end;padding:12px 17px;border-top:1px solid #e2e8f0}.tn-sh-close{border:1px solid #cbd5e1;border-radius:8px;padding:9px 14px;background:#fff;font-weight:600;cursor:pointer}.tn-sh-x{border:0;background:transparent;color:#475569;font-size:24px;cursor:pointer}
    @media(max-width:520px){#tn-saldos-hoy-backdrop{align-items:end;padding:8px}#tn-saldos-hoy-dialog{max-height:86vh;border-radius:16px 16px 10px 10px}}
  `;
  document.head.append(style);
}

function closeDialog() {
  dialog?.remove();
  dialog = null;
}

function showDialog(total, count, reservations, state = "loading") {
  ensureStyles();
  closeDialog();
  dialog = document.createElement("div");
  dialog.id = "tn-saldos-hoy-backdrop";
  const box = document.createElement("section");
  box.id = "tn-saldos-hoy-dialog";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const header = document.createElement("header");
  header.className = "tn-sh-head";
  const title = document.createElement("div");
  title.innerHTML = `<h2>Saldos exigibles por ingreso</h2><p>El saldo se exige cuando llega el día y la hora de ingreso a la cabaña.</p>`;
  const x = document.createElement("button");
  x.type = "button";
  x.className = "tn-sh-x";
  x.setAttribute("aria-label", "Cerrar detalle");
  x.textContent = "×";
  x.addEventListener("click", closeDialog);
  header.append(title, x);
  const totalNode = document.createElement("div");
  totalNode.className = "tn-sh-total";
  totalNode.textContent = state === "loading"
    ? "Calculando saldos exigibles…"
    : state === "error"
      ? "Total sin verificar"
      : `${money(total)} · ${count} reserva(s)`;
  const list = document.createElement("div");
  list.className = "tn-sh-list";
  if (state === "loading") {
    const text = document.createElement("p");
    text.textContent = "Cargando la composición desde el servidor…";
    list.append(text);
  } else if (state === "error") {
    const text = document.createElement("p");
    text.textContent = "No pude cargar el detalle desde el servidor. Probá de nuevo en unos segundos.";
    list.append(text);
  } else if (!reservations.length) {
    const text = document.createElement("p");
    text.textContent = "El resumen informa un saldo pendiente, pero el servidor no devolvió las reservas que lo componen. No voy a inventar nombres ni importes.";
    list.append(text);
  } else {
    reservations.forEach((item) => {
      const row = document.createElement("article");
      row.className = "tn-sh-row";
      const name = document.createElement("strong");
      name.textContent = item.huesped_nombre || "Sin nombre";
      const meta = document.createElement("small");
      meta.textContent = [item.unidad_nombre || item.unidad_id, item.codigo_reserva, `${dateOnly(item.check_in)} → ${dateOnly(item.check_out)}`].filter(Boolean).join(" · ");
      const amount = document.createElement("b");
      amount.textContent = money(balance(item));
      row.append(name, meta, amount);
      list.append(row);
    });
    const sum = reservations.reduce((value, item) => value + balance(item), 0);
    if (Math.round(sum) !== Math.round(Number(total))) {
      const note = document.createElement("p");
      note.className = "tn-sh-note";
      note.textContent = `El detalle suma ${money(sum)} y el recuadro informa ${money(total)}. Revisá el resumen antes de registrar pagos.`;
      list.append(note);
    }
  }
  const footer = document.createElement("footer");
  footer.className = "tn-sh-foot";
  const done = document.createElement("button");
  done.type = "button";
  done.className = "tn-sh-close";
  done.textContent = "Cerrar";
  done.addEventListener("click", closeDialog);
  footer.append(done);
  box.append(header, totalNode, list, footer);
  dialog.append(box);
  dialog.addEventListener("mousedown", (event) => { if (event.target === dialog) closeDialog(); });
  document.body.append(dialog);
}

async function openDetail(card) {
  if (opening) return;
  opening = true;
  showDialog(0, 0, [], "loading");
  try {
    const today = todayAr();
    const items = await loadReservations();
    const due = items.filter((item) => checkInReached(item, today) && balance(item) > 0 && !["cancelada", "cancelado", "anulada", "anulado"].includes(String(item.estado || "").toLowerCase()));
    const total = due.reduce((sum, item) => sum + balance(item), 0);
    showDialog(total, due.length, due, "ready");
  } catch (error) {
    console.warn("No se pudo cargar el detalle de saldos de hoy.", error);
    showDialog(0, 0, [], "error");
  } finally {
    opening = false;
  }
}

function bindCard() {
  const labels = [...document.querySelectorAll("body *")].filter((node) => node.children.length === 0 && node.textContent?.trim() === "Saldos a cobrar hoy");
  labels.forEach((label) => {
    const cardContent = label.parentElement;
    const valueText = cardContent?.children?.[1]?.textContent?.trim() || "0";
    const subText = cardContent?.children?.[2]?.textContent || "";
    const total = String(numeric(valueText));
    const count = subText.match(/(\d+)\s+reserva\(s\)/i)?.[1] || "0";
    let button = label.parentElement?.querySelector(":scope > .tn-sh-trigger");
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "tn-sh-trigger";
      button.textContent = "Ver saldos exigibles";
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        void openDetail(button);
      });
      label.insertAdjacentElement("afterend", button);
    }
    button.dataset.tnTotal = total;
    button.dataset.tnCount = count;
    button.setAttribute("aria-label", `Ver las ${count} reservas que suman ${money(total)} con saldo exigible por ingreso`);
  });
}

function start() {
  ensureStyles();
  const observer = new MutationObserver(bindCard);
  observer.observe(document.body, { childList: true, subtree: true });
  bindCard();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else start();
