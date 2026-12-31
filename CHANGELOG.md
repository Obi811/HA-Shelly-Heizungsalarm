# Änderungen

## Shelly-Skript

| Version | Datum | Änderung |
|---|---|---|
| v12 | 24.12.2026 | Lebenszeichen beim Start und danach alle 5 min (`typ: lebenszeichen`, **keine** WhatsApp-Nachricht). Echte Meldungen haben Vorrang. Neues Feld `letzter_kontakt` in `/status`. Seit 31.12.2026 im Einsatz. |
| v11 | 21.12.2026 | Aufgeräumt, gleiche Funktion: Notfall-Sonderbehandlung für „Timed out“ entfernt (kommt mit v10 nicht mehr vor; ein Timeout wird jetzt wie jeder Verbindungsfehler wiederholt, HA verwirft Doppelte). Adresse aus dem KVS wird bereinigt (verschlüsselte Form `%3A%2F` von der Shelly-Oberfläche, Leerzeichen, unsichtbare Zeichen, `/` am Ende). Bei HTTP 401/403 kein sinnloses Wiederholen mehr. Version im Log und in `/status`. **Abschlusstest am 21.12.2026 mit Brücke: Störung (14:38) und Entwarnung (14:39) je einmal angekommen, ohne Timeout. Projekt damit fertig.** |
| v10 | 21.12.2026 | Versand über die HA-Schnittstelle statt über den Webhook: Der Shelly startet `script.hackschnitzel_shelly_meldung` mit dem Token eines eigenen Benutzers ohne Admin-Rechte. Neue KVS-Schlüssel `ha_url` und `ha_token` (statt `ha_webhook_url`). **Das „-104: Timed out“ ist damit gelöst** – Ursache war die leere Antwort des Webhooks. Bei HTTP 401/403 Hinweis im Log. |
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
| 31.12.2026 | README aufgeräumt: Stand „v12 im Einsatz“, Hinweis auf den Defekt entfernt, veraltete „ab v12“-Hinweise gekürzt. |
| 24.12.2026 | Ordner `archiv/` entfernt (frühere ESP32-Varianten mit ESPHome/Arduino, nicht im Einsatz). In der Git-Historie bleiben sie erhalten (z. B. Tag v11). |
| 24.12.2026 | Aufgeräumt: `automation_stoermelder_webhook.yaml` heißt jetzt `automation_stoermelder.yaml` (Inhalt unverändert). Alte, bereits übernommene Branches gelöscht. In Home Assistant ändert sich nichts. |
| 24.12.2026 | Entwarnung geht zusätzlich als Push aufs Handy des Betreuers. Gleicher `tag` wie die Störungs-Push, die Störungs-Meldung auf dem Handy wird dadurch ersetzt. |
| 24.12.2026 | **Alter Webhook-Weg entfernt.** Die Automation reagiert nur noch auf das Skript `script.hackschnitzel_shelly_meldung` (Shelly ab v10). Keine offene Adresse ohne Anmeldung mehr. Shelly-Skripte bis v9 funktionieren nicht mehr. Name der Automation: „… (Shelly)“ statt „… (Shelly-Webhook)“. |
| 24.12.2026 | Push aufs Handy, wenn der Shelly offline ist (gut 20 min ohne Kontakt) und wenn er wieder online ist. Neue Automation `automation_push_shelly_offline.yaml`. Keine Fehlalarme nach HA-Neustart (5½ min Wartezeit). Nichts an WhatsApp. |
| 24.12.2026 | Anzeige „Shelly online“ und „Shelly letzter Kontakt“ im Dashboard. Zwei neue Helfer (`input_datetime.hackschnitzel_shelly_letzter_kontakt`, `input_boolean.hackschnitzel_shelly_online`), neue Automation `automation_shelly_online.yaml`. Skript `script.hackschnitzel_shelly_meldung` gibt Lebenszeichen nicht weiter, sondern merkt nur den letzten Kontakt. |
| 22.12.2026 | Störung geht zusätzlich als Push-Benachrichtigung (zeitkritisch) an das Handy des Betreuers – unabhängig von WhatsApp. |
| 22.12.2026 | **Fehler behoben:** War WhatsApp (WAHA) bei einer Störung getrennt, ging die Meldung verloren – auch nach dem Wiederverbinden kam nichts. Jetzt prüft die Automation die Antwort von WAHA. Schlägt das Senden fehl, wird der neue Helfer `input_boolean.hackschnitzel_meldung_nachholen` eingeschaltet. Sobald WhatsApp wieder verbunden ist (oder 10 min später), geht eine Nachreichung mit dem aktuellen Stand raus (Störung besteht noch / ist behoben). |
| 21.12.2026 | Neues Skript `script.hackschnitzel_shelly_meldung` (gibt die Meldung als Ereignis weiter). Automation hat einen zusätzlichen Ereignis-Auslöser; der Webhook bleibt als Reserve. Benutzer „Shelly“ ohne Admin-Rechte mit langlebigem Token. |
| 21.12.2026 | Doppel-Sperre: letzte 15 Meldungs-IDs in `input_text.hackschnitzel_letzte_meldung`. |
| 20.12.2026 | Störung einmal sofort, Erinnerung nur 06:30/17:00 (ab 2 h), Verwaltungsseite im Dashboard. |
| 13.11.2026 | Versand über `rest_command` direkt an WAHA, Überwachung der WAHA-Verbindung mit Push. |

## Installation

| Datum | Änderung |
|---|---|
| 31.12.2026 | Ersatz-Shelly mit Koppelrelais und eigener Sicherung eingebaut, Skript v12 eingespielt, neues Token im KVS. Lebenszeichen kommen alle 5 min an, „Shelly online“ ist an. Störmelder wieder in Betrieb. |
| 27.12.2026 | Neuer Anschlussplan mit Koppelrelais (Finder 13.31.8.230.4300): Alarmausgang der Steuerung GM+AT2 → Relaisspule A1/A2, Schließer 11/14 legt die Dauerphase auf SW1. Shelly fest über L/N mit eigener Sicherung. |
| 25.12.2026 | Shelly defekt: 10-A-Sicherungsautomat im Sicherungskasten hat ausgelöst. Gerätesicherung der Steuerung (3 A) ganz, Shelly mit Brandspuren, Platinensicherung durchgebrannt. Störmelder bis zum Umbau aus. |
| 21.12.2026 | Shelly-Skript v11 eingespielt, Benutzer „Shelly“ + Token im KVS. Abschlusstest mit Brücke erfolgreich. |
| 21.12.2026 | SW1 von Neutralleiter auf geschaltete Phase umgeklemmt (Ursache der Fehlalarme). Test mit Brücke: Störung und Entwarnung kamen je einmal an. |
