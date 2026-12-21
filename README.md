# HA-Shelly-Heizungsalarm

Störmelder für eine Hackschnitzelheizung: Leuchtet die Alarmlampe der Heizungssteuerung,
schickt ein **Shelly i4 Gen3** die Meldung an **Home Assistant**. Home Assistant verschickt
sie über **WAHA** in eine **WhatsApp-Gruppe**. Geht die Lampe wieder aus, kommt eine Entwarnung.

Die Heizung steht in einem anderen Haus mit eigenem Internetanschluss als Home Assistant.
Der Shelly erreicht Home Assistant deshalb über das Internet (HTTPS-Webhook).

![Systemübersicht](docs/systemuebersicht.svg)

---

## Inhalt

1. [Was macht der Störmelder?](#1-was-macht-der-störmelder)
2. [Teile](#2-teile)
3. [Schaltplan](#3-schaltplan)
4. [Shelly einrichten](#4-shelly-einrichten)
5. [Home Assistant einrichten](#5-home-assistant-einrichten)
6. [Test](#6-test)
7. [Fehlersuche](#7-fehlersuche)
8. [Sicherheit und Grenzen](#8-sicherheit-und-grenzen)
9. [Dateien im Repo](#9-dateien-im-repo)

---

## 1. Was macht der Störmelder?

| Ereignis | Was passiert |
|---|---|
| Alarmlampe länger als **10 s** an | 🔴 **Störung** – sofort **einmal** in die Gruppe |
| Störung besteht weiter | 🟠 **Erinnerung** nur um **06:30** und **17:00**, frühestens 2 h nach Beginn |
| Alarmlampe länger als **30 s** aus | 🟢 **Entwarnung** mit Dauer der Störung – einmal |
| Button „WhatsApp-Testnachricht senden“ im Dashboard | ℹ️ Testnachricht (prüft HA → WAHA → WhatsApp) |
| WhatsApp-Verbindung (WAHA) länger als 10 min weg | Push-Meldung aufs Handy des Betreuers, täglich 18:00 erneut |

Kurzes Flackern der Lampe wird ignoriert (Entprellung). Ist Home Assistant nicht erreichbar,
versucht der Shelly es alle 30 s erneut, höchstens 20-mal (≈ 10 Minuten).
Jede Meldung trägt eine **Meldungs-ID** – kommt sie doppelt an, verwirft Home Assistant die
Wiederholung. So entsteht kein Spam in der Gruppe.

Beispiel aus dem Test am 21.12.2026:

> 🔴 **STÖRUNG Hackschnitzelheizung**
> STÖRUNG an der Hackschnitzelheizung! Die Alarmlampe leuchtet seit 13:00 Uhr. Bitte Anlage prüfen.
>
> 🟢 **Entwarnung Hackschnitzelheizung**
> Entwarnung: Die Störung an der Hackschnitzelheizung ist behoben (13:03 Uhr). Dauer ca. 3 min.

---

## 2. Teile

| Teil | Hinweis |
|---|---|
| Shelly i4 Gen3 (oder Plus i4) | Versorgung 110–240 V AC, 4 Eingänge, nur **SW1** wird genutzt |
| Unterputz-/Verteilerdose oder Hutschienen-Adapter | berührungssicher, alles liegt auf 230 V |
| WLAN am Heizungsstandort | mit Internetzugang |
| Home Assistant, von außen per HTTPS erreichbar | Domain + Port, gültiges Zertifikat |
| WAHA (WhatsApp HTTP API) als HA-App | mit verknüpftem WhatsApp-Konto |
| WhatsApp-Gruppe | Empfänger einfach in die Gruppe aufnehmen |

---

## 3. Schaltplan

![Anschlussplan](docs/schaltplan.svg)

(PNG-Version: [docs/schaltplan.png](docs/schaltplan.png))

| Shelly-Klemme | Anschluss |
|---|---|
| **L** | Phase (Dauerstrom) aus demselben Stromkreis wie die Steuerung |
| **N** | Neutralleiter |
| **SW1** | **geschaltete Phase** zur Alarmlampe („L Alarm“) – parallel zur Lampe abgegriffen |
| SW2–SW4 | frei |

> ⚠️ **SW1 braucht die Phase, nicht den Neutralleiter.** Die Eingänge des Shelly erkennen
> „an“, wenn dort dieselbe Phase wie an L anliegt. Hängt der Neutralleiter der Lampe an SW1,
> „schwebt“ der Eingang und es gibt Fehlalarme (genau das war bis 21.12.2026 die Ursache).
> Die beiden L-Klemmen sind im Shelly verbunden – eine genügt.

> ⚠️ **230 V:** Anschluss nur spannungsfrei und durch eine Elektrofachkraft.

---

## 4. Shelly einrichten

1. Shelly in der Shelly-App oder unter `http://<IP-des-Shelly>` ins WLAN bringen,
   Firmware aktualisieren.
2. **Eingang 1 (SW1) → Typ „Switch“** einstellen.
3. **Scripts → Create script**, Inhalt von
   [`shelly/stoermelder_shelly_i4_gen3.js`](shelly/stoermelder_shelly_i4_gen3.js) einfügen, speichern.
4. Webhook-Adresse eintragen – **eine** der beiden Möglichkeiten:
   - **Empfohlen:** **Settings → KVS** → Schlüssel `ha_webhook_url`,
     Wert `https://<deine-domain>:<port>/api/webhook/<webhook-id>`
   - oder direkt im Skript in `CONFIG.ha_webhook_url` (dann Datei **nicht** veröffentlichen).
   Der Wert im KVS hat Vorrang.
5. **Run on startup** aktivieren und **Start** drücken.
   Im Log erscheint: `Störmelder gestartet – Home Assistant: eingetragen`.

Einstellungen im Skript (`CONFIG`):

| Wert | Standard | Bedeutung |
|---|---|---|
| `ENTPRELLUNG_EIN_S` | 10 | so lange muss die Lampe an sein → Störung |
| `ENTPRELLUNG_AUS_S` | 30 | so lange muss sie aus sein → Entwarnung |
| `SENDEVERSUCHE` | 20 | Versuche, wenn HA nicht erreichbar ist |
| `WIEDERHOLUNG_S` | 30 | Pause zwischen zwei Versuchen |
| `ANTWORT_TIMEOUT_S` | 10 | So lange wartet der Shelly auf die Antwort von HA |
| `SICHERHEIT_PAUSEN_S` | [120, 600] | Sicherheits-Wiederholungen nach „Timed out“, danach gilt die Meldung als zugestellt |
| `TEST_SPERRE_S` | 30 | Mindestabstand zwischen zwei Tests |
| `ha_zertifikat_pruefen` | true | `false` nur bei selbstsigniertem Zertifikat |

Browser-Adressen am Shelly (Skript-Nummer meist 1):

- `http://<IP>/script/1/status` – Zustand als JSON (`stoerung`, `eingang_roh`, `warteschlange`,
  `letzte_meldung`, `nicht_zugestellt`)
- `http://<IP>/script/1/test` – Testnachricht über die ganze Kette **ab dem Shelly**

Der Shelly sendet per `HTTP.Request` (POST) mit JSON
`{"id":"<start>-<nr>","typ":"stoerung|entwarnung|test","text":"…","standort":"…"}`
und dem Header `Connection: close`.

---

## 5. Home Assistant einrichten

Alle Vorlagen liegen in [`homeassistant/`](homeassistant/). Platzhalter ersetzen:
`DEINE-WEBHOOK-ID`, `GRUPPEN-ID@g.us`, `notify.mobile_app_DEIN_HANDY`.

### 5.1 WAHA-Befehle (`rest_command_waha.yaml`)

In die `configuration.yaml` übernehmen (vorher Sicherung), in `secrets.yaml` eintragen:

```yaml
waha_api_key: "<API-Key aus der WAHA-App-Konfiguration>"
```

Danach Home Assistant einmal neu starten. Der Hostname `f245669a-waha` ist die WAHA-App im
internen Netz von Home Assistant – ggf. an die eigene Installation anpassen.
Die Gruppen-ID (`…@g.us`) liefert WAHA unter `GET /api/default/groups`.

### 5.2 Helfer anlegen

Einstellungen → Geräte & Dienste → Helfer:

| Entität | Typ | Zweck |
|---|---|---|
| `input_boolean.hackschnitzel_storung_aktiv` | Schalter | Störung läuft (für Erinnerung/Entwarnung) |
| `input_datetime.hackschnitzel_storung_seit` | Datum + Uhrzeit | Beginn der letzten Störung |
| `input_text.hackschnitzel_letzte_meldung` | Text, max. 255 | letzte 15 Meldungs-IDs (Doppel-Sperre) |
| `input_boolean.whatsapp_waha_verbunden` | Schalter | WAHA-Verbindung OK |

### 5.3 Automationen und Skript

| Datei | Inhalt |
|---|---|
| `automation_stoermelder_webhook.yaml` | Webhook vom Shelly → WhatsApp-Gruppe, Erinnerung 06:30/17:00 |
| `automation_waha_ueberwachung.yaml` | **zwei** Automationen: WAHA-Status alle 5 min prüfen, Push bei Ausfall |
| `script_whatsapp_testnachricht.yaml` | Skript + Dashboard-Button für die Testnachricht |

Jeweils: Einstellungen → Automationen (bzw. Skripte) → Neu → ⋮ → „In YAML bearbeiten“ → einfügen.

Die Webhook-ID muss lang und zufällig sein – sie wirkt wie ein Passwort.
`local_only: false` ist nötig, weil der Shelly von außen kommt.

**Hinweis:** Home Assistant antwortet auf einen Webhook immer mit HTTP 200, auch wenn WAHA klemmt.
Die Wiederholung im Shelly greift also nur, wenn HA selbst nicht erreichbar ist. Ob WAHA
verbunden ist, überwacht HA mit der zweiten Automation.

---

## 6. Test

1. **HA → WhatsApp:** Dashboard-Button „WhatsApp-Testnachricht senden“ → „ℹ️ Test Störmelder“ in der Gruppe.
2. **Shelly → HA → WhatsApp:** `http://<IP>/script/1/test` im Browser (im Netz des Shelly).
   Im Shelly-Log (**Diagnostics**) muss **einmal** `An Home Assistant übergeben` stehen.
3. **Echte Störung:** Alarm an der Steuerung auslösen (oder durch die Elektrofachkraft die
   Phase an SW1 legen) → nach 10 s Störung, nach dem Abschalten und 30 s Entwarnung.
4. In `http://<IP>/script/1/status` sollte danach `warteschlange: 0` und `nicht_zugestellt: 0` stehen.

---

## 7. Fehlersuche

| Problem | Ursache / Lösung |
|---|---|
| Fehlalarme, Störung/Entwarnung im Wechsel | Neutralleiter statt Phase an SW1 → siehe [Schaltplan](#3-schaltplan) |
| Shelly-Log: `-104: Timed out`, obwohl die Meldung ankommt | **Umgangen ab v9.** Fehler im HTTP-Client des Shelly (Firmware 1.2.2 und 1.3.3): HA antwortet in < 1 s sauber (200, `Content-Length: 0`, `Connection: close`, Verbindung wird geschlossen – geprüft am 21.12.2026), der Shelly meldet trotzdem Timeout. v9 wiederholt dann nur noch nach 2 und 10 Minuten (HA verwirft Doppelte) und wertet die Meldung danach als zugestellt. Log: `Timed out – vermutlich trotzdem angekommen`. |
| Meldung kommt gar nicht an, Log zeigt Timeout | Internet am Heizungsstandort/zu Hause, Portfreigabe, Domain/Zertifikat prüfen. `curl -X POST https://<domain>:<port>/api/webhook/test` sollte `200` liefern. |
| Störung wird nicht gesendet, HA-Trace endet bei „Meldung bereits verarbeitet“ | Die Meldungs-ID steht schon in `input_text.hackschnitzel_letzte_meldung`. Wert auf `reset` setzen. **Nie** IDs von Hand vorausfüllen. |
| Keine Entwarnung / „Störung aktiv“ bleibt an | Schalter `input_boolean.hackschnitzel_storung_aktiv` auf der Verwaltungsseite ausschalten. |
| Gar nichts in WhatsApp, auch kein Test | WAHA-Session prüfen (QR-Code in WAHA neu scannen: WhatsApp → Verknüpfte Geräte). |
| `nicht_zugestellt` > 0 im Status | HA war länger als ~10 min nicht erreichbar, Meldung wurde verworfen. |

Nützlich: HA → Einstellungen → Automationen → Störmelder → **Traces** zeigt jede eingegangene
Meldung und warum sie gesendet oder verworfen wurde.

---

## 8. Sicherheit und Grenzen

- **Geheim halten:** Webhook-ID (wirkt wie ein Passwort), WAHA-API-Key, Gruppen-ID.
  Nichts davon gehört in dieses Repo. Die fertige Shelly-Datei mit eingetragenem Link
  (`*_FERTIG.js`) ist per `.gitignore` ausgeschlossen.
- Ist die Steuerung komplett stromlos, ist auch der Shelly aus und meldet **nichts**.
- Sind Internet oder Home Assistant länger als ~10 Minuten weg, geht die Meldung verloren.
- Der Störmelder ersetzt keine vorgeschriebene Sicherheitseinrichtung der Heizung.

---

## 9. Dateien im Repo

```
shelly/stoermelder_shelly_i4_gen3.js        Shelly-Skript (Vorlage, Webhook per KVS)
homeassistant/rest_command_waha.yaml        WAHA sendText + Session-Status
homeassistant/automation_stoermelder_webhook.yaml
homeassistant/automation_waha_ueberwachung.yaml
homeassistant/script_whatsapp_testnachricht.yaml
docs/schaltplan.svg / .png                  Anschlussplan
docs/systemuebersicht.svg / .png            Weg einer Meldung
archiv/                                     frühere ESP32-Varianten (nicht im Einsatz)
CHANGELOG.md                                Versionsverlauf
```
