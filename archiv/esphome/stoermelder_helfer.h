// =============================================================================
//  Hilfsfunktionen für hackschnitzel-alarm.yaml
// =============================================================================
#pragma once
#include <string>
#include "esphome/core/time.h"

// Liefert die Uhrzeit als Text, z. B. "13.11.2026 14:05".
// Solange noch keine Internetzeit (SNTP) empfangen wurde, steht dort
// "unbekannter Uhrzeit", damit keine falsche Zeit (1970) verschickt wird.
inline std::string zeitstempel(esphome::ESPTime jetzt) {
  if (!jetzt.is_valid()) {
    return "unbekannter Uhrzeit";
  }
  return jetzt.strftime("%d.%m.%Y %H:%M");
}
