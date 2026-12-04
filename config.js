// Optional: Google-Maps-API-Schlüssel für die fotorealistische 3D-Karte.
// Achtung: Alles in dieser Datei ist öffentlich sichtbar. Schlüssel in der Google Cloud Console
// unbedingt auf die Adresse deiner Seite (HTTP-Referrer) und auf die "Map Tiles API" beschränken.
// Alternativ leer lassen und den Schlüssel auf der Seite unter "Karte" eingeben (nur im eigenen Browser gespeichert).
window.BIM_CONFIG = {
  googleMapsApiKey: '',
  // Adresse deines Cloudflare Workers für Echtzeit-Verspätungen (siehe README), z. B.
  // 'https://bim-live-wien.deinname.workers.dev'. Leer = nur Fahrplan.
  realtimeUrl: '',
};
