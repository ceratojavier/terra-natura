import { Outlet } from "react-router-dom";
import { BookingReservaAlertaModal } from "@/v0/layout/booking-reserva-alerta-modal";

/** PMS admin: la shell vercel-ui vive en cada pantalla; layout = solo outlet (sin sidebar viejo). */
export function PmsAdminLayout() {
  return (
    <>
      <Outlet />
      <BookingReservaAlertaModal />
    </>
  );
}
