# HA-Shelly-Heizungsalarm

Störmelder für eine Hackschnitzelheizung: Leuchtet die Alarmlampe der Heizungssteuerung,
schickt ein **Shelly i4 Gen3** die Meldung an **Home Assistant**. Home Assistant verschickt
sie über **WAHA** in eine **WhatsApp-Gruppe**. Geht die Lampe wieder aus, kommt eine Entwarnung.

Die Heizung steht in einem anderen Haus mit eigenem Internetanschluss als Home Assistant.
Der Shelly erreicht Home Assistant deshalb über das Internet (HTTPS).
Er ruft dafür ein kleines Skript in Home Assistant auf und meldet sich mit dem
Zugangsschlüssel (Token) eines eigenen Benutzers **ohne Admin-Rechte** an.

> ✅ **Stand: fertig und im Einsatz** (Shelly-Skript **v11**, seit 21.12.2026).
> Abschlusstest am 21.12.2026 mit Brücke an SW1: Störung und Entwarnung kamen je **genau einmal**
> in der Gruppe an. Home Assistant hat jeweils in unter einer Sekunde geantwortet, kein „Timed out“ mehr.

> 🆕 **v12 ist fertig, aber noch nicht installiert** (Stand 24.12.2026). Der Shelly meldet sich
> damit zusätzlich alle 5 Minuten bei Home Assistant, und das Dashboard zeigt „Shelly online“
> bzw. „offline“. Bisher nur am Rechner simuliert, noch nicht auf dem echten Shelly getestet.

> ⚠️ **Shelly am 25.12.2026 defekt** (der 10-A-Sicherungsautomat im Sicherungskasten hat ausgelöst, die
> Gerätesicherung der Steuerung blieb ganz, der Shelly hat Brandspuren und seine Platinensicherung ist durchgebrannt).
> Der Störmelder ist bis zum Umbau **aus**. Neu: Der Shelly hängt nicht mehr direkt am
> Alarmausgang, sondern hinter einem **Koppelrelais** und hat eine eigene Sicherung –
> siehe [Schaltplan](#3-schaltplan). Umbau noch nicht erfolgt (Stand 27.12.2026).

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
10. [Entstehung: Warum Skript + Token statt Webhook?](#10-entstehung-warum-skript--token-statt-webhook)

---

## 1. Was macht der Störmelder?

| Ereignis | Was passiert |
|---|---|
| Alarmlampe länger als **10 s** an | 🔴 **Störung** – sofort **einmal** in die Gruppe |
| Störung besteht weiter | 🟠 **Erinnerung** nur um **06:30** und **17:00**, frühestens 2 h nach Beginn |
| Alarmlampe länger als **30 s** aus | 🟢 **Entwarnung** mit Dauer der Störung – einmal, zusätzlich als Push aufs Handy des Betreuers (ersetzt dort die Störungs-Push) |
| Button „WhatsApp-Testnachricht senden“ im Dashboard | ℹ️ Testnachricht (prüft HA → WAHA → WhatsApp) |
| WhatsApp-Verbindung (WAHA) länger als 10 min weg | Push-Meldung aufs Handy des Betreuers, täglich 18:00 erneut |
| Lebenszeichen vom Shelly (ab v12) alle **5 min** | Anzeige „Shelly online“ im Dashboard. Nach **15 min** ohne Kontakt geht sie aus. Es wird **keine** WhatsApp-Nachricht verschickt. |
| Shelly gut **20 min** ohne Kontakt (ab v12) | ⚠️ Push-Meldung „Störmelder offline“ aufs Handy des Betreuers, danach ✅ „wieder online“. Nichts an WhatsApp. |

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
| Koppelrelais Finder 13.31.8.230.4300 (oder gleichwertig) | Spule 230 V AC (A1/A2), monostabil, 1 Schließer 12 A, passt in eine Unterputz-/Schalterdose |
| Eigene Sicherung für den Shelly | z. B. Feinsicherung im Halter oder kleiner Leitungsschutzschalter – den Wert legt die Elektrofachkraft fest |
| Unterputz-/Verteilerdose oder Hutschienen-Adapter | berührungssicher, alles liegt auf 230 V |
| WLAN am Heizungsstandort | mit Internetzugang |
| Home Assistant, von außen per HTTPS erreichbar | Domain + Port, gültiges Zertifikat |
| Eigener HA-Benutzer „Shelly“ ohne Admin-Rechte | mit langlebigem Zugriffstoken (siehe 5.1) |
| WAHA (WhatsApp HTTP API) als HA-App | mit verknüpftem WhatsApp-Konto |
| WhatsApp-Gruppe | Empfänger einfach in die Gruppe aufnehmen |

---

## 3. Schaltplan

![Anschlussplan](docs/schaltplan.svg)

(PNG-Version: [docs/schaltplan.png](docs/schaltplan.png))

Die Heizungssteuerung ist eine **GM+AT2** (Grundmodul). Die Alarmlampe hängt dort am
**Ausgang ALARM** zwischen **L1** (geschaltet) und **N**. Die genaue Lage der Klemmen steht im
Schaltplan im Gehäuse der Steuerung.

| Von | Nach | Zweck |
|---|---|---|
| Steuerung ALARM **L1** | Relais **A1** | Spule, parallel zur Alarmlampe |
| Steuerung ALARM **N** | Relais **A2** | Spule, parallel zur Alarmlampe |
| Dauerphase **L** über eigene Sicherung | Shelly **L** und Relais **11** | Versorgung Shelly + Kontakt |
| Relais **14** | Shelly **SW1** | Phase bei Alarm |
| Neutralleiter **N** | Shelly **N** | Versorgung Shelly |
| – | Shelly SW2–SW4 | frei |

So funktioniert es: Leuchtet die Lampe, zieht das Relais an. Sein Schließer legt die Phase,
an der auch der Shelly hängt, auf SW1. Der Shelly erkennt das als „an“.

> ℹ️ **Warum das Relais?** Bis 25.12.2026 hing SW1 direkt am Alarmausgang. Dann hat der 10-A-Sicherungsautomat
> im Sicherungskasten ausgelöst. Die Gerätesicherung der Steuerung (3 A) blieb ganz, der Shelly hat
> Brandspuren und seine Platinensicherung ist durchgebrannt. Die genaue Ursache ist unklar. Mit dem Relais ist der Shelly
> vom Alarmausgang getrennt: Der Ausgang treibt nur noch die Relaisspule, und der Shelly hat eine
> eigene Sicherung. Fällt er wieder aus, löst nur seine Sicherung aus und nicht der Automat im
> Sicherungskasten – die Heizung läuft dann weiter. Dafür muss die Sicherung des Shelly deutlich
> kleiner als 10 A sein.

> ⚠️ **SW1 braucht dieselbe Phase wie L.** Deshalb kommen Shelly-L und Relais-Klemme 11 vom selben
> Draht. Ein Neutralleiter an SW1 lässt den Eingang „schweben“ und gibt Fehlalarme
> (das war bis 21.12.2026 die Ursache). Die beiden L-Klemmen im Shelly sind verbunden – eine genügt.

> ℹ️ Relais-Klemmen (A1, A2, 11, 14) vor dem Anschluss mit dem Aufdruck am Gehäuse vergleichen.

> ⚠️ **230 V:** Anschluss nur spannungsfrei und durch eine Elektrofachkraft.

---

## 4. Shelly einrichten

1. Shelly in der Shelly-App oder unter `http://<IP-des-Shelly>` ins WLAN bringen,
   Firmware aktualisieren.
2. **Eingang 1 (SW1) → Typ „Switch“** einstellen.
3. **Scripts → Create script**, Inhalt von
   [`shelly/stoermelder_shelly_i4_gen3.js`](shelly/stoermelder_shelly_i4_gen3.js) einfügen, speichern.
4. Zugang zu Home Assistant im Shelly speichern: **Settings → KVS** → zwei Einträge anlegen:

   | Schlüssel | Wert | Beispiel |
   |---|---|---|
   | `ha_url` | Adresse von Home Assistant, **ohne** `/` am Ende | `https://<deine-domain>:<port>` |
   | `ha_token` | Langlebiges Zugriffstoken des Benutzers „Shelly“ (siehe 5.1) | lange Zeichenkette |

   Das Token gehört **nur** in den KVS, nie ins Skript. Der KVS-Wert hat Vorrang vor dem Skript.
5. **Run on startup** aktivieren und **Start** drücken.
   Im Log erscheint: `Störmelder v12 gestartet – Home Assistant: https://…` (mit der eingetragenen
   Adresse). Steht dort `NICHT eingetragen`, fehlt `ha_url` oder `ha_token`.
   Hinweis: Die Shelly-Oberfläche speichert die Adresse manchmal verschlüsselt (`https%3A%2F%2F…`).
   Das Skript korrigiert das ab v11 selbst, ebenso Leerzeichen und einen `/` am Ende.
   Wer später etwas im KVS ändert, stoppt das Skript einmal und startet es neu.

Einstellungen im Skript (`CONFIG`):

| Wert | Standard | Bedeutung |
|---|---|---|
| `ENTPRELLUNG_EIN_S` | 10 | so lange muss die Lampe an sein → Störung |
| `ENTPRELLUNG_AUS_S` | 30 | so lange muss sie aus sein → Entwarnung |
| `SENDEVERSUCHE` | 20 | Versuche, wenn HA nicht erreichbar ist |
| `WIEDERHOLUNG_S` | 30 | Pause zwischen zwei Versuchen |
| `ANTWORT_TIMEOUT_S` | 10 | So lange wartet der Shelly auf die Antwort von HA |
| `ha_skript` | `script.hackschnitzel_shelly_meldung` | Skript in HA, das der Shelly aufruft |
| `TEST_SPERRE_S` | 30 | Mindestabstand zwischen zwei Tests |
| `MAX_WARTESCHLANGE` | 10 | so viele Meldungen hält der Shelly höchstens zurück |
| `LEBENSZEICHEN_S` | 300 | alle so viele Sekunden meldet sich der Shelly bei HA (ab v12) |
| `ha_zertifikat_pruefen` | true | `false` nur bei selbstsigniertem Zertifikat |

Browser-Adressen am Shelly (Skript-Nummer meist 1):

- `http://<IP>/script/1/status` – Zustand als JSON (`version`, `stoerung`, `eingang_roh`, `warteschlange`,
  `home_assistant`, `letzte_meldung`, `letzter_kontakt`, `nicht_zugestellt`). Das Token wird dort nie angezeigt.
- `http://<IP>/script/1/test` – Testnachricht über die ganze Kette **ab dem Shelly**

Der Shelly sendet per `HTTP.Request` (POST) an `<ha_url>/api/services/script/turn_on` mit dem
Header `Authorization: Bearer <ha_token>` und diesem Inhalt:
`{"entity_id":"script.hackschnitzel_shelly_meldung","variables":{"id":"<start>-<nr>","typ":"stoerung|entwarnung|test|lebenszeichen","text":"…","standort":"…"}}`

---

## 5. Home Assistant einrichten

Alle Vorlagen liegen in [`homeassistant/`](homeassistant/). Platzhalter ersetzen:
`GRUPPEN-ID@g.us`, `notify.mobile_app_DEIN_HANDY`.

### 5.1 Benutzer „Shelly“ ohne Admin-Rechte und Token anlegen

Der Shelly bekommt einen eigenen Benutzer. So muss nicht dein persönlicher Zugang im Shelly liegen.

1. **Einstellungen → Personen → Person hinzufügen**, Name `Shelly`.
2. **„Darf sich anmelden“** einschalten, Benutzername `shelly` und ein langes Passwort vergeben.
3. **„Administrator“ ausgeschaltet lassen.** Speichern.
4. Einmal **als `shelly` bei Home Assistant anmelden** (z. B. in einem privaten Browserfenster).
5. Unten links auf den Benutzer → Reiter **Sicherheit** → ganz unten
   **Langlebige Zugriffstoken → Token erstellen**, Name z. B. `Shelly Störmelder`.
6. Das Token **sofort kopieren** – es wird nur einmal angezeigt – und im Shelly unter
   **Settings → KVS** als `ha_token` eintragen (siehe 4.). Danach abmelden.

Ohne Admin-Rechte darf der Benutzer keine Einstellungen ändern, aber Skripte starten.
Geht das Token verloren oder wird es bekannt: im gleichen Menü löschen und ein neues anlegen.

### 5.2 WAHA-Befehle (`rest_command_waha.yaml`)

In die `configuration.yaml` übernehmen (vorher Sicherung), in `secrets.yaml` eintragen:

```yaml
waha_api_key: "<API-Key aus der WAHA-App-Konfiguration>"
```

Danach Home Assistant einmal neu starten. Der Hostname `f245669a-waha` ist die WAHA-App im
internen Netz von Home Assistant – ggf. an die eigene Installation anpassen.
Die Gruppen-ID (`…@g.us`) liefert WAHA unter `GET /api/default/groups`.

### 5.3 Helfer anlegen

Einstellungen → Geräte & Dienste → Helfer:

| Entität | Typ | Zweck |
|---|---|---|
| `input_boolean.hackschnitzel_storung_aktiv` | Schalter | Störung läuft (für Erinnerung/Entwarnung) |
| `input_datetime.hackschnitzel_storung_seit` | Datum + Uhrzeit | Beginn der letzten Störung |
| `input_text.hackschnitzel_letzte_meldung` | Text, max. 255 | letzte 15 Meldungs-IDs (Doppel-Sperre) |
| `input_boolean.whatsapp_waha_verbunden` | Schalter | WAHA-Verbindung OK |
| `input_datetime.hackschnitzel_shelly_letzter_kontakt` | Datum + Uhrzeit | letzter Kontakt vom Shelly (ab v12) |
| `input_boolean.hackschnitzel_shelly_online` | Schalter | Shelly hat sich in den letzten 15 min gemeldet (ab v12) |

### 5.4 Automationen und Skripte

| Datei | Inhalt |
|---|---|
| `script_hackschnitzel_shelly_meldung.yaml` | **Neu ab v10:** Skript `script.hackschnitzel_shelly_meldung`. Der Shelly ruft es auf, es gibt die Meldung an die Automation weiter. Skript-ID genau so lassen. |
| `automation_stoermelder.yaml` | Meldung vom Shelly → WhatsApp-Gruppe, Erinnerung 06:30/17:00. Reagiert nur auf das Skript (Shelly ab v10). Der Webhook ist seit 24.12.2026 entfernt. |
| `automation_waha_ueberwachung.yaml` | **zwei** Automationen: WAHA-Status alle 5 min prüfen, Push bei Ausfall |
| `automation_shelly_online.yaml` | **Neu ab v12:** schaltet „Shelly online“ ein oder aus (15 min ohne Kontakt = aus). Nur Anzeige. |
| `automation_push_shelly_offline.yaml` | **Neu:** Push aufs Handy, wenn der Shelly offline ist (5½ min nach „Shelly online“ = aus) und wenn er wieder online ist. `notify.mobile_app_DEIN_HANDY` anpassen. |
| `script_whatsapp_testnachricht.yaml` | Skript + Dashboard-Button für die Testnachricht |

Jeweils: Einstellungen → Automationen (bzw. Skripte) → Neu → ⋮ → „In YAML bearbeiten“ → einfügen.

**Kein Webhook mehr:** Der frühere Webhook-Auslöser wurde am 24.12.2026 entfernt. Damit gibt es
keine offene Adresse ohne Anmeldung mehr, über die jemand von außen Meldungen auslösen könnte.
Shelly-Skripte bis v9 funktionieren deshalb nicht mehr – auf v10 oder neuer aktualisieren.

**Hinweis:** Home Assistant meldet dem Shelly „angekommen“, sobald das Skript gestartet ist –
auch wenn WAHA klemmt. Die Wiederholung im Shelly greift also nur, wenn HA selbst nicht
erreichbar ist. Ob WAHA verbunden ist, überwacht HA mit der zweiten Automation.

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
| Fehlalarme, Störung/Entwarnung im Wechsel | SW1 bekommt keine saubere Phase (z. B. Neutralleiter statt Phase, oder Relais-Kontakt 11 nicht an derselben Phase wie Shelly-L) → siehe [Schaltplan](#3-schaltplan) |
| Keine Störung, obwohl die Lampe leuchtet | Relais zieht nicht an (A1/A2 prüfen) oder Kontakt 11/14 falsch angeschlossen. Eigene Sicherung des Shelly prüfen. |
| Shelly-Log: `-104: Timed out`, obwohl die Meldung ankommt | **Gelöst ab v10.** Ursache: Der Webhook antwortet mit einer leeren Antwort (`Content-Length: 0`). Damit kommt der Shelly nicht klar (Firmware 1.2.2 und 1.3.3) und meldet nach Ablauf der Wartezeit „Timed out“. v10 ruft stattdessen ein Skript über die HA-Schnittstelle auf – dort antwortet HA mit Inhalt, und der Fehler tritt nicht mehr auf. Wer noch v9 nutzt: dort wird nach „Timed out“ nur noch zweimal wiederholt. |
| Shelly-Log: `Token falsch oder ohne Recht (HTTP 401)` | `ha_token` im KVS fehlt, ist falsch oder wurde gelöscht → neues Token anlegen (5.1), eintragen, Skript neu starten. Ab v11 wird die Meldung dann nicht wiederholt, sondern gleich als „nicht zugestellt“ gezählt. |
| Shelly-Log: `HTTP 400` oder `HTTP 404` | Skript `script.hackschnitzel_shelly_meldung` fehlt in HA oder hat eine andere ID (5.4). |
| Shelly-Log: `Zugang fehlt (KVS ha_url / ha_token)` | Einer der beiden KVS-Einträge fehlt (4.). |
| Meldung kommt gar nicht an, Log zeigt Timeout | Internet am Heizungsstandort/zu Hause, Portfreigabe, Domain/Zertifikat prüfen. `curl -H "Authorization: Bearer <token>" https://<domain>:<port>/api/` sollte `{"message":"API running."}` liefern. |
| Störung wird nicht gesendet, HA-Trace endet bei „Meldung bereits verarbeitet“ | Die Meldungs-ID steht schon in `input_text.hackschnitzel_letzte_meldung`. Wert auf `reset` setzen. **Nie** IDs von Hand vorausfüllen. |
| Keine Entwarnung / „Störung aktiv“ bleibt an | Schalter `input_boolean.hackschnitzel_storung_aktiv` auf der Verwaltungsseite ausschalten. |
| Gar nichts in WhatsApp, auch kein Test | WAHA-Session prüfen (QR-Code in WAHA neu scannen: WhatsApp → Verknüpfte Geräte). |
| `nicht_zugestellt` > 0 im Status | HA war länger als ~10 min nicht erreichbar, Meldung wurde verworfen. |
| „Shelly online“ ist aus | Shelly-Skript älter als v12, Skript gestoppt, Shelly ohne Strom, oder WLAN/Internet am Heizungsstandort weg. War nur Home Assistant selbst nicht erreichbar, geht die Anzeige innerhalb von etwa 5 min von selbst wieder an. |

Nützlich: HA → Einstellungen → Automationen → Störmelder → **Traces** zeigt jede eingegangene
Meldung und warum sie gesendet oder verworfen wurde.

---

## 8. Sicherheit und Grenzen

- **Geheim halten:** Token des Benutzers „Shelly“,
  WAHA-API-Key, Gruppen-ID, eigene Domain. Nichts davon gehört in dieses Repo.
  Das Token steht nur im KVS des Shelly.
- Der Benutzer „Shelly“ hat **keine Admin-Rechte**. Trotzdem kann er mit dem Token Geräte
  schalten und Skripte starten – das Token also wie ein Passwort behandeln. Die fertige Shelly-Datei mit eingetragenem Link
  (`*_FERTIG.js`) ist per `.gitignore` ausgeschlossen.
- Der Shelly wird **nicht** über den Alarmausgang versorgt, sondern fest über L/N mit eigener
  Sicherung. Das Koppelrelais trennt ihn vom Alarmausgang (seit dem Defekt am 25.12.2026).
- Ist die Steuerung komplett stromlos, ist auch der Shelly aus und meldet **nichts**.
  Ab v12 zeigt das Dashboard das aber nach 15 min an („Shelly online“ geht aus).
- Sind Internet oder Home Assistant länger als ~10 Minuten weg, geht die Meldung verloren.
- Der Störmelder ersetzt keine vorgeschriebene Sicherheitseinrichtung der Heizung.

---

## 9. Dateien im Repo

```
shelly/stoermelder_shelly_i4_gen3.js        Shelly-Skript v12 (Vorlage, Zugang per KVS ha_url/ha_token)
homeassistant/rest_command_waha.yaml        WAHA sendText + Session-Status
homeassistant/script_hackschnitzel_shelly_meldung.yaml   Skript, das der Shelly aufruft (ab v10)
homeassistant/automation_stoermelder.yaml
homeassistant/automation_waha_ueberwachung.yaml
homeassistant/automation_push_shelly_offline.yaml   Push bei Shelly offline/online
homeassistant/automation_shelly_online.yaml      Anzeige „Shelly online“ (ab v12)
homeassistant/script_whatsapp_testnachricht.yaml
docs/schaltplan.svg / .png                  Anschlussplan (Steuerung → Koppelrelais → Shelly)
docs/systemuebersicht.svg / .png            Weg einer Meldung
CHANGELOG.md                                Versionsverlauf
```

---

## 10. Entstehung: Warum Skript + Token statt Webhook?

Bis Version 9 hat der Shelly einen **Webhook** in Home Assistant aufgerufen. Die Meldungen kamen an,
aber der Shelly meldete fast jedes Mal `-104: Timed out` und schickte die Meldung erneut.
Home Assistant hat die Wiederholungen zwar verworfen (Meldungs-ID), sauber war das aber nicht.

**Ursache (nachgewiesen):** Ein Webhook antwortet immer mit einer **leeren Antwort**
(`Content-Length: 0`). Mit einer leeren Antwort kommt der HTTP-Teil des Shelly nicht klar
(Firmware 1.2.2 und 1.3.3): Er wartet, bis die Zeit abläuft, und meldet dann „Timed out“.
Andere Header (`Connection: close`, v8) und eine neuere Firmware haben nichts geändert.

**Lösung (ab v10):** Der Shelly startet über die HA-Schnittstelle (`/api/services/script/turn_on`)
das Skript `script.hackschnitzel_shelly_meldung`. Dort antwortet Home Assistant **mit Inhalt** –
der Shelly bekommt sofort ein „OK“ (HTTP 200). Dafür braucht der Shelly ein Token; damit nicht der
eigene Admin-Zugang im Shelly liegt, gibt es einen eigenen Benutzer **ohne Admin-Rechte**.

**Stolperfalle beim Einrichten:** Die Shelly-Oberfläche hat die Adresse im KVS verschlüsselt
gespeichert (`https%3A%2F%2F…`), der Shelly meldete daraufhin „Host not found“.
Seit v11 bereinigt das Skript die Adresse selbst.

Der Webhook-Auslöser wurde am 24.12.2026 ganz entfernt. Den ganzen Verlauf zeigt das
[CHANGELOG](CHANGELOG.md).
