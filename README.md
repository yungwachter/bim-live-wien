# Bim Live Wien

3D-Tracker für alle Wiener Straßenbahnen. Die Züge fahren auf ihren echten Gleisen über eine 3D-Karte von Wien.
Antippen zeigt die nächsten Halte eines Zuges bzw. die Abfahrten einer Haltestelle.

- **Kartengrundlage wählbar** (Knopf „Karte“):
  - **Google 3D**: fotorealistische 3D-Kacheln von Google. Braucht einen eigenen API-Schlüssel (siehe unten).
  - **Stadtmodell**: eigenes 3D-Modell aus den offenen Daten der Stadt Wien (Flächennutzung, Straßen, Gebäudehöhen). Funktioniert ohne Schlüssel.
- **Alle 30 Straßenbahnlinien** der Wiener Linien, Position aus dem Soll-Fahrplan berechnet (keine Verspätungen).
- Haltestellensuche, Linienfilter, Zug folgen, Zeitraffer, 2D/3D, heller und dunkler Modus.

## Auf GitHub Pages veröffentlichen

1. Im Repository: **Settings → Pages → Build and deployment**.
2. Source: **Deploy from a branch**, Branch: **main**, Ordner: **/ (root)** → Save.
3. Nach ca. einer Minute ist die Seite unter `https://<benutzername>.github.io/bim-live-wien/` erreichbar.

## Google-3D-Karte einrichten

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen und ein Rechnungskonto verknüpfen
   (Google verlangt das auch für das Gratiskontingent; Preise siehe Google Maps Platform).
2. **APIs & Services → Library → „Map Tiles API“** aktivieren.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. Den Schlüssel **einschränken** (wichtig, er ist im Browser sichtbar):
   - Application restrictions: **Websites**, z. B. `https://<benutzername>.github.io/*`
   - API restrictions: nur **Map Tiles API**
5. Schlüssel eintragen, eine der beiden Varianten:
   - **Auf der Seite**: „Karte“ → Google 3D wählen → Schlüssel einfügen → Übernehmen.
     Er wird nur im eigenen Browser gespeichert (localStorage).
   - **Für alle Besucher**: in `config.js` bei `googleMapsApiKey` eintragen und committen.
     Dann ist er öffentlich im Repository sichtbar, darum Schritt 4 unbedingt machen.

Google verlangt, dass Logo bzw. Quellenangaben sichtbar sind; die Seite zeigt die von Google gelieferten
Quellenangaben unten links an.

## Daten

| Datei | Inhalt | Quelle |
|---|---|---|
| `data/transit.json` | Fahrplan, Haltestellen, Gleisverläufe der Straßenbahnen | Wiener Linien GTFS (Open Data, CC BY 4.0) |
| `data/map.json`, `data/buildings.json` | Flächennutzung, Straßen, Bezirke, Gebäude | Stadt Wien – data.wien.gv.at (CC BY 4.0) |
| `data/terrain.json` | Geländehöhen-Raster (50 m) aus den 1-m-Höhenlinien | Stadt Wien – data.wien.gv.at (CC BY 4.0) |

Der Fahrplan deckt nur den Zeitraum der jeweiligen GTFS-Veröffentlichung ab (aktuell bis 12.12.2026).
Für Tage danach zeigt die Seite den Fahrplan eines gleichen Wochentags und weist darauf hin.

### Fahrplan aktualisieren

```bash
curl -L -o gtfs.zip https://www.wienerlinien.at/ogd_realtime/doku/ogd/gtfs/gtfs.zip
mkdir gtfs && unzip gtfs.zip -d gtfs
python3 tools/build_gtfs.py gtfs data/transit.json 20261215 14   # Startdatum JJJJMMTT, Anzahl Tage
```

Die Kartendaten (`tools/build_map.py`, `tools/build_terrain.py`) brauchen nur selten ein Update;
die WFS-Abfragen dafür stehen jeweils oben im Skript.

## Entwickeln

```bash
npm install
npm run build     # bündelt src/main.js nach app.js
npm run serve     # http://localhost:8000
```

`app.js` ist eingecheckt, damit GitHub Pages ohne Build-Schritt funktioniert. Nach Änderungen an `src/main.js`
also `npm run build` ausführen und `app.js` mit committen.

## Grenzen

- Keine Echtzeit: Die Positionen sind berechnet, nicht per GPS gemessen. Verspätungen und Ausfälle fehlen.
- Die Wiener Linien veröffentlichen keine Fahrzeugpositionen; ihre Echtzeit-Abfahrten (`ogd_realtime/monitor`)
  könnten später für Verspätungen an Haltestellen eingebaut werden.
