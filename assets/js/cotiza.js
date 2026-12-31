(function () {
  const WA_BASE = "https://wa.me/5493541571190";
  const API_PROD = "https://api.alpinasterranatura.com.ar";

  const form = document.getElementById("form-reserva");
  const heroForm = document.getElementById("hero-cotiza");
  if (!form && !heroForm) return;

  const unidad = document.getElementById("reserva-unidad");
  const checkIn = document.getElementById("reserva-in");
  const checkOut = document.getElementById("reserva-out");
  const adultosEl = document.getElementById("reserva-adultos");
  const ninosEl = document.getElementById("reserva-ninos");
  const personas = document.getElementById("reserva-personas");
  const nota = document.getElementById("reserva-nota");
  const nombre = document.getElementById("reserva-nombre");
  const email = document.getElementById("reserva-email");
  const telefono = document.getElementById("reserva-telefono");
  const resultado = document.getElementById("reserva-resultado");
  const acciones = document.getElementById("reserva-acciones");
  const heroResultado = document.getElementById("hero-cotiza-resultado");

  const urlParams = new URLSearchParams(location.search);
  const checkInParam = urlParams.get("checkin") || urlParams.get("check_in");
  const checkOutParam = urlParams.get("checkout") || urlParams.get("check_out");
  const adultosParam = urlParams.get("adultos");
  const ninosParam = urlParams.get("ninos");
  const personasParam = urlParams.get("personas");
  const grupoParam = urlParams.get("grupo") || urlParams.get("unidad");
  const nombreParam = urlParams.get("nombre");
  const autoCotizar = urlParams.get("cotizar") === "1";
  const simularVoucher = urlParams.get("simular_voucher") === "1";
  const simulacionMes = simularVoucher ? String(urlParams.get("mes") || "") : "";
  const codigoParam = urlParams.get("codigo") || urlParams.get("cupon") || (simularVoucher ? "TN-SIMULACION" : "");
  const voucherDialog = document.getElementById("voucher-explicacion");
  const voucherSummary = document.getElementById("voucher-resumen");
  const voucherDetail = document.getElementById("voucher-detalle");
  const voucherContinue = document.getElementById("voucher-continuar");
  const voucherCard = document.getElementById("voucher-regalo");
  const voucherTitle = document.getElementById("reserva-titulo");
  const voucherIntro = document.getElementById("reserva-intro");
  const voucherSimulationNotice = document.getElementById("voucher-simulacion-aviso");
  const voucherCalendar = document.getElementById("voucher-calendario");
  const vcWeeks = document.getElementById("vc-semanas");
  const vcMonthTitle = document.getElementById("vc-mes-titulo");
  const vcPrev = document.getElementById("vc-mes-anterior");
  const vcNext = document.getElementById("vc-mes-siguiente");
  const vcSummary = document.getElementById("vc-promo-resumen");
  const vcTravelers = document.getElementById("vc-viajeros");
  const vcPartyHint = vcTravelers?.querySelector("p");
  const vcProposalDialog = document.getElementById("vc-propuesta-dialog");
  const vcProposalTitle = document.getElementById("vc-propuesta-titulo");
  const vcProposalContent = document.getElementById("vc-propuesta-contenido");
  const vcProposalClose = document.getElementById("vc-propuesta-cerrar");

  const GRUPOS_SELECT = [
    { value: "todas", label: "Ver las 3 opciones de cabaña" },
    { value: "grupo-alpinas", label: "Cabañas Alpinas" },
    { value: "suite-4", label: "Cabaña Suite planta baja" },
    { value: "suite-5", label: "Cabaña Suite planta alta" },
  ];

  const DEFAULT_FOTOS = {
    "grupo-alpinas": [
      "media/galeria/09-alpina-frente-pileta.jpg",
      "media/galeria/05-alpina-living.jpg",
      "media/unidades/alpina-1/03.jpg",
    ],
    "suite-4": ["media/unidades/suite-4/01.jpg", "media/unidades/suite-4/04.jpg"],
    "suite-5": ["media/unidades/suite-5/01.jpg", "media/unidades/suite-5/05.jpg"],
  };

  let siteConfig = { apiBase: API_PROD, whatsapp: "5493541571190" };
  let motorConfig = null;
  let siteContenido = null;
  let lastContext = null;
  let formularioReservaAbierto = false;
  let reservaWebCreada = false;
  let voucherInfo = null;
  let vcMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  if (simularVoucher) {
    const match = simulacionMes.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
    vcMonth = match
      ? new Date(Number(match[1]), Number(match[2]) - 1, 1)
      : new Date(vcMonth.getFullYear(), vcMonth.getMonth() + 1, 1);
  }
  let vcRequestId = 0;
  let vcInputTimer = 0;
  let vcOffers = [];

  function registrarAbandonoReserva() {
    if (!formularioReservaAbierto || reservaWebCreada) return;
    formularioReservaAbierto = false;
    if (window.TNMedicion?.track) window.TNMedicion.track("reservation_form_abandon");
  }
  window.addEventListener("pagehide", registrarAbandonoReserva);

  function ymd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function parseYmd(s) {
    const p = s.split("-").map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function addDays(d, n) {
    const x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }

  function fmt(n) {
    return new Intl.NumberFormat("es-AR", {
      style: "currency",
      currency: "ARS",
      maximumFractionDigits: 0,
    }).format(n);
  }

  function fmtFechaAr(iso) {
    const p = iso.slice(0, 10).split("-");
    if (p.length !== 3) return iso;
    return `${p[2]}/${p[1]}/${p[0]}`;
  }

  function apiBase() {
    const b = (siteConfig.apiBase || "").trim().replace(/\/$/, "");
    if (b) return b;
    if (location.hostname === "alpinasterranatura.com.ar" || location.hostname === "www.alpinasterranatura.com.ar") {
      return API_PROD;
    }
    if (location.protocol.startsWith("http") && !location.hostname.includes("github.io")) {
      return location.origin;
    }
    return API_PROD;
  }

  async function apiFetch(path, options) {
    const base = apiBase();
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers: { Accept: "application/json", ...(options && options.headers) },
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      try {
        err.body = await res.json();
      } catch (_) {
        err.body = null;
      }
      throw err;
    }
    return res.json();
  }

  function reservaWebCfg() {
    const rw = siteContenido?.reserva_web || {};
    return {
      descuento_pct: Number(rw.descuento_pct) || 10,
      beneficio_badge: rw.beneficio_badge || "🎁 10 % off reservando directo en la web",
      beneficio_extra: rw.beneficio_extra || "",
      grupos: rw.grupos_cotizador || {},
    };
  }

  function heroCfg() {
    return siteContenido?.home?.hero || {};
  }

  function aplicarTextosPortada() {
    const h = heroCfg();
    const lead = document.querySelector(".hero-copy .lead--desktop");
    if (lead && h.lead) lead.textContent = h.lead;
    let ben = document.querySelector(".hero-beneficio-linea");
    if (h.beneficio_destacado) {
      if (!ben && lead) {
        ben = document.createElement("p");
        ben.className = "hero-beneficio-linea";
        lead.after(ben);
      }
      if (ben) ben.innerHTML = "<strong>" + h.beneficio_destacado + "</strong>";
    }
  }

  function poblarSelectGrupos(selectEl) {
    if (!selectEl) return;
    // El formulario compacto conserva el grupo en un input oculto.
    // No es un select y no tiene options; debe seguir enlazando el submit.
    if (selectEl.tagName !== "SELECT") {
      if (grupoParam) selectEl.value = grupoParam.startsWith("alpina") ? "grupo-alpinas" : grupoParam;
      return;
    }
    const prev = selectEl.value;
    selectEl.innerHTML = "";
    GRUPOS_SELECT.forEach(function (g) {
      const opt = document.createElement("option");
      opt.value = g.value;
      opt.textContent = g.label;
      selectEl.appendChild(opt);
    });
    if (prev && [...selectEl.options].some((o) => o.value === prev)) selectEl.value = prev;
    else if (grupoParam && [...selectEl.options].some((o) => o.value === grupoParam)) {
      selectEl.value = grupoParam;
    } else if (grupoParam && grupoParam.startsWith("alpina")) {
      selectEl.value = "grupo-alpinas";
    } else if (grupoParam === "suite-4" || grupoParam === "suite-5") {
      selectEl.value = grupoParam;
    }
  }

  function leerAdultosNinos(fromHero) {
    if (fromHero && heroForm) {
      const a = Number(heroForm.querySelector('[name="adultos"]')?.value || 2);
      const n = Number(heroForm.querySelector('[name="ninos"]')?.value || 0);
      return { adultos: Math.max(1, a), ninos: Math.max(0, n) };
    }
    const a = Number(adultosEl?.value || personas?.value || 2);
    const n = Number(ninosEl?.value || 0);
    return { adultos: Math.max(1, a), ninos: Math.max(0, n) };
  }

  function leerGrupo(fromHero) {
    if (fromHero && heroForm) {
      const g = heroForm.querySelector('[name="grupo"]');
      return g ? g.value || "todas" : "todas";
    }
    if (!unidad) return "todas";
    return unidad.value || "todas";
  }

  function leerCodigoPromo(fromHero) {
    const root = fromHero && heroForm ? heroForm : form;
    if (!root) return "";
    const el = root.querySelector('[name="codigo_promo"]');
    return el ? String(el.value || "").trim() : "";
  }

  function leerEdadesMenores(fromHero) {
    const root = fromHero && heroForm ? heroForm : form;
    if (!root) return [];
    const box = root.querySelector("[data-edades-ninos]");
    if (!box) return [];
    return [...box.querySelectorAll("input[type='number']")]
      .map(function (inp) {
        const value = String(inp.value || "").trim();
        return value ? Number(value) : NaN;
      })
      .filter(function (n) {
        return Number.isFinite(n) && n >= 0 && n <= 17;
      });
  }

  function syncEdadesNinosContainer(fromHero) {
    const root = fromHero && heroForm ? heroForm : form;
    if (!root) return;
    const ninosInp = fromHero
      ? heroForm.querySelector('[name="ninos"]')
      : ninosEl;
    const box = root.querySelector("[data-edades-ninos]");
    if (!box || !ninosInp) return;
    // El campo de niños no tiene un máximo comercial. Solo se muestran edades
    // hasta la capacidad física del complejo; la consulta valida el total real.
    const cantidadNinos = Math.max(0, Math.trunc(Number(ninosInp.value) || 0));
    const n = Math.min(cantidadNinos, 20);
    box.innerHTML = "";
    if (n === 0) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    for (let i = 0; i < n; i++) {
      const lab = document.createElement("label");
      lab.className = "hero-field hero-field--half";
      lab.innerHTML =
        "Edad niño " +
        (i + 1) +
        '<input type="number" min="0" max="17" required placeholder="Ej. 7" aria-label="Edad niño ' +
        (i + 1) +
        '" />';
      box.appendChild(lab);
    }
  }

  function payloadAtribucion() {
    if (window.TNAtribucion && typeof window.TNAtribucion.payloadApi === "function") {
      return window.TNAtribucion.payloadApi();
    }
    return null;
  }

  function leerNombre(fromHero) {
    if (fromHero && heroForm) {
      return (heroForm.querySelector('[name="nombre"]')?.value || "").trim();
    }
    return (nombre?.value || "").trim();
  }

  function leerEmail(fromHero) {
    if (fromHero) return "";
    return (email?.value || "").trim();
  }

  function leerTelefono(fromHero) {
    if (fromHero) return "";
    return (telefono?.value || "").trim();
  }

  function configurarFechasMinimas(inEl, outEl) {
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    inEl.min = ymd(hoy);
    outEl.min = ymd(addDays(hoy, 1));
    inEl.addEventListener("change", function () {
      const ci = parseYmd(inEl.value);
      if (Number.isNaN(ci.getTime())) return;
      const co = parseYmd(outEl.value);
      if (Number.isNaN(co.getTime()) || co <= ci) outEl.value = ymd(addDays(ci, 2));
      outEl.min = ymd(addDays(ci, 1));
    });
  }

  function aplicarFechasDesdeUrl(inEl, outEl) {
    if (checkInParam) inEl.value = checkInParam.slice(0, 10);
    if (checkOutParam) outEl.value = checkOutParam.slice(0, 10);
    if (!inEl.value) inEl.value = ymd(new Date());
    if (!outEl.value) outEl.value = ymd(addDays(parseYmd(inEl.value), 1));
  }

  function vcSummarySet(text, type) {
    if (!vcSummary) return;
    vcSummary.textContent = text;
    vcSummary.className = "vc-promo-resumen" + (type === "error" ? " is-sin-promo" : "");
  }

  function vcFormatRange(desde, hasta) {
    const d1 = parseYmd(desde); const d2 = parseYmd(hasta);
    const f = new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "short" });
    return f.format(d1) + " al " + f.format(d2);
  }

  function vcHasPartyData() {
    return Boolean(adultosEl?.value && ninosEl?.value !== "" && Number(adultosEl.value) >= 1 && Number(ninosEl.value) >= 0);
  }

  function vcOpenProposal(offer) {
    if (!vcProposalDialog || !vcProposalContent) return;
    const names = { "grupo-alpinas": "Cabaña Alpina", "suite-4": "Suite planta baja", "suite-5": "Suite planta alta" };
    const proposals = offer.propuestas || [offer];
    vcProposalTitle.textContent = offer.titulo || "Tu propuesta";
    vcProposalContent.replaceChildren();
    proposals.forEach(function (proposal) {
      const card = document.createElement("section"); card.className = "vc-propuesta__opcion";
      const title = document.createElement("h4"); title.textContent = proposal.titulo || "Promoción";
      const dates = document.createElement("p"); dates.className = "vc-propuesta__fechas";
      dates.textContent = "Entrás " + fmtFechaAr(proposal.entrada) + " · te vas " + fmtFechaAr(proposal.salida) + " · " + proposal.noches + (proposal.noches === 1 ? " noche" : " noches");
      const rates = document.createElement("div"); rates.className = "vc-propuesta__precios";
      if (vcHasPartyData()) {
        (proposal.opciones || []).forEach(function (option) {
          const line = document.createElement("div"); line.className = "vc-propuesta__precio";
          const name = document.createElement("strong"); name.textContent = names[option.grupo_id] || option.nombre || "Alojamiento";
          const price = document.createElement("span"); price.textContent = option.disponible && option.total != null
            ? "Total final " + fmt(option.total) + " · " + fmt(Math.round(Number(option.total) / Number(proposal.noches || 1))) + "/noche"
            : "Sin lugar disponible";
          line.append(name, price); rates.appendChild(line);
        });
      } else {
        const prompt = document.createElement("p"); prompt.className = "vc-propuesta__nota";
        prompt.textContent = "Ingresá cuántos adultos y niños viajan arriba del calendario para ver el total de Alpina y de las suites.";
        rates.appendChild(prompt);
      }
      const choose = document.createElement("button"); choose.type = "button"; choose.className = "vc-elegir-oferta"; choose.textContent = "Elegir estas fechas";
      choose.addEventListener("click", function () {
        checkIn.value = proposal.entrada; checkOut.value = proposal.salida;
        checkOut.min = ymd(addDays(parseYmd(proposal.entrada), 1));
        vcSummarySet("Listo: elegiste " + proposal.noches + (proposal.noches === 1 ? " noche" : " noches") + ", del " + fmtFechaAr(proposal.entrada) + " al " + fmtFechaAr(proposal.salida) + ". Ahora indicá cuántos viajan y tocá “Ver precios y cabañas disponibles”.");
        vcProposalDialog.close();
        document.getElementById("reserva-adultos")?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
      card.append(title, dates, rates, choose);
      vcProposalContent.appendChild(card);
    });
    vcProposalDialog.showModal();
  }

  vcProposalClose?.addEventListener("click", function () { vcProposalDialog?.close(); });

  function vcRenderWeeks(data) {
    if (!vcWeeks) return;
    vcWeeks.replaceChildren();
    const names = { "grupo-alpinas": "Cabaña Alpina", "suite-4": "Suite planta baja", "suite-5": "Suite planta alta" };
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayKey = ymd(today);
    const monthStart = new Date(vcMonth.getFullYear(), vcMonth.getMonth(), 1);
    const monthEnd = new Date(vcMonth.getFullYear(), vcMonth.getMonth() + 1, 0);
    const monthStartKey = ymd(monthStart); const monthEndKey = ymd(monthEnd);
    const semanas = (data.semanas || []).filter((week) => week.hasta >= todayKey && week.desde <= monthEndKey && week.hasta >= monthStartKey);
    const promos = (data.semanas || []).flatMap((week) => week.ofertas || []).filter((offer) => offer.entrada >= todayKey && offer.entrada >= monthStartKey && offer.entrada <= monthEndKey && offer.tipo !== "tarifa_regular");
    const ofertaTexto = (offer) => {
      if (offer.tipo === "baja_5x3") return "5 noches · pagás 3";
      if (offer.tipo === "baja_3x2") return "3 noches · pagás 2";
      if (offer.tipo === "baja_2noches") return "2 noches · 2da. al 50%";
      if (offer.tipo === "finde_largo") return "Finde XL · 15% menos";
      return offer.titulo || "Promoción disponible";
    };
    const lowestPrice = (offer) => {
      if (!vcHasPartyData()) return null;
      const items = offer.propuestas || [offer];
      const totals = items.flatMap((item) => item.opciones || []).filter((option) => option.disponible && option.total != null).map((option) => Number(option.total));
      return totals.length ? Math.min(...totals) : null;
    };
    const compactPrice = (amount) => "$" + Math.round(Number(amount) / 1000) + "k";
    const mobileOfertaTexto = (offer, total) => {
      const price = total == null ? "" : " · " + compactPrice(total);
      if (offer.tipo === "baja_5x3") return "5n · 3x2" + price + (total == null ? "" : " · " + compactPrice(Math.round(total / Number(offer.noches || 1))) + "/n");
      if (offer.tipo === "baja_3x2") return "3n · pagás 2" + price;
      if (offer.tipo === "baja_2noches") return "2n · 2da 50%" + price;
      if (offer.tipo === "finde_largo") return "XL · -15%" + price;
      return ofertaTexto(offer) + price;
    };
    semanas.forEach(function (week) {
      const section = document.createElement("section"); section.className = "vc-semana"; section.setAttribute("role", "rowgroup");
      const days = document.createElement("div"); days.className = "vc-week-days"; days.setAttribute("role", "row");
      const start = parseYmd(week.desde);
      for (let i = 0; i < 7; i++) {
        const date = new Date(start); date.setDate(start.getDate() + i);
        const key = ymd(date); const cell = document.createElement("div");
        cell.className = "vc-dia"; cell.setAttribute("role", "gridcell");
        if (date.getMonth() !== vcMonth.getMonth() || key < todayKey) { cell.classList.add("is-vacio"); cell.setAttribute("aria-hidden", "true"); }
        else {
          cell.textContent = String(date.getDate());
          if (key === todayKey) { cell.classList.add("is-hoy"); cell.setAttribute("aria-label", "Hoy, " + fmtFechaAr(key)); }
          else cell.setAttribute("aria-label", fmtFechaAr(key));
        }
        days.appendChild(cell);
      }
      section.appendChild(days);
      const offers = document.createElement("div"); offers.className = "vc-week-offers";
      promos.forEach(function (offer) {
        const offerStart = parseYmd(offer.entrada); const offerEnd = addDays(parseYmd(offer.salida), -1);
        const weekStart = parseYmd(week.desde); const weekEnd = parseYmd(week.hasta);
        if (offerEnd < weekStart || offerStart > weekEnd) return;
        const visibleStart = new Date(Math.max(offerStart.getTime(), weekStart.getTime(), monthStart.getTime(), today.getTime()));
        const visibleEnd = new Date(Math.min(offerEnd.getTime(), weekEnd.getTime(), monthEnd.getTime()));
        if (visibleEnd < visibleStart) return;
        const colStart = Math.round((visibleStart - weekStart) / 86400000) + 1;
        const colEnd = Math.round((visibleEnd - weekStart) / 86400000) + 2;
        const row = document.createElement("article"); row.className = "vc-oferta-row";
        const track = document.createElement("div"); track.className = "vc-oferta-track";
        const band = document.createElement("button"); band.type = "button"; band.className = "vc-oferta-banda vc-oferta-banda--" + offer.tipo; band.style.gridColumn = colStart + " / " + colEnd;
        band.setAttribute("aria-label", "Ver propuesta: " + ofertaTexto(offer) + ", " + vcFormatRange(offer.entrada, offer.salida));
        band.addEventListener("click", function () { vcOpenProposal(offer); });
        if (offerStart < weekStart) band.classList.add("continua-antes", "vc-oferta-banda--continuacion");
        if (offerEnd > weekEnd) band.classList.add("continua-despues");
        const lowestTotal = lowestPrice(offer);
        if (offerStart >= weekStart) {
          const bandLabel = document.createElement("strong"); bandLabel.className = "vc-band-label--desktop";
          const priceLabel = lowestTotal != null
            ? " · " + compactPrice(lowestTotal) + " total · " + compactPrice(Math.round(lowestTotal / Number(offer.noches || 1))) + "/noche"
            : "";
          bandLabel.textContent = ofertaTexto(offer) + priceLabel;
          const mobileLabel = document.createElement("strong"); mobileLabel.className = "vc-band-label--mobile";
          mobileLabel.textContent = mobileOfertaTexto(offer, lowestTotal);
          band.append(bandLabel, mobileLabel);
        }
        track.appendChild(band);
        row.appendChild(track);
        offers.appendChild(row);
      });
      section.appendChild(offers);
      vcWeeks.appendChild(section);
    });
    if (!promos.length) {
      const empty = document.createElement("p"); empty.className = "vc-sin-oferta";
      empty.textContent = "Este mes no tiene promociones vigentes. Mirá el mes siguiente para ver otras fechas.";
      vcWeeks.appendChild(empty);
    }
  }

  async function vcLoadCalendar() {
    if (!voucherCalendar || !vcWeeks) return;
    const requestId = ++vcRequestId;
    const first = new Date(vcMonth.getFullYear(), vcMonth.getMonth(), 1);
    const gridStart = new Date(first); gridStart.setDate(1 - first.getDay());
    const monthLabel = new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric" }).format(vcMonth);
    if (vcMonthTitle) vcMonthTitle.textContent = monthLabel.charAt(0).toLocaleUpperCase("es-AR") + monthLabel.slice(1);
    if (vcPrev) {
      const today = new Date();
      vcPrev.disabled = vcMonth.getFullYear() < today.getFullYear() || (vcMonth.getFullYear() === today.getFullYear() && vcMonth.getMonth() <= today.getMonth());
    }
    vcWeeks.replaceChildren();
    vcSummarySet("Buscando estadías disponibles y precios actualizados…");
    const params = new URLSearchParams({ desde: ymd(gridStart), dias: "42", adultos: String(Number(adultosEl?.value) || 1), ninos: String(Number(ninosEl?.value) || 0) });
    if (!simularVoucher && codigoParam) params.set("codigo", codigoParam);
    if (simularVoucher) params.set("simular", "true");
    try {
      const data = await apiFetch("/api/public/guia-voucher/ofertas?" + params.toString());
      if (requestId !== vcRequestId) return;
      if (data.valido === false) throw new Error(data.error || "No pudimos validar este voucher.");
      vcOffers = data.semanas || [];
      vcRenderWeeks(data);
      if (vcPartyHint) vcPartyHint.textContent = vcHasPartyData()
        ? "Precios para " + Number(adultosEl.value) + " adultos y " + Number(ninosEl.value) + " niños. Tocá una promo para ver Alpina y Suite."
        : "Ingresá adultos y niños para ver los precios correctos por cabaña.";
      vcSummarySet(vcHasPartyData() ? "Precios finales calculados para tu grupo." : "Completá cuántos adultos y niños viajan para ver precios.");
    } catch (error) {
      if (requestId !== vcRequestId) return;
      vcOffers = [];
      vcWeeks.replaceChildren();
      vcSummarySet(error?.message || "No pudimos consultar los precios. Probá de nuevo en un minuto.", "error");
    }
  }

  function vcInit() {
    if (!codigoParam || !voucherCalendar || !form || !checkIn || !checkOut) return;
    const adultLabel = adultosEl?.closest("label");
    const childrenLabel = ninosEl?.closest("label");
    if (vcTravelers && adultLabel && !vcTravelers.contains(adultLabel)) vcTravelers.appendChild(adultLabel);
    if (vcTravelers && childrenLabel && !vcTravelers.contains(childrenLabel)) vcTravelers.appendChild(childrenLabel);
    if (!adultosParam && !personasParam && adultosEl) adultosEl.value = "";
    if (!ninosParam && ninosEl) ninosEl.value = "";
    if (adultosEl) adultosEl.required = true;
    if (ninosEl) ninosEl.required = true;
    checkIn.required = false; checkOut.required = false;
    if (!checkInParam) checkIn.value = "";
    if (!checkOutParam) checkOut.value = "";
    vcPrev?.addEventListener("click", function () { vcMonth = new Date(vcMonth.getFullYear(), vcMonth.getMonth() - 1, 1); void vcLoadCalendar(); });
    vcNext?.addEventListener("click", function () { vcMonth = new Date(vcMonth.getFullYear(), vcMonth.getMonth() + 1, 1); void vcLoadCalendar(); });
    const schedulePartyRefresh = function () {
      window.clearTimeout(vcInputTimer);
      vcInputTimer = window.setTimeout(function () { void vcLoadCalendar(); }, 250);
    };
    adultosEl?.addEventListener("input", schedulePartyRefresh);
    ninosEl?.addEventListener("input", schedulePartyRefresh);
    vcLoadCalendar();
  }

  async function cargarConfig() {
    try {
      const sc = await fetch("./assets/data/site-config.json?v=4");
      if (sc.ok) siteConfig = { ...siteConfig, ...(await sc.json()) };
    } catch (_) {}

    try {
      const local = await fetch("./assets/data/contenido-sitio.json?v=20261102");
      if (local.ok) siteContenido = await local.json();
    } catch (_) {}

    const base = apiBase();
    if (base) {
      try {
        siteContenido = (await apiFetch("/api/public/contenido-sitio")) || siteContenido;
      } catch (_) {}
      try {
        motorConfig = await apiFetch("/api/public/motor-reserva");
      } catch (_) {}
    }
    aplicarTextosPortada();
  }

  function fotosGrupo(grupoId) {
    const gc = reservaWebCfg().grupos[grupoId] || {};
    const list = (gc.fotos && gc.fotos.length ? gc.fotos : DEFAULT_FOTOS[grupoId]) || [];
    return list.map(function (p) {
      return p.startsWith("http") ? p : "./" + p.replace(/^\.\//, "");
    });
  }

  function featuresGrupo(grupoId) {
    const gc = reservaWebCfg().grupos[grupoId] || {};
    return gc.features || "";
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;");
  }

  function carouselHtml(grupoId, cardId) {
    const fotos = fotosGrupo(grupoId);
    if (!fotos.length) return "";
    let imgs = fotos
      .map(function (src, i) {
        return `<img src="${escapeHtml(src)}" alt="" class="${i === 0 ? "is-active" : ""}" loading="lazy" decoding="async" />`;
      })
      .join("");
    if (fotos.length > 1) {
      imgs +=
        `<button type="button" class="cotiza-card-nav cotiza-card-nav--prev" data-carousel="${cardId}" data-dir="-1" aria-label="Foto anterior">‹</button>` +
        `<button type="button" class="cotiza-card-nav cotiza-card-nav--next" data-carousel="${cardId}" data-dir="1" aria-label="Foto siguiente">›</button>`;
    }
    return `<div class="cotiza-card-carousel" data-carousel-id="${cardId}">${imgs}</div>`;
  }

  function initCarousels(root) {
    root.querySelectorAll("[data-carousel]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-carousel");
        const dir = Number(btn.getAttribute("data-dir"));
        const box = root.querySelector('[data-carousel-id="' + id + '"]');
        if (!box) return;
        const imgs = [...box.querySelectorAll("img")];
        if (imgs.length < 2) return;
        let idx = imgs.findIndex((im) => im.classList.contains("is-active"));
        imgs[idx].classList.remove("is-active");
        idx = (idx + dir + imgs.length) % imgs.length;
        imgs[idx].classList.add("is-active");
      });
    });
  }

  function waMsgOpcion(ctx, o) {
    const fechasTxt = `del ${fmtFechaAr(ctx.check_in)} al ${fmtFechaAr(ctx.check_out)}`;
    return (
      `Hola, soy ${ctx.nombre}. Quiero reservar ${etiquetaOpcion(o)} en Terra Natura ${fechasTxt}.\n` +
      `Total web: ${fmt(Number(o.cotizacion.total))}. ¿Me confirmás? (TN-WEB)`
    );
  }

  function etiquetaOpcion(o) {
    const ids = Array.isArray(o.unidad_ids) ? o.unidad_ids : [];
    if (ids.length > 1 && ids.every((id) => String(id).startsWith("alpina-"))) {
      return `Estadía en ${ids.length} Cabañas Alpinas`;
    }
    if (ids.length > 1 && ids.every((id) => String(id).startsWith("suite-"))) {
      return `Estadía en ${ids.length} Suites`;
    }
    return o.etiqueta || "Alojamiento";
  }

  function renderTarjeta(o, ctx, senaPct, cardIdx) {
    const cfg = reservaWebCfg();
    const cardId = "cot-" + cardIdx;
    if (!o.disponible || !o.cotizacion) {
      let det = `<div class="cotiza-card cotiza-card--no"><div class="cotiza-card-body">`;
      det += `<p class="cotiza-card-title">${escapeHtml(o.etiqueta)}</p>`;
      if (o.estadia_minima) {
        const em = o.estadia_minima;
        const minN = em.min_noches || em.min_noches_requeridas || "";
        det += `<p class="cotiza-min-stay-title"><strong>Estadía mínima requerida</strong></p>`;
        det += `<p class="muted">Para estas fechas tenemos una estadía mínima de ${escapeHtml(String(minN))} noches.</p>`;
        if (em.sugerencia) {
          const sug = em.sugerencia;
          det += `<p class="muted">Podés mantener tu ingreso y extender la salida hasta el ${fmtFechaAr(sug.check_out)}.</p>`;
          det += `<p class="cotiza-sug-resumen">Ingreso: ${fmtFechaAr(sug.check_in)} · Salida: ${fmtFechaAr(sug.check_out)} · ${escapeHtml(String(sug.noches || minN))} noches</p>`;
          det += `<div class="cotiza-min-actions">`;
          det += `<button type="button" class="btn btn-primary cotiza-btn-min-aceptar" data-min-in="${sug.check_in}" data-min-out="${sug.check_out}">Aceptar estas fechas</button>`;
          det += `<button type="button" class="btn btn-secondary cotiza-btn-min-otras">Elegir otras fechas</button>`;
          det += `</div>`;
        } else if (o.motivo) {
          det += `<p class="muted">${escapeHtml(o.motivo)}</p>`;
        }
      } else {
        det += `<p class="muted">Sin lugar para esas fechas.</p>`;
        if (o.motivo) det += `<p class="muted">${escapeHtml(o.motivo)}</p>`;
      }
      det += `</div></div>`;
      return det;
    }

    const cot = o.cotizacion;
    const total = Number(cot.total) || 0;
    const lista = Number(cot.total_lista) || total;
    const senia = Math.round(total * (senaPct / 100));
    const descPct = cot.descuento_web_pct || cfg.descuento_pct;

    let html = `<article class="cotiza-card">`;
    html += carouselHtml(o.grupo_id, cardId);
    html += `<div class="cotiza-card-body">`;
    html += `<h3 class="cotiza-card-title">${escapeHtml(etiquetaOpcion(o))}</h3>`;
    html += `<p class="cotiza-estadia-fechas"><span>Ingreso <strong>${fmtFechaAr(ctx.check_in)}</strong></span><span>Salida <strong>${fmtFechaAr(ctx.check_out)}</strong></span></p>`;
    if (o.capacidad_max) {
      html += `<p class="muted" style="font-size:0.78rem;margin:0 0 0.35rem">Capacidad máxima: ${o.capacidad_max} personas</p>`;
    }
    if (o.unidad_nombre) html += `<p class="muted" style="font-size:0.78rem;margin:0 0 0.35rem">Te asignamos: ${escapeHtml(o.unidad_nombre)}</p>`;
    const feat = featuresGrupo(o.grupo_id);
    if (feat) html += `<p class="cotiza-card-features">${escapeHtml(feat)}</p>`;
    html += `<span class="cotiza-card-beneficio">${escapeHtml(cfg.beneficio_badge)}</span>`;
    if (cfg.beneficio_extra) html += `<p class="muted" style="font-size:0.72rem;margin:0 0 0.35rem">${escapeHtml(cfg.beneficio_extra)}</p>`;
    html += `<div class="cotiza-precios">`;
    if (cot.beneficio_cupon) {
      html += `<div class="lista-tachada">Precio de lista: ${fmt(lista)}</div>`;
      html += `<div class="total-web">${escapeHtml(cot.beneficio_cupon)}</div>`;
      html += `<div class="total-web">Total a abonar: ${fmt(total)}</div>`;
      if (cot.late_checkout) html += `<p class="muted">${escapeHtml(cot.late_checkout)}</p>`;
    } else if (lista > total) {
      html += `<div class="lista-tachada">Precio lista: ${fmt(lista)}</div>`;
      html += `<div class="total-web">Total web (−${descPct}%): ${fmt(total)}</div>`;
    } else {
      html += `<div class="total-web">Total estadía: ${fmt(total)}</div>`;
    }
    if (cot.cupon_aviso) html += `<p class="muted">${escapeHtml(cot.cupon_aviso)}</p>`;
    const noches = Number(ctx.noches) || 0;
    if (noches > 0) {
      const nochesTexto = `${noches} noche${noches === 1 ? "" : "s"}`;
      const precioListaNoche = lista / noches;
      const precioWebNoche = total / noches;
      html += `<div class="cotiza-noches-precio"><span>${nochesTexto}</span><span class="cotiza-precio-noche-wrap">Precio por noche: ${lista > total ? `<del>${fmt(precioListaNoche)}</del> ` : ""}<strong>${fmt(precioWebNoche)}</strong></span></div>`;
    }
    html += `<div>Seña 50 %: <strong>${fmt(senia)}</strong></div>`;
    html += `</div>`;
    html += `<div class="cotiza-card-actions">`;
    html += `<button type="button" class="btn-reservar-web" data-reservar="${cardIdx}">Confirmar reserva y ver transferencia</button>`;
    html += `<a class="btn-wa-sec" href="${WA_BASE}?text=${encodeURIComponent(waMsgOpcion(ctx, o))}" target="_blank" rel="noopener noreferrer">Consultar por WhatsApp</a>`;
    html += `</div></div></article>`;
    return html;
  }

  function ensureModal() {
    let m = document.getElementById("cotiza-modal-reserva");
    if (m) return m;
    m = document.createElement("div");
    m.id = "cotiza-modal-reserva";
    m.className = "cotiza-modal";
    m.hidden = true;
    m.innerHTML =
      '<div class="cotiza-modal-backdrop" data-close="1"></div>' +
      '<div class="cotiza-modal-panel" role="dialog" aria-labelledby="cotiza-modal-title">' +
      '<button type="button" class="cotiza-modal-close" data-close="1" aria-label="Cerrar">×</button>' +
      '<h2 id="cotiza-modal-title">Confirmá tu reserva</h2>' +
      '<p class="muted" id="cotiza-modal-sub"></p>' +
      '<form id="cotiza-modal-form">' +
      '<div class="checkout-grid">' +
      '<label>Nombre<input type="text" name="nombre" required minlength="2" autocomplete="given-name" /></label>' +
      '<label>Apellido<input type="text" name="apellido" required minlength="2" autocomplete="family-name" /></label>' +
      '<label class="checkout-grid-wide">Teléfono / WhatsApp<input type="tel" name="telefono" required minlength="8" autocomplete="tel" inputmode="tel" /></label>' +
      '</div>' +
      '<p class="checkout-privacy">Con estos datos abrimos una pre-reserva por unas horas. Vos confirmás la reserva cuando revisemos el pago.</p>' +
      '<div id="cotiza-modal-titulares"></div>' +
      '<button type="submit" class="btn-reservar-web">Confirmar reserva y ver datos de transferencia</button>' +
      "</form>" +
      '<p class="cotiza-modal-err" hidden></p>' +
      "</div>";
    document.body.appendChild(m);
    m.querySelectorAll("[data-close]").forEach(function (el) {
      el.addEventListener("click", function () {
        registrarAbandonoReserva();
        m.hidden = true;
      });
    });
    return m;
  }

  function abrirModalReserva(opcion, ctx) {
    formularioReservaAbierto = true;
    reservaWebCreada = false;
    if (window.TNMedicion?.track) window.TNMedicion.track("reservation_form_open");
    const modal = ensureModal();
    const sub = modal.querySelector("#cotiza-modal-sub");
    sub.textContent =
      opcion.etiqueta +
      " · " +
      fmtFechaAr(ctx.check_in) +
      " → " +
      fmtFechaAr(ctx.check_out) +
      " · Total web " +
      fmt(Number(opcion.cotizacion.total));
    const f = modal.querySelector("#cotiza-modal-form");
    f.nombre.value = ctx.nombre || "";
    f.telefono.value = ctx.telefono || "";
    const holders = f.querySelector("#cotiza-modal-titulares");
    const multi = Array.isArray(opcion.unidad_ids) && opcion.unidad_ids.length > 1;
    holders.innerHTML = multi
      ? '<p class="muted">Titular por cabaña (si es la misma persona, dejá el mismo nombre):</p>' +
        opcion.asignaciones.map((a, i) =>
          `<label>${escapeHtml(a.unidad_nombre)}<input type="text" data-holder-index="${i}" maxlength="80" required /></label>`
        ).join("")
      : "";
    holders.querySelectorAll("[data-holder-index]").forEach((input) => { input.value = f.nombre.value; });
    f.querySelector('button[type="submit"]').textContent = multi
      ? "Confirmar reserva y ver señas por cabaña"
      : "Confirmar reserva y ver datos de transferencia";
    modal.hidden = false;
    const errEl = modal.querySelector(".cotiza-modal-err");
    errEl.hidden = true;

    f.onsubmit = async function (ev) {
      ev.preventDefault();
      errEl.hidden = true;
      const btn = f.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = "Reservando…";
      try {
        const payload = {
          unidad_id: opcion.unidad_id,
          check_in: ctx.check_in,
          check_out: ctx.check_out,
          huesped_nombre: f.nombre.value.trim(),
          huesped_apellido: f.apellido.value.trim(),
          huesped_email: null,
          huesped_telefono: f.telefono.value.trim(),
          personas: ctx.adultos + ctx.ninos,
          adultos: ctx.adultos,
          ninos: ctx.ninos,
          edades_menores: ctx.edades_menores || [],
          codigo_promocional: ctx.codigo_promo || null,
          atribucion: payloadAtribucion(),
        };
        if (multi) {
          const edades = (ctx.edades_menores || []).map(Number);
          let edadIndex = 0;
          const titulares = [...holders.querySelectorAll("[data-holder-index]")];
          payload.unidad_ids = opcion.unidad_ids;
          payload.asignaciones = opcion.asignaciones.map((a, i) => {
            const edadesUnidad = edades.slice(edadIndex, edadIndex + a.ninos);
            edadIndex += a.ninos;
            return {
              unidad_id: a.unidad_id,
              adultos: a.adultos,
              ninos: a.ninos,
              edades_menores: edadesUnidad,
              titular: titulares[i]?.value.trim() || f.nombre.value.trim(),
            };
          });
        }
        const res = await apiFetch("/api/public/reservar-senia", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        res.telefono = payload.huesped_telefono;
        res.personas = payload.personas;
        reservaWebCreada = true;
        formularioReservaAbierto = false;
        try {
          if (res.grupo_estadia_id) sessionStorage.setItem("tn_reserva_grupo", JSON.stringify(res));
          else sessionStorage.setItem("tn_reserva_ok", JSON.stringify(res));
        } catch (_) {}
        location.href = res.pagina_seña || "./reserva-sena.html?id=" + encodeURIComponent(res.reserva_id) + "&codigo=" + encodeURIComponent(res.codigo);
      } catch (ex) {
        errEl.hidden = false;
        errEl.textContent =
          (ex.body && ex.body.detail) ||
          "No pudimos bloquear esas fechas. Probá de nuevo o escribinos por WhatsApp.";
        btn.disabled = false;
        btn.textContent = multi ? "Confirmar reserva y ver señas por cabaña" : "Confirmar reserva y ver datos de transferencia";
      }
    };
  }

  function wireTarjetas(root, ctx, data, fromHero) {
    initCarousels(root);
    const opciones = data.opciones || [];
    root.querySelectorAll("[data-reservar]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const idx = Number(btn.getAttribute("data-reservar"));
        const o = opciones[idx];
        if (!o || !o.disponible) return;
        abrirModalReserva(o, ctx);
      });
    });
    root.querySelectorAll(".cotiza-btn-min-aceptar").forEach(function (btn) {
      btn.addEventListener("click", function () {
        void ejecutarCotizacion({
          fromHero: fromHero,
          forzarFechas: {
            check_in: btn.getAttribute("data-min-in"),
            check_out: btn.getAttribute("data-min-out"),
          },
        });
      });
    });
    root.querySelectorAll(".cotiza-btn-min-otras").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const inEl = fromHero ? heroForm.querySelector('[name="checkin"]') : checkIn;
        if (inEl) inEl.focus();
      });
    });
  }

  async function cotizarOpciones(payload) {
    return apiFetch("/api/public/cotizar-opciones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  async function ejecutarCotizacion(opts) {
    const fromHero = opts && opts.fromHero;
    const forzarFechas = opts && opts.forzarFechas;

    const inEl = fromHero ? heroForm.querySelector('[name="checkin"]') : checkIn;
    const outEl = fromHero ? heroForm.querySelector('[name="checkout"]') : checkOut;

    let checkInStr = inEl.value;
    let checkOutStr = outEl.value;
    if (forzarFechas?.check_in && forzarFechas?.check_out) {
      checkInStr = forzarFechas.check_in;
      checkOutStr = forzarFechas.check_out;
      inEl.value = checkInStr;
      outEl.value = checkOutStr;
    }

    const ci = parseYmd(checkInStr);
    const co = parseYmd(checkOutStr);
    const noches = Math.round((co.getTime() - ci.getTime()) / 86400000);
    if (!Number.isFinite(noches) || noches <= 0) {
      const err = "Revisá fechas: la salida tiene que ser después del ingreso.";
      if (fromHero && heroResultado) {
        heroResultado.hidden = false;
        heroResultado.className = "hero-cotiza-result err";
        heroResultado.textContent = err;
      } else if (resultado) {
        resultado.hidden = false;
        resultado.className = "result err";
        resultado.textContent = err;
      }
      return;
    }

    const { adultos, ninos } = leerAdultosNinos(fromHero);
    const grupo = leerGrupo(fromHero);
    let grupoFiltro = grupo === "todas" ? null : grupo;
    const capacidadPorGrupo = { "grupo-alpinas": 4, "suite-4": 3, "suite-5": 3 };
    if (grupoFiltro && adultos + ninos > (capacidadPorGrupo[grupoFiltro] || Infinity)) {
      // Una propuesta compartida por WhatsApp se puede editar. Si cambia el grupo
      // y supera su capacidad, volver a mostrar automáticamente las alternativas válidas.
      grupoFiltro = null;
    }
    const quien = leerNombre(fromHero);
    const codigoPromo = leerCodigoPromo(fromHero);
    const edadesMenores = leerEdadesMenores(fromHero);

    const targetResult = fromHero ? heroResultado : resultado;
    const targetAcciones = fromHero ? null : acciones;

    if (targetResult) {
      targetResult.hidden = false;
      targetResult.className = fromHero ? "hero-cotiza-result" : "result";
      targetResult.textContent = "Consultando calendario y tarifas…";
    }
    if (targetAcciones) targetAcciones.innerHTML = "";

    let data;
    try {
      data = await cotizarOpciones({
        check_in: checkInStr,
        check_out: checkOutStr,
        adultos,
        ninos,
        grupo_filtro: grupoFiltro,
        codigo_promocional: codigoPromo || null,
        atribucion: payloadAtribucion(),
      });
    } catch (_) {
      if (targetResult) {
        targetResult.className = (fromHero ? "hero-cotiza-result " : "result ") + "err";
        targetResult.innerHTML =
          "<strong>No pudimos consultar el calendario.</strong> Probá de nuevo en un minuto o escribinos por WhatsApp.";
      }
      return;
    }

    const senaPct = (motorConfig && motorConfig.reglas && motorConfig.reglas.sena_pct) || 50;
    const cfg = reservaWebCfg();
    const ctx = {
      nombre: quien,
      email: leerEmail(fromHero),
      telefono: leerTelefono(fromHero),
      check_in: checkInStr,
      check_out: checkOutStr,
      adultos,
      ninos,
      edades_menores: edadesMenores,
      codigo_promo: codigoPromo,
      noches: data.noches,
    };
    lastContext = ctx;

    let html = "";
    if (data.propuesta_estadia_minima && !data.disponible_alguna) {
      const p = data.propuesta_estadia_minima;
      html += `<div class="cotiza-min-global" role="alert">`;
      html += `<p class="cotiza-min-stay-title"><strong>Estadía mínima requerida</strong></p>`;
      html += `<p class="muted">Para estas fechas tenemos una estadía mínima de ${escapeHtml(String(p.min_noches || ""))} noches.</p>`;
      html += `<p class="muted">Podés mantener tu fecha de ingreso y extender tu salida hasta el ${fmtFechaAr(p.check_out)}.</p>`;
      html += `<p class="cotiza-sug-resumen">Nueva propuesta: ingreso ${fmtFechaAr(p.check_in)} · salida ${fmtFechaAr(p.check_out)} · ${escapeHtml(String(p.noches || p.min_noches))} noches</p>`;
      html += `<p class="muted"><strong>¿Cómo querés continuar?</strong></p>`;
      html += `<div class="cotiza-min-actions">`;
      html += `<button type="button" class="btn btn-primary cotiza-btn-min-aceptar" data-min-in="${p.check_in}" data-min-out="${p.check_out}">Aceptar estas fechas</button>`;
      html += `<button type="button" class="btn btn-secondary cotiza-btn-min-otras">Elegir otras fechas</button>`;
      html += `</div></div>`;
    }
    const avisoCupon = (data.opciones || []).map((o) => o && o.cotizacion && o.cotizacion.cupon_aviso).find(Boolean);
    const errorCupon = (data.opciones || []).map((o) => o && o.codigo_error).find(Boolean);
    if (errorCupon) html += `<p class="muted">${escapeHtml(errorCupon)}</p>`;
    else if (avisoCupon && !data.disponible_alguna) html += `<p class="muted">${escapeHtml(avisoCupon)}</p>`;
    html += `<p class="cotiza-beneficio-banner">${escapeHtml(cfg.beneficio_badge)}</p>`;

    if (data.disponible_alguna) {
      const disponibles = (data.opciones || []).filter((o) => o.disponible && o.cotizacion);
      const opcionesMulticabana = disponibles.filter((o) => String(o.grupo_id || "").startsWith("grupo-multicabana-"));
      const opcionesAMostrar = opcionesMulticabana.length ? opcionesMulticabana : disponibles;
      if (!opcionesMulticabana.length && opcionesAMostrar.length > 1) {
        html += `<p class="cotiza-lead"><strong>Estos son los alojamientos disponibles para tu estadía</strong></p>`;
      }
      opcionesAMostrar.forEach(function (o, i) {
        html += renderTarjeta(o, ctx, senaPct, i);
      });
      if (targetResult) targetResult.className = fromHero ? "hero-cotiza-result ok" : "result ok";
    } else {
      html += `<p class="cotiza-lead"><strong>No hay lugar</strong> para esas fechas.</p>`;
      (data.opciones || []).forEach(function (o, i) {
        html += renderTarjeta(o, ctx, senaPct, i);
      });
      if (data.alternativa) {
        const alt = data.alternativa;
        html += `<div class="cotiza-alternativa"><strong>Cerca de lo que pediste:</strong> ${escapeHtml(alt.mensaje || "")}</div>`;
        html += `<button type="button" class="btn btn-secondary cotiza-btn-alt" data-alt-in="${alt.check_in}" data-alt-out="${alt.check_out}">Cotizar ${fmtFechaAr(alt.check_in)} → ${fmtFechaAr(alt.check_out)}</button>`;
      }
      if (targetResult) targetResult.className = fromHero ? "hero-cotiza-result warn" : "result warn";
    }

    if (targetResult) {
      targetResult.innerHTML = html;
      wireTarjetas(targetResult, ctx, data, fromHero);
      targetResult.querySelectorAll(".cotiza-btn-alt").forEach(function (btn) {
        btn.addEventListener("click", function () {
          inEl.value = btn.getAttribute("data-alt-in");
          outEl.value = btn.getAttribute("data-alt-out");
          void ejecutarCotizacion({ fromHero: fromHero });
        });
      });
    }
  }

  if (form && checkIn && checkOut) {
    if (unidad) poblarSelectGrupos(unidad);
    configurarFechasMinimas(checkIn, checkOut);
    aplicarFechasDesdeUrl(checkIn, checkOut);
    if (codigoParam) {
      const caja = form.querySelector('[name="codigo_promo"]');
      if (caja && !caja.value) caja.value = codigoParam;
    }
    if (adultosParam && adultosEl) adultosEl.value = adultosParam;
    if (ninosParam && ninosEl) ninosEl.value = ninosParam;
    if (personasParam && !adultosParam && adultosEl) adultosEl.value = personasParam;
    if (nombreParam && nombre) nombre.value = decodeURIComponent(nombreParam);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (codigoParam && (!checkIn.value || !checkOut.value || checkOut.value <= checkIn.value)) {
        if (resultado) {
          resultado.hidden = false;
          resultado.className = "result err";
          resultado.textContent = "Elegí primero el ingreso y después la salida en el calendario para ver tu beneficio y los precios.";
        }
        voucherCalendar?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      if (simularVoucher) {
        if (resultado) {
          resultado.hidden = false;
          resultado.className = "result err";
          resultado.textContent = "Esta es una simulación. El código TN-SIMULACION no sirve para reservar ni hacer pagos.";
        }
        return;
      }
      void ejecutarCotizacion({});
    });
    if (ninosEl) {
      ninosEl.addEventListener("change", function () {
        syncEdadesNinosContainer(false);
      });
      syncEdadesNinosContainer(false);
    }
  }

  async function mostrarExplicacionVoucher() {
    if (!codigoParam || !voucherDialog) return;
    document.body.classList.add("is-voucher");
    if (voucherTitle) voucherTitle.textContent = "Tu regalo de Terra Natura";
    if (voucherIntro) voucherIntro.textContent = "Elegí tus fechas y quiénes viajan. Te mostramos el precio con tu beneficio antes de confirmar.";
    voucherDialog.hidden = false;
    document.body.style.overflow = "hidden";
    if (simularVoucher && voucherSimulationNotice) voucherSimulationNotice.hidden = false;
    if (simularVoucher) {
      const quoteButton = form?.querySelector('button[type="submit"]');
      if (quoteButton) {
        quoteButton.disabled = true;
        quoteButton.textContent = "Simulación: no se puede reservar";
      }
    }
    if (voucherContinue) {
      voucherContinue.addEventListener("click", function () {
        voucherDialog.hidden = true;
        document.body.style.overflow = "";
        if (voucherCalendar) voucherCalendar.hidden = false;
        vcInit();
        form?.scrollIntoView({ behavior: "smooth", block: "start" });
        window.setTimeout(function () { vcNext?.focus({ preventScroll: true }); }, 350);
      }, { once: true });
    }
    try {
      let info;
      if (simularVoucher) {
        let fid = {};
        try {
          const guia = await apiFetch("/api/public/guia-experiencia");
          fid = guia?.fidelizacion && typeof guia.fidelizacion === "object" ? guia.fidelizacion : {};
        } catch (_) {}
        info = {
          valido: true,
          simulado: true,
          estado: "simulación",
          codigo: "TN-SIMULACION",
          beneficiario: "María Ejemplo",
          vence_en: "2027-06-30",
          promociones_vigentes: fid.promociones_vigentes || "Temporada baja: en finde común, 2 noches con la segunda al 50 % o 3 noches pagando 2; de domingo a viernes, 5 noches pagando 3. En feriados o fines de semana largos, 15 % de descuento total.",
          dias_uso: fid.voucher_dias_uso || "Temporada baja: fines de semana comunes o de domingo a viernes, según la cantidad de noches. En feriados o fines de semana largos aplica el descuento correspondiente.",
          descuento_pct: Number(fid.descuento_pct) || 15,
        };
      } else {
        info = await apiFetch("/api/public/guia-voucher/" + encodeURIComponent(codigoParam) + "/info");
      }
      voucherInfo = info;
      const vence = info.vence_en ? fmtFechaAr(info.vence_en) : "Consultar vigencia";
      const beneficiario = String(info.beneficiario || "").trim();
      const beneficio = info.promociones_vigentes || (info.descuento_pct ? info.descuento_pct + "% de descuento" : "La promoción vigente para las fechas elegidas.");
      const lineas =
        (beneficiario ? '<p><strong>Para:</strong> ' + escapeHtml(beneficiario) + "</p>" : "") +
        '<p><strong>Tu beneficio:</strong> ' + escapeHtml(beneficio) + "</p>" +
        '<p><strong>Podés usarlo:</strong> ' + escapeHtml(info.dias_uso || "Consultá disponibilidad para las fechas que elijas.") + "</p>" +
        '<p><strong>' + (info.simulado ? "Vencimiento de ejemplo:" : "Válido hasta:") + '</strong> ' + escapeHtml(vence) + "</p>" +
        '<p><strong>Código:</strong> ' + escapeHtml(info.codigo || codigoParam) + "</p>";
      if (voucherCard) {
        voucherCard.hidden = false;
        voucherCard.innerHTML = (info.simulado ? '<p><strong>VISTA DE SIMULACIÓN · NO ES UN VOUCHER REAL</strong></p>' : "") + '<h2>🎁 Tu beneficio Terra Natura</h2>' + lineas;
      }
      if (!info.valido) {
        voucherSummary.textContent = info.estado === "inexistente"
          ? "No pudimos encontrar este regalo con el código recibido. Escribinos y te ayudamos."
          : "Este beneficio está " + (info.estado || "no vigente") + ". Escribinos y lo revisamos.";
        voucherDetail.innerHTML = lineas;
        return;
      }
      voucherSummary.textContent = (beneficiario ? beneficiario + ", este regalo es para vos. " : "Este regalo es para vos. ") + "Así podés aprovecharlo:";
      voucherDetail.innerHTML = (info.simulado ? '<p><strong>VISTA DE SIMULACIÓN · NO ES UN VOUCHER REAL</strong></p>' : "") + lineas;
    } catch (_) {
      voucherSummary.textContent = "No pudimos cargar los detalles del regalo. Tu código queda cargado; escribinos antes de confirmar para revisar el beneficio.";
      voucherDetail.innerHTML = '<p><strong>Código:</strong> ' + escapeHtml(codigoParam) + "</p>";
      if (voucherCard) {
        voucherCard.hidden = false;
        voucherCard.innerHTML = '<h2>🎁 Tu regalo Terra Natura</h2><p>Estamos teniendo un problema para mostrar el beneficio. Conservamos tu código: <strong>' + escapeHtml(codigoParam) + "</strong>.</p>";
      }
    }
  }

  if (heroForm) {
    const heroIn = heroForm.querySelector('[name="checkin"]');
    const heroOut = heroForm.querySelector('[name="checkout"]');
    const heroNinos = heroForm.querySelector('[name="ninos"]');
    if (heroNinos) {
      heroNinos.addEventListener("change", function () {
        syncEdadesNinosContainer(true);
      });
      syncEdadesNinosContainer(true);
    }
    const heroGrupo = heroForm.querySelector('[name="grupo"]');
    if (heroGrupo) poblarSelectGrupos(heroGrupo);
    if (heroIn && heroOut) {
      configurarFechasMinimas(heroIn, heroOut);
      aplicarFechasDesdeUrl(heroIn, heroOut);
    }
    const cotBtn = heroForm.querySelector('button[type="submit"]');
    if (cotBtn) cotBtn.classList.add("btn-cotizar-accent");
    heroForm.addEventListener("submit", function (e) {
      e.preventDefault();
      void ejecutarCotizacion({ fromHero: true });
    });
  }

  document.querySelectorAll(".nav-cta-reservar").forEach(function (a) {
    a.setAttribute("href", "./reservar.html");
  });

  if (codigoParam) void mostrarExplicacionVoucher();
  cargarConfig().then(function () {
    if (autoCotizar && !codigoParam && form && checkIn?.value && checkOut?.value) {
      void ejecutarCotizacion({});
    }
  });
})();
