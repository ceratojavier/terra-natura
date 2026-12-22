import { ArrowRight, BrainCircuit, CalendarDays, MessageCircle, Settings2 } from "lucide-react";
import { Link } from "react-router-dom";
import { BrandLogo } from "@/components/brand-logo";

function saludo(): string {
  const hora = new Date().getHours();
  return hora < 12 ? "Buen día" : hora < 19 ? "Buenas tardes" : "Buenas noches";
}

function fechaHoy(): string {
  return new Date().toLocaleDateString("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function ModulosGatewayPage() {
  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-6xl flex-col px-4 py-5 text-app-text sm:px-6 sm:py-8 lg:px-10">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandLogo className="h-11 w-11 shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-extrabold tracking-wide">Terra Natura</p>
            <p className="truncate text-xs capitalize text-app-muted">{fechaHoy()} · Bialet Massé</p>
          </div>
        </div>
        <Link
          to="/cerebro"
          className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-violet-300/50 bg-violet-500/10 px-3 text-xs font-semibold text-violet-900 transition hover:bg-violet-500/15 dark:text-violet-200 sm:px-4 sm:text-sm"
          title="Abrir Marketing IA"
        >
          <BrainCircuit className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline">Marketing IA</span>
        </Link>
      </header>

      <section className="mt-8 overflow-hidden rounded-[28px] border border-emerald-900/10 bg-[radial-gradient(ellipse_at_top_right,_rgba(16,110,74,0.14),_transparent_50%),linear-gradient(135deg,_rgba(255,255,255,0.96),_rgba(238,247,242,0.94))] p-5 shadow-[0_18px_50px_rgba(19,58,43,0.08)] dark:border-emerald-100/10 dark:bg-[radial-gradient(ellipse_at_top_right,_rgba(16,110,74,0.25),_transparent_50%),linear-gradient(135deg,_#10231c,_#111b19)] sm:p-8 lg:p-10">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-300">Recepción · Terra Natura OS</p>
        <div className="mt-2 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{saludo()}, Javier</h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-app-muted sm:text-base">
              Lo que usás todos los días, a un toque: atendé las consultas y revisá el calendario.
            </p>
          </div>
          <Link to="/configuracion" className="inline-flex w-fit items-center gap-2 text-xs font-semibold text-app-muted hover:text-app-text">
            <Settings2 className="h-4 w-4" aria-hidden /> Ajustes
          </Link>
        </div>

        <div className="mt-7 grid gap-3 sm:grid-cols-2 sm:gap-4">
          <Link
            to="/admin/pms/bandeja"
            className="group flex min-h-40 flex-col justify-between rounded-2xl border border-emerald-800/20 bg-emerald-800 p-5 text-white shadow-lg shadow-emerald-950/10 transition hover:-translate-y-0.5 hover:bg-emerald-900 sm:min-h-48 sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15"><MessageCircle className="h-6 w-6" aria-hidden /></span>
              <ArrowRight className="h-5 w-5 opacity-70 transition group-hover:translate-x-1 group-hover:opacity-100" aria-hidden />
            </div>
            <span>
              <strong className="block text-xl">Conversaciones</strong>
              <span className="mt-1 block text-sm text-emerald-50/85">WhatsApp, consultas y seguimiento</span>
            </span>
          </Link>

          <Link
            to="/admin/pms/calendario"
            className="group flex min-h-40 flex-col justify-between rounded-2xl border border-slate-300/80 bg-white p-5 text-slate-900 shadow-lg shadow-slate-900/5 transition hover:-translate-y-0.5 hover:border-emerald-700/40 sm:min-h-48 sm:p-6 dark:border-white/10 dark:bg-slate-900 dark:text-white"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-700/10 text-emerald-800 dark:text-emerald-300"><CalendarDays className="h-6 w-6" aria-hidden /></span>
              <ArrowRight className="h-5 w-5 text-slate-400 opacity-70 transition group-hover:translate-x-1 group-hover:text-emerald-700 group-hover:opacity-100" aria-hidden />
            </div>
            <span>
              <strong className="block text-xl">Calendario</strong>
              <span className="mt-1 block text-sm text-slate-600 dark:text-slate-300">Reservas, disponibilidad y tarifas</span>
            </span>
          </Link>
        </div>
      </section>

      <footer className="mt-auto pt-6 text-center text-[11px] text-app-muted">Administración · acceso directo a tu operación diaria</footer>
    </main>
  );
}
