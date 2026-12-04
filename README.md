# Bim Live Wien

3D-Tracker für alle Wiener Straßenbahnen. Die Züge fahren auf ihren echten Gleisen über eine 3D-Karte von Wien.
Antippen zeigt die nächsten Halte eines Zuges bzw. die Abfahrten einer Haltestelle.

- **Kartengrundlage wählbar** (Knopf „Karte“):
  - **Google 3D**: fotorealistische 3D-Kacheln von Google. Braucht einen eigenen API-Schlüssel (siehe unten).
  - **Stadtmodell**: eigenes 3D-Modell aus den offenen Daten der Stadt Wien (Flächennutzung, Straßen, Gebäudehöhen). Funktioniert ohne Schlüssel.
- **Alle 30 Straßenbahnlinien** der Wiener Linien, Position aus dem Fahrplan berechnet und – wenn eingerichtet –
  um die **Echtzeit-Verspätung** der Wiener Linien verschoben (alle 30 Sekunden aktualisiert).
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

## Echtzeit-Verspätungen einrichten

Die Echtzeit-Schnittstelle der Wiener Linien darf nicht direkt aus dem Browser einer fremden Seite
abgefragt werden (kein CORS). Darum gibt es einen kleinen Vermittler, `worker/worker.js`, der kostenlos
auf Cloudflare läuft. Er fragt alle ~880 Straßenbahn-Bahnsteige in 5 Sammelabfragen ab, speichert das Ergebnis
30 Sekunden zwischen (alle Besucher teilen sich dieselbe Abfrage) und gibt es nur an deine Seite weiter.

1. Kostenloses Konto auf <https://dash.cloudflare.com/sign-up> anlegen.
2. **Workers & Pages → Create → Create Worker** (Vorlage „Hello World“), Name z. B. `bim-live-wien`, **Deploy**.
3. **Edit code**, den gesamten Inhalt von [`worker/worker.js`](worker/worker.js) hineinkopieren, **Deploy**.
4. Die Adresse des Workers kopieren, z. B. `https://bim-live-wien.<dein-name>.workers.dev`.
   Test: `…workers.dev/network` im Browser öffnen, es sollte JSON erscheinen.
5. In `config.js` bei `realtimeUrl` diese Adresse eintragen und committen.

Die Seite zeigt dann „Echtzeit aktiv“, verschiebt die Züge um ihre Verspätung, zeigt in den Panels Ist-Zeiten
(Soll-Zeit durchgestrichen) und zählt Züge mit mindestens 3 Minuten Verspätung.
Erlaubte Seiten stehen oben im Worker in `ALLOWED_ORIGINS` (eingetragen: `https://yungwachter.github.io`).

So funktioniert die Zuordnung: Die Wiener Linien liefern pro Bahnsteig Soll- und Ist-Abfahrtszeit je Linie.
Die Seite sucht für jeden Zug unter seinen nächsten Halten die Abfahrt mit gleicher Linie und gleicher Soll-Zeit
an einem Bahnsteig in der Nähe und übernimmt die Differenz als Verspätung. Im Zeitraffer ist die Echtzeit pausiert.

Die Liste der Bahnsteige (RBL-Nummern) im Worker erzeugt `tools/build_rbl.py` neu, falls sich das Netz ändert.

## Daten

| Datei | Inhalt | Quelle |
|---|---|---|
| `data/transit.json` | Fahrplan, Haltestellen, Gleisverläufe der Straßenbahnen | Wiener Linien GTFS (Open Data, CC BY 4.0) |
| `data/map.json`, `data/buildings.json` | Flächennutzung, Straßen, Bezirke, Gebäude | Stadt Wien – data.wien.gv.at (CC BY 4.0) |
| `data/terrain.json` | Geländehöhen-Raster (50 m) aus den 1-m-Höhenlinien | Stadt Wien – data.wien.gv.at (CC BY 4.0) |
| Echtzeit (über Worker) | Soll-/Ist-Abfahrten aller Straßenbahn-Bahnsteige | Wiener Linien Echtzeitdaten (CC BY 4.0) |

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

- Die Positionen sind berechnet, nicht per GPS gemessen: Die Wiener Linien veröffentlichen keine Fahrzeugpositionen.
  Mit Echtzeit wird der Fahrplan um die gemeldete Verspätung verschoben, das ist meist auf wenige hundert Meter genau.
- Ausfälle, Kurzführungen und Ersatzverkehr werden nicht angezeigt; Züge ohne Echtzeitdaten fahren laut Fahrplan.
