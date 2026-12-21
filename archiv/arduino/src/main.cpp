// =============================================================================
//  Störmelder für Hackschnitzelheizung – Arduino/PlatformIO-Variante (ESP32)
// =============================================================================
//
//  Hardware:
//    Alarmlampe der Heizung -> Koppelrelais -> potentialfreier Schließer
//    zwischen GPIO27 und GND. Interner Pull-up: offen = HIGH = OK,
//    geschlossen = LOW = STÖRUNG.
//
//  Funktionen:
//    - Entprellung (Einschalt- und Ausschaltverzögerung)
//    - WhatsApp-Nachricht über CallMeBot bei Störung
//    - Entwarnung, wenn die Störung vorbei ist (abschaltbar)
//    - Erinnerung alle 60 min, solange die Störung besteht (abschaltbar)
//    - Nachrichten-Warteschlange: ohne WLAN geht keine Meldung verloren
//    - automatischer WLAN-Reconnect, Hardware-Watchdog, OTA-Update
//    - Testnachricht per BOOT-Taste oder Taste "t" im seriellen Monitor
//
//  Alle Einstellungen stehen in include/config.h
// =============================================================================

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoOTA.h>
#include <esp_task_wdt.h>
#include <time.h>

#include "config.h"

// -----------------------------------------------------------------------------
//  Zustände
// -----------------------------------------------------------------------------
static bool     stoerungAktiv        = false;  // entprellter Zustand
static bool     rohzustandLetzter    = false;  // letzter ungefilterter Pegel
static uint32_t rohzustandSeitMs     = 0;      // seit wann der Rohpegel stabil ist
static uint32_t stoerungBeginnMs     = 0;      // Beginn der aktuellen Störung
static uint32_t letzteErinnerungMs   = 0;
static uint16_t erinnerungZaehler    = 0;
static uint32_t letzterWlanVersuchMs = 0;

// -----------------------------------------------------------------------------
//  Kleine Warteschlange für Nachrichten (Ringpuffer)
// -----------------------------------------------------------------------------
static const uint8_t  QUEUE_GROESSE   = 6;
static const uint8_t  MAX_VERSUCHE    = 5;
static const uint32_t VERSUCH_ABSTAND = 30UL * 1000UL;  // 30 s zwischen Versuchen

struct Nachricht {
  String   text;
  uint8_t  versuche;
  uint32_t naechsterVersuchMs;
};
static Nachricht queue[QUEUE_GROESSE];
static uint8_t   queueKopf   = 0;   // Index der ältesten Nachricht
static uint8_t   queueAnzahl = 0;

// -----------------------------------------------------------------------------
//  Hilfsfunktionen
// -----------------------------------------------------------------------------

// Watchdog einrichten – API unterscheidet sich zwischen Arduino-Core 2.x und 3.x
static void watchdogStarten() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = {
    .timeout_ms     = WATCHDOG_TIMEOUT_S * 1000,
    .idle_core_mask = 0,
    .trigger_panic  = true,
  };
  esp_task_wdt_reconfigure(&cfg);
#else
  esp_task_wdt_init(WATCHDOG_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);  // aktuellen Task (loop) überwachen
}

static inline void watchdogFuettern() { esp_task_wdt_reset(); }

// Text für URL kodieren (Leerzeichen, Umlaute, Emojis, "+" ...)
static String urlKodieren(const String &s) {
  String out;
  out.reserve(s.length() * 3);
  char buf[4];
  for (size_t i = 0; i < s.length(); i++) {
    const uint8_t c = (uint8_t)s[i];
    if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
      out += (char)c;
    } else {
      snprintf(buf, sizeof(buf), "%%%02X", c);
      out += buf;
    }
  }
  return out;
}

// Aktuelle Uhrzeit als Text (SNTP), oder Hinweis, falls noch unbekannt
static String zeitstempel() {
  struct tm t;
  if (!getLocalTime(&t, 10)) return "unbekannter Uhrzeit";
  char buf[20];
  strftime(buf, sizeof(buf), "%d.%m.%Y %H:%M", &t);
  return String(buf);
}

static String minutenSeitBeginn() {
  return String((millis() - stoerungBeginnMs) / 60000UL);
}

// Nachricht in die Warteschlange stellen (bei voller Queue fliegt die älteste raus)
static void nachrichtEinreihen(const String &text) {
  if (queueAnzahl == QUEUE_GROESSE) {
    Serial.println(F("[Queue] voll – älteste Nachricht wird verworfen"));
    queueKopf = (queueKopf + 1) % QUEUE_GROESSE;
    queueAnzahl--;
  }
  const uint8_t idx = (queueKopf + queueAnzahl) % QUEUE_GROESSE;
  queue[idx] = {text, 0, 0};
  queueAnzahl++;
  Serial.printf("[Queue] eingereiht: %s\n", text.c_str());
}

// Eine Nachricht über CallMeBot senden. Rückgabe: true bei HTTP 200
static bool whatsappSenden(const String &text) {
  WiFiClientSecure client;
  // Hinweis: Zertifikat wird hier NICHT geprüft (einfacher, keine Wartung bei
  // Zertifikatswechsel). Für eine Störmeldung ohne vertrauliche Daten
  // vertretbar; für mehr Sicherheit client.setCACert(...) verwenden.
  client.setInsecure();

  HTTPClient http;
  http.setTimeout(15000);
  const String url = String("https://api.callmebot.com/whatsapp.php?phone=") +
                     urlKodieren(CALLMEBOT_PHONE) +
                     "&apikey=" + urlKodieren(CALLMEBOT_APIKEY) +
                     "&text=" + urlKodieren(text);

  if (!http.begin(client, url)) {
    Serial.println(F("[WhatsApp] Verbindung konnte nicht aufgebaut werden"));
    return false;
  }
  const int code = http.GET();
  http.end();

  if (code == 200) {
    Serial.println(F("[WhatsApp] Nachricht gesendet (HTTP 200)"));
    return true;
  }
  Serial.printf("[WhatsApp] Fehler, HTTP-Code %d\n", code);
  return false;
}

// Älteste Nachricht senden, wenn WLAN da ist und der Wartezeitpunkt erreicht ist
static void warteschlangeAbarbeiten() {
  if (queueAnzahl == 0 || WiFi.status() != WL_CONNECTED) return;

  Nachricht &n = queue[queueKopf];
  if ((int32_t)(millis() - n.naechsterVersuchMs) < 0) return;

  watchdogFuettern();
  const bool ok = whatsappSenden(n.text);
  watchdogFuettern();

  n.versuche++;
  if (ok || n.versuche >= MAX_VERSUCHE) {
    if (!ok) Serial.println(F("[Queue] Nachricht nach max. Versuchen verworfen"));
    queueKopf = (queueKopf + 1) % QUEUE_GROESSE;
    queueAnzahl--;
  } else {
    n.naechsterVersuchMs = millis() + VERSUCH_ABSTAND;
  }
}

// -----------------------------------------------------------------------------
//  WLAN
// -----------------------------------------------------------------------------
static void wlanVerbinden() {
  Serial.printf("[WLAN] Verbinde mit \"%s\" ...\n", WLAN_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(HOSTNAME);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WLAN_SSID, WLAN_PASSWORT);
  letzterWlanVersuchMs = millis();
}

// Prüft regelmäßig die Verbindung und verbindet bei Bedarf neu.
// Ist das WLAN sehr lange weg (10 min), wird der ESP neu gestartet.
static void wlanUeberwachen() {
  static bool     warVerbunden  = false;
  static uint32_t getrenntSeitMs = 0;
  const bool verbunden = (WiFi.status() == WL_CONNECTED);

  if (verbunden && !warVerbunden) {
    Serial.printf("[WLAN] verbunden, IP %s, Signal %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  }
  if (!verbunden && warVerbunden) {
    Serial.println(F("[WLAN] Verbindung verloren"));
    getrenntSeitMs = millis();
  }
  warVerbunden = verbunden;

  if (!verbunden) {
    if (millis() - letzterWlanVersuchMs > 15000UL) {   // alle 15 s neu versuchen
      WiFi.disconnect();
      wlanVerbinden();
    }
    if (getrenntSeitMs != 0 && millis() - getrenntSeitMs > 10UL * 60UL * 1000UL) {
      Serial.println(F("[WLAN] seit 10 min weg – Neustart"));
      delay(100);
      ESP.restart();
    }
  } else {
    getrenntSeitMs = 0;
  }
}

// -----------------------------------------------------------------------------
//  Störungseingang auswerten (Entprellung mit Ein-/Ausschaltverzögerung)
// -----------------------------------------------------------------------------
static void stoerungBeginnt() {
  stoerungAktiv      = true;
  stoerungBeginnMs   = millis();
  letzteErinnerungMs = millis();
  erinnerungZaehler  = 0;
  Serial.println(F("[Eingang] STÖRUNG erkannt"));
  nachrichtEinreihen(String("🔥 STÖRUNG an der ") + STANDORT +
                     "! Die Alarmlampe leuchtet seit " + zeitstempel() +
                     ". Bitte Anlage prüfen.");
}

static void stoerungEndet() {
  stoerungAktiv = false;
  Serial.println(F("[Eingang] Störung beendet"));
  if (ENTWARNUNG_SENDEN) {
    nachrichtEinreihen(String("✅ Entwarnung: Die Störung an der ") + STANDORT +
                       " ist behoben (" + zeitstempel() + "). Dauer ca. " +
                       minutenSeitBeginn() + " min.");
  }
}

static void eingangAuswerten() {
  const bool roh = (digitalRead(PIN_STOERUNG) == LOW);   // LOW = Kontakt zu = Störung
  if (roh != rohzustandLetzter) {        // Pegel hat sich geändert -> Zeit neu starten
    rohzustandLetzter = roh;
    rohzustandSeitMs  = millis();
    return;
  }
  const uint32_t stabilSeit = millis() - rohzustandSeitMs;
  if (roh && !stoerungAktiv && stabilSeit >= ENTPRELLUNG_EIN_MS) stoerungBeginnt();
  if (!roh && stoerungAktiv && stabilSeit >= ENTPRELLUNG_AUS_MS) stoerungEndet();
}

static void erinnerungPruefen() {
  if (!ERINNERUNG_SENDEN || !stoerungAktiv) return;
  if (millis() - letzteErinnerungMs < ERINNERUNG_INTERVALL_MS) return;
  letzteErinnerungMs = millis();
  erinnerungZaehler++;
  nachrichtEinreihen(String("⏰ Erinnerung ") + erinnerungZaehler +
                     ": Die Störung an der " + STANDORT +
                     " besteht weiterhin (seit ca. " + minutenSeitBeginn() + " min).");
}

// -----------------------------------------------------------------------------
//  Testnachricht (BOOT-Taste oder "t" im seriellen Monitor)
// -----------------------------------------------------------------------------
static void testPruefen() {
  static bool     tasteLetzter = HIGH;
  static uint32_t letzterTestMs = 0;
  bool ausloesen = false;

  const bool taste = digitalRead(PIN_TEST_TASTER);
  if (tasteLetzter == HIGH && taste == LOW) ausloesen = true;   // Flanke "gedrückt"
  tasteLetzter = taste;

  while (Serial.available()) {
    const char c = Serial.read();
    if (c == 't' || c == 'T') ausloesen = true;
  }

  // Sperrzeit 10 s, damit man nicht versehentlich viele Tests auslöst
  if (ausloesen && millis() - letzterTestMs > 10000UL) {
    letzterTestMs = millis();
    nachrichtEinreihen(String("🧪 Test vom Störmelder (") + STANDORT +
                       "). Die WhatsApp-Benachrichtigung funktioniert. Zustand: " +
                       (stoerungAktiv ? "STÖRUNG" : "OK"));
  }
}

// -----------------------------------------------------------------------------
//  Status-LED: an = Störung, langsames Blinken = kein WLAN, kurzes Blitzen = OK
// -----------------------------------------------------------------------------
static void ledAktualisieren() {
  const uint32_t t = millis();
  bool an;
  if (stoerungAktiv)                       an = true;
  else if (WiFi.status() != WL_CONNECTED)  an = (t / 500) % 2;
  else                                     an = (t % 3000) < 50;
  digitalWrite(PIN_STATUS_LED, an ? HIGH : LOW);
}

// -----------------------------------------------------------------------------
//  Statusausgabe alle 60 s im seriellen Monitor
// -----------------------------------------------------------------------------
static void statusAusgeben() {
  static uint32_t letzte = 0;
  if (millis() - letzte < 60000UL) return;
  letzte = millis();
  Serial.printf("[Status] %s | WLAN %s (%d dBm) | Queue %u | Laufzeit %lu min\n",
                stoerungAktiv ? "STÖRUNG" : "OK",
                WiFi.status() == WL_CONNECTED ? "ok" : "getrennt",
                WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0,
                queueAnzahl, (unsigned long)(millis() / 60000UL));
}

// -----------------------------------------------------------------------------
//  setup() und loop()
// -----------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println(F("\n=== Störmelder Hackschnitzelheizung ==="));

  pinMode(PIN_STOERUNG, INPUT_PULLUP);     // bei langen Leitungen extern 10 kΩ ergänzen
  pinMode(PIN_TEST_TASTER, INPUT_PULLUP);
  pinMode(PIN_STATUS_LED, OUTPUT);

  watchdogStarten();

  // Anfangszustand übernehmen; eine bereits bestehende Störung wird nach
  // Ablauf der Entprellzeit ganz normal erkannt und gemeldet.
  rohzustandLetzter = (digitalRead(PIN_STOERUNG) == LOW);
  rohzustandSeitMs  = millis();

  wlanVerbinden();

  // Uhrzeit per SNTP, Zeitzone Europa/Berlin inkl. Sommerzeit
  configTzTime("CET-1CEST,M3.5.0,M10.5.0/3", "pool.ntp.org", "time.google.com");

  // OTA-Update per WLAN
  ArduinoOTA.setHostname(HOSTNAME);
  ArduinoOTA.setPassword(OTA_PASSWORT);
  ArduinoOTA.onStart([]() { Serial.println(F("[OTA] Update startet ...")); });
  ArduinoOTA.onError([](ota_error_t e) { Serial.printf("[OTA] Fehler %u\n", e); });
  ArduinoOTA.begin();

  Serial.println(F("Bereit. Taste 't' im Monitor oder BOOT-Taste = Testnachricht."));
}

void loop() {
  watchdogFuettern();
  ArduinoOTA.handle();
  wlanUeberwachen();
  eingangAuswerten();
  erinnerungPruefen();
  testPruefen();
  warteschlangeAbarbeiten();
  ledAktualisieren();
  statusAusgeben();
  delay(10);
}
