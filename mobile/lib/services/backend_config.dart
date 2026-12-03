import 'dart:convert';
import 'dart:io';
import 'package:shared_preferences/shared_preferences.dart';

class BackendConfig {
  static const String _prefsKey = 'sima_dynamic_base_url';
  static const String _githubApiUrl =
      'https://api.github.com/repos/player-ed/SIMA-AHORA-SI/contents/url.json';

  static String _currentUrl = 'https://bc961521028851.app.lhr.life';
  static DateTime _lastCheck = DateTime.fromMillisecondsSinceEpoch(0);
  static Future<void>? _inflight;

  static String get baseUrl {
    if (DateTime.now().difference(_lastCheck).inSeconds > 15) {
      refresh();
    }
    return _currentUrl;
  }

  static String get apiBaseUrl => '$baseUrl/api/v1';

  static Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    final saved = prefs.getString(_prefsKey);
    if (saved != null && saved.startsWith('http')) {
      _currentUrl = saved;
    }
    await refresh(force: true);
  }

  static Future<void> refresh({bool force = false}) {
    if (!force && DateTime.now().difference(_lastCheck).inSeconds < 10) {
      return Future.value();
    }
    if (_inflight != null) return _inflight!;
    _inflight = _doRefresh().whenComplete(() => _inflight = null);
    return _inflight!;
  }

  static Future<void> _doRefresh() async {
    _lastCheck = DateTime.now();
    final client = HttpClient();
    try {
      client.connectionTimeout = const Duration(seconds: 4);
      final req = await client.getUrl(Uri.parse(_githubApiUrl));
      req.headers.set('Accept', 'application/vnd.github.raw+json');
      req.headers.set('User-Agent', 'SIMA-Mobile-App');
      req.headers.set('Cache-Control', 'no-cache');

      final res = await req.close();
      if (res.statusCode == 200) {
        final body = await res.transform(utf8.decoder).join();
        final data = jsonDecode(body);
        final rawUrl = (data is Map ? data['url'] : null)?.toString().trim();
        if (rawUrl != null && rawUrl.startsWith('http')) {
          final cleanUrl = rawUrl.replaceAll(RegExp(r'/+$'), '');
          if (cleanUrl != _currentUrl) {
            _currentUrl = cleanUrl;
            final prefs = await SharedPreferences.getInstance();
            await prefs.setString(_prefsKey, cleanUrl);
          }
        }
      }
    } catch (_) {
    } finally {
      client.close();
    }
  }
}
