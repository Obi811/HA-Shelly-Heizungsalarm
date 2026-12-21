// =============================================================================
//  Störmelder Hackschnitzelheizung – Skript für Shelly i4 Gen3 (auch Plus i4)
//  Version 10: nur WhatsApp über Home Assistant + WAHA (Test per Button in HA)
//             v10: Versand über die HA-Schnittstelle (REST-API) mit Token eines
//                  eigenen Benutzers ohne Admin-Rechte statt über den Webhook.
//                  HA antwortet dort mit Inhalt -> kein "Timed out" (-104) mehr.
// =============================================================================
//
//  Anschluss:
//   - SW1 (= "input:0"): Alarmausgang der Steuerung (230 V, gleiche Phase wie L).
//     In der Shelly-App: Eingang 1 -> Typ "Switch".
//   - SW2 bis SW4 werden nicht benötigt.
//   - Testnachricht: Button "WhatsApp-Testnachricht senden" im HA-Dashboard
//     (oder im Browser über /script/1/test, siehe unten).
//
//  Funktion:
//   - Leuchtet die Alarmlampe länger als ENTPRELLUNG_EIN_S -> Störmeldung
//   - Ist die Lampe länger als ENTPRELLUNG_AUS_S aus -> Entwarnung
//   - Erinnerungen (06:30 / 17:00) und das Unterdrücken doppelter Meldungen
//     übernimmt Home Assistant, nicht der Shelly.
//
//  Versand (einziger Weg):
//   POST an https://DOMAIN:PORT/api/services/script/turn_on mit Token.
//   HA startet das Skript script.hackschnitzel_shelly_meldung, das die Meldung
//   an die Automation weitergibt; die schickt über WAHA an WhatsApp.
//   Ist HA nicht erreichbar, wird alle WIEDERHOLUNG_S Sekunden neu versucht,
//   höchstens SENDEVERSUCHE Mal (Standard: 20 x 30 s = 10 Minuten).
//   Jede Meldung hat eine eigene ID, HA verwirft Doppelte.
//
//  Zugang (geheim!) im Shelly unter Settings -> KVS eintragen:
//     Schlüssel: ha_url     Wert: https://deine-domain:PORT   (ohne / am Ende)
//     Schlüssel: ha_token   Wert: Langlebiges Zugriffstoken des Benutzers
//                                 "shelly" (in HA ohne Administrator-Rechte)
//   Danach Skript einmal stoppen und starten.
//
//  Zusätzlich im Browser (IP und Skript-Nummer anpassen, meist 1):
//   http://<IP-des-Shelly>/script/1/test     -> Testnachricht über den Shelly
//   http://<IP-des-Shelly>/script/1/status   -> aktueller Zustand
// =============================================================================

let CONFIG = {
  ha_url: "https://DEINE-DOMAIN:PORT",  // besser per KVS "ha_url"
  ha_token: "",                         // NUR per KVS "ha_token" eintragen
  ha_skript: "script.hackschnitzel_shelly_meldung",
  ha_zertifikat_pruefen: true,   // false nur bei selbstsigniertem Zertifikat
  standort: "Hackschnitzelheizung",
  eingang: "input:0",            // SW1: Alarmlampe
  TEST_SPERRE_S: 30,             // Mindestabstand zwischen zwei Tests
  ENTPRELLUNG_EIN_S: 10,         // so lange muss die Lampe an sein -> Störung
  ENTPRELLUNG_AUS_S: 30,         // so lange muss sie aus sein -> Entwarnung
  SENDEVERSUCHE: 20,
  WIEDERHOLUNG_S: 30,            // Pause zwischen zwei Sendeversuchen
  ANTWORT_TIMEOUT_S: 10,         // HA antwortet in unter 1 s
  SICHERHEIT_PAUSEN_S: [120, 600] // nur Notfall: nach "Timed out" noch 2 x, dann fertig
};

// ---- interner Zustand -------------------------------------------------------
let stoerungAktiv = false;
let stoerungSeit = 0;
let entprellTimer = null;
let warteschlange = [];
let sendetGerade = false;
let warteTimer = null;           // Pause bis zum nächsten fälligen Versuch
let MAX_WARTESCHLANGE = 10;
let letzteMeldung = "noch keine";
let fehlgeschlagen = 0;          // endgültig nicht zugestellte Meldungen
let letzterTest = -1000;
// Eindeutige Kennung je Meldung: HA verwirft Wiederholungen mit gleicher ID
let startKennung = JSON.stringify(Math.floor(Math.random() * 1000000));
let meldungsZaehler = 0;

// ---- Hilfsfunktionen --------------------------------------------------------
function uptime() {
  return Shelly.getComponentStatus("sys").uptime;
}

function uhrzeit() {
  let t = Shelly.getComponentStatus("sys").time;   // "HH:MM" oder null
  return t ? t + " Uhr" : "unbekannter Uhrzeit";
}

function haAktiv() {
  let u = CONFIG.ha_url;
  return u.indexOf("http") === 0 && u.indexOf("DEINE-") < 0 &&
         CONFIG.ha_token.length > 20;
}

// ---- Versand über Home Assistant (Warteschlange + Wiederholung) -------------
function whatsapp(typ, text) {
  if (!haAktiv()) {
    print("Zugang fehlt (KVS ha_url / ha_token) – nicht gesendet: " + text);
    return;
  }
  if (warteschlange.length >= MAX_WARTESCHLANGE) warteschlange.splice(0, 1);  // älteste verwerfen
  meldungsZaehler++;
  warteschlange.push({ id: startKennung + "-" + JSON.stringify(meldungsZaehler),
                       typ: typ, text: text, versuch: 0, timeouts: 0, nichtVor: 0 });
  naechsteSenden();
}

function planeNaechste(ms) {
  if (warteTimer !== null) Timer.clear(warteTimer);
  warteTimer = Timer.set(ms, false, function () {
    warteTimer = null;
    naechsteSenden();
  });
}

function entfernen(m) {
  for (let i = 0; i < warteschlange.length; i++) {
    if (warteschlange[i].id === m.id) { warteschlange.splice(i, 1); return; }
  }
}

// Sendet die erste fällige Meldung. Meldungen in einer Pause (nichtVor in der
// Zukunft) blockieren neue Meldungen nicht.
function naechsteSenden() {
  if (sendetGerade || warteschlange.length === 0) return;
  if (warteTimer !== null) { Timer.clear(warteTimer); warteTimer = null; }
  let jetzt = uptime();
  let m = null;
  let frueheste = -1;
  for (let i = 0; i < warteschlange.length; i++) {
    let n = warteschlange[i].nichtVor;
    if (n <= jetzt) { m = warteschlange[i]; break; }
    if (frueheste < 0 || n < frueheste) frueheste = n;
  }
  if (m === null) { planeNaechste((frueheste - jetzt) * 1000 + 500); return; }
  sendetGerade = true;
  let params = {
    method: "POST",
    url: CONFIG.ha_url + "/api/services/script/turn_on",
    headers: { "Content-Type": "application/json", "Connection": "close",
               "Authorization": "Bearer " + CONFIG.ha_token },
    body: JSON.stringify({ entity_id: CONFIG.ha_skript,
                           variables: { id: m.id, typ: m.typ, text: m.text,
                                        standort: CONFIG.standort } }),
    timeout: CONFIG.ANTWORT_TIMEOUT_S
  };
  if (!CONFIG.ha_zertifikat_pruefen) params.ssl_ca = "*";
  Shelly.call("HTTP.Request", params, function (res, err, msg) {
    sendetGerade = false;
    if (res && res.code === 200) {
      print("An Home Assistant übergeben: " + m.text);
      letzteMeldung = uhrzeit() + " – " + m.typ + " übergeben";
      entfernen(m);
      planeNaechste(1000);
      return;
    }
    let txt = (typeof msg === "string") ? msg : "";
    if (res && (res.code === 401 || res.code === 403)) {
      print("Token falsch oder ohne Recht (HTTP " + JSON.stringify(res.code) +
            ") – KVS ha_token prüfen");
    }
    // Notfall: "Timed out" sollte mit der REST-API nicht mehr vorkommen.
    // Falls doch: wenige Sicherheits-Wiederholungen, HA verwirft Doppelte.
    if (err === -104 || txt.indexOf("Timed out") >= 0) {
      if (m.timeouts >= CONFIG.SICHERHEIT_PAUSEN_S.length) {
        print("Timed out – gilt als zugestellt: " + m.typ);
        letzteMeldung = uhrzeit() + " – " + m.typ + " übergeben (Timeout ignoriert)";
        entfernen(m);
        planeNaechste(1000);
        return;
      }
      let pause = CONFIG.SICHERHEIT_PAUSEN_S[m.timeouts];
      m.timeouts++;
      m.nichtVor = uptime() + pause;
      print("Timed out – vermutlich trotzdem angekommen. Sicherheits-Wiederholung in " +
            JSON.stringify(pause) + " s (" + m.typ + ")");
      letzteMeldung = uhrzeit() + " – " + m.typ + " gesendet (Timeout, wird geprüft)";
      planeNaechste(1000);
      return;
    }
    m.versuch++;
    print("Home Assistant nicht erreichbar (Versuch " + JSON.stringify(m.versuch) + "): " +
          ((res && res.code) ? "HTTP " + JSON.stringify(res.code) : JSON.stringify(err) + " " + txt));
    if (m.versuch >= CONFIG.SENDEVERSUCHE) {
      letzteMeldung = uhrzeit() + " – FEHLER, " + m.typ + " nicht zugestellt";
      fehlgeschlagen++;
      entfernen(m);
      planeNaechste(1000);
      return;
    }
    m.nichtVor = uptime() + CONFIG.WIEDERHOLUNG_S;
    planeNaechste(1000);
  });
}

// ---- Störungslogik ---------------------------------------------------------
function stoerungBeginnt() {
  if (stoerungAktiv) return;
  stoerungAktiv = true;
  stoerungSeit = uptime();
  print("STÖRUNG erkannt");
  whatsapp("stoerung", "STÖRUNG an der " + CONFIG.standort + "! Die Alarmlampe leuchtet seit " +
           uhrzeit() + ". Bitte Anlage prüfen.");
}

function stoerungEndet() {
  if (!stoerungAktiv) return;
  stoerungAktiv = false;
  print("Störung beendet");
  // Entwarnung immer senden: HA setzt damit "Störung aktiv" zurück
  let min = Math.floor((uptime() - stoerungSeit) / 60);
  whatsapp("entwarnung", "Entwarnung: Die Störung an der " + CONFIG.standort + " ist behoben (" +
           uhrzeit() + "). Dauer ca. " + JSON.stringify(min) + " min.");
}

function eingangGeaendert(an) {
  if (entprellTimer !== null) { Timer.clear(entprellTimer); entprellTimer = null; }
  if (an === stoerungAktiv) return;   // nur kurzes Flackern -> ignorieren
  let wartezeit = (an ? CONFIG.ENTPRELLUNG_EIN_S : CONFIG.ENTPRELLUNG_AUS_S) * 1000;
  entprellTimer = Timer.set(wartezeit, false, function () {
    entprellTimer = null;
    if (an) stoerungBeginnt(); else stoerungEndet();
  });
}

// ---- Test ------------------------------------------------------------------
// Gibt false zurück, wenn der letzte Test weniger als TEST_SPERRE_S her ist.
function testSenden(quelle) {
  if (uptime() - letzterTest < CONFIG.TEST_SPERRE_S) {
    print("Test ignoriert (Sperrzeit " + JSON.stringify(CONFIG.TEST_SPERRE_S) + " s)");
    return false;
  }
  letzterTest = uptime();
  print("Test ausgelöst (" + quelle + ")");
  whatsapp("test", "Test vom Störmelder (" + CONFIG.standort + ", ausgelöst per " + quelle +
           ", " + uhrzeit() + "). Die WhatsApp-Benachrichtigung funktioniert. " +
           "Aktueller Zustand: " + (stoerungAktiv ? "STÖRUNG" : "OK"));
  return true;
}

// Alarmeingang (Switch): Zustandsänderungen
Shelly.addStatusHandler(function (e) {
  if (e.component === CONFIG.eingang && e.delta && typeof e.delta.state === "boolean") {
    eingangGeaendert(e.delta.state);
  }
});

// ---- Browser-Endpunkte -----------------------------------------------------
HTTPServer.registerEndpoint("test", function (req, res) {
  let ok = haAktiv() && testSenden("Browser");
  res.code = 200;
  res.body = !haAktiv() ? "Zugang fehlt (KVS ha_url / ha_token) – nichts gesendet." :
             (ok ? "Testnachricht wird über Home Assistant gesendet." :
                   "Test vor Kurzem schon ausgelöst – bitte " +
                   JSON.stringify(CONFIG.TEST_SPERRE_S) + " s warten.");
  res.send();
});

HTTPServer.registerEndpoint("status", function (req, res) {
  res.code = 200;
  res.headers = [["Content-Type", "application/json"]];
  res.body = JSON.stringify({
    stoerung: stoerungAktiv,
    eingang_roh: Shelly.getComponentStatus(CONFIG.eingang).state,
    warteschlange: warteschlange.length,
    home_assistant: haAktiv() ? "eingetragen (Token ***)" : "nicht eingetragen",
    letzte_meldung: letzteMeldung,
    nicht_zugestellt: fehlgeschlagen
  });
  res.send();
});

// ---- Start -----------------------------------------------------------------
function starten() {
  print("Störmelder gestartet – Home Assistant: " + (haAktiv() ? "eingetragen" : "NICHT eingetragen"));
  if (Shelly.getComponentStatus(CONFIG.eingang).state === true) {
    eingangGeaendert(true);
  }
}

Shelly.call("KVS.Get", { key: "ha_url" }, function (r, err) {
  if (err === 0 && r && typeof r.value === "string" && r.value.length > 0) {
    let u = r.value;
    // Shelly-Oberfläche speichert den Wert evtl. kodiert (%3A = ":", %2F = "/")
    let d = "", i = 0;
    while (i < u.length) {
      let t = u.slice(i, i + 3).toUpperCase();
      if (t === "%3A") { d += ":"; i += 3; }
      else if (t === "%2F") { d += "/"; i += 3; }
      else if (t === "%20") { i += 3; }
      else { d += u.charAt(i); i++; }
    }
    u = d;
    // Leerzeichen, Anführungszeichen und "/" am Ende entfernen (Tippfehler-Schutz)
    while (u.length && " \"'\n\r\t".indexOf(u.charAt(0)) >= 0) u = u.slice(1);
    while (u.length && " \"'\n\r\t/".indexOf(u.charAt(u.length - 1)) >= 0) u = u.slice(0, u.length - 1);
    // unsichtbare Zeichen (z. B. beim Kopieren vom Handy) entfernen
    let s = "";
    for (let i = 0; i < u.length; i++) { let c = u.charCodeAt(i); if (c > 32 && c < 127) s += u.charAt(i); }
    u = s;
    let a = u.indexOf("/api/");
    if (a > 8) u = u.slice(0, a);
    CONFIG.ha_url = u;
    print("KVS: ha_url übernommen: " + u);
  }
  Shelly.call("KVS.Get", { key: "ha_token" }, function (r2, err2) {
    if (err2 === 0 && r2 && typeof r2.value === "string" && r2.value.length > 0) {
      CONFIG.ha_token = r2.value;
      print("KVS: ha_token übernommen");
    }
    starten();
  });
});
