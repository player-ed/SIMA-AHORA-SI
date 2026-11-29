import { Router } from 'express';
import { optionalAuth, requireAuth, soloAdmin, soloCliente, soloPersonal } from '../middlewares/auth';
import { rateLimit } from '../middlewares/rateLimit';
import { asyncHandler as ah } from '../utils/asyncHandler';
import * as ctrl from '../controllers/sima.controller';

export const simaRouter = Router();

const authLimiter = rateLimit(20, 10 * 60 * 1000);
const citaExpresLimiter = rateLimit(10, 10 * 60 * 1000);

// --- AUTH ---
simaRouter.post('/auth/register', authLimiter, ah(ctrl.registerCliente));
simaRouter.post('/auth/login', authLimiter, ah(ctrl.loginCliente));
simaRouter.post('/auth/staff/login', authLimiter, ah(ctrl.loginStaff));
simaRouter.get('/auth/me', requireAuth, ah(ctrl.getMe));

// --- SERVICIOS ---
simaRouter.get('/servicios', optionalAuth, ah(ctrl.getServicios));
simaRouter.get('/servicios/:id', ah(ctrl.getServicioById));
simaRouter.post('/servicios', ...soloPersonal, ah(ctrl.postServicio));
simaRouter.put('/servicios/:id', ...soloPersonal, ah(ctrl.putServicio));
simaRouter.patch('/servicios/:id/activo', ...soloPersonal, ah(ctrl.patchServicioActivo));

// --- VEHÍCULOS ---
simaRouter.get('/vehiculos', requireAuth, ah(ctrl.getVehiculos));
simaRouter.post('/vehiculos', ...soloCliente, ah(ctrl.postVehiculo));
simaRouter.put('/vehiculos/:id', ...soloCliente, ah(ctrl.putVehiculo));
simaRouter.delete('/vehiculos/:id', ...soloCliente, ah(ctrl.deleteVehiculo));

// --- CLIENTES Y EMPLEADOS ---
simaRouter.get('/clientes', ...soloPersonal, ah(ctrl.getClientes));
simaRouter.get('/empleados', ...soloAdmin, ah(ctrl.getEmpleados));
simaRouter.post('/empleados', ...soloAdmin, ah(ctrl.postEmpleado));

// --- CITAS ---
simaRouter.get('/citas/disponibilidad', ah(ctrl.getCitasDisponibilidad));
simaRouter.get('/citas/dias-llenos', ah(ctrl.getCitasDiasLlenos));
simaRouter.get('/citas', requireAuth, ah(ctrl.getCitas));
simaRouter.get('/citas/:id', requireAuth, ah(ctrl.getCitaById));
simaRouter.post('/citas', ...soloCliente, ah(ctrl.postCita));
simaRouter.post('/citas/express', citaExpresLimiter, ah(ctrl.postCitaExpres));
simaRouter.patch('/citas/:id/confirmar', ...soloPersonal, ah(ctrl.patchCitaConfirmar));
simaRouter.patch('/citas/:id/rechazar', ...soloPersonal, ah(ctrl.patchCitaRechazar));
simaRouter.patch('/citas/:id/cancelar', ...soloCliente, ah(ctrl.patchCitaCancelar));

// --- ÓRDENES DE TRABAJO ---
simaRouter.get('/ordenes', requireAuth, ah(ctrl.getOrdenes));
simaRouter.get('/ordenes/:id', requireAuth, ah(ctrl.getOrdenById));
simaRouter.post('/ordenes', ...soloPersonal, ah(ctrl.postOrden));
simaRouter.put('/ordenes/:id/diagnostico', ...soloPersonal, ah(ctrl.putOrdenDiagnostico));
simaRouter.patch('/ordenes/:id/estado', ...soloPersonal, ah(ctrl.patchOrdenEstado));
simaRouter.post('/ordenes/:id/conceptos', ...soloPersonal, ah(ctrl.postOrdenConcepto));
simaRouter.delete('/ordenes/:id/conceptos/:conceptoId', ...soloPersonal, ah(ctrl.deleteOrdenConcepto));
simaRouter.post('/ordenes/:id/enviar-cotizacion', ...soloPersonal, ah(ctrl.postOrdenEnviarCotizacion));
simaRouter.patch('/ordenes/:id/autorizacion', requireAuth, ah(ctrl.patchOrdenAutorizacion));

// --- NOTIFICACIONES ---
simaRouter.get('/notificaciones', requireAuth, ah(ctrl.getNotificaciones));
simaRouter.get('/notificaciones/contador', requireAuth, ah(ctrl.getNotificacionesContador));
simaRouter.patch('/notificaciones/leidas', requireAuth, ah(ctrl.patchNotificacionesLeidas));
simaRouter.patch('/notificaciones/:id/leida', requireAuth, ah(ctrl.patchNotificacionLeida));