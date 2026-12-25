let apiBase = "";
let cache = [];
let dialog = null;

const todayAr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Cordoba" }).format(new Date());
const money = (value) => Number(value || 0).toLocaleString("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const balance = (item) => Math.max(0, Number(item?.folio?.saldo ?? item?.saldo_pendiente ?? item?.saldo_monto ?? 0));

async function apiGet(path) {
  const headers = { Accept: "application/json" };
  try {
    const key = localStorage.getItem("tn_clave");
    if (key) headers["X-Clave"] = key;
  } catch { /* el navegador puede bloquear el almacenamiento */ }
  const response = await fetch(`${apiBase}${path}`, { headers, cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function ensureStyles() {
  if (document.getElementById("tn-saldos-hoy-style")) return;
  const style = document.createElement("style");
  style.id = "tn-saldos-hoy-style";
  style.textContent = `
    #tn-saldos-hoy-backdrop{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:16px;background:#0f172a99;font:14px Inter,system-ui,sans-serif}
    #tn-saldos-hoy-dialog{width:min(620px,100%);max-height:88vh;overflow:auto;border:1px solid #cbd5e1;border-radius:16px;background:white;color:#172033;box-shadow:0 24px 70px #0f172a55}
    .tn-sh-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:17px 19px;border-bottom:1px solid #e2e8f0}.tn-sh-head h2{margin:0;font-size:18px}.tn-sh-head p{margin:5px 0 0;color:#64748b;font-size:12px}.tn-sh-total{margin:13px 17px 4px;padding:12px;border-radius:10px;background:#fffbeb;color:#78350f;font-size:17px;font-weight:700}
    .tn-sh-list{display:grid;gap:8px;padding:12px 17px}.tn-sh-row{display:grid;grid-template-columns:1fr auto;gap:5px 12px;padding:11px;border:1px solid #dbe5e9;border-radius:10px}.tn-sh-row small{grid-column:1;color:#64748b}.tn-sh-row b{grid-column:2;grid-row:1/3;align-self:center;color:#92400e}.tn-sh-foot{display:flex;justify-content:flex-end;padding:12px 17px;border-top:1px solid #e2e8f0}.tn-sh-close{border:1px solid #cbd5e1;border-radius:8px;padding:9px 14px;background:#fff;font-weight:600;cursor:pointer}.tn-sh-x{border:0;background:transparent;color:#475569;font-size:24px;cursor:pointer}
    @media(max-width:520px){#tn-saldos-hoy-backdrop{align-items:end;padding:8px}#tn-saldos-hoy-dialog{max-height:86vh;border-radius:16px 16px 10px 10px}}
  `;
  document.head.append(style);
}

function closeDialog() {
  dialog?.remove();
  dialog = null;
}

function showDialog(total, count, reservations, loading = false, error = false) {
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
  title.innerHTML = `<h2>Saldos a cobrar hoy</h2><p>Reservas que ingresan hoy y todavía tienen un saldo pendiente.</p>`;
  const x = document.createElement("button");
  x.type = "button";
  x.className = "tn-sh-x";
  x.setAttribute("aria-label", "Cerrar detalle");
  x.textContent = "×";
  x.addEventListener("click", closeDialog);
  header.append(title, x);
  const totalNode = document.createElement("div");
  totalNode.className = "tn-sh-total";
  totalNode.textContent = `${money(total)} · ${count} reserva(s)`;
  const list = document.createElement("div");
  list.className = "tn-sh-list";
  if (loading) {
    const text = document.createElement("p");
    text.textContent = "Cargando el detalle…";
    list.append(text);
  } else if (error) {
    const text = document.createElement("p");
    text.textContent = "No pude cargar el detalle desde el servidor. Probá cerrar y volver a abrir el recuadro.";
    list.append(text);
  } else if (!reservations.length) {
    const text = document.createElement("p");
    text.textContent = "No hay reservas con ingreso de hoy y saldo pendiente.";
    list.append(text);
  } else {
    reservations.forEach((item) => {
      const row = document.createElement("article");
      row.className = "tn-sh-row";
      const name = document.createElement("strong");
      name.textContent = item.huesped_nombre || "Sin nombre";
      const meta = document.createElement("small");
      meta.textContent = [item.unidad_nombre || item.unidad_id, item.codigo_reserva, `${String(item.check_in || "").slice(0, 10)} → ${String(item.check_out || "").slice(0, 10)}`].filter(Boolean).join(" · ");
      const amount = document.createElement("b");
      amount.textContent = money(balance(item));
      row.append(name, meta, amount);
      list.append(row);
    });
    const sum = reservations.reduce((value, item) => value + balance(item), 0);
    if (sum !== Number(total)) {
      const note = document.createElement("p");
      note.textContent = `El detalle suma ${money(sum)}; el recuadro informa ${money(total)}. Revisá el resumen antes de registrar pagos.`;
      note.style.cssText = "margin:0;padding:0 17px 12px;color:#92400e;font-size:12px";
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
  const total = Number(card.dataset.tnTotal || 0);
  const count = Number(card.dataset.tnCount || 0);
  showDialog(total, count, [], true);
  try {
    const today = todayAr();
    const data = await apiGet(`/api/pms/reservas?desde=${today}&hasta=${today}&limite=300`);
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    const due = items.filter((item) => String(item.check_in || "").slice(0, 10) === today && balance(item) > 0 && item.estado !== "cancelada");
    showDialog(total, count, due);
  } catch (error) {
    console.warn("No se pudo cargar el detalle de saldos de hoy.", error);
    showDialog(total, count, [], false, true);
  }
}

function bindCard() {
  const labels = [...document.querySelectorAll("body *")].filter((node) => node.children.length === 0 && node.textContent?.trim() === "Saldos a cobrar hoy");
  labels.forEach((label) => {
    let card = label.parentElement;
    for (let depth = 0; depth < 5 && card; depth += 1, card = card.parentElement) {
      if (/\$\s?[\d.]+/.test(card.textContent || "") && /reserva\(s\)/.test(card.textContent || "")) break;
    }
    if (!card || card.dataset.tnSaldosBound) return;
    const text = card.textContent || "";
    const total = text.match(/\$\s?([\d.]+)/)?.[1]?.replaceAll(".", "") || "0";
    const count = text.match(/(\d+)\s+reserva\(s\)/)?.[1] || "0";
    card.dataset.tnSaldosBound = "1";
    card.dataset.tnTotal = total;
    card.dataset.tnCount = count;
    card.style.cursor = "pointer";
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", "Abrir composición de saldos a cobrar hoy");
    card.addEventListener("click", () => openDetail(card));
    card.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openDetail(card); } });
  });
}

async function start() {
  try {
    const config = await fetch("/assets/data/site-config.json", { cache: "no-store" }).then((response) => response.ok ? response.json() : {});
    apiBase = String(config.apiBase || "").replace(/\/$/, "");
  } catch { apiBase = ""; }
  const observer = new MutationObserver(bindCard);
  observer.observe(document.body, { childList: true, subtree: true });
  bindCard();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
else void start();
