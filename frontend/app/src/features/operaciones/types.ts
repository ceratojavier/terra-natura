export interface Unidad {
  id: string;
  nombre: string;
  tipo?: string;
  capacidad_max?: number;
}

export interface UnidadesResponse {
  unidades: Unidad[];
  total?: number | null;
}

export interface DiaDisponibilidad {
  fecha: string;
  disponible: boolean;
}

export interface DisponibilidadResponse {
  desde: string;
  hasta: string;
  dias: DiaDisponibilidad[];
}

export interface Reserva {
  id: string;
  unidad_id: string;
  check_in: string;
  check_out: string;
  estado: string;
  origen: string;
  huesped_id?: string | null;
  huesped_nombre: string | null;
  huesped_telefono?: string | null;
  huesped_email?: string | null;
  notas_internas?: string | null;
  personas: number;
  adultos?: number | null;
  menores?: number | null;
  edades_menores?: string | null;
  precio_total: number;
  moneda: string;
  precio_usd?: number | null;
  cotizacion_usd_ars?: number | null;
  cotizacion_fuente?: string | null;
  cotizacion_fecha?: string | null;
  cotizacion_url?: string | null;
  fecha_reserva_ota?: string | null;
  comision_usd?: number | null;
  comision_ars?: number | null;
  neto_ars?: number | null;
  booking_reservation_id?: string | null;
  codigo_reserva?: string | null;
  sena_monto?: number | null;
  sena_porcentaje?: number | null;
  sena_fecha?: string | null;
  sena_metodo?: string | null;
  saldo_monto?: number | null;
  saldo_fecha?: string | null;
  saldo_metodo?: string | null;
  hold_expira_en?: string | null;
  datos_extra?: {
    flujo_reserva?: {
      solicitud_sena_enviada_en?: string | null;
      guia_enviada_en?: string | null;
    };
    [key: string]: unknown;
  };
}

export interface ResumenRecaudacion {
  desde: string;
  hasta: string;
  origen_filtro?: string;
  cantidad_activas: number;
  cantidad_canceladas: number;
  cantidad_booking: number;
  cantidad_manual: number;
  total_recaudado_ars: number;
  total_recaudado_usd: number;
  total_comisiones_ars: number;
  total_comisiones_usd: number;
  neto_estimado_ars: number;
  reservas: Reserva[];
}

export interface ImportBookingResult {
  ok?: boolean;
  disponible?: boolean;
  mensaje?: string;
  creadas?: number;
  reutilizadas?: number;
  total_sin_encontrar?: number;
  avisos?: string[];
  nombre_archivo?: string;
  cantidad_archivos?: number;
  archivos_procesados?: string[];
  archivo_guardado?: {
    nombre_archivo?: string;
    guardado_en?: string;
    ya_existia?: boolean;
  };
}

export interface ArchivoXlsGuardado {
  id?: string;
  nombre_archivo?: string;
  bytes?: number;
  guardado_en?: string;
}

export interface UltimoXlsEstado {
  disponible: boolean;
  cantidad?: number;
  nombre_archivo?: string;
  bytes?: number;
  guardado_en?: string;
  archivos?: ArchivoXlsGuardado[];
}

export type OrigenFiltro = "" | "booking" | "manual";
export type VistaOperacion = "resumen" | "calendario" | "reservas" | "recaudacion" | "tarifas";

export interface RangoMes {
  desde: string;
  hasta: string;
  fechas: string[];
}
