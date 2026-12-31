(() => {
  const previewNotice = document.querySelector("#preview-notice");
  if (previewNotice && new URLSearchParams(location.search).get("revision") === "1") {
    previewNotice.hidden = false;
  }
  const API = location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "http://127.0.0.1:8000"
    : "https://api.alpinasterranatura.com.ar";
  const csrfKey = "tn_saas_csrf";
  const forms = {
    login: document.querySelector("#login-form"),
    register: document.querySelector("#register-form"),
    forgot: document.querySelector("#forgot-form"),
    reset: document.querySelector("#reset-form"),
  };
  const notice = document.querySelector("#notice");
  const switcher = document.querySelector(".switcher");
  let view = "login";

  function showNotice(text, error = false) {
    notice.textContent = text;
    notice.hidden = !text;
    notice.classList.toggle("error", error);
  }

  function setView(next) {
    view = next;
    for (const [key, form] of Object.entries(forms)) form.hidden = key !== next;
    document.querySelector("#organization-view").hidden = true;
    switcher.hidden = next === "forgot" || next === "reset";
    document.querySelector("#title").textContent = next === "register" ? "Creá el espacio de tu alojamiento" : next === "forgot" ? "Recuperá tu acceso" : next === "reset" ? "Elegí una contraseña nueva" : "Todo tu alojamiento, en un solo lugar";
    document.querySelector("#subtitle").textContent = next === "register" ? "Empezá con tus datos. Después vas a poder configurar las unidades e importar tu información." : next === "login" ? "Ingresá para continuar con la gestión de tu establecimiento." : "";
    document.querySelector("#switch-copy").textContent = next === "register" ? "¿Ya tenés una cuenta?" : "¿Todavía no tenés una cuenta?";
    document.querySelector("#switch-view").textContent = next === "register" ? "Ingresar" : "Crear cuenta";
    showNotice("");
  }

  async function request(path, body, csrf = false, method = undefined) {
    const headers = { "Content-Type": "application/json" };
    if (csrf) headers["X-SaaS-CSRF"] = sessionStorage.getItem(csrfKey) || "";
    const response = await fetch(`${API}/api/saas/auth${path}`, {
      method: method || (body === undefined ? "GET" : "POST"),
      credentials: "include",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || data.message || "No pudimos completar la solicitud.");
    return data;
  }

  function submit(form, fn) {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector("button[type=submit]");
      button.disabled = true;
      const data = Object.fromEntries(new FormData(form).entries());
      try { await fn(data); }
      catch (error) { showNotice(error instanceof Error ? error.message : "No pudimos conectar con el servidor.", true); }
      finally { button.disabled = false; }
    });
  }

  async function showOrganizations(session) {
    for (const form of Object.values(forms)) form.hidden = true;
    switcher.hidden = true;
    document.querySelector("#organization-view").hidden = false;
    document.querySelector("#title").textContent = "Elegí tu alojamiento";
    document.querySelector("#subtitle").textContent = "Tu usuario solo puede entrar a las organizaciones a las que fue invitado.";
    document.querySelector("#welcome").textContent = `Hola, ${session.user.display_name}.`;
    const list = document.querySelector("#organizations");
    list.replaceChildren();
    list.hidden = false;
    document.querySelector("#setup-form").hidden = true;
    if (!session.organizations.length) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "No hay alojamientos activos asociados a esta cuenta todavía.";
      list.append(p);
      return;
    }
    if (session.active_organization_id) {
      await openOrganizationSetup();
      return;
    }
    for (const org of session.organizations) {
      const button = document.createElement("button");
      button.className = "org-choice";
      button.type = "button";
      const details = document.createElement("span");
      const name = document.createElement("strong");
      const role = document.createElement("small");
      name.textContent = org.name;
      role.textContent = `${org.slug} · ${org.role}`;
      details.append(name, role);
      const action = document.createElement("span");
      action.textContent = "Abrir →";
      button.append(details, action);
      button.addEventListener("click", async () => {
        try {
          await request("/select-organization", { organization_id: org.id }, true);
          await openOrganizationSetup();
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No pudimos abrir la organización.", true);
        }
      });
      list.append(button);
    }
  }

  async function openOrganizationSetup() {
    const profile = await request("/organization/current");
    const list = document.querySelector("#organizations");
    const form = document.querySelector("#setup-form");
    list.hidden = true;
    form.hidden = false;
    document.querySelector("#import-section").hidden = false;
    document.querySelector("#billing-section").hidden = false;
    document.querySelector("#channels-section").hidden = false;
    document.querySelector("#operations-section").hidden = false;
    for (const [key, value] of Object.entries(profile)) {
      const input = form.elements.namedItem(key);
      if (input && "value" in input) input.value = value ?? "";
    }
    const profileReady = Boolean(profile.profile_setup_completed);
    document.querySelector("#profile-step").open = !profileReady;
    document.querySelector("#channels-step").open = profileReady && !profile.channel_setup_completed;
    document.querySelector("#import-step").open = profileReady && Boolean(profile.channel_setup_completed);
    document.querySelector("#billing-step").open = false;
    const channelForm = document.querySelector("#channels-form");
    const configured = Array.isArray(profile.channel_preferences) ? profile.channel_preferences : [];
    for (const provider of ["booking", "airbnb"]) {
      const channel = configured.find((item) => item.provider === provider && item.enabled !== false);
      channelForm.elements.namedItem(`${provider}_enabled`).checked = Boolean(channel);
      channelForm.elements.namedItem(`${provider}_mode`).value = channel?.mode || "ical";
    }
    const otherChannels = configured.filter((item) => item.provider === "other" && item.enabled !== false);
    channelForm.elements.namedItem("other_enabled").checked = otherChannels.length > 0;
    channelForm.elements.namedItem("other_mode").value = otherChannels[0]?.mode || "ical";
    channelForm.elements.namedItem("other_names").value = otherChannels.map((item) => item.name).join("\n");
    refreshChannelHelp();
    document.querySelector("#title").textContent = profile.name;
    document.querySelector("#subtitle").textContent = "Configurá los datos básicos de tu alojamiento.";
    showNotice("El espacio ya está creado. Completá o corregí estos datos; tus reservas no se modifican.");
    await loadBillingOverview();
    await loadOperations();
  }

  async function loadBillingOverview() {
    const target = document.querySelector("#billing-result");
    target.replaceChildren();
    let response;
    let data;
    try {
      response = await fetch(`${API}/api/saas/billing/overview`, { credentials: "include" });
      data = await response.json().catch(() => ({}));
    } catch {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = "No pudimos cargar los planes ahora. Tu configuración quedó guardada; podés volver a intentar más tarde.";
      target.append(note);
      return;
    }
    if (!response.ok) {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = data.detail || "La información del plan estará disponible cuando se termine de configurar este espacio.";
      target.append(note);
      return;
    }
    const formatMoney = (amount, currency) => {
      try { return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(amount)); }
      catch { return `${currency} ${amount}`; }
    };
    const formatDate = (value) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(value)) : "—";

    if (data.subscription) {
      const summary = document.createElement("div");
      summary.className = "billing-summary";
      const title = document.createElement("strong");
      title.textContent = `${data.subscription.plan_name} · ${data.subscription.status}`;
      const validity = document.createElement("div");
      validity.textContent = `Vigencia hasta ${formatDate(data.subscription.period_end)}.`;
      summary.append(title, validity);
      target.append(summary);
    }
    if (data.pending_payment) {
      const pending = document.createElement("div");
      pending.className = "billing-pending";
      pending.append(document.createTextNode("Tenés un pago anual pendiente. "));
      if (data.pending_payment.checkout_url) {
        const link = document.createElement("a");
        link.href = data.pending_payment.checkout_url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Continuar a Mercado Pago";
        pending.append(link);
      } else {
        pending.append(document.createTextNode("Estamos preparando el enlace; actualizá esta pantalla en unos minutos."));
      }
      target.append(pending);
    }
    if (data.payment_history?.length) {
      const history = document.createElement("div");
      history.className = "billing-summary";
      const title = document.createElement("strong");
      title.textContent = "Pagos del software";
      history.append(title);
      const stateNames = { approved: "Aprobado", pending: "Pendiente", creating: "Preparando", provider_error: "No iniciado", rejected: "Rechazado", cancelled: "Cancelado", refunded: "Reintegrado", charged_back: "Desconocido por el banco" };
      for (const item of data.payment_history.slice(0, 10)) {
        const line = document.createElement("div");
        const period = item.period_end ? ` · vigencia ${formatDate(item.period_start)}–${formatDate(item.period_end)}` : "";
        line.textContent = `${formatDate(item.created_at)} · ${item.plan_name} · ${formatMoney(item.amount, item.currency_code)} · ${stateNames[item.status] || item.status}${period}`;
        history.append(line);
      }
      target.append(history);
    }
    if (!data.plans?.length) {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = "Todavía no hay un plan anual publicado para este espacio. No se generará ningún cobro.";
      target.append(note);
      return;
    }
    if (!data.checkout_available) {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = "El plan se habilitará para contratar cuando termine la preparación segura del entorno multiempresa. Por ahora no se puede iniciar ningún cobro.";
      target.append(note);
    }
    for (const plan of data.plans) {
      const card = document.createElement("article");
      card.className = "billing-plan";
      const name = document.createElement("strong");
      name.textContent = `${plan.name} · ${formatMoney(plan.amount, plan.currency_code)} por año`;
      const limits = document.createElement("span");
      limits.textContent = `${plan.max_units ? `${plan.max_units} unidades` : "Unidades sin límite indicado"} · ${plan.max_users ? `${plan.max_users} usuarios` : "Usuarios sin límite indicado"}`;
      card.append(name, limits);
      const features = Object.values(plan.features || {}).filter((value) => typeof value === "string" && value.trim());
      if (features.length) {
        const featureList = document.createElement("span");
        featureList.textContent = features.join(" · ");
        card.append(featureList);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.disabled = !data.checkout_available || Boolean(data.pending_payment);
      button.textContent = data.subscription?.status === "active" ? "Renovar por un año" : "Contratar por un año";
      button.addEventListener("click", async () => {
        if (!window.confirm(`Vas a contratar ${plan.name} por ${formatMoney(plan.amount, plan.currency_code)} durante un año. No hay renovación automática. ¿Continuar?`)) return;
        button.disabled = true;
        try {
          const checkout = await fetch(`${API}/api/saas/billing/checkout`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json", "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" },
            body: JSON.stringify({ plan_code: plan.code, idempotency_key: crypto.randomUUID() }),
          });
          const result = await checkout.json().catch(() => ({}));
          if (!checkout.ok) throw new Error(result.detail || "No se pudo iniciar el pago anual.");
          location.assign(result.checkout_url);
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo iniciar el pago anual.", true);
          button.disabled = false;
        }
      });
      card.append(button);
      target.append(card);
    }
  }

  async function operationsRequest(path, body, method = "GET") {
    const response = await fetch(`${API}/api/saas/operations${path}`, {
      method,
      credentials: "include",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(method === "GET" ? {} : { "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "No pudimos abrir las operaciones del PMS.");
    return data;
  }

  function localDateValue(value) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  function formatOperationDate(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("es-AR", { dateStyle: "medium" }).format(new Date(`${value}T12:00:00`));
  }

  function formatOperationMoney(amount, currency) {
    try { return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(amount || 0)); }
    catch { return `${currency || "ARS"} ${amount || 0}`; }
  }

  async function loadOperations() {
    const noticeTarget = document.querySelector("#operations-result");
    const workspace = document.querySelector("#operations-workspace");
    noticeTarget.replaceChildren();
    workspace.hidden = true;
    try {
      const data = await operationsRequest("/overview");
      renderOperations(data);
      workspace.hidden = false;
    } catch (error) {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = error instanceof Error ? error.message : "El PMS operativo se habilita después de preparar el aislamiento del alojamiento.";
      noticeTarget.append(note);
    }
  }

  function renderOperations(data) {
    const indicators = document.querySelector("#operations-indicators");
    indicators.replaceChildren();
    const stats = [
      ["Unidades", data.indicators.units],
      ["Disponibles", data.indicators.available_units],
      ["Llegadas hoy", data.indicators.arrivals_today],
      ["Salidas hoy", data.indicators.departures_today],
      ["Ocupadas hoy", data.indicators.occupied_today],
    ];
    for (const [label, value] of stats) {
      const card = document.createElement("div");
      card.className = "operations-indicator";
      const strong = document.createElement("strong");
      strong.textContent = String(value ?? 0);
      const small = document.createElement("span");
      small.textContent = label;
      card.append(strong, small);
      indicators.append(card);
    }

    const unitList = document.querySelector("#unit-list");
    unitList.replaceChildren();
    const reservationUnit = document.querySelector("#reservation-form").elements.namedItem("unit_id");
    reservationUnit.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Elegí una unidad";
    reservationUnit.append(placeholder);
    for (const unit of data.units) {
      const item = document.createElement("article");
      item.className = "unit-row";
      const details = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = unit.name;
      const info = document.createElement("small");
      info.textContent = `${unit.type} · hasta ${unit.capacity} personas${unit.price_per_night ? ` · ${formatOperationMoney(unit.price_per_night, "ARS")}/noche` : ""} · ${unit.active ? "Activa" : "Pausada"}`;
      details.append(name, info);
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "text-button";
      toggle.textContent = unit.active ? "Pausar" : "Activar";
      toggle.addEventListener("click", async () => {
        toggle.disabled = true;
        try {
          await operationsRequest(`/units/${encodeURIComponent(unit.id)}`, { active: !unit.active }, "PATCH");
          await loadOperations();
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo cambiar el estado de la unidad.", true);
        } finally { toggle.disabled = false; }
      });
      item.append(details, toggle);
      const editor = document.createElement("details");
      editor.className = "unit-editor";
      const summary = document.createElement("summary");
      summary.textContent = "Editar";
      const editForm = document.createElement("form");
      editForm.className = "unit-edit-form";
      const editFields = [
        ["name", "Nombre", "text", unit.name],
        ["type", "Tipo", "text", unit.type],
        ["capacity", "Capacidad", "number", unit.capacity],
        ["price_per_night", "Precio por noche", "number", unit.price_per_night ?? ""],
      ];
      for (const [fieldName, labelText, inputType, value] of editFields) {
        const label = document.createElement("label");
        label.textContent = labelText;
        const input = document.createElement("input");
        input.name = fieldName;
        input.type = inputType;
        input.value = value;
        if (fieldName === "capacity") { input.min = "1"; input.max = "50"; }
        if (fieldName === "price_per_night") { input.min = "0"; input.step = "0.01"; }
        if (fieldName !== "price_per_night") input.required = true;
        label.append(input);
        editForm.append(label);
      }
      const saveEdit = document.createElement("button");
      saveEdit.type = "submit";
      saveEdit.textContent = "Guardar cambios";
      editForm.append(saveEdit);
      editForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const editButton = editForm.querySelector("button[type=submit]");
        const patch = Object.fromEntries(new FormData(editForm).entries());
        patch.capacity = Number(patch.capacity);
        patch.price_per_night = patch.price_per_night === "" ? null : Number(patch.price_per_night);
        editButton.disabled = true;
        try {
          await operationsRequest(`/units/${encodeURIComponent(unit.id)}`, patch, "PATCH");
          await loadOperations();
          showNotice("Unidad actualizada. Su capacidad y estado se respetan al revisar nuevas reservas.");
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo editar la unidad.", true);
        } finally { editButton.disabled = false; }
      });
      editor.append(summary, editForm);
      item.append(editor);
      unitList.append(item);
      if (unit.bookable) {
        const option = document.createElement("option");
        option.value = unit.id;
        option.textContent = `${unit.name} · hasta ${unit.capacity}`;
        reservationUnit.append(option);
      }
    }

    const reservationList = document.querySelector("#reservation-list");
    reservationList.replaceChildren();
    if (!data.reservations.length) {
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = "No hay reservas en este período todavía.";
      reservationList.append(empty);
    }
    for (const reservation of data.reservations) {
      const item = document.createElement("article");
      item.className = "reservation-row";
      const name = document.createElement("strong");
      name.textContent = reservation.guest_name;
      const dates = document.createElement("span");
      dates.textContent = `${reservation.unit_name || "Unidad"} · ${formatOperationDate(reservation.check_in)} → ${formatOperationDate(reservation.check_out)} · ${reservation.nights} noches`;
      const details = document.createElement("small");
      details.textContent = `${reservation.people} personas · ${reservation.status === "confirmada" ? "Confirmada" : "Pendiente de seña"} · ${formatOperationMoney(reservation.total, reservation.currency)}`;
      item.append(name, dates, details);
      reservationList.append(item);
    }
  }

  document.querySelector("#unit-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    const values = Object.fromEntries(new FormData(form).entries());
    values.capacity = Number(values.capacity);
    if (values.price_per_night === "") delete values.price_per_night;
    else values.price_per_night = Number(values.price_per_night);
    button.disabled = true;
    try {
      await operationsRequest("/units", values, "POST");
      form.reset();
      form.elements.namedItem("capacity").value = "2";
      await loadOperations();
      showNotice("Unidad agregada a este alojamiento.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "No se pudo agregar la unidad.", true);
    } finally { button.disabled = false; }
  });

  document.querySelector("#reservation-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    const values = Object.fromEntries(new FormData(form).entries());
    for (const key of ["adults", "minors"]) values[key] = Number(values[key]);
    if (values.total === "") delete values.total;
    else values.total = Number(values.total);
    values.currency = values.currency.toUpperCase();
    button.disabled = true;
    try {
      await operationsRequest("/reservations", values, "POST");
      const arrival = form.elements.namedItem("check_in").value;
      const departure = form.elements.namedItem("check_out").value;
      form.reset();
      form.elements.namedItem("adults").value = "1";
      form.elements.namedItem("minors").value = "0";
      form.elements.namedItem("currency").value = "ARS";
      form.elements.namedItem("check_in").value = arrival;
      form.elements.namedItem("check_out").value = departure;
      await loadOperations();
      showNotice("Reserva guardada. El calendario se revisó antes de confirmar la disponibilidad.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "No se pudo guardar la reserva.", true);
    } finally { button.disabled = false; }
  });

  const expenseForm = document.querySelector("#expense-form");
  expenseForm.elements.namedItem("fecha").value = localDateValue(new Date());
  expenseForm.elements.namedItem("crear_regla").addEventListener("change", (event) => {
    expenseForm.elements.namedItem("periodicidad").disabled = !event.currentTarget.checked;
  });
  expenseForm.elements.namedItem("periodicidad").disabled = true;
  expenseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = expenseForm.querySelector("button[type=submit]");
    const values = Object.fromEntries(new FormData(expenseForm).entries());
    values.monto = Number(values.monto);
    values.crear_regla = expenseForm.elements.namedItem("crear_regla").checked;
    button.disabled = true;
    try {
      await operationsRequest("/expenses", values, "POST");
      expenseForm.reset();
      expenseForm.elements.namedItem("fecha").value = localDateValue(new Date());
      expenseForm.elements.namedItem("periodicidad").disabled = true;
      await loadExpenseWorkspace(document.querySelector("#expense-budget-form").elements.namedItem("mes").value || currentMonthValue());
      showNotice("Gasto guardado en este alojamiento.");
    } catch (error) { showNotice(error instanceof Error ? error.message : "No se pudo guardar el gasto.", true); }
    finally { button.disabled = false; }
  });

  const expensePdf = document.querySelector("#expense-pdf");
  expensePdf.addEventListener("change", async () => {
    const file = expensePdf.files?.[0];
    if (!file) return;
    expensePdf.disabled = true;
    try {
      if (file.size > 20_000_000) throw new Error("El PDF supera los 20 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
      const preview = await operationsRequest("/expenses/statement-preview", { pdf_base64: btoa(binary) }, "POST");
      renderStatementPreview(preview);
      showNotice("Revisá los movimientos. El PDF no queda guardado y nada se registra hasta que confirmes.");
    } catch (error) { showNotice(error instanceof Error ? error.message : "No se pudo leer el resumen PDF.", true); }
    finally { expensePdf.disabled = false; expensePdf.value = ""; }
  });

  const expenseMpCsv = document.querySelector("#expense-mp-csv");
  expenseMpCsv.addEventListener("change", async () => {
    const file = expenseMpCsv.files?.[0];
    if (!file) return;
    expenseMpCsv.disabled = true;
    try {
      if (file.size > 20_000_000) throw new Error("El CSV supera los 20 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
      const preview = await operationsRequest("/expenses/statement-preview", { pdf_base64: btoa(binary), format: "mercadopago_withdrawals_csv" }, "POST");
      renderStatementPreview(preview);
      showNotice("Revisá las transferencias. Todavía no se registró ninguna.");
    } catch (error) { showNotice(error instanceof Error ? error.message : "No se pudo leer el CSV de Mercado Pago.", true); }
    finally { expenseMpCsv.disabled = false; expenseMpCsv.value = ""; }
  });

  const budgetForm = document.querySelector("#expense-budget-form");
  budgetForm.elements.namedItem("mes").value = currentMonthValue();
  budgetForm.elements.namedItem("mes").addEventListener("change", async (event) => {
    try { await loadExpenseWorkspace(event.currentTarget.value || currentMonthValue()); }
    catch (error) { showNotice(error instanceof Error ? error.message : "No se pudo abrir el presupuesto.", true); }
  });
  budgetForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = budgetForm.querySelector("button[type=submit]");
    const values = Object.fromEntries(new FormData(budgetForm).entries());
    values.monto_base_ars = Number(values.monto_base_ars);
    values.inflacion_pct = Number(values.inflacion_pct);
    button.disabled = true;
    try {
      await operationsRequest("/expenses/budgets", values, "PUT");
      await loadExpenseWorkspace(values.mes);
      showNotice("Presupuesto guardado para el rubro y el mes elegidos.");
    } catch (error) { showNotice(error instanceof Error ? error.message : "No se pudo guardar el presupuesto.", true); }
    finally { button.disabled = false; }
  });

  const reservationForm = document.querySelector("#reservation-form");
  document.querySelector("#open-units-setup").addEventListener("click", () => {
    const step = document.querySelector("#operations-step");
    step.open = true;
    step.scrollIntoView({ behavior: "smooth", block: "start" });
    document.querySelector("#unit-form").scrollIntoView({ behavior: "smooth", block: "center" });
  });
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  reservationForm.elements.namedItem("check_in").value = localDateValue(today);
  reservationForm.elements.namedItem("check_out").value = localDateValue(tomorrow);

  submit(forms.login, async (data) => {
    const result = await request("/login", data);
    sessionStorage.setItem(csrfKey, result.csrf_token);
    const session = await request("/session");
    sessionStorage.setItem(csrfKey, session.csrf_token);
    await showOrganizations(session);
  });

  submit(forms.register, async (data) => {
    await request("/register", data);
    forms.register.reset();
    showNotice("Si el correo puede registrarse, te llegará un enlace para verificarlo. Revisá también la carpeta de correo no deseado.");
  });

  submit(forms.forgot, async (data) => {
    await request("/request-password-reset", data);
    forms.forgot.reset();
    showNotice("Si existe una cuenta verificada con ese correo, te llegará un enlace para cambiar la contraseña.");
  });

  submit(forms.reset, async (data) => {
    const token = new URLSearchParams(location.search).get("reset") || "";
    await request("/reset-password", { token, new_password: data.new_password });
    history.replaceState(null, "", location.pathname);
    forms.reset.reset();
    setView("login");
    showNotice("Contraseña actualizada. Ya podés ingresar.");
  });

  submit(document.querySelector("#setup-form"), async (data) => {
    const profile = await request("/organization/current", data, true, "PATCH");
    document.querySelector("#title").textContent = profile.name;
    document.querySelector("#profile-step").open = false;
    document.querySelector("#channels-step").open = true;
    showNotice("Datos del alojamiento guardados. El PMS se habilitará cuando terminemos la activación segura de la cuenta.");
  });

  function channelInstructions(provider, mode) {
    if (mode === "manual") {
      return "No necesitás una integración. Cuando recibas una reserva, la cargás en el PMS y el calendario la toma como propia. Revisá la disponibilidad antes de confirmarla para evitar superposiciones.";
    }
    if (mode === "api") {
      return "La conexión directa no se activa pegando tu contraseña. Requiere que el proveedor de este PMS tenga acceso oficial aprobado, completar sus pruebas y que vos autorices cada alojamiento. Esta opción queda como preparación; hasta que el PMS confirme disponibilidad de la conexión, usá iCal o carga manual.";
    }
    if (provider === "booking") {
      return "Paso a paso: 1) Entrá a la extranet de Booking.com. 2) Abrí la sincronización de calendarios de tu alojamiento. 3) Copiá los enlaces iCal de importar/exportar. 4) En el PMS, asociá cada enlace con la unidad correcta y comprobá la última sincronización. iCal comparte disponibilidad; no trae toda la ficha del huésped, los mensajes ni las tarifas.";
    }
    if (provider === "airbnb") {
      return "Paso a paso: 1) En Airbnb, abrí el calendario del anuncio y Disponibilidad. 2) Entrá en Conectar calendarios. 3) Importá el enlace .ics del PMS y exportá el calendario de Airbnb. 4) Asociá cada enlace a la unidad correcta y comprobá la sincronización. Airbnb informa que refresca calendarios importados periódicamente (puede demorar hasta unas horas); iCal no transfiere mensajes ni tarifas.";
    }
    return "Paso a paso: 1) En la plataforma, buscá Sincronización de calendarios o iCal. 2) Copiá su enlace .ics de importar/exportar. 3) Asociá cada enlace a la unidad correspondiente en el PMS. Si la plataforma no ofrece iCal, usá carga manual hasta disponer de una integración oficial.";
  }

  function refreshChannelHelp() {
    for (const provider of ["booking", "airbnb", "other"]) {
      const mode = document.querySelector(`[name="${provider}_mode"]`).value;
      document.querySelector(`[data-channel-help="${provider}"]`).textContent = channelInstructions(provider, mode);
    }
  }

  for (const select of document.querySelectorAll("#channels-form select")) {
    select.addEventListener("change", refreshChannelHelp);
  }

  document.querySelector("#channels-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    const preferences = [];
    for (const provider of ["booking", "airbnb"]) {
      if (form.elements.namedItem(`${provider}_enabled`).checked) {
        preferences.push({ provider, enabled: true, mode: form.elements.namedItem(`${provider}_mode`).value });
      }
    }
    if (form.elements.namedItem("other_enabled").checked) {
      const names = form.elements.namedItem("other_names").value.split(/[\n,;]+/).map((name) => name.trim()).filter(Boolean);
      if (!names.length) {
        showNotice("Escribí el nombre de la plataforma adicional para guardarla.", true);
        button.disabled = false;
        return;
      }
      for (const name of names) {
        preferences.push({ provider: "other", name, enabled: true, mode: form.elements.namedItem("other_mode").value });
      }
    }
    try {
      await request("/organization/current", { channel_preferences: preferences }, true, "PATCH");
      document.querySelector("#channels-step").open = false;
      document.querySelector("#import-step").open = true;
      showNotice("Canales guardados. El asistente conserva tu selección; cada conexión se habilita después de completar sus pasos y comprobarla.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "No pudimos guardar los canales.", true);
    } finally { button.disabled = false; }
  });

  const importFieldLabels = {
    guests: { name: "Nombre", phone: "Teléfono", email: "Correo", dni: "DNI", address: "Domicilio", locality: "Localidad", province: "Provincia", country: "País" },
    reservations: { guest_name: "Huésped", guest_phone: "Teléfono", unit: "Unidad", check_in: "Entrada", check_out: "Salida", total: "Total", adults: "Adultos", minors: "Menores", source: "Origen", external_id: "Código externo", status: "Estado", currency: "Moneda" },
  };

  const importTemplates = {
    guests: {
      filename: "plantilla-huespedes.csv",
      headers: ["Nombre y apellido", "Teléfono", "Correo", "DNI", "Domicilio", "Localidad", "Provincia", "País"],
    },
    reservations: {
      filename: "plantilla-reservas.csv",
      headers: ["Nombre y apellido", "Teléfono", "Unidad", "Entrada", "Salida", "Total", "Adultos", "Menores", "Origen", "Código reserva", "Estado", "Moneda"],
    },
  };

  document.querySelectorAll("[data-import-template]").forEach((button) => {
    button.addEventListener("click", () => {
      const template = importTemplates[button.dataset.importTemplate];
      if (!template) return;
      const csv = `\uFEFF${template.headers.map((value) => `"${value.replaceAll('"', '""')}"`).join(",")}\r\n`;
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = template.filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  });

  function paintImportPreview(result) {
    const target = document.querySelector("#import-result");
    target.replaceChildren();
    target.hidden = false;
    const heading = document.createElement("h3");
    heading.textContent = result.status === "preview_ready" ? "Vista previa lista" : result.status === "applied" ? "Importación aplicada" : result.status === "rolled_back" ? "Importación revertida" : "Revisá el archivo";
    const summary = document.createElement("p");
    summary.className = "summary";
    const counts = result.counts || {};
    summary.textContent = `${counts.rows ?? result.rows?.length ?? 0} filas · ${counts.valid ?? 0} válidas · ${counts.invalid ?? 0} con errores · ${counts.conflicts ? `${counts.conflicts} cruces · ` : ""}${counts.duplicate_candidates ?? 0} posibles duplicados${counts.imported !== undefined ? ` · ${counts.imported} importadas · ${counts.skipped_duplicates ?? 0} omitidas` : ""}${counts.rolled_back !== undefined ? ` · ${counts.rolled_back} revertidas` : counts.rolled_back_reservations !== undefined ? ` · ${counts.rolled_back_reservations} reservas revertidas` : ""}`;
    target.append(heading, summary);

    if (result.status === "applied") {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = result.import_type === "reservations"
        ? "Las reservas están en el alojamiento. Podés revertir solo las que sigan intactas y sin pagos, mensajes, encuestas u otra actividad asociada. Las fichas de huésped se conservan."
        : "Los huéspedes ya están en el alojamiento. Podés revertir este lote mientras sus fichas sigan intactas y sin reservas, conversaciones u otros vínculos.";
      const rollback = document.createElement("button");
      rollback.type = "button";
      rollback.className = "secondary";
      rollback.textContent = "Revertir importación";
      rollback.addEventListener("click", async () => {
        const reservationBatch = result.import_type === "reservations";
        if (!window.confirm(reservationBatch
          ? "¿Revertir este lote? Solo se quitarán las reservas importadas que sigan sin cambios ni actividad asociada; las fichas de huéspedes quedan guardadas."
          : "¿Revertir este lote? Solo se quitarán las fichas importadas que sigan sin cambios ni vínculos.")) return;
        rollback.disabled = true;
        try {
          const response = await fetch(`${API}/api/saas/imports/${encodeURIComponent(result.batch_id)}/rollback`, {
            method: "POST",
            credentials: "include",
            headers: { "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" },
          });
          const reversed = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(reversed.detail || "No se pudo revertir el lote.");
          paintImportPreview({ ...result, ...reversed });
          showNotice(reservationBatch
            ? "Lote revertido. Las reservas modificadas o vinculadas se protegieron; las fichas de huéspedes se conservaron."
            : "Lote revertido. Las fichas modificadas o vinculadas se protegieron y no se borraron.");
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo revertir el lote.", true);
        } finally { rollback.disabled = false; }
      });
      target.append(note, rollback);
    } else if (result.status === "rolled_back") {
      const note = document.createElement("p");
      note.className = "import-caution";
      note.textContent = "Este lote ya fue revertido y se conserva como registro de auditoría.";
      target.append(note);
    }

    if (result.headers?.length && result.import_type && !["applied", "rolled_back"].includes(result.status)) {
      const mapForm = document.createElement("form");
      mapForm.className = "form";
      const grid = document.createElement("div");
      grid.className = "mapping-grid";
      const fields = importFieldLabels[result.import_type] || {};
      const currentMapping = result.suggested_mapping || result.mapping || {};
      for (const [field, labelText] of Object.entries(fields)) {
        const label = document.createElement("label");
        label.append(document.createTextNode(labelText));
        const select = document.createElement("select");
        select.name = field;
        const empty = document.createElement("option");
        empty.value = "";
        empty.textContent = "No asignar";
        select.append(empty);
        for (const header of result.headers) {
          const option = document.createElement("option");
          option.value = header;
          option.textContent = header;
          option.selected = currentMapping[field] === header;
          select.append(option);
        }
        label.append(select);
        grid.append(label);
      }
      const button = document.createElement("button");
      button.className = "primary";
      button.type = "submit";
      button.textContent = "Validar columnas y filas";
      mapForm.append(grid, button);
      mapForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        button.disabled = true;
        const mapping = Object.fromEntries(new FormData(mapForm).entries());
        for (const key of Object.keys(mapping)) if (!mapping[key]) delete mapping[key];
        try {
          const response = await fetch(`${API}/api/saas/imports/${encodeURIComponent(result.batch_id)}/mapping`, {
            method: "PUT",
            credentials: "include",
            headers: { "Content-Type": "application/json", "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" },
            body: JSON.stringify({ mapping }),
          });
          const mapped = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(mapped.detail || "No se pudo validar la vista previa.");
          paintImportPreview(mapped);
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo validar la vista previa.", true);
        } finally { button.disabled = false; }
      });
      target.append(mapForm);
    }

    if (result.status === "preview_ready" && ["guests", "reservations"].includes(result.import_type)) {
      const actions = document.createElement("div");
      actions.className = "form import-actions";
      if (result.import_type === "reservations") {
        const note = document.createElement("p");
        note.className = "import-caution";
        note.textContent = "Se verificaron las unidades, capacidades, duplicados y cruces con el calendario actual. Confirmá solo si las filas coinciden; los pagos no se importan.";
        target.append(note);
      }
      const duplicateLabel = document.createElement("label");
      const skipDuplicates = document.createElement("input");
      skipDuplicates.type = "checkbox";
      skipDuplicates.name = "skip_duplicates";
      duplicateLabel.append(skipDuplicates, document.createTextNode(result.import_type === "reservations"
        ? " Omitir reservas que ya existen o están repetidas en el archivo"
        : " Omitir posibles duplicados (no modifica las fichas existentes)"));
      const applyButton = document.createElement("button");
      applyButton.type = "button";
      applyButton.className = "primary";
      applyButton.textContent = result.import_type === "reservations" ? "Importar reservas válidas" : "Importar huéspedes válidos";
      applyButton.addEventListener("click", async () => {
        if (!window.confirm(result.import_type === "reservations"
          ? "Se crearán las reservas válidas en sus unidades, sin cargar pagos. Los cruces de fechas bloquearán la operación. ¿Continuar?"
          : "Se crearán las fichas válidas en este alojamiento. ¿Continuar?")) return;
        applyButton.disabled = true;
        try {
          const response = await fetch(`${API}/api/saas/imports/${encodeURIComponent(result.batch_id)}/apply`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json", "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" },
            body: JSON.stringify({ skip_duplicates: skipDuplicates.checked }),
          });
          const applied = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(applied.detail || "No se pudo importar el lote.");
          paintImportPreview({ ...result, ...applied });
          showNotice(result.import_type === "reservations"
            ? `${applied.counts?.imported ?? 0} reservas importadas. Los huéspedes se asociaron o crearon en este alojamiento; no se cargaron pagos.`
            : `${applied.counts?.imported ?? 0} huéspedes importados. Las fichas se agregaron solo a este alojamiento.`);
        } catch (error) {
          showNotice(error instanceof Error ? error.message : "No se pudo importar el lote.", true);
        } finally { applyButton.disabled = false; }
      });
      actions.append(duplicateLabel, applyButton);
      target.append(actions);
    }

    if (result.rows?.length) {
      const rows = result.rows.slice(0, 12);
      const headers = rows[0].mapped ? Object.keys(rows[0].mapped) : result.headers || Object.keys(rows[0].values || {});
      const wrap = document.createElement("div");
      wrap.className = "preview-table-wrap";
      const table = document.createElement("table");
      table.className = "preview-table";
      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      for (const title of ["Fila", ...headers, "Observaciones"]) {
        const cell = document.createElement("th");
        cell.textContent = title;
        headRow.append(cell);
      }
      thead.append(headRow);
      const tbody = document.createElement("tbody");
      for (const row of rows) {
        const values = row.mapped || row.values || {};
        const tr = document.createElement("tr");
        const number = document.createElement("td");
        number.textContent = row.row_number ?? "";
        tr.append(number);
        for (const header of headers) {
          const cell = document.createElement("td");
          cell.textContent = values[header] ?? "";
          tr.append(cell);
        }
        const issues = document.createElement("td");
        issues.textContent = (row.issues || []).join(" · ");
        if (row.status === "invalid") issues.className = "import-error";
        tr.append(issues);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      target.append(wrap);
    }
  }

  document.querySelector("#import-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    const payload = new FormData(form);
    payload.append("idempotency_key", crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    try {
      const response = await fetch(`${API}/api/saas/imports/preview`, {
        method: "POST",
        credentials: "include",
        headers: { "X-SaaS-CSRF": sessionStorage.getItem(csrfKey) || "" },
        body: payload,
      });
      const result = response.status === 204 ? {} : await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.detail || "No se pudo preparar el archivo.");
      paintImportPreview(result);
      showNotice("La vista previa está cifrada y separada por alojamiento. Todavía no se importó ningún dato.");
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "No pudimos conectar con el servidor.", true);
    } finally { button.disabled = false; }
  });

  document.querySelector("#switch-view").addEventListener("click", () => setView(view === "register" ? "login" : "register"));
  document.querySelector("[data-view=forgot]").addEventListener("click", () => setView("forgot"));
  document.querySelector("#logout").addEventListener("click", async () => {
    try { await request("/logout", {}, true); } catch { /* la sesión puede haber vencido */ }
    sessionStorage.removeItem(csrfKey);
    setView("login");
  });

  async function initialize() {
    const params = new URLSearchParams(location.search);
    const verification = params.get("verify");
    if (verification) {
      try {
        const result = await request("/verify-email", { token: verification });
        history.replaceState(null, "", location.pathname);
        setView("login");
        showNotice(`Correo verificado${result.email ? ` para ${result.email}` : ""}. Ya podés ingresar.`);
      } catch (error) {
        setView("login");
        showNotice(error instanceof Error ? error.message : "No pudimos verificar el correo.", true);
        document.querySelector("#switch-copy").textContent = "¿No recibiste el enlace?";
        document.querySelector("#switch-view").textContent = "Crear cuenta";
      }
      return;
    }
    if (params.has("reset")) {
      setView("reset");
      return;
    }
    try {
      const session = await request("/session");
      sessionStorage.setItem(csrfKey, session.csrf_token);
      await showOrganizations(session);
      if (params.get("billing") === "return") {
        history.replaceState(null, "", location.pathname);
        showNotice("Volviste de Mercado Pago. Confirmamos la vigencia con una notificación segura; el regreso del navegador no marca un pago como aprobado.");
      }
    } catch {
      setView("login");
    }
  }

  initialize();
})();
