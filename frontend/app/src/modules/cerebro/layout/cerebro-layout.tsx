import {
  Brain,
  CalendarDays,
  Clapperboard,
  Image,
  Megaphone,
  MessagesSquare,
  Menu,
  X,
  Settings,
  Sparkles,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { cerebroApi } from "../api/cerebro-client";
import { BrandLogo } from "@/components/brand-logo";
import { ModuloSwitcher } from "@/components/layout/modulo-switcher";
import { ChatIAProvider, useChatIA } from "@/features/chat-ia/chat-ia";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/cerebro", label: "Calendario para Publicar", short: "Calendario", icon: CalendarDays, end: true },
  { to: "/cerebro/reels", label: "Mis Videos IA (Veo)", short: "Videos Veo", icon: Clapperboard },
  { to: "/cerebro/pauta", label: "Campaña Publicitaria", short: "Anuncio", icon: Megaphone },
  { to: "/cerebro/galeria", label: "Fotos y Videos", short: "Fotos", icon: Image },
  { to: "/admin/pms/bandeja", label: "Chats de WhatsApp", short: "Chats", icon: MessagesSquare },
];

const ADMIN_NAV = [
  ["/admin/pms/calendario", "Tablero y calendario PMS"],
  ["/admin/pms/bandeja", "Bandeja omnicanal IA"],
  ["/admin/pms/huespedes", "CRM huéspedes y campañas"],
  ["/admin/pms/reservas", "Historial de reservas"],
  ["/admin/pms/tarifas", "Tarifas y eventos"],
  ["/admin/pms/finanzas", "Caja, pagos y conciliación"],
  ["/admin/pms/gastos", "Costos y presupuestos"],
  ["/admin/pms/operador", "Limpieza y mantenimiento"],
  ["/admin/pms/sitio-web", "Web de reservas + editor"],
  ["/admin/pms/guia-huesped", "Web guía del huésped"],
  ["/admin/pms/landing-voucher", "Landing voucher · clientes anteriores"],
  ["/admin/pms/landing-meta-ads", "Landings · campañas Meta Ads"],
] as const;

function Globito({ n, chico }: { n: number; chico?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={cn(
        "rounded-full bg-amber-500 font-bold text-white",
        chico ? "absolute -right-1 -top-1 px-1 text-[9px] leading-4" : "ml-auto px-1.5 text-[11px]"
      )}
      aria-label={`${n} listos para publicar`}
    >
      {n}
    </span>
  );
}

function BotonHablarIAHeader() {
  const { abrir } = useChatIA();
  return (
    <button
      type="button"
      onClick={() => abrir({ destino: "asesora" })}
      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-600"
    >
      <Sparkles className="h-4 w-4" aria-hidden />
      <span>Hablar con la IA</span>
    </button>
  );
}

export function CerebroLayout() {
  const { pathname } = useLocation();
  const [menuAbierto, setMenuAbierto] = useState(false);
  const pend = useQuery({
    queryKey: ["cerebro-agente-pendientes"],
    queryFn: () => cerebroApi.agentePendientes(),
    refetchInterval: 60000,
  });
  const pendientes = pend.data?.pendientes ?? 0;
  const seccionActual =
    NAV.find((item) => (item.end ? pathname === item.to : pathname.startsWith(item.to)))?.label ||
    "Calendario para Publicar";

  return (
    <ChatIAProvider seccion={seccionActual} oculto={false}>
      <div className="tn-mkt-shell flex min-h-dvh flex-col bg-app-bg text-app-text">
        <header className="sticky top-0 z-20 border-b border-app-border bg-app-surface/95 px-3 py-2 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center gap-3">
            <button type="button" onClick={() => setMenuAbierto(true)} aria-label="Abrir menú de secciones" aria-expanded={menuAbierto} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-app-border text-app-text hover:bg-app-surface-2">
              <Menu className="size-5" aria-hidden />
            </button>
            <BrandLogo className="h-9 w-9" />
            <div className="flex-1">
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <Brain className="h-4 w-4 text-emerald-700" aria-hidden />
                Marketing con IA · Terra Natura
              </p>
              <p className="text-xs text-app-muted">Videos hechos con Veo 3.1 Lite · Publicá en 1 clic</p>
            </div>
            <BotonHablarIAHeader />
            <ModuloSwitcher modulo="marketing" />
            <NavLink
              to="/configuracion"
              className="rounded-lg p-2 text-app-muted hover:bg-app-surface-2"
              aria-label="Ajustes"
            >
              <Settings className="h-5 w-5" />
            </NavLink>
          </div>
        </header>

        {menuAbierto ? <div className="fixed inset-0 z-50 bg-slate-950/45" onMouseDown={(e) => { if (e.target === e.currentTarget) setMenuAbierto(false); }}>
          <aside className="flex h-full w-[min(88vw,360px)] flex-col overflow-y-auto border-r border-app-border bg-app-surface p-3 shadow-2xl" aria-label="Menú de secciones">
            <div className="mb-3 flex items-center justify-between border-b border-app-border pb-3">
              <div className="flex items-center gap-2"><BrandLogo className="h-8 w-8" /><div><p className="text-sm font-bold">Terra Natura</p><p className="text-[10px] text-app-muted">Secciones del programa</p></div></div>
              <button type="button" onClick={() => setMenuAbierto(false)} aria-label="Cerrar menú" className="rounded-lg p-2 text-app-muted hover:bg-app-surface-2"><X className="size-5" /></button>
            </div>
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-app-muted">Uso diario</p>
            {[...NAV, { to: "/admin/pms/calendario", label: "Calendario PMS", short: "Calendario PMS", icon: CalendarDays }].map((item) => {
              const Icon = item.icon;
              return <NavLink key={item.to} to={item.to} onClick={() => setMenuAbierto(false)} className="flex min-h-10 items-center gap-2.5 rounded-lg px-2.5 text-sm font-semibold text-app-text hover:bg-app-surface-2"><Icon className="size-4 text-emerald-700" />{item.label}</NavLink>;
            })}
            <p className="mt-4 px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-app-muted">Administración</p>
            {ADMIN_NAV.map(([to, label]) => <NavLink key={to} to={to} onClick={() => setMenuAbierto(false)} className="flex min-h-9 items-center rounded-lg px-2.5 text-xs font-medium text-app-text hover:bg-app-surface-2">{label}</NavLink>)}
            <NavLink to="/configuracion" onClick={() => setMenuAbierto(false)} className="mt-3 flex min-h-9 items-center gap-2 rounded-lg border-t border-app-border px-2.5 pt-2 text-xs font-semibold text-app-muted"><Settings className="size-4" />Configuración</NavLink>
          </aside>
        </div> : null}

        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 p-3 pb-24 md:flex-row md:pb-6">
          <nav
            className="hidden shrink-0 flex-col gap-1 md:flex md:w-56"
            aria-label="Menú principal"
          >
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = item.end ? pathname === item.to : pathname.startsWith(item.to);
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-3 text-sm font-bold transition",
                    active
                      ? "bg-emerald-700 text-white shadow-sm"
                      : "text-app-muted hover:bg-app-surface-2 hover:text-app-text"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="truncate">{item.label}</span>
                  {item.to === "/cerebro" && <Globito n={pendientes} />}
                </NavLink>
              );
            })}
          </nav>

          <main className="min-w-0 flex-1">
            <Outlet />
          </main>
        </div>

        <nav
          className="fixed bottom-0 left-0 right-0 z-30 flex border-t border-app-border bg-app-surface/95 px-1 py-1 backdrop-blur md:hidden"
          aria-label="Menú móvil"
        >
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = item.end ? pathname === item.to : pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={cn(
                  "flex flex-1 flex-col items-center gap-0.5 py-1 text-[10px] font-bold",
                  active ? "text-emerald-700" : "text-app-muted"
                )}
              >
                <span className="relative">
                  <Icon className="h-5 w-5" aria-hidden />
                  {item.to === "/cerebro" && <Globito n={pendientes} chico />}
                </span>
                {item.short}
              </NavLink>
            );
          })}
        </nav>
      </div>
    </ChatIAProvider>
  );
}
