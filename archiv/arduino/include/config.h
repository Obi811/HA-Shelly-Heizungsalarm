// =============================================================================
//  config.h – Einstellungen und Zugangsdaten (PLATZHALTER! Bitte anpassen)
//  Diese Datei niemals mit echten Daten veröffentlichen.
// =============================================================================
#pragma once

// ---- WLAN (nur 2,4 GHz) -----------------------------------------------------
#define WLAN_SSID        "MEIN_WLAN_NAME"
#define WLAN_PASSWORT    "MEIN_WLAN_PASSWORT"
#define HOSTNAME         "hackschnitzel-alarm"

// ---- CallMeBot (WhatsApp) ---------------------------------------------------
// Telefonnummer im internationalen Format MIT "+", z. B. "+491701234567"
#define CALLMEBOT_PHONE  "+49XXXXXXXXXXX"
// API-Key, den du per WhatsApp vom CallMeBot erhalten hast
#define CALLMEBOT_APIKEY "123456"

// ---- OTA-Update per WLAN ----------------------------------------------------
#define OTA_PASSWORT     "OTA_PASSWORT_AENDERN"

// ---- Texte ------------------------------------------------------------------
#define STANDORT         "Hackschnitzelheizung"

// ---- Pins -------------------------------------------------------------------
#define PIN_STOERUNG     27   // Relaiskontakt gegen GND (interner Pull-up aktiv)
#define PIN_STATUS_LED   2    // Onboard-LED (bei manchen Boards anders)
#define PIN_TEST_TASTER  0    // BOOT-Taste des DevKits: kurz drücken = Testnachricht

// ---- Zeiten -----------------------------------------------------------------
#define ENTPRELLUNG_EIN_MS      (10UL * 1000UL)        // 10 s geschlossen -> Störung
#define ENTPRELLUNG_AUS_MS      (30UL * 1000UL)        // 30 s offen -> Störung vorbei
#define ERINNERUNG_INTERVALL_MS (60UL * 60UL * 1000UL) // Erinnerung alle 60 min
#define WATCHDOG_TIMEOUT_S      60                     // Neustart, wenn Programm hängt

// ---- Optionen (true / false) ------------------------------------------------
#define ENTWARNUNG_SENDEN   true   // Nachricht, wenn die Störung vorbei ist
#define ERINNERUNG_SENDEN   true   // Erinnerung, solange die Störung besteht
