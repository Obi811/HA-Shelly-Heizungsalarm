// =============================================================================
//  Störmelder Hackschnitzelheizung – Skript für Shelly i4 Gen3 (auch Plus i4)
//  Version 12
// =============================================================================
//
//  Anschluss:
//   - SW1 (= "input:0"): Alarmausgang der Steuerung (230 V, gleiche Phase wie L).
//     In der Shelly-App: Eingang 1 -> Typ "Switch". SW2 bis SW4 bleiben frei.
//
//  Funktion:
//   - Lampe länger als ENTPRELLUNG_EIN_S an  -> Störmeldung
//   - Lampe länger als ENTPRELLUNG_AUS_S aus -> Entwarnung
//   - Erinnerungen (06:30 / 17:00) und das Verwerfen doppelter Meldungen macht
//     Home Assistant.
//
//  Versand:
//   Der Shelly startet in Home Assistant das Skript script.hackschnitzel_shelly_meldung
//   (über die HA-Schnittstelle, mit Token). Das Skript gibt die Meldung an die
//   Automation weiter, die sie per WAHA an WhatsApp schickt.
//   Ist HA nicht erreichbar: alle WIEDERHOLUNG_S Sekunden neuer Versuch,
//   höchstens SENDEVERSUCHE Mal (Standard 20 x 30 s = 10 Minuten).
//   Jede Meldung hat eine eigene ID, HA verwirft Doppelte.
//
//  Lebenszeichen:
//   Beim Start und alle LEBENSZEICHEN_S Sekunden meldet sich der Shelly kurz bei
//   Home Assistant (typ "lebenszeichen"). HA zeigt damit "Shelly online" an und
//   schickt dafür KEINE WhatsApp. Echte Meldungen haben immer Vorrang.
//
//  Zugang (geheim!) im Shelly unter Settings -> KVS eintragen:
//     ha_url     https://deine-domain:PORT
//     ha_token   Langlebiges Zugriffstoken des HA-Benutzers "shelly" (ohne Admin)
//   Danach Skript einmal stoppen und starten.
//
//  Im Browser (IP und Skript-Nummer anpassen, meist 1):
//   http://<IP-des-Shelly>/script/1/test     -> Testnachricht
//   http://<IP-des-Shelly>/script/1/status   -> aktueller Zustand
// =============================================================================

let VERSION = "12";

let CONFIG = {
  ha_url: "https://DEINE-DOMAIN:PORT",  // besser per KVS "ha_url"
  ha_token: "",                         // NUR per KVS "ha_token" eintragen
  ha_skript: "script.hackschnitzel_shelly_meldung",
  ha_zertifikat_pruefen: true,   // false nur bei selbstsigniertem Zertifikat
  standort: "Hackschnitzelheizung",
  eingang: "input:0",            // SW1: Alarmlampe
  ENTPRELLUNG_EIN_S: 10,         // so lange muss die Lampe an sein -> Störung
  ENTPRELLUNG_AUS_S: 30,         // so lange muss sie aus sein -> Entwarnung
  SENDEVERSUCHE: 20,
  WIEDERHOLUNG_S: 30,            // Pause zwischen zwei Sendeversuchen
  ANTWORT_TIMEOUT_S: 10,         // HA antwortet normalerweise in unter 1 s
  MAX_WARTESCHLANGE: 10,
  LEBENSZEICHEN_S: 300,          // alle 5 min; HA zeigt nach 15 min ohne Kontakt "offline"
  TEST_SPERRE_S: 30              // Mindestabstand zwischen zwei Tests
};

// ---- interner Zustand -------------------------------------------------------
let stoerungAktiv = false;
let stoerungSeit = 0;
let entprellTimer = null;
let warteschlange = [];
let sendetGerade = false;
let warteTimer = null;
let letzteMeldung = "noch keine";
let letzterKontakt = "noch keiner";
let kontaktOk = null;          // null = noch nicht versucht
let nichtZugestellt = 0;
let letzterTest = -1000;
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

function zahl(n) {
  return JSON.stringify(n);
}

function haAktiv() {
  return CONFIG.ha_url.indexOf("http") === 0 && CONFIG.ha_url.indexOf("DEINE-") < 0 &&
         CONFIG.ha_token.length > 20;
}

// Macht aus dem KVS-Wert eine saubere Adresse. Die Shelly-Oberfläche speichert
// ihn teils kodiert ("https%3A%2F%2F..."), beim Kopieren rutschen gern
// Leerzeichen oder unsichtbare Zeichen mit. Ergebnis: https://domain:port
function adresseBereinigen(u) {
  let s = "";
  let i = 0;
  while (i < u.length) {
    let t = u.slice(i, i + 3).toUpperCase();
    if (t === "%3A") { s += ":"; i += 3; continue; }
    if (t === "%2F") { s += "/"; i += 3; continue; }
    if (t === "%20") { i += 3; continue; }
    let c = u.charCodeAt(i);
    // nur sichtbare Zeichen, keine Anführungszeichen
    if (c > 32 && c < 127 && c !== 34 && c !== 39) s += u.charAt(i);
    i++;
  }
  let a = s.indexOf("/api/");
  if (a > 8) s = s.slice(0, a);
  while (s.length && s.charAt(s.length - 1) === "/") s = s.slice(0, s.length - 1);
  return s;
}

// ---- Versand (Warteschlange + Wiederholung) ---------------------------------
function melden(typ, text) {
  if (!haAktiv()) {
    print("Zugang fehlt (KVS ha_url / ha_token) – nicht gesendet: " + text);
    return;
  }
  if (warteschlange.length >= CONFIG.MAX_WARTESCHLANGE) warteschlange.splice(0, 1);
  meldungsZaehler++;
  warteschlange.push({ id: startKennung + "-" + zahl(meldungsZaehler),
                       typ: typ, text: text, versuch: 0, nichtVor: 0 });
  naechsteSenden();
}

function planeNaechste(ms) {
  if (warteTimer !== null) Timer.clear(warteTimer);
  warteTimer = Timer.set(ms, false, function () {
    warteTimer = null;
    naechsteSenden();
  });
}

function abschliessen(m, ergebnis) {
  for (let i = 0; i < warteschlange.length; i++) {
    if (warteschlange[i].id === m.id) { warteschlange.splice(i, 1); break; }
  }
  letzteMeldung = uhrzeit() + " – " + m.typ + " " + ergebnis;
  planeNaechste(1000);
}

// Startet das HA-Skript. Es läuft immer nur ein Aufruf gleichzeitig.
function haAufrufen(variablen, fertig) {
  sendetGerade = true;
  let params = {
    method: "POST",
    url: CONFIG.ha_url + "/api/services/script/turn_on",
    headers: { "Content-Type": "application/json",
               "Authorization": "Bearer " + CONFIG.ha_token },
    body: JSON.stringify({ entity_id: CONFIG.ha_skript, variables: variablen }),
    timeout: CONFIG.ANTWORT_TIMEOUT_S
  };
  if (!CONFIG.ha_zertifikat_pruefen) params.ssl_ca = "*";

  Shelly.call("HTTP.Request", params, function (res, err, msg) {
    sendetGerade = false;
    let code = (res && res.code) ? res.code : 0;
    if (code === 200) letzterKontakt = uhrzeit();
    fertig(code, err, msg);
  });
}

// Sendet die erste fällige Meldung. Meldungen in der Wartepause blockieren
// neue Meldungen nicht.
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

  haAufrufen({ id: m.id, typ: m.typ, text: m.text, standort: CONFIG.standort },
             function (code, err, msg) {
    if (code === 200) {
      print("An Home Assistant übergeben: " + m.typ);
      abschliessen(m, "übergeben");
      return;
    }
    if (code === 401 || code === 403) {
      // Wiederholen bringt nichts, solange der Token falsch ist
      print("Token falsch oder ohne Recht (HTTP " + zahl(code) + ") – KVS ha_token prüfen");
      nichtZugestellt++;
      abschliessen(m, "FEHLER Token, nicht zugestellt");
      return;
    }

    m.versuch++;
    print("Home Assistant nicht erreichbar (Versuch " + zahl(m.versuch) + "): " +
          (code ? "HTTP " + zahl(code) : zahl(err) + " " + (typeof msg === "string" ? msg : "")));
    if (m.versuch >= CONFIG.SENDEVERSUCHE) {
      nichtZugestellt++;
      abschliessen(m, "FEHLER, nicht zugestellt");
      return;
    }
    m.nichtVor = uptime() + CONFIG.WIEDERHOLUNG_S;
    planeNaechste(1000);
  });
}

// ---- Lebenszeichen ----------------------------------------------------------
// Nur ein Versuch, keine Wiederholung. Entfällt, solange Meldungen anstehen:
// die aktualisieren den letzten Kontakt in HA ebenfalls.
function lebenszeichen() {
  if (!haAktiv() || sendetGerade || warteschlange.length > 0) return;
  haAufrufen({ typ: "lebenszeichen", standort: CONFIG.standort }, function (code, err) {
    let ok = (code === 200);
    if (ok !== kontaktOk) {   // nur Änderungen ins Log schreiben
      print(ok ? "Lebenszeichen: Home Assistant erreichbar"
               : "Lebenszeichen fehlgeschlagen: " + (code ? "HTTP " + zahl(code) : zahl(err)));
      kontaktOk = ok;
    }
    naechsteSenden();   // falls inzwischen eine Meldung dazugekommen ist
  });
}

// ---- Störungslogik ---------------------------------------------------------
function stoerungBeginnt() {
  if (stoerungAktiv) return;
  stoerungAktiv = true;
  stoerungSeit = uptime();
  print("STÖRUNG erkannt");
  melden("stoerung", "STÖRUNG an der " + CONFIG.standort + "! Die Alarmlampe leuchtet seit " +
         uhrzeit() + ". Bitte Anlage prüfen.");
}

function stoerungEndet() {
  if (!stoerungAktiv) return;
  stoerungAktiv = false;
  print("Störung beendet");
  // Entwarnung immer senden: HA setzt damit "Störung aktiv" zurück
  let min = Math.floor((uptime() - stoerungSeit) / 60);
  melden("entwarnung", "Entwarnung: Die Störung an der " + CONFIG.standort + " ist behoben (" +
         uhrzeit() + "). Dauer ca. " + zahl(min) + " min.");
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

Shelly.addStatusHandler(function (e) {
  if (e.component === CONFIG.eingang && e.delta && typeof e.delta.state === "boolean") {
    eingangGeaendert(e.delta.state);
  }
});

// ---- Browser-Endpunkte -----------------------------------------------------
HTTPServer.registerEndpoint("test", function (req, res) {
  res.code = 200;
  if (!haAktiv()) {
    res.body = "Zugang fehlt (KVS ha_url / ha_token) – nichts gesendet.";
  } else if (uptime() - letzterTest < CONFIG.TEST_SPERRE_S) {
    res.body = "Test vor Kurzem schon ausgelöst – bitte " + zahl(CONFIG.TEST_SPERRE_S) + " s warten.";
  } else {
    letzterTest = uptime();
    print("Test ausgelöst (Browser)");
    melden("test", "Test vom Störmelder (" + CONFIG.standort + ", ausgelöst per Browser, " +
           uhrzeit() + "). Die WhatsApp-Benachrichtigung funktioniert. " +
           "Aktueller Zustand: " + (stoerungAktiv ? "STÖRUNG" : "OK"));
    res.body = "Testnachricht wird über Home Assistant gesendet.";
  }
  res.send();
});

HTTPServer.registerEndpoint("status", function (req, res) {
  res.code = 200;
  res.headers = [["Content-Type", "application/json"]];
  res.body = JSON.stringify({
    version: VERSION,
    stoerung: stoerungAktiv,
    eingang_roh: Shelly.getComponentStatus(CONFIG.eingang).state,
    warteschlange: warteschlange.length,
    home_assistant: haAktiv() ? "eingetragen (Token ***)" : "nicht eingetragen",
    letzte_meldung: letzteMeldung,
    letzter_kontakt: letzterKontakt,
    nicht_zugestellt: nichtZugestellt
  });
  res.send();
});

// ---- Start -----------------------------------------------------------------
function starten() {
  print("Störmelder v" + VERSION + " gestartet – Home Assistant: " +
        (haAktiv() ? CONFIG.ha_url : "NICHT eingetragen"));
  if (Shelly.getComponentStatus(CONFIG.eingang).state === true) eingangGeaendert(true);
  lebenszeichen();
  Timer.set(CONFIG.LEBENSZEICHEN_S * 1000, true, lebenszeichen);
}

Shelly.call("KVS.Get", { key: "ha_url" }, function (r, err) {
  if (err === 0 && r && typeof r.value === "string" && r.value.length > 0) {
    CONFIG.ha_url = adresseBereinigen(r.value);
  }
  Shelly.call("KVS.Get", { key: "ha_token" }, function (r2, err2) {
    if (err2 === 0 && r2 && typeof r2.value === "string" && r2.value.length > 0) {
      CONFIG.ha_token = r2.value;
    }
    starten();
  });
});
