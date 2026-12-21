// =============================================================================
//  Störmelder Hackschnitzelheizung – Skript für Shelly i4 Gen3 (auch Plus i4)
//  Version 8: nur WhatsApp über Home Assistant + WAHA (Test per Button in HA)
//             v8: Verbindung wird nach der Antwort geschlossen -> kein "Timed out"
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
//   POST an den Webhook von Home Assistant, HA schickt über WAHA an WhatsApp.
//   JSON: {"typ":"stoerung|entwarnung|test","text":"...","standort":"..."}
//   Ist HA nicht erreichbar, wird alle WIEDERHOLUNG_S Sekunden neu versucht,
//   höchstens SENDEVERSUCHE Mal (Standard: 20 x 30 s = 10 Minuten).
//
//  Webhook-Adresse (geheim!) im Shelly unter Settings -> KVS eintragen:
//     Schlüssel: ha_webhook_url   Wert: https://deine-domain:PORT/api/webhook/ID
//   Danach Skript einmal stoppen und starten.
//
//  Zusätzlich im Browser (IP und Skript-Nummer anpassen, meist 1):
//   http://<IP-des-Shelly>/script/1/test     -> Testnachricht über den Shelly
//   http://<IP-des-Shelly>/script/1/status   -> aktueller Zustand
// =============================================================================

let CONFIG = {
  ha_webhook_url: "https://DEINE-DOMAIN/api/webhook/DEINE-WEBHOOK-ID", // besser per KVS
  ha_zertifikat_pruefen: true,   // false nur bei selbstsigniertem Zertifikat
  standort: "Hackschnitzelheizung",
  eingang: "input:0",            // SW1: Alarmlampe
  TEST_SPERRE_S: 30,             // Mindestabstand zwischen zwei Tests
  ENTPRELLUNG_EIN_S: 10,         // so lange muss die Lampe an sein -> Störung
  ENTPRELLUNG_AUS_S: 30,         // so lange muss sie aus sein -> Entwarnung
  SENDEVERSUCHE: 20,
  WIEDERHOLUNG_S: 30             // Pause zwischen zwei Sendeversuchen
};

// ---- interner Zustand -------------------------------------------------------
let stoerungAktiv = false;
let stoerungSeit = 0;
let entprellTimer = null;
let warteschlange = [];
let sendetGerade = false;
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
  let u = CONFIG.ha_webhook_url;
  return u.indexOf("http") === 0 && u.indexOf("/api/webhook/") > 0 &&
         u.indexOf("DEINE-") < 0;
}

// ---- Versand über Home Assistant (Warteschlange + Wiederholung) -------------
function whatsapp(typ, text) {
  if (!haAktiv()) {
    print("Webhook-Adresse fehlt (KVS ha_webhook_url) – nicht gesendet: " + text);
    return;
  }
  if (warteschlange.length >= MAX_WARTESCHLANGE) warteschlange.splice(0, 1);  // älteste verwerfen
  meldungsZaehler++;
  warteschlange.push({ id: startKennung + "-" + JSON.stringify(meldungsZaehler),
                       typ: typ, text: text, versuch: 0 });
  naechsteSenden();
}

function weiterNach(ms) {
  Timer.set(ms, false, function () {
    sendetGerade = false;
    naechsteSenden();
  });
}

function naechsteSenden() {
  if (sendetGerade || warteschlange.length === 0) return;
  sendetGerade = true;
  let m = warteschlange[0];
  m.versuch++;
  // "Connection: close": HA schließt die Verbindung direkt nach der Antwort.
  // Ohne das hält HA sie offen (Keep-Alive), der Shelly wartet bis zum Timeout
  // und hält die angekommene Meldung fälschlich für verloren (bis Version 7).
  let params = {
    method: "POST",
    url: CONFIG.ha_webhook_url,
    headers: { "Content-Type": "application/json", "Connection": "close" },
    body: JSON.stringify({ id: m.id, typ: m.typ, text: m.text, standort: CONFIG.standort }),
    timeout: 20
  };
  if (!CONFIG.ha_zertifikat_pruefen) params.ssl_ca = "*";
  Shelly.call("HTTP.Request", params, function (res, err, msg) {
    if (res && res.code === 200) {
      print("An Home Assistant übergeben: " + m.text);
      letzteMeldung = uhrzeit() + " – " + m.typ + " übergeben";
      warteschlange.splice(0, 1);
      weiterNach(1000);
      return;
    }
    print("Home Assistant nicht erreichbar (Versuch " + JSON.stringify(m.versuch) + "): " +
          ((res && res.code) ? "HTTP " + JSON.stringify(res.code) : msg));
    if (m.versuch >= CONFIG.SENDEVERSUCHE) {
      letzteMeldung = uhrzeit() + " – FEHLER, " + m.typ + " nicht zugestellt";
      fehlgeschlagen++;
      warteschlange.splice(0, 1);
      sendetGerade = false;
      naechsteSenden();
      return;
    }
    // Nicht blockieren: fehlgeschlagene Meldung hinten anstellen, damit z. B. eine
    // neue Störung nicht hinter einem hängenden Test warten muss. Doppelte
    // Zustellungen verwirft Home Assistant anhand der Meldungs-ID.
    if (warteschlange.length > 1) {
      warteschlange.splice(0, 1);
      warteschlange.push(m);
      weiterNach(1000);
      return;
    }
    weiterNach(CONFIG.WIEDERHOLUNG_S * 1000);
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
  res.body = !haAktiv() ? "Webhook-Adresse fehlt (KVS ha_webhook_url) – nichts gesendet." :
             (ok ? "Testnachricht wird über Home Assistant gesendet." :
                   "Test vor Kurzem schon ausgelöst – bitte " +
                   JSON.stringify(CONFIG.TEST_SPERRE_S) + " s warten.");
  res.send();
});

HTTPServer.registerEndpoint("status", function (req, res) {
  res.code = 200;
  res.headers = [["Content-Type", "application/json"]];
  let u = CONFIG.ha_webhook_url;
  res.body = JSON.stringify({
    stoerung: stoerungAktiv,
    eingang_roh: Shelly.getComponentStatus(CONFIG.eingang).state,
    warteschlange: warteschlange.length,
    home_assistant: haAktiv() ? u.slice(0, u.indexOf("/api/webhook/")) + "/api/webhook/***"
                              : "nicht eingetragen",
    letzte_meldung: letzteMeldung,
    nicht_zugestellt: fehlgeschlagen
  });
  res.send();
});

// ---- Start -----------------------------------------------------------------
Shelly.call("KVS.Get", { key: "ha_webhook_url" }, function (r, err) {
  if (err === 0 && r && typeof r.value === "string" && r.value.length > 0) {
    CONFIG.ha_webhook_url = r.value;
    print("KVS: ha_webhook_url übernommen");
  }
  print("Störmelder gestartet – Home Assistant: " + (haAktiv() ? "eingetragen" : "NICHT eingetragen"));
  if (Shelly.getComponentStatus(CONFIG.eingang).state === true) {
    eingangGeaendert(true);
  }
});
