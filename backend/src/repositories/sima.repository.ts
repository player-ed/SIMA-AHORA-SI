import bcrypt from 'bcryptjs';
import type { Transaction } from 'mssql';
import { execute, query, withTransaction } from '../db/pool';
import type { AuthUser } from '../middlewares/auth';
import { isStaff, signToken } from '../middlewares/auth';
import { IVA, ORDEN_ESTADOS } from '../types';
import type { OrdenEstado } from '../types';
import { fmtFecha, fmtMoney, hoyISO, round2, sqlDate } from '../utils/format';
import { badRequest, conflict, HttpError, notFound } from '../utils/httpError';

// ============================================================================
// 1. NOTIFICACIONES
// ============================================================================
export interface NuevaNotif {
  audiencia: 'personal' | 'cliente';
  usuarioId?: number | null;
  tipo: 'cita' | 'orden' | 'cotizacion';
  tono: 'amber' | 'green' | 'red' | 'slate';
  titulo: string;
  detalle: string;
  refTipo?: 'cita' | 'orden';
  refId?: number;
}

export async function notificar(n: NuevaNotif, tx?: Transaction): Promise<void> {
  await execute(
    `INSERT INTO Notificaciones (audiencia, id_usuario, tipo, tono, titulo, detalle, ref_tipo, ref_id)
     SELECT @audiencia, @usuarioId, @tipo, @tono, @titulo, @detalle, @refTipo, @refId
     WHERE @audiencia = N'personal'
        OR EXISTS (SELECT 1 FROM Usuarios WHERE id_usuario = @usuarioId AND tiene_cuenta = 1)`,
    {
      audiencia: n.audiencia,
      usuarioId: n.audiencia === 'cliente' ? n.usuarioId ?? null : null,
      tipo: n.tipo,
      tono: n.tono,
      titulo: n.titulo,
      detalle: n.detalle,
      refTipo: n.refTipo ?? null,
      refId: n.refId ?? null,
    },
    tx
  );
}

const SELECT_NOTIF = `
  SELECT id_notificacion AS id, tipo, tono, titulo, detalle, CAST(leida AS bit) AS leida,
         CONVERT(varchar(19), fecha, 126) AS fecha, ref_tipo AS refTipo, ref_id AS refId
  FROM Notificaciones`;

function destinoNotif(role: string, userId: number) {
  return role === 'cliente'
    ? { where: `audiencia = N'cliente' AND id_usuario = @uid`, params: { uid: userId } }
    : { where: `audiencia = N'personal'`, params: {} as Record<string, unknown> };
}

export async function listarNotificaciones(role: string, userId: number, soloNoLeidas: boolean, tipo?: string) {
  const d = destinoNotif(role, userId);
  const extra = [soloNoLeidas ? 'AND leida = 0' : '', tipo ? 'AND tipo = @tipo' : ''].join(' ');
  return query(`${SELECT_NOTIF} WHERE ${d.where} ${extra} ORDER BY fecha DESC, id_notificacion DESC`, {
    ...d.params,
    tipo: tipo ?? null,
  });
}

export async function contarNotificacionesNoLeidas(role: string, userId: number): Promise<number> {
  const d = destinoNotif(role, userId);
  const r = await query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM Notificaciones WHERE ${d.where} AND leida = 0`,
    d.params
  );
  return r[0]?.n ?? 0;
}

export async function marcarNotificacionLeida(role: string, userId: number, id: number): Promise<boolean> {
  const d = destinoNotif(role, userId);
  const n = await execute(
    `UPDATE Notificaciones SET leida = 1 WHERE id_notificacion = @id AND ${d.where}`,
    { id, ...d.params }
  );
  return n > 0;
}

export async function marcarTodasNotificacionesLeidas(role: string, userId: number): Promise<number> {
  const d = destinoNotif(role, userId);
  return execute(`UPDATE Notificaciones SET leida = 1 WHERE ${d.where} AND leida = 0`, d.params);
}

// ============================================================================
// 2. AUTH Y PERFIL
// ============================================================================
export interface RegistroInput {
  nombre: string;
  apellidos: string;
  telefono: string;
  correo: string;
  contrasena: string;
}

const CREDENCIALES_INVALIDAS = () =>
  new HttpError(401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos');

export async function registrarCliente(i: RegistroInput) {
  const correo = i.correo.toLowerCase();
  const existe = await query('SELECT id_usuario FROM Usuarios WHERE correo = @correo', { correo });
  if (existe.length) throw new HttpError(409, 'EMAIL_IN_USE', 'Ya existe una cuenta con ese correo');

  const hash = await bcrypt.hash(i.contrasena, 10);
  const r = await query<{ id: number }>(
    `INSERT INTO Usuarios (nombre, apellidos, telefono, correo, contrasena, tiene_cuenta)
     OUTPUT INSERTED.id_usuario AS id
     VALUES (@nombre, @apellidos, @telefono, @correo, @hash, 1)`,
    { nombre: i.nombre, apellidos: i.apellidos, telefono: i.telefono, correo, hash }
  );
  const id = r[0].id;
  const nombreCompleto = `${i.nombre} ${i.apellidos}`.trim();
  return {
    token: signToken({ id, role: 'cliente', name: nombreCompleto }),
    usuario: { id, nombre: i.nombre, apellidos: i.apellidos, telefono: i.telefono, correo, rol: 'cliente' as const },
  };
}

export async function loginCliente(correoIn: string, contrasena: string) {
  const correo = correoIn.toLowerCase();
  const rows = await query<{
    id: number; nombre: string; apellidos: string; telefono: string; hash: string | null;
  }>(
    `SELECT id_usuario AS id, nombre, apellidos, telefono, contrasena AS hash
     FROM Usuarios WHERE correo = @correo AND tiene_cuenta = 1`,
    { correo }
  );
  const u = rows[0];
  if (!u || !u.hash || !(await bcrypt.compare(contrasena, u.hash))) throw CREDENCIALES_INVALIDAS();
  return {
    token: signToken({ id: u.id, role: 'cliente', name: `${u.nombre} ${u.apellidos}`.trim() }),
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, telefono: u.telefono, correo, rol: 'cliente' as const },
  };
}

export async function loginPersonal(correoIn: string, contrasena: string) {
  const correo = correoIn.toLowerCase();
  const rows = await query<{
    id: number; nombre: string; apellidos: string; puesto: string | null; rol: 'mecanico' | 'admin'; hash: string | null;
  }>(
    `SELECT id_empleado AS id, nombre, apellidos, puesto, rol, password_hash AS hash
     FROM Empleados WHERE correo = @correo`,
    { correo }
  );
  const e = rows[0];
  if (!e || !e.hash || !(await bcrypt.compare(contrasena, e.hash))) throw CREDENCIALES_INVALIDAS();
  const nombreCompleto = `${e.nombre} ${e.apellidos}`.trim();
  return {
    token: signToken({ id: e.id, role: e.rol, name: nombreCompleto }),
    usuario: { id: e.id, nombre: e.nombre, apellidos: e.apellidos, puesto: e.puesto, correo, rol: e.rol },
  };
}

export async function obtenerPerfil(role: string, id: number) {
  if (role === 'cliente') {
    const r = await query(
      `SELECT id_usuario AS id, nombre, apellidos, telefono, correo, N'cliente' AS rol
       FROM Usuarios WHERE id_usuario = @id`,
      { id }
    );
    return r[0] ?? null;
  }
  const r = await query(
    `SELECT id_empleado AS id, nombre, apellidos, puesto, correo, rol FROM Empleados WHERE id_empleado = @id`,
    { id }
  );
  return r[0] ?? null;
}

// ============================================================================
// 3. SERVICIOS
// ============================================================================
const SELECT_SERVICIOS = `
  SELECT id_servicio AS id, nombre, descripcion, categoria,
         CAST(precio_estimado AS decimal(12,2)) AS precio,
         CAST(duracion_horas AS float) AS duracion, garantia_meses AS garantia,
         CAST(CASE WHEN activo = 0 THEN 0 ELSE 1 END AS bit) AS activo
  FROM Servicios`;

export interface ServicioInput {
  nombre: string;
  descripcion: string;
  categoria: string;
  precio: number;
  duracion: number;
  garantia: number;
  activo: boolean;
}

const SERVICIOS_OFICIALES: Omit<ServicioInput, 'activo'>[] = [
  { nombre: 'Cambios de aceite de motor', categoria: 'Preventivo', descripcion: 'Cambio de aceite multigrado o sintético, filtro de aceite y revisión de niveles.', precio: 950, duracion: 1, garantia: 3 },
  { nombre: 'Lubricación', categoria: 'Preventivo', descripcion: 'Engrasado general de chasis, rótulas, terminales y puntos de articulación.', precio: 650, duracion: 1, garantia: 3 },
  { nombre: 'Servicio al sistema de enfriamiento', categoria: 'Preventivo', descripcion: 'Limpieza de radiador, revisión de mangueras, termostato y cambio de anticongelante.', precio: 1100, duracion: 2, garantia: 6 },
  { nombre: 'Alineación y balanceo', categoria: 'Preventivo', descripcion: 'Ajuste de ángulos de dirección y balanceo computarizado de las 4 ruedas.', precio: 850, duracion: 1, garantia: 3 },
  { nombre: 'Frenos', categoria: 'Correctivo', descripcion: 'Revisión y reemplazo de balatas, rectificado de discos/tambores y purga de líquido.', precio: 1450, duracion: 2, garantia: 6 },
  { nombre: 'Suspensiones', categoria: 'Correctivo', descripcion: 'Diagnóstico y cambio de amortiguadores, horquillas, bujes y bases.', precio: 1800, duracion: 3, garantia: 6 },
  { nombre: 'Reparaciones de motor (medios ajustes y ajustes completos)', categoria: 'Correctivo', descripcion: 'Servicio estrella: rectificación, cambio de anillos, metales, empaques y ajuste completo.', precio: 8500, duracion: 24, garantia: 12 },
  { nombre: 'Fallas electrónicas', categoria: 'Correctivo', descripcion: 'Diagnóstico con escáner automotriz, sensores, cableado y módulos electrónicos.', precio: 900, duracion: 2, garantia: 3 },
  { nombre: 'Sistemas ABS', categoria: 'Correctivo', descripcion: 'Diagnóstico y reparación de sensores de rueda, módulo hidráulico y testigos ABS.', precio: 1600, duracion: 3, garantia: 6 },
  { nombre: 'Transmisiones automáticas', categoria: 'Correctivo', descripcion: 'Diagnóstico, cambio de aceite ATF, filtro, solenoides y reparación de caja automática.', precio: 3200, duracion: 8, garantia: 6 },
  { nombre: 'Transmisiones estándar', categoria: 'Correctivo', descripcion: 'Ajuste y reparación de caja manual, clutch, collarín y sincronizadores.', precio: 2800, duracion: 6, garantia: 6 },
  { nombre: 'Hojalatería y pintura', categoria: 'Correctivo', descripcion: 'Enderezado de carrocería, igualación de color y acabado automotriz en cabina.', precio: 3500, duracion: 16, garantia: 12 },
  { nombre: 'Sistema de dirección hidráulica, electroasistida y electrónica', categoria: 'Correctivo', descripcion: 'Reparación de cremallera, bomba hidráulica, columna electroasistida y sensores.', precio: 2200, duracion: 4, garantia: 6 },
  { nombre: 'Elevadores, accesorios, puertas eléctricas y tableros', categoria: 'Correctivo', descripcion: 'Reparación de elevadores de cristales, seguros eléctricos, controles y tablero.', precio: 1100, duracion: 2, garantia: 3 },
];

export async function sincronizarCatalogoOficial(): Promise<void> {
  const nombres = SERVICIOS_OFICIALES.map((_, idx) => `@n${idx}`).join(', ');
  const paramsExcluir: Record<string, unknown> = {};
  SERVICIOS_OFICIALES.forEach((s, idx) => {
    paramsExcluir[`n${idx}`] = s.nombre;
  });

  await query(
    `UPDATE Citas SET id_servicio = NULL WHERE id_servicio IN (SELECT id_servicio FROM Servicios WHERE nombre NOT IN (${nombres}))`,
    paramsExcluir
  );

  await query(
    `UPDATE OrdenesTrabajo SET id_servicio = NULL WHERE id_servicio IN (SELECT id_servicio FROM Servicios WHERE nombre NOT IN (${nombres}))`,
    paramsExcluir
  );

  await query(`DELETE FROM Servicios WHERE nombre NOT IN (${nombres})`, paramsExcluir);

  for (const s of SERVICIOS_OFICIALES) {
    const existe = await query<{ id: number }>(
      'SELECT TOP 1 id_servicio AS id FROM Servicios WHERE nombre = @nombre',
      { nombre: s.nombre }
    );

    if (existe[0]) {
      await query(
        `UPDATE Servicios
         SET categoria = @categoria, descripcion = @descripcion, precio_estimado = @precio,
             duracion_horas = @duracion, garantia_meses = @garantia, activo = 1
         WHERE id_servicio = @id`,
        { ...s, id: existe[0].id }
      );
    } else {
      await query(
        `INSERT INTO Servicios (nombre, descripcion, categoria, precio_estimado, duracion_horas, garantia_meses, activo)
         VALUES (@nombre, @descripcion, @categoria, @precio, @duracion, @garantia, 1)`,
        s
      );
    }
  }
}

export const listarServicios = (incluirInactivos: boolean) =>
  query(`${SELECT_SERVICIOS} WHERE (@todos = 1 OR activo <> 0) ORDER BY categoria, nombre`, { todos: incluirInactivos });

export async function obtenerServicio(id: number) {
  const r = await query(`${SELECT_SERVICIOS} WHERE id_servicio = @id`, { id });
  if (!r[0]) throw notFound('Servicio no encontrado');
  return r[0];
}

export async function crearServicio(i: ServicioInput) {
  const r = await query<{ id: number }>(
    `INSERT INTO Servicios (nombre, descripcion, categoria, precio_estimado, duracion_horas, garantia_meses, activo)
     OUTPUT INSERTED.id_servicio AS id
     VALUES (@nombre, @descripcion, @categoria, @precio, @duracion, @garantia, @activo)`,
    { ...i }
  );
  return obtenerServicio(r[0].id);
}

export async function actualizarServicio(id: number, i: Partial<ServicioInput>) {
  const actual = (await obtenerServicio(id)) as ServicioInput;
  const m = { ...actual, ...i };
  await query(
    `UPDATE Servicios SET nombre=@nombre, descripcion=@descripcion, categoria=@categoria,
       precio_estimado=@precio, duracion_horas=@duracion, garantia_meses=@garantia, activo=@activo
     WHERE id_servicio=@id`,
    { id, nombre: m.nombre, descripcion: m.descripcion, categoria: m.categoria, precio: m.precio,
      duracion: m.duracion, garantia: m.garantia, activo: m.activo }
  );
  return obtenerServicio(id);
}

// ============================================================================
// 4. VEHÍCULOS
// ============================================================================
const SELECT_VEHICULOS = `
  SELECT id_vehiculo AS id, id_usuario AS clienteId, marca, modelo, anio, placas,
         CONCAT(marca, N' ', modelo, N' ', anio) AS descripcion
  FROM Vehiculos`;

export interface VehiculoInput {
  marca: string;
  modelo: string;
  anio: number;
  placas: string;
}

export function listarVehiculos(user: AuthUser, clienteId?: number) {
  if (!isStaff(user)) return query(`${SELECT_VEHICULOS} WHERE id_usuario = @u ORDER BY id_vehiculo`, { u: user.id });
  if (clienteId) return query(`${SELECT_VEHICULOS} WHERE id_usuario = @u ORDER BY id_vehiculo`, { u: clienteId });
  return query(`${SELECT_VEHICULOS} ORDER BY id_usuario, id_vehiculo`);
}

async function obtenerVehiculoPropio(user: AuthUser, id: number) {
  const r = await query(`${SELECT_VEHICULOS} WHERE id_vehiculo = @id AND id_usuario = @u`, { id, u: user.id });
  if (!r[0]) throw notFound('Vehículo no encontrado');
  return r[0];
}

export async function crearVehiculo(user: AuthUser, i: VehiculoInput) {
  const r = await query<{ id: number }>(
    `INSERT INTO Vehiculos (id_usuario, marca, modelo, anio, placas)
     OUTPUT INSERTED.id_vehiculo AS id
     VALUES (@u, @marca, @modelo, @anio, @placas)`,
    { u: user.id, ...i, placas: i.placas.toUpperCase() }
  );
  return obtenerVehiculoPropio(user, r[0].id);
}

export async function actualizarVehiculo(user: AuthUser, id: number, i: VehiculoInput) {
  await obtenerVehiculoPropio(user, id);
  await query(
    `UPDATE Vehiculos SET marca=@marca, modelo=@modelo, anio=@anio, placas=@placas
     WHERE id_vehiculo=@id AND id_usuario=@u`,
    { id, u: user.id, ...i, placas: i.placas.toUpperCase() }
  );
  return obtenerVehiculoPropio(user, id);
}

export async function eliminarVehiculo(user: AuthUser, id: number) {
  await obtenerVehiculoPropio(user, id);
  await query('DELETE FROM Vehiculos WHERE id_vehiculo=@id AND id_usuario=@u', { id, u: user.id });
}

// ============================================================================
// 5. CLIENTES Y EMPLEADOS
// ============================================================================
export async function listarClientesConVehiculos() {
  const [clientes, vehiculos] = await Promise.all([
    query<{ id: number; nombre: string; telefono: string; sinCuenta: boolean }>(
      `SELECT id_usuario AS id, CONCAT(nombre, N' ', apellidos) AS nombre, telefono,
              CAST(CASE WHEN tiene_cuenta = 0 THEN 1 ELSE 0 END AS bit) AS sinCuenta
       FROM Usuarios ORDER BY nombre, apellidos`
    ),
    query<{ id: number; clienteId: number; descripcion: string; placas: string }>(
      `SELECT id_vehiculo AS id, id_usuario AS clienteId,
              CONCAT(marca, N' ', modelo, N' ', anio) AS descripcion, placas
       FROM Vehiculos ORDER BY id_vehiculo`
    ),
  ]);
  return clientes.map((c) => ({ ...c, vehiculos: vehiculos.filter((v) => v.clienteId === c.id) }));
}

export function listarEmpleados() {
  return query(`SELECT id_empleado AS id, nombre, apellidos, puesto, correo, rol FROM Empleados ORDER BY nombre`);
}

export interface NuevoEmpleadoInput {
  nombre: string;
  apellidos: string;
  puesto: string;
  correo: string;
  contrasena: string;
  rol: 'admin' | 'mecanico';
}

export async function crearEmpleado(b: NuevoEmpleadoInput) {
  const correo = b.correo.toLowerCase();
  const ya = await query('SELECT 1 AS x FROM Empleados WHERE correo = @correo', { correo });
  if (ya.length) throw new HttpError(409, 'EMAIL_IN_USE', 'Ya existe un empleado con ese correo');
  const hash = await bcrypt.hash(b.contrasena, 10);
  const r = await query<{ id: number }>(
    `INSERT INTO Empleados (nombre, apellidos, puesto, correo, password_hash, rol)
     OUTPUT INSERTED.id_empleado AS id
     VALUES (@nombre, @apellidos, @puesto, @correo, @hash, @rol)`,
    { nombre: b.nombre, apellidos: b.apellidos, puesto: b.puesto, correo, hash, rol: b.rol }
  );
  return { id: r[0].id, nombre: b.nombre, apellidos: b.apellidos, puesto: b.puesto, correo, rol: b.rol };
}

// ============================================================================
// 6. CITAS
// ============================================================================
const SELECT_CITAS = `
  SELECT c.id_cita AS id, c.id_usuario AS clienteId,
         CONCAT(u.nombre, N' ', u.apellidos) AS cliente, u.telefono,
         CAST(CASE WHEN u.tiene_cuenta = 0 THEN 1 ELSE 0 END AS bit) AS sinCuenta,
         c.id_vehiculo AS vehiculoId, CONCAT(v.marca, N' ', v.modelo, N' ', v.anio) AS vehiculo, v.placas,
         c.id_servicio AS servicioId, s.nombre AS servicio,
         CONVERT(varchar(10), c.fecha, 23) AS fecha, CONVERT(varchar(5), c.hora, 108) AS hora,
         c.estado, CAST(c.es_expres AS bit) AS expres, c.motivo_rechazo AS motivoRechazo
  FROM Citas c
  JOIN Usuarios u  ON u.id_usuario  = c.id_usuario
  JOIN Vehiculos v ON v.id_vehiculo = c.id_vehiculo
  LEFT JOIN Servicios s ON s.id_servicio = c.id_servicio`;

export interface CitaRow {
  id: number; clienteId: number; cliente: string; telefono: string; sinCuenta: boolean;
  vehiculoId: number; vehiculo: string; placas: string; servicioId: number | null; servicio: string | null;
  fecha: string; hora: string; estado: string; expres: boolean; motivoRechazo: string | null;
}

export async function horariosOcupadosCitas(fecha: string): Promise<string[]> {
  const rows = await query<{ hora: string }>(
    `SELECT CONVERT(varchar(5), hora, 108) AS hora
     FROM Citas
     WHERE fecha = @fecha AND estado IN (N'Solicitada', N'Confirmada')`,
    { fecha: sqlDate(fecha) }
  );
  return rows.map((r) => r.hora);
}

export async function diasLlenosMesCitas(anio: number, mes: number): Promise<string[]> {
  const rows = await query<{ fecha: string }>(
    `SELECT CONVERT(varchar(10), fecha, 23) AS fecha
     FROM Citas
     WHERE YEAR(fecha) = @anio
       AND MONTH(fecha) = @mes
       AND estado IN (N'Solicitada', N'Confirmada')
     GROUP BY fecha
     HAVING COUNT(DISTINCT CONVERT(varchar(5), hora, 108)) >= 5`,
    { anio, mes }
  );
  return rows.map((r) => r.fecha);
}

async function verificarHorarioDisponible(fecha: string, hora: string, tx?: Transaction): Promise<void> {
  const rows = await query<{ total: number }>(
    `SELECT COUNT(*) AS total
     FROM Citas
     WHERE fecha = @fecha
       AND CONVERT(varchar(5), hora, 108) = @hora
       AND estado IN (N'Solicitada', N'Confirmada')`,
    { fecha: sqlDate(fecha), hora },
    tx
  );
  if ((rows[0]?.total ?? 0) > 0) {
    throw conflict(`El horario ${hora} del ${fmtFecha(fecha)} ya está ocupado. Elige otro horario o fecha.`);
  }
}

export function listarCitas(user: AuthUser, estado?: string): Promise<CitaRow[]> {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (!isStaff(user)) { where.push('c.id_usuario = @uid'); params.uid = user.id; }
  if (estado) { where.push('c.estado = @estado'); params.estado = estado; }
  return query<CitaRow>(
    `${SELECT_CITAS} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.fecha, c.hora, c.id_cita`,
    params
  );
}

export async function obtenerCita(id: number, user?: AuthUser, tx?: Transaction): Promise<CitaRow> {
  const r = await query<CitaRow>(`${SELECT_CITAS} WHERE c.id_cita = @id`, { id }, tx);
  const c = r[0];
  if (!c || (user && !isStaff(user) && c.clienteId !== user.id)) throw notFound('Cita no encontrada');
  return c;
}

function validarFechaHoraCita(fecha: string) {
  if (fecha < hoyISO()) throw badRequest('La fecha de la cita no puede ser anterior a hoy');
}

async function verificarServicioActivo(id: number, tx?: Transaction): Promise<string> {
  const r = await query<{ nombre: string }>(
    'SELECT nombre FROM Servicios WHERE id_servicio = @id AND activo <> 0', { id }, tx
  );
  if (!r[0]) throw badRequest('El servicio no existe o no está disponible');
  return r[0].nombre;
}

export interface NuevaCita { vehiculoId: number; servicioId: number; fecha: string; hora: string }

export async function crearCita(user: AuthUser, i: NuevaCita): Promise<CitaRow> {
  validarFechaHoraCita(i.fecha);
  await verificarHorarioDisponible(i.fecha, i.hora);
  const veh = await query('SELECT 1 AS x FROM Vehiculos WHERE id_vehiculo=@v AND id_usuario=@u', { v: i.vehiculoId, u: user.id });
  if (!veh[0]) throw badRequest('El vehículo no pertenece a tu cuenta');
  const servicio = await verificarServicioActivo(i.servicioId);

  const r = await query<{ id: number }>(
    `INSERT INTO Citas (id_usuario, id_vehiculo, id_servicio, fecha, hora, estado, es_expres)
     OUTPUT INSERTED.id_cita AS id
     VALUES (@u, @v, @s, @fecha, @hora, N'Solicitada', 0)`,
    { u: user.id, v: i.vehiculoId, s: i.servicioId, fecha: sqlDate(i.fecha), hora: i.hora + ':00' }
  );
  await notificar({
    audiencia: 'personal', tipo: 'cita', tono: 'amber', titulo: 'Nueva cita solicitada',
    detalle: `${user.name} pidió cita para ${servicio} · ${fmtFecha(i.fecha)}, ${i.hora}`,
    refTipo: 'cita', refId: r[0].id,
  });
  return obtenerCita(r[0].id);
}

export interface NuevaCitaExpres {
  nombre: string; apellidos?: string; telefono: string;
  marca: string; modelo: string; anio: number; placas: string;
  servicioId: number; fecha: string; hora: string;
}

export async function crearCitaExpres(i: NuevaCitaExpres): Promise<CitaRow> {
  validarFechaHoraCita(i.fecha);
  const id = await withTransaction(async (tx) => {
    await verificarHorarioDisponible(i.fecha, i.hora, tx);
    const servicio = await verificarServicioActivo(i.servicioId, tx);

    const u = await query<{ id: number }>(
      'SELECT TOP 1 id_usuario AS id FROM Usuarios WHERE telefono = @t AND tiene_cuenta = 0',
      { t: i.telefono }, tx
    );
    const usuarioId = u[0]
      ? u[0].id
      : (await query<{ id: number }>(
          `INSERT INTO Usuarios (nombre, apellidos, telefono, correo, contrasena, tiene_cuenta)
           OUTPUT INSERTED.id_usuario AS id VALUES (@n, @a, @t, NULL, NULL, 0)`,
          { n: i.nombre, a: i.apellidos ?? '', t: i.telefono }, tx
        ))[0].id;

    const placas = i.placas.toUpperCase();
    const v = await query<{ id: number }>(
      'SELECT TOP 1 id_vehiculo AS id FROM Vehiculos WHERE id_usuario = @u AND placas = @p',
      { u: usuarioId, p: placas }, tx
    );
    const vehiculoId = v[0]
      ? v[0].id
      : (await query<{ id: number }>(
          `INSERT INTO Vehiculos (id_usuario, marca, modelo, anio, placas)
           OUTPUT INSERTED.id_vehiculo AS id VALUES (@u, @m, @mo, @an, @p)`,
          { u: usuarioId, m: i.marca, mo: i.modelo, an: i.anio, p: placas }, tx
        ))[0].id;

    const c = await query<{ id: number }>(
      `INSERT INTO Citas (id_usuario, id_vehiculo, id_servicio, fecha, hora, estado, es_expres)
       OUTPUT INSERTED.id_cita AS id
       VALUES (@u, @v, @s, @fecha, @hora, N'Solicitada', 1)`,
      { u: usuarioId, v: vehiculoId, s: i.servicioId, fecha: sqlDate(i.fecha), hora: i.hora + ':00' }, tx
    );

    const nombre = `${i.nombre} ${i.apellidos ?? ''}`.trim();
    await notificar({
      audiencia: 'personal', tipo: 'cita', tono: 'amber', titulo: 'Nueva cita exprés',
      detalle: `${nombre} (sin cuenta) · ${i.telefono} · ${servicio} · ${fmtFecha(i.fecha)}, ${i.hora}`,
      refTipo: 'cita', refId: c[0].id,
    }, tx);
    return c[0].id;
  });
  return obtenerCita(id);
}

export async function confirmarCita(id: number): Promise<CitaRow> {
  const c = await obtenerCita(id);
  const n = await execute(`UPDATE Citas SET estado = N'Confirmada' WHERE id_cita = @id AND estado = N'Solicitada'`, { id });
  if (!n) throw conflict(`La cita ya está ${c.estado.toLowerCase()}`);
  await notificar({
    audiencia: 'cliente', usuarioId: c.clienteId, tipo: 'cita', tono: 'green', titulo: 'Cita confirmada',
    detalle: `Tu cita de ${c.servicio} del ${fmtFecha(c.fecha)} a las ${c.hora} fue confirmada`,
    refTipo: 'cita', refId: id,
  });
  return obtenerCita(id);
}

export async function rechazarCita(id: number, motivo: string): Promise<CitaRow> {
  const c = await obtenerCita(id);
  const n = await execute(
    `UPDATE Citas SET estado = N'Rechazada', motivo_rechazo = @motivo WHERE id_cita = @id AND estado = N'Solicitada'`,
    { id, motivo }
  );
  if (!n) throw conflict(`La cita ya está ${c.estado.toLowerCase()}`);
  await notificar({
    audiencia: 'cliente', usuarioId: c.clienteId, tipo: 'cita', tono: 'red', titulo: 'Cita rechazada',
    detalle: `Tu cita de ${c.servicio} del ${fmtFecha(c.fecha)} no pudo agendarse: ${motivo}`,
    refTipo: 'cita', refId: id,
  });
  return obtenerCita(id);
}

export async function cancelarCita(user: AuthUser, id: number): Promise<CitaRow> {
  const c = await obtenerCita(id, user);
  const n = await execute(
    `UPDATE Citas SET estado = N'Cancelada'
     WHERE id_cita = @id AND id_usuario = @u AND estado IN (N'Solicitada', N'Confirmada')`,
    { id, u: user.id }
  );
  if (!n) throw conflict(`No se puede cancelar una cita ${c.estado.toLowerCase()}`);
  await notificar({
    audiencia: 'personal', tipo: 'cita', tono: 'slate', titulo: 'Cita cancelada por el cliente',
    detalle: `${c.cliente} canceló su cita del ${fmtFecha(c.fecha)}, ${c.hora}`,
    refTipo: 'cita', refId: id,
  });
  return obtenerCita(id);
}

// ============================================================================
// 7. ÓRDENES DE TRABAJO Y COTIZACIONES
// ============================================================================
const SELECT_ORDENES = `
  SELECT o.id_orden AS id, o.folio, o.estado, ISNULL(o.diagnostico, N'') AS diagnostico,
         o.autorizacion, CAST(o.cotizacion_enviada AS bit) AS cotizacionEnviada,
         o.kilometraje, o.notas_recepcion AS notas,
         CAST(ISNULL(o.total, 0) AS decimal(14,2)) AS total,
         CONVERT(varchar(19), o.fecha_ingreso, 126) AS fechaIngreso, o.id_cita AS citaId,
         u.id_usuario AS clienteId, CONCAT(u.nombre, N' ', u.apellidos) AS cliente, u.telefono,
         CAST(CASE WHEN u.tiene_cuenta = 0 THEN 1 ELSE 0 END AS bit) AS sinCuenta,
         v.id_vehiculo AS vehiculoId, CONCAT(v.marca, N' ', v.modelo, N' ', v.anio) AS vehiculo, v.placas,
         o.id_servicio AS servicioId, s.nombre AS servicio,
         CONCAT(e.nombre, N' ', e.apellidos) AS mecanico
  FROM OrdenesTrabajo o
  JOIN Usuarios u  ON u.id_usuario  = o.id_usuario
  JOIN Vehiculos v ON v.id_vehiculo = o.id_vehiculo
  LEFT JOIN Servicios s ON s.id_servicio  = o.id_servicio
  LEFT JOIN Empleados e ON e.id_empleado  = o.id_empleado`;

interface OrdenRow {
  id: number; folio: string; estado: OrdenEstado; diagnostico: string;
  autorizacion: 'Pendiente' | 'Autorizada' | 'Rechazada'; cotizacionEnviada: boolean;
  kilometraje: number | null; notas: string | null; total: number; fechaIngreso: string; citaId: number | null;
  clienteId: number; cliente: string; telefono: string; sinCuenta: boolean;
  vehiculoId: number; vehiculo: string; placas: string; servicioId: number | null; servicio: string | null;
  mecanico: string | null;
}

interface Concepto { id: number; concepto: string; tipo: string; cantidad: number; precio: number; subtotal: number }

const idxOrdenEstado = (e: string) => ORDEN_ESTADOS.indexOf(e as OrdenEstado);

export function listarOrdenes(user: AuthUser, estado?: string) {
  const where: string[] = [];
  const params: Record<string, unknown> = {};
  if (!isStaff(user)) { where.push('o.id_usuario = @uid'); params.uid = user.id; }
  if (estado) { where.push('o.estado = @estado'); params.estado = estado; }
  return query<OrdenRow>(
    `${SELECT_ORDENES} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.id_orden DESC`,
    params
  ).then((rows) => rows.map((r) => ({ ...r, mecanico: r.mecanico?.trim() || null })));
}

async function obtenerFilaOrden(id: number, tx?: Transaction): Promise<OrdenRow> {
  const r = await query<OrdenRow>(`${SELECT_ORDENES} WHERE o.id_orden = @id`, { id }, tx);
  if (!r[0]) throw notFound('Orden no encontrada');
  return r[0];
}

function obtenerConceptosOrden(id: number, tx?: Transaction) {
  return query<Concepto>(
    `SELECT id_detalle AS id, concepto, tipo, CAST(cantidad AS float) AS cantidad,
            CAST(precio_unitario AS float) AS precio, CAST(subtotal AS float) AS subtotal
     FROM Ordenes_Servicios WHERE id_orden = @id ORDER BY id_detalle`,
    { id }, tx
  );
}

export async function obtenerOrden(user: AuthUser, id: number) {
  const o = await obtenerFilaOrden(id);
  if (!isStaff(user) && o.clienteId !== user.id) throw notFound('Orden no encontrada');
  const conceptos = await obtenerConceptosOrden(id);
  const total = round2(conceptos.reduce((s, c) => s + c.subtotal, 0));
  const subtotal = round2(total / (1 + IVA));
  return {
    ...o,
    mecanico: o.mecanico?.trim() || null,
    conceptos,
    total,
    subtotal,
    iva: round2(total - subtotal),
  };
}

export interface NuevaOrden {
  clienteId: number; vehiculoId: number; servicioId: number;
  kilometraje: number; notas?: string; citaId?: number;
}

export async function crearOrden(user: AuthUser, i: NuevaOrden) {
  const id = await withTransaction(async (tx) => {
    const veh = await query<{ descripcion: string }>(
      `SELECT CONCAT(marca, N' ', modelo, N' ', anio) AS descripcion
       FROM Vehiculos WHERE id_vehiculo = @v AND id_usuario = @u`,
      { v: i.vehiculoId, u: i.clienteId }, tx
    );
    if (!veh[0]) throw badRequest('El vehículo no pertenece a ese cliente');

    const svc = await query('SELECT 1 AS x FROM Servicios WHERE id_servicio = @s', { s: i.servicioId }, tx);
    if (!svc[0]) throw badRequest('El servicio no existe');

    if (i.citaId) {
      const c = await query<{ estado: string; id_usuario: number }>(
        'SELECT estado, id_usuario FROM Citas WHERE id_cita = @c', { c: i.citaId }, tx
      );
      if (!c[0]) throw notFound('La cita no existe');
      if (c[0].estado !== 'Confirmada') throw conflict('Solo se puede crear una orden desde una cita confirmada');
      if (c[0].id_usuario !== i.clienteId) throw conflict('La cita pertenece a otro cliente');
      const dup = await query('SELECT 1 AS x FROM OrdenesTrabajo WHERE id_cita = @c', { c: i.citaId }, tx);
      if (dup[0]) throw conflict('Esa cita ya tiene una orden de trabajo');
    }

    const seq = await query<{ n: number }>('SELECT NEXT VALUE FOR dbo.seq_folio_orden AS n', {}, tx);
    const folio = `OT-${seq[0].n}`;

    const ins = await query<{ id: number }>(
      `INSERT INTO OrdenesTrabajo
         (folio, id_cita, id_usuario, id_vehiculo, id_empleado, id_servicio, fecha_ingreso,
          diagnostico, estado, total, kilometraje, notas_recepcion)
       OUTPUT INSERTED.id_orden AS id
       VALUES (@folio, @cita, @u, @v, @emp, @s, SYSDATETIME(), N'', N'Recibida', 0, @km, @notas)`,
      {
        folio, cita: i.citaId ?? null, u: i.clienteId, v: i.vehiculoId, emp: user.id,
        s: i.servicioId, km: i.kilometraje, notas: i.notas ?? null,
      }, tx
    );

    await notificar({
      audiencia: 'cliente', usuarioId: i.clienteId, tipo: 'orden', tono: 'slate',
      titulo: 'Recibimos tu vehículo',
      detalle: `Orden ${folio} · ${veh[0].descripcion}. Te avisaremos cuando haya novedades`,
      refTipo: 'orden', refId: ins[0].id,
    }, tx);
    return ins[0].id;
  });
  return obtenerOrden(user, id);
}

export async function guardarDiagnosticoOrden(user: AuthUser, id: number, texto: string) {
  const o = await obtenerFilaOrden(id);
  const nuevoEstado = o.estado === 'Recibida' ? 'En diagnóstico' : o.estado;
  await execute(
    'UPDATE OrdenesTrabajo SET diagnostico = @t, estado = @e WHERE id_orden = @id',
    { id, t: texto, e: nuevoEstado }
  );
  return obtenerOrden(user, id);
}

export async function cambiarEstadoOrden(user: AuthUser, id: number, nuevo: OrdenEstado) {
  const o = await obtenerFilaOrden(id);
  if (o.estado === 'Entregada') throw conflict('La orden ya fue entregada y no puede modificarse');
  if (nuevo === o.estado) return obtenerOrden(user, id);

  if (idxOrdenEstado(nuevo) >= idxOrdenEstado('Autorizada') && o.autorizacion !== 'Autorizada') {
    throw conflict(`No se puede pasar a «${nuevo}» sin la autorización del cliente`);
  }
  if (nuevo === 'Cotizada') {
    const c = await obtenerConceptosOrden(id);
    if (!c.length) throw conflict('Agrega conceptos a la cotización antes de marcarla como cotizada');
  }
  if (nuevo === 'Entregada' && o.estado !== 'Lista') {
    throw conflict('Solo se puede entregar una orden que esté en estado «Lista»');
  }

  await execute('UPDATE OrdenesTrabajo SET estado = @e WHERE id_orden = @id', { id, e: nuevo });
  await notificar({
    audiencia: 'cliente', usuarioId: o.clienteId, tipo: 'orden',
    tono: nuevo === 'Lista' ? 'green' : 'slate',
    titulo: nuevo === 'Lista' ? 'Tu vehículo está listo' : 'Actualización de tu orden',
    detalle: `${o.folio} · ${o.vehiculo}: ahora está «${nuevo}»`,
    refTipo: 'orden', refId: id,
  });
  return obtenerOrden(user, id);
}

async function recalcularTotalOrden(id: number, tx: Transaction) {
  await execute(
    `UPDATE OrdenesTrabajo
     SET total = (SELECT ISNULL(SUM(subtotal), 0) FROM Ordenes_Servicios WHERE id_orden = @id)
     WHERE id_orden = @id`,
    { id }, tx
  );
}

export interface NuevoConcepto { concepto: string; tipo: string; cantidad: number; precio: number }

export async function agregarConceptoOrden(user: AuthUser, id: number, c: NuevoConcepto) {
  const o = await obtenerFilaOrden(id);
  if (o.cotizacionEnviada) throw conflict('La cotización ya fue enviada y no puede modificarse');
  await withTransaction(async (tx) => {
    await execute(
      `INSERT INTO Ordenes_Servicios (id_orden, id_servicio, concepto, tipo, cantidad, precio_unitario)
       VALUES (@id, NULL, @concepto, @tipo, @cantidad, @precio)`,
      { id, ...c }, tx
    );
    await recalcularTotalOrden(id, tx);
  });
  return obtenerOrden(user, id);
}

export async function quitarConceptoOrden(user: AuthUser, id: number, conceptoId: number) {
  const o = await obtenerFilaOrden(id);
  if (o.cotizacionEnviada) throw conflict('La cotización ya fue enviada y no puede modificarse');
  await withTransaction(async (tx) => {
    const n = await execute(
      'DELETE FROM Ordenes_Servicios WHERE id_detalle = @c AND id_orden = @id',
      { c: conceptoId, id }, tx
    );
    if (!n) throw notFound('Concepto no encontrado');
    await recalcularTotalOrden(id, tx);
  });
  return obtenerOrden(user, id);
}

export async function enviarCotizacionOrden(user: AuthUser, id: number) {
  const o = await obtenerFilaOrden(id);
  if (o.sinCuenta) {
    throw conflict('Este cliente no tiene cuenta: registra su autorización por teléfono');
  }
  if (o.cotizacionEnviada) throw conflict('La cotización ya fue enviada');
  const conceptos = await obtenerConceptosOrden(id);
  if (!conceptos.length) throw conflict('La cotización está vacía');
  const total = round2(conceptos.reduce((s, c) => s + c.subtotal, 0));

  await execute(
    `UPDATE OrdenesTrabajo
     SET cotizacion_enviada = 1, autorizacion = N'Pendiente',
         estado = CASE WHEN estado IN (N'Recibida', N'En diagnóstico') THEN N'Cotizada' ELSE estado END
     WHERE id_orden = @id`,
    { id }
  );
  await notificar({
    audiencia: 'cliente', usuarioId: o.clienteId, tipo: 'cotizacion', tono: 'amber',
    titulo: 'Tienes una cotización por autorizar',
    detalle: `${o.folio} · ${o.vehiculo} · Total ${fmtMoney(total)} (IVA incluido)`,
    refTipo: 'orden', refId: id,
  });
  return obtenerOrden(user, id);
}

export async function decidirAutorizacionOrden(user: AuthUser, id: number, decision: 'Autorizada' | 'Rechazada') {
  const o = await obtenerFilaOrden(id);
  const esCliente = !isStaff(user);

  if (esCliente) {
    if (o.clienteId !== user.id) throw notFound('Orden no encontrada');
    if (!o.cotizacionEnviada) throw conflict('La cotización todavía no ha sido enviada');
  } else if (!o.sinCuenta) {
    throw conflict('Este cliente tiene cuenta: la autorización la registra él desde la app');
  }
  if (o.autorizacion !== 'Pendiente') throw conflict(`La cotización ya fue ${o.autorizacion.toLowerCase()}`);

  const conceptos = await obtenerConceptosOrden(id);
  if (!conceptos.length) throw conflict('La cotización está vacía');
  const total = round2(conceptos.reduce((s, c) => s + c.subtotal, 0));

  const n = await execute(
    `UPDATE OrdenesTrabajo
     SET autorizacion = @d, cotizacion_enviada = 1,
         estado = CASE WHEN @d = N'Autorizada' AND estado IN (N'Recibida', N'En diagnóstico', N'Cotizada')
                       THEN N'Autorizada' ELSE estado END
     WHERE id_orden = @id AND autorizacion = N'Pendiente'`,
    { id, d: decision }
  );
  if (!n) throw conflict('La cotización ya fue respondida');

  if (esCliente) {
    const ok = decision === 'Autorizada';
    await notificar({
      audiencia: 'personal', tipo: 'cotizacion', tono: ok ? 'green' : 'red',
      titulo: ok ? 'Cotización autorizada' : 'Cotización rechazada',
      detalle: `${o.cliente} ${ok ? 'autorizó' : 'rechazó'} la cotización de ${o.folio}${ok ? ' · ' + fmtMoney(total) : ''}`,
      refTipo: 'orden', refId: id,
    });
  }
  return obtenerOrden(user, id);
}