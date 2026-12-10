# Cockpit fürs Handy

Web-App im Browser des Handys (auf den Startbildschirm legbar). Liest und ändert die Cockpit-Dateien direkt im
OneDrive über Microsoft Graph, nach Anmeldung mit dem Microsoft-Konto. In diesem Ordner stehen nur Programmdateien,
keine Daten – deshalb darf er öffentlich gehostet werden.

Kann: Heute-Übersicht, To-dos (abhaken, anlegen, ändern, löschen), rollierende Aufgaben abhaken, Wochenziele tippen,
LeadBase ansehen (mit Verlauf), Ziele, Haushalt-Kennzahlen. Leads und Haushalt nur lesen.

## Stand
Live seit 10.12.2026 unter https://krumreytobias.github.io/cockpit/ (Registrierung „Cockpit Handy“ im Azure-Verzeichnis von Tobias).

## Einmal einrichten (so wurde es gemacht)
1. **GitHub Pages:** öffentliches Repository (z. B. `cockpit`) mit dem Inhalt dieses Ordners, Einstellungen › Pages ›
   „Deploy from a branch“, Branch `main`, Ordner `/`. Adresse danach: `https://<name>.github.io/cockpit/`.
2. **Microsoft (App-Registrierung):** https://entra.microsoft.com › App-Registrierungen › Neue Registrierung
   - Name: `Cockpit Handy`
   - Kontotypen: persönliche Microsoft-Konten (bzw. „beliebiges Organisationsverzeichnis und persönliche Konten“)
   - Umleitungs-URI: Plattform **Single-Page-Anwendung (SPA)**, Adresse genau wie in Schritt 1 (mit `/` am Ende)
   - API-Berechtigungen: Microsoft Graph › delegiert › `Files.ReadWrite` (`User.Read` ist schon da)
   - „Anwendungs-ID (Client)“ kopieren → in `config.js` bei `clientId` eintragen, neu hochladen.
3. Am Handy die Adresse öffnen, „Mit Microsoft anmelden“, dann „Zum Startbildschirm hinzufügen“.

## Pflege
- Gemeinsame Logik liegt in `../assets/`. Nach Änderungen dort: `node werkzeuge/handy-app.mjs` (kopiert nach `lib/`)
  und neu hochladen.
- Testen am PC: Vorschau-Server starten und `http://localhost:8765/handy-app/index.html?lokal` öffnen
  (liest die Dateien vom PC, speichert nichts).
- Speichern: Datei frisch laden, nur die eine Änderung anwenden, mit `If-Match` (eTag) hochladen, bei Konflikt
  wiederholen. To-dos/Routinen einzeln mit `updatedAt`, Gelöschtes in `removed`, `savedAt` wird gesetzt – wie `todo.mjs`.
