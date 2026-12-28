(() => {
  "use strict";

  const state = { selected: null, status: "", searching: false, timer: 0, query: "", results: [] };
  const nativeFetch = window.fetch.bind(window);
  let apiBasePromise;

  async function apiBase() {
    if (!apiBasePromise) {
      apiBasePromise = nativeFetch("/assets/data/site-config.json", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : {}))
        .then((x) => String(x.apiBase || "").replace(/\/$/, ""))
        .catch(() => "");
    }
    return apiBasePromise;
  }

  function apiHeaders(extra) {
    const headers = new Headers(extra || {});
    const clave = localStorage.getItem("tn_clave");
    if (clave && !headers.has("X-Clave")) headers.set("X-Clave", clave);
    return headers;
  }

  async function buscar(texto) {
    state.query = texto;
    state.results = [];
    state.searching = true;
    pintar();
    try {
      const base = await apiBase();
      const qs = new URLSearchParams({ q: texto, limite: "20", ocultar_pruebas: "true" });
      const r = await nativeFetch(`${base}/api/pms/huespedes?${qs}`, { headers: apiHeaders(), credentials: "include" });
      if (!r.ok) throw new Error(r.status === 401 ? "Volvé a iniciar sesión para buscar clientes." : "No pude buscar clientes.");
      const data = await r.json();
      state.results = Array.isArray(data.items) ? data.items : [];
      state.status = "";
    } catch (error) {
      state.status = error instanceof Error ? error.message : "No pude buscar clientes.";
    } finally {
      state.searching = false;
      pintar();
    }
  }

  function clienteNombre(h) {
    return String(h.nombre_completo || h.nombre || [h.nombre, h.apellido].filter(Boolean).join(" ")).trim();
  }

  function crearSelector(panel) {
    const header = panel.querySelector(".mb-2.flex.items-center.justify-between");
    if (!header || panel.querySelector("[data-tn-cliente-existente]")) return;
    const box = document.createElement("section");
    box.dataset.tnClienteExistente = "1";
    box.className = "mb-2 rounded-lg border border-slate-600 bg-slate-800 p-2 text-xs text-slate-100";
    box.innerHTML = '<label class="mb-1 block font-semibold">Cliente ya registrado (opcional)</label><input type="search" autocomplete="off" placeholder="Buscar por nombre o teléfono…" class="block w-full rounded-lg border border-slate-500 bg-slate-950 px-2 py-2 text-sm text-white placeholder:text-slate-400"><div data-tn-results class="relative z-30"></div><div data-tn-picked class="mt-1"></div>';
    header.insertAdjacentElement("afterend", box);
    const input = box.querySelector("input");
    input.addEventListener("input", () => {
      window.clearTimeout(state.timer);
      const q = input.value.trim();
      state.query = q;
      state.status = "";
      if (q.length < 2) { state.results = []; state.searching = false; pintar(); return; }
      state.searching = true;
      pintar();
      state.timer = window.setTimeout(() => { void buscar(q); }, 300);
    });
    pintar();
  }

  function pintar() {
    const box = document.querySelector("[data-tn-cliente-existente]");
    if (!box) return;
    const input = box.querySelector("input");
    const results = box.querySelector("[data-tn-results]");
    const picked = box.querySelector("[data-tn-picked]");
    if (state.selected) {
      input.value = "";
      input.placeholder = "Cliente seleccionado";
      picked.innerHTML = `<div class="flex items-center justify-between gap-2 rounded-md bg-emerald-900/50 px-2 py-1.5"><span><strong>${escapeHtml(clienteNombre(state.selected))}</strong>${state.selected.telefono ? ` · ${escapeHtml(state.selected.telefono)}` : ""}</span><button type="button" data-tn-clear class="rounded border border-slate-500 px-2 py-1 font-semibold">Cambiar</button></div>${state.status ? `<p role="status" class="mt-1 text-[11px] ${state.status.startsWith("Cliente asociado") ? "text-emerald-300" : "text-amber-200"}">${escapeHtml(state.status)}</p>` : "<p class=\"mt-1 text-[11px] text-slate-300\">Sus datos se cargarán en el enlace y quedarán asociados al enviar el formulario.</p>"}`;
      results.innerHTML = "";
      picked.querySelector("[data-tn-clear]").onclick = () => { state.selected = null; state.status = ""; input.placeholder = "Buscar por nombre o teléfono…"; input.focus(); pintar(); };
      return;
    }
    input.placeholder = "Buscar por nombre o teléfono…";
    picked.innerHTML = state.status ? `<p role="status" class="mt-1 text-[11px] text-amber-200">${escapeHtml(state.status)}</p>` : "<p class=\"mt-1 text-[11px] text-slate-300\">Escribí al menos 2 letras para buscar un cliente anterior.</p>";
    results.innerHTML = state.searching ? '<div class="mt-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-2">Buscando…</div>' : state.results.length ? `<div class="mt-1 max-h-48 overflow-y-auto rounded-md border border-slate-600 bg-slate-900 p-1">${state.results.map((h, i) => `<button type="button" data-tn-result="${i}" class="block w-full rounded px-2 py-2 text-left hover:bg-slate-700"><strong class="block">${escapeHtml(clienteNombre(h))}</strong><span class="text-slate-300">${escapeHtml(h.telefono || "Sin teléfono")} · ${Number(h.total_estadias || h.total_reservas || 0)} estadía(s)</span></button>`).join("")}</div>` : state.query.length >= 2 ? '<div class="mt-1 rounded-md border border-slate-600 bg-slate-900 px-2 py-2">No encontré clientes con esa búsqueda.</div>' : "";
    results.querySelectorAll("[data-tn-result]").forEach((button) => {
      button.onclick = () => {
        state.selected = state.results[Number(button.dataset.tnResult)];
        state.status = "";
        pintar();
      };
    });
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>\"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  }

  function installFetchHook() {
    if (window.__tnReservaClienteHook) return;
    window.__tnReservaClienteHook = true;
    window.fetch = async (input, init = {}) => {
      const requestUrl = input instanceof Request ? input.url : String(input);
      const method = String(init.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      const isLink = method === "POST" && /\/api\/pms\/reservas\/link-senia(?:\?|$)/.test(requestUrl);
      const chosen = isLink ? state.selected : null;
      const response = await nativeFetch(input, init);
      if (!isLink || !chosen || !response.ok) return response;
      try {
        const data = await response.clone().json();
        if (!data.reserva_id) return response;
        const headers = apiHeaders(input instanceof Request ? input.headers : init.headers);
        headers.set("Content-Type", "application/json");
        const baseUrl = new URL(requestUrl, window.location.origin);
        const patchUrl = `${baseUrl.origin}/api/pms/reservas/${encodeURIComponent(data.reserva_id)}`;
        const patch = await nativeFetch(patchUrl, {
          method: "PATCH",
          headers,
          credentials: "include",
          body: JSON.stringify({ huesped_nombre: clienteNombre(chosen), huesped_telefono: chosen.telefono || "" }),
        });
        state.status = patch.ok ? "Cliente asociado a la reserva." : "El enlace se creó, pero no pude guardar la ficha seleccionada.";
        pintar();
      } catch {
        state.status = "El enlace se creó, pero no pude guardar la ficha seleccionada.";
        pintar();
      }
      return response;
    };
  }

  function buscarPanel() {
    const title = [...document.querySelectorAll("p")].find((p) => p.textContent.trim() === "Preparar datos de reserva");
    return title?.closest("div.fixed") || null;
  }

  const observer = new MutationObserver(() => {
    const panel = buscarPanel();
    if (panel) crearSelector(panel);
    else if (state.selected) { state.selected = null; state.status = ""; state.results = []; state.query = ""; }
  });
  installFetchHook();
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
