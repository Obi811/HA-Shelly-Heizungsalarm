# Archiv – frühere ESP32-Varianten (nicht im Einsatz)

Vor dem Shelly war ein ESP32 mit Relais/Optokoppler und direktem Versand über CallMeBot geplant.
Die Dateien bleiben nur zur Dokumentation hier und wurden **nie auf echter Hardware getestet**.

- `esphome/` – ESPHome-Konfiguration (`secrets.example.yaml` → als `secrets.yaml` kopieren)
- `arduino/` – PlatformIO/Arduino-Variante (`include/config.h` anpassen)

Wichtig bei einem ESP32: 230 V niemals direkt an einen GPIO – immer galvanisch getrennt
(Relais oder Optokoppler).
