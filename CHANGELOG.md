# Änderungen

## Shelly-Skript

| Version | Datum | Änderung |
|---|---|---|
| v9 | 21.12.2026 | „Timed out“ wird gesondert behandelt: nur noch 2 Sicherheits-Wiederholungen (nach 2 und 10 min), dann gilt die Meldung als zugestellt. Antwort-Timeout 10 s. Wartende Meldungen blockieren neue nicht (Störung geht sofort raus). Echte Verbindungsfehler wie bisher 20 × 30 s. Firmware 1.3.3 behebt den Shelly-Fehler nicht. |
| v8 | 21.12.2026 | Senden per `HTTP.Request` mit Header `Connection: close`, Timeout 20 s. Sollte das falsche „-104: Timed out“ beheben – **im Test am 21.12.2026 nicht behoben**, der Shelly wiederholt weiterhin (HA verwirft die Wiederholungen). |
| v7 | 21.12.2026 | Meldungs-ID je Meldung (HA verwirft Wiederholungen), Warteschlange blockiert nicht mehr (hängende Meldung wird hinten angestellt). |
| v4 | 20.12.2026 | Erinnerungen entfernt (macht HA um 06:30/17:00), Entwarnung immer senden. |
| v3 | 20.12.2026 | Test per Dashboard-Button statt Taster an SW2. |
| v2 | 20.12.2026 | Nur noch WhatsApp über HA/WAHA (CallMeBot entfernt). |
| v1 | 13.11.2026 | Erste Version (CallMeBot), danach HA-Webhook als Hauptweg. |

## Home Assistant

| Datum | Änderung |
|---|---|
| 21.12.2026 | Doppel-Sperre: letzte 15 Meldungs-IDs in `input_text.hackschnitzel_letzte_meldung`. |
| 20.12.2026 | Störung einmal sofort, Erinnerung nur 06:30/17:00 (ab 2 h), Verwaltungsseite im Dashboard. |
| 13.11.2026 | Versand über `rest_command` direkt an WAHA, Überwachung der WAHA-Verbindung mit Push. |

## Installation

| Datum | Änderung |
|---|---|
| 21.12.2026 | SW1 von Neutralleiter auf geschaltete Phase umgeklemmt (Ursache der Fehlalarme). Test mit Brücke: Störung und Entwarnung kamen je einmal an. |
