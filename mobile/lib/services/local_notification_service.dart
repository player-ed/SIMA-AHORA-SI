import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

class LocalNotificationService {
  static final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  static int _ultimoIdNotificado = -1;
  static bool _inicializado = false;
  static Timer? _timer;
  static String? authToken;
  static const String _baseUrl = 'https://bonds-titans-status-troops.trycloudflare.com/api/v1';

  static Future<void> init() async {
    if (_inicializado) return;

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const settings = InitializationSettings(android: androidInit);
    await _plugin.initialize(settings);

    await _plugin
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.requestNotificationsPermission();

    _inicializado = true;
    iniciarMonitoreo();
  }

  static String? captarToken(String? token) {
    if (token != null && token.isNotEmpty && authToken != token) {
      authToken = token;
      Future.microtask(() => consultarServidor());
    }
    return token;
  }

  static void iniciarMonitoreo() {
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 8), (_) => consultarServidor());
  }

  static int _extraerId(dynamic item) {
    if (item is! Map) return 0;
    final raw = item['id_notificacion'] ?? item['id'] ?? item['idNotificacion'] ?? 0;
    return raw is int ? raw : int.tryParse(raw.toString()) ?? 0;
  }

  static Future<void> consultarServidor() async {
    final token = authToken;
    if (token == null || token.isEmpty) return;

    final client = HttpClient();
    try {
      client.connectionTimeout = const Duration(seconds: 6);
      final req = await client.getUrl(Uri.parse('$_baseUrl/notificaciones'));
      req.headers.set('Authorization', 'Bearer $token');
      req.headers.set('Content-Type', 'application/json');

      final res = await req.close();
      if (res.statusCode != 200) return;

      final body = await res.transform(utf8.decoder).join();
      final decoded = jsonDecode(body);

      List<dynamic> lista = [];
      if (decoded is List) {
        lista = decoded;
      } else if (decoded is Map) {
        if (decoded['data'] is List) {
          lista = decoded['data'];
        } else if (decoded['notificaciones'] is List) {
          lista = decoded['notificaciones'];
        } else if (decoded['items'] is List) {
          lista = decoded['items'];
        }
      }

      await verificarYMostrar(lista);
    } catch (_) {
    } finally {
      client.close();
    }
  }

  static Future<void> verificarYMostrar(List<dynamic> notificaciones) async {
    if (notificaciones.isEmpty) return;

    final noLeidas = notificaciones
        .where((n) =>
            n is Map &&
            (n['leida'] == false || n['leida'] == 0 || n['leida'] == null))
        .toList();

    if (noLeidas.isEmpty) {
      if (_ultimoIdNotificado == -1) _ultimoIdNotificado = 0;
      return;
    }

    noLeidas.sort((a, b) => _extraerId(b).compareTo(_extraerId(a)));
    final masReciente = noLeidas.first as Map;
    final int idActual = _extraerId(masReciente);

    if (_ultimoIdNotificado == -1) {
      _ultimoIdNotificado = idActual;
      return;
    }

    if (idActual > _ultimoIdNotificado) {
      _ultimoIdNotificado = idActual;

      const androidDetails = AndroidNotificationDetails(
        'sima_alertas_canal',
        'Alertas de Taller SIMA',
        channelDescription: 'Notificaciones en tiempo real de citas y órdenes',
        importance: Importance.max,
        priority: Priority.high,
        playSound: true,
        enableVibration: true,
      );

      final titulo = (masReciente['titulo'] ??
              masReciente['asunto'] ??
              'Actualización SIMA')
          .toString();
      final mensaje = (masReciente['mensaje'] ??
              masReciente['descripcion'] ??
              'Tienes una nueva actualización de tu vehículo')
          .toString();

      await _plugin.show(
        idActual,
        titulo,
        mensaje,
        const NotificationDetails(android: androidDetails),
      );
    }
  }
}
