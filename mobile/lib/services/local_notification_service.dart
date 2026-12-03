import 'backend_config.dart';
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui';
import 'package:flutter_background_service/flutter_background_service.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';

@pragma('vm:entry-point')
Future<void> onStartBackgroundService(ServiceInstance service) async {
  DartPluginRegistrant.ensureInitialized();
  await BackendConfig.init();

  final plugin = FlutterLocalNotificationsPlugin();
  const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
  await plugin.initialize(const InitializationSettings(android: androidInit));

  String? tokenMemoria;

  service.on('setToken').listen((event) async {
    final t = event?['token']?.toString();
    if (t != null && t.isNotEmpty) {
      tokenMemoria = t;
      await BackendConfig.init();
    final prefs = await SharedPreferences.getInstance();
      await prefs.setString('sima_jwt_token', t);
    }
  });

  Timer.periodic(const Duration(seconds: 8), (_) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.reload();

      final token = tokenMemoria ?? prefs.getString('sima_jwt_token');
      if (token == null || token.isEmpty) return;

      await LocalNotificationService._consultarConPlugin(
        plugin: plugin,
        prefs: prefs,
        token: token,
      );
    } catch (_) { await BackendConfig.refresh(force: true);}
  });
}

class LocalNotificationService {
  static final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  static bool _inicializado = false;
  static String? authToken;

  static Future<void> init() async {
    if (_inicializado) return;

    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    await _plugin.initialize(const InitializationSettings(android: androidInit));

    final androidImpl = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();

    await androidImpl?.requestNotificationsPermission();

    // Canal silencioso para el servicio activo en segundo plano
    await androidImpl?.createNotificationChannel(
      const AndroidNotificationChannel(
        'sima_servicio_fondo',
        'Conexión en segundo plano SIMA',
        description: 'Mantiene activa la recepción de alertas del taller',
        importance: Importance.low,
      ),
    );

    // Canal de alta prioridad para alertas reales
    await androidImpl?.createNotificationChannel(
      const AndroidNotificationChannel(
        'sima_alertas_canal',
        'Alertas de Taller SIMA',
        description: 'Notificaciones en tiempo real de citas y órdenes',
        importance: Importance.max,
      ),
    );

    final prefs = await SharedPreferences.getInstance();
    authToken = prefs.getString('sima_jwt_token');

    final service = FlutterBackgroundService();
    await service.configure(
      androidConfiguration: AndroidConfiguration(
        onStart: onStartBackgroundService,
        autoStart: true,
        isForegroundMode: true,
        notificationChannelId: 'sima_servicio_fondo',
        initialNotificationTitle: 'SIMA Móvil',
        initialNotificationContent: 'Conectado para recibir avisos del taller',
        foregroundServiceNotificationId: 888,
      ),
      iosConfiguration: IosConfiguration(
        autoStart: false,
      ),
    );

    await service.startService();
    _inicializado = true;
  }

  static String? captarToken(String? token) {
    if (token != null && token.isNotEmpty && authToken != token) {
      authToken = token;
      SharedPreferences.getInstance().then((prefs) {
        prefs.setString('sima_jwt_token', token);
      });
      FlutterBackgroundService().invoke('setToken', {'token': token});
    }
    return token;
  }

  static int _extraerId(dynamic item) {
    if (item is! Map) return 0;
    final raw =
        item['id_notificacion'] ?? item['id'] ?? item['idNotificacion'] ?? 0;
    return raw is int ? raw : int.tryParse(raw.toString()) ?? 0;
  }

  static Future<void> _consultarConPlugin({
    required FlutterLocalNotificationsPlugin plugin,
    required SharedPreferences prefs,
    required String token,
  }) async {
    final client = HttpClient();
    try {
      client.connectionTimeout = const Duration(seconds: 6);
      final req = await client.getUrl(Uri.parse('${BackendConfig.apiBaseUrl}/notificaciones'));
      req.headers.set('Authorization', 'Bearer $token');
      req.headers.set('Content-Type', 'application/json');

      final res = await req.close();
      if (res.statusCode != 200) { await BackendConfig.refresh(force: true); return; }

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

      if (lista.isEmpty) return;

      final noLeidas = lista
          .where((n) =>
              n is Map &&
              (n['leida'] == false || n['leida'] == 0 || n['leida'] == null))
          .toList();

      if (noLeidas.isEmpty) {
        if (!prefs.containsKey('sima_ultimo_notif_id')) {
          await prefs.setInt('sima_ultimo_notif_id', 0);
        }
        return;
      }

      noLeidas.sort((a, b) => _extraerId(b).compareTo(_extraerId(a)));
      final masReciente = noLeidas.first as Map;
      final int idActual = _extraerId(masReciente);

      final int ultimoGuardado = prefs.getInt('sima_ultimo_notif_id') ?? -1;

      if (ultimoGuardado == -1) {
        await prefs.setInt('sima_ultimo_notif_id', idActual);
        return;
      }

      if (idActual > ultimoGuardado) {
        await prefs.setInt('sima_ultimo_notif_id', idActual);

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

        await plugin.show(
          idActual,
          titulo,
          mensaje,
          const NotificationDetails(android: androidDetails),
        );
      }
    } catch (_) {
    } finally {
      client.close();
    }
  }
}
