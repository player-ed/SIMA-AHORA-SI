import { Request, Response } from 'express';
import { z } from 'zod';
import { isStaff } from '../middlewares/auth';
import { CATEGORIAS, CITA_ESTADOS, ORDEN_ESTADOS, TIPOS_CONCEPTO } from '../types';
import { FECHA, HORA, idParam, ok } from '../utils/http';
import { notFound } from '../utils/httpError';
import * as repo from '../repositories/sima.repository';

// ============================================================================
// 1. AUTH
// ============================================================================
const registroSchema = z.object({
  nombre: z.string().trim().min(1).max(60),
  apellidos: z.string().trim().min(1).max(80),
  telefono: z.string().trim().min(8).max(20),
  correo: z.string().trim().email().max(150),
  contrasena: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(100),
});

const loginSchema = z.object({
  correo: z.string().trim().email(),
  contrasena: z.string().min(1),
});

export const registerCliente = async (req: Request, res: Response) => {
  ok(res, await repo.registrarCliente(registroSchema.parse(req.body)), 201);
};

export const loginCliente = async (req: Request, res: Response) => {
  const b = loginSchema.parse(req.body);
  ok(res, await repo.loginCliente(b.correo, b.contrasena));
};

export const loginStaff = async (req: Request, res: Response) => {
  const b = loginSchema.parse(req.body);
  ok(res, await repo.loginPersonal(b.correo, b.contrasena));
};

export const getMe = async (req: Request, res: Response) => {
  const p = await repo.obtenerPerfil(req.user!.role, req.user!.id);
  if (!p) throw notFound('Usuario no encontrado');
  ok(res, p);
};

// ============================================================================
// 2. SERVICIOS
// ============================================================================
const servicioSchema = z.object({
  nombre: z.string().trim().min(1).max(100),
  descripcion: z.string().trim().max(300).default(''),
  categoria: z.enum(CATEGORIAS),
  precio: z.number().positive('El precio debe ser mayor a 0'),
  duracion: z.number().positive().max(99),
  garantia: z.number().int().min(0).max(120),
  activo: z.boolean().default(true),
});

export const getServicios = async (req: Request, res: Response) => {
  const incluir = req.query.incluirInactivos === 'true' && !!req.user && isStaff(req.user);
  ok(res, await repo.listarServicios(incluir));
};

export const getServicioById = async (req: Request, res: Response) => {
  ok(res, await repo.obtenerServicio(idParam(req.params.id)));
};

export const postServicio = async (req: Request, res: Response) => {
  ok(res, await repo.crearServicio(servicioSchema.parse(req.body)), 201);
};

export const putServicio = async (req: Request, res: Response) => {
  ok(res, await repo.actualizarServicio(idParam(req.params.id), servicioSchema.partial().parse(req.body)));
};

export const patchServicioActivo = async (req: Request, res: Response) => {
  const { activo } = z.object({ activo: z.boolean() }).parse(req.body);
  ok(res, await repo.actualizarServicio(idParam(req.params.id), { activo }));
};

// ============================================================================
// 3. VEHÍCULOS
// ============================================================================
const vehiculoSchema = z.object({
  marca: z.string().trim().min(1).max(40),
  modelo: z.string().trim().min(1).max(40),
  anio: z.number().int().min(1950).max(new Date().getFullYear() + 1),
  placas: z.string().trim().min(3).max(12),
});

export const getVehiculos = async (req: Request, res: Response) => {
  const clienteId = req.query.clienteId ? idParam(req.query.clienteId) : undefined;
  ok(res, await repo.listarVehiculos(req.user!, isStaff(req.user!) ? clienteId : undefined));
};

export const postVehiculo = async (req: Request, res: Response) => {
  ok(res, await repo.crearVehiculo(req.user!, vehiculoSchema.parse(req.body)), 201);
};

export const putVehiculo = async (req: Request, res: Response) => {
  ok(res, await repo.actualizarVehiculo(req.user!, idParam(req.params.id), vehiculoSchema.parse(req.body)));
};

export const deleteVehiculo = async (req: Request, res: Response) => {
  await repo.eliminarVehiculo(req.user!, idParam(req.params.id));
  ok(res, { eliminado: true });
};

// ============================================================================
// 4. CLIENTES Y EMPLEADOS
// ============================================================================
const empleadoSchema = z.object({
  nombre: z.string().trim().min(1).max(60),
  apellidos: z.string().trim().min(1).max(80),
  puesto: z.string().trim().max(60).default(''),
  correo: z.string().trim().email().max(150),
  contrasena: z.string().min(8).max(100),
  rol: z.enum(['admin', 'mecanico']).default('mecanico'),
});

export const getClientes = async (_req: Request, res: Response) => {
  ok(res, await repo.listarClientesConVehiculos());
};

export const getEmpleados = async (_req: Request, res: Response) => {
  ok(res, await repo.listarEmpleados());
};

export const postEmpleado = async (req: Request, res: Response) => {
  ok(res, await repo.crearEmpleado(empleadoSchema.parse(req.body)), 201);
};

// ============================================================================
// 5. CITAS
// ============================================================================
const nuevaCitaSchema = z.object({
  vehiculoId: z.number().int().positive(),
  servicioId: z.number().int().positive(),
  fecha: FECHA,
  hora: HORA,
});

const citaExpresSchema = z.object({
  nombre: z.string().trim().min(1).max(60),
  apellidos: z.string().trim().max(80).optional(),
  telefono: z.string().trim().min(8).max(20),
  marca: z.string().trim().min(1).max(40),
  modelo: z.string().trim().min(1).max(40),
  anio: z.number().int().min(1950).max(new Date().getFullYear() + 1),
  placas: z.string().trim().min(3).max(12),
  servicioId: z.number().int().positive(),
  fecha: FECHA,
  hora: HORA,
});

export const getCitasDisponibilidad = async (req: Request, res: Response) => {
  const fecha = FECHA.parse(req.query.fecha);
  ok(res, await repo.horariosOcupadosCitas(fecha));
};

export const getCitasDiasLlenos = async (req: Request, res: Response) => {
  const anio = z.coerce.number().int().min(2020).max(2100).parse(req.query.anio);
  const mes = z.coerce.number().int().min(1).max(12).parse(req.query.mes);
  ok(res, await repo.diasLlenosMesCitas(anio, mes));
};

export const getCitas = async (req: Request, res: Response) => {
  const estado = z.enum(CITA_ESTADOS).optional().parse(req.query.estado);
  ok(res, await repo.listarCitas(req.user!, estado));
};

export const getCitaById = async (req: Request, res: Response) => {
  ok(res, await repo.obtenerCita(idParam(req.params.id), req.user!));
};

export const postCita = async (req: Request, res: Response) => {
  ok(res, await repo.crearCita(req.user!, nuevaCitaSchema.parse(req.body)), 201);
};

export const postCitaExpres = async (req: Request, res: Response) => {
  ok(res, await repo.crearCitaExpres(citaExpresSchema.parse(req.body)), 201);
};

export const patchCitaConfirmar = async (req: Request, res: Response) => {
  ok(res, await repo.confirmarCita(idParam(req.params.id)));
};

export const patchCitaRechazar = async (req: Request, res: Response) => {
  const { motivo } = z.object({ motivo: z.string().trim().min(3).max(200) }).parse(req.body);
  ok(res, await repo.rechazarCita(idParam(req.params.id), motivo));
};

export const patchCitaCancelar = async (req: Request, res: Response) => {
  ok(res, await repo.cancelarCita(req.user!, idParam(req.params.id)));
};

// ============================================================================
// 6. ÓRDENES DE TRABAJO
// ============================================================================
const nuevaOrdenSchema = z.object({
  clienteId: z.number().int().positive(),
  vehiculoId: z.number().int().positive(),
  servicioId: z.number().int().positive(),
  kilometraje: z.number().int().min(0).max(2_000_000),
  notas: z.string().trim().max(500).optional(),
  citaId: z.number().int().positive().optional(),
});

const conceptoOrdenSchema = z.object({
  concepto: z.string().trim().min(1).max(150),
  tipo: z.enum(TIPOS_CONCEPTO),
  cantidad: z.number().positive().max(9999),
  precio: z.number().min(0).max(9_999_999),
});

export const getOrdenes = async (req: Request, res: Response) => {
  const estado = z.enum(ORDEN_ESTADOS).optional().parse(req.query.estado);
  ok(res, await repo.listarOrdenes(req.user!, estado));
};

export const getOrdenById = async (req: Request, res: Response) => {
  ok(res, await repo.obtenerOrden(req.user!, idParam(req.params.id)));
};

export const postOrden = async (req: Request, res: Response) => {
  ok(res, await repo.crearOrden(req.user!, nuevaOrdenSchema.parse(req.body)), 201);
};

export const putOrdenDiagnostico = async (req: Request, res: Response) => {
  const { diagnostico } = z.object({ diagnostico: z.string().trim().max(2000) }).parse(req.body);
  ok(res, await repo.guardarDiagnosticoOrden(req.user!, idParam(req.params.id), diagnostico));
};

export const patchOrdenEstado = async (req: Request, res: Response) => {
  const { estado } = z.object({ estado: z.enum(ORDEN_ESTADOS) }).parse(req.body);
  ok(res, await repo.cambiarEstadoOrden(req.user!, idParam(req.params.id), estado));
};

export const postOrdenConcepto = async (req: Request, res: Response) => {
  ok(res, await repo.agregarConceptoOrden(req.user!, idParam(req.params.id), conceptoOrdenSchema.parse(req.body)), 201);
};

export const deleteOrdenConcepto = async (req: Request, res: Response) => {
  ok(res, await repo.quitarConceptoOrden(req.user!, idParam(req.params.id), idParam(req.params.conceptoId)));
};

export const postOrdenEnviarCotizacion = async (req: Request, res: Response) => {
  ok(res, await repo.enviarCotizacionOrden(req.user!, idParam(req.params.id)));
};

export const patchOrdenAutorizacion = async (req: Request, res: Response) => {
  const { decision } = z.object({ decision: z.enum(['Autorizada', 'Rechazada']) }).parse(req.body);
  ok(res, await repo.decidirAutorizacionOrden(req.user!, idParam(req.params.id), decision));
};

// ============================================================================
// 7. NOTIFICACIONES
// ============================================================================
const notifQuerySchema = z.object({
  soloNoLeidas: z.enum(['true', 'false']).optional(),
  tipo: z.enum(['cita', 'orden', 'cotizacion']).optional(),
});

export const getNotificaciones = async (req: Request, res: Response) => {
  const q = notifQuerySchema.parse(req.query);
  const u = req.user!;
  ok(res, await repo.listarNotificaciones(u.role, u.id, q.soloNoLeidas === 'true', q.tipo));
};

export const getNotificacionesContador = async (req: Request, res: Response) => {
  const u = req.user!;
  ok(res, { noLeidas: await repo.contarNotificacionesNoLeidas(u.role, u.id) });
};

export const patchNotificacionesLeidas = async (req: Request, res: Response) => {
  const u = req.user!;
  ok(res, { actualizadas: await repo.marcarTodasNotificacionesLeidas(u.role, u.id) });
};

export const patchNotificacionLeida = async (req: Request, res: Response) => {
  const u = req.user!;
  if (!(await repo.marcarNotificacionLeida(u.role, u.id, idParam(req.params.id)))) {
    throw notFound('Notificación no encontrada');
  }
  ok(res, { leida: true });
};