# Cockpit fürs Handy

Web-App im Browser des Handys (auf den Startbildschirm legbar). Liest und ändert die Cockpit-Dateien direkt im
OneDrive über Microsoft Graph, nach Anmeldung mit dem Microsoft-Konto. In diesem Ordner stehen nur Programmdateien,
keine Daten – deshalb darf er öffentlich gehostet werden.

Kann (überarbeitet 22.12.2026):
- **Heute:** Tagesliste zum Abhaken mit denselben Regeln und Zahlen wie „Heute“ am PC (`assets/heute.js`, hier `collect()` in
  `app.js`; Änderungen immer an beiden Stellen): Tagesziele, To-dos, Leads, Partner, Routinen,
  Wochenziele, Zoom-Räume, Zahlungen der nächsten 7 Tage (Kreis = bezahlt), dazu „x von y geschafft“. Je Karte höchstens 3 bis 4 Einträge,
  Rest und Erledigtes klappen auf. Kreis = abhaken, Text = öffnen, „morgen“ = verschieben. Die nächsten 7 Tage sind eingeklappt.
  Haken an Tageszielen stehen in `tag` (cockpit-daten.json), das PC-Cockpit führt sie je Haken zusammen.
  **Hält sich selbst aktuell** (22.12.2026, Regeln wie am PC in `lib/heute-rechnen.js`): schaut alle 20 Sekunden nach (andere Reiter
  jede Minute) und lädt nur geänderte Dateien. Tagesziele liest es selbst aus der Tagesnotiz im OneDrive, auch wenn der PC aus ist.
  Die Zahl der Vault-Fragen legt das Cockpit am PC in `heute` ab.
  **Ohne Google-Termine** (Entscheidung von Tobias, 22.12.2026: am Handy ist der Kalender selbst griffbereit). Heutige Lead-Termine
  (T0 bis T3) stehen oben bei den Leads und zählen dort mit, am PC stehen sie bei den Terminen. Deshalb ist „offen“ am Handy um diese höher.
- **To-dos:** Suche, Offen/Erledigt, Filter (Hoch, Ziele, Claude), Anlegen/Ändern/Löschen mit Datums-Schnellwahl, mit einem
  Kontakt der LeadBase verknüpfen (einmal abhaken oder verschieben gilt für beide).
- **Rückgängig** gibt es nach jedem Abhaken, Verschieben, Löschen und jeder Änderung an Leads und Partnern. „Erledigt“ bei einem
  Schritt hakt sofort ab und fragt danach nach dem nächsten Schritt.
- **Leads (bearbeitbar):** Heute (Fällig, Rückstau, Demnächst), Pipeline, Service, Inaktiv, Suche. Detailblatt mit
  Erledigt → nächster Schritt, Verschieben (Morgen/+3/+7), Termin eintragen/ändern/ausgefallen, Termin hat stattgefunden
  (T1-Weg, T2 → T3 oder T2+, T3 → Service mit Wiedervorlage), Kontakt gehabt (+ nächster Schritt bzw. Wiedervorlage),
  Notiz, Inaktiv/Reaktivieren, neuer Kontakt (Plus-Knopf). Gleiche Logik wie am PC (`lib/leads-rechnen.js`).
- **Partner-Pipeline** (Leads › Umschalter „Partner“, seit 16.12.2026): Heute, Pipeline nach Stufen, Team (im Team / direkt /
  OWE im Halbjahr), Inaktiv mit Absagen, Suche. Detailblatt mit „Stufe erledigt → nächste“, Termin, Prüfpunkte abhaken,
  nächster Schritt, Kontakt, Notiz, Inaktiv; neuer Partner-Kontakt über das Plus. Logik: `lib/partner-rechnen.js`.
- **Ziele:** Etappenziel-Countdown, Wochenziele, Ziele mit Fortschritt; Teilziele abhaken bzw. Wert eintragen.
- **Haushalt (seit 16.12.2026; ansehen, seit 22.12.2026 einmalige Zahlungen als bezahlt abhaken, monatliche bleiben stehen wie am PC):** eigener Reiter mit Übersicht (Einnahmen, Ausgaben, Saldo, Nettovermögen,
  Notfallrücklage mit Fortschritt, Konsumkonto-Übertrag, demnächst fällige Zahlungen, Kosten nach Kategorie und nach
  Zahlweise, „Noch zu klären“), **Ausgaben** (alle laufenden Kosten nach Kategorie, größte zuerst, mit Zahlweise,
  Betrag je Zahlung, Monatsanteil, nächster Fälligkeit, Suche, Filter „Betrag fehlt“ / „Pausiert“ / „Nach Bedarf“;
  pausierte Posten gedimmt und durchgestrichen, zählen nicht mit), Einnahmen, Vermögen, Zahlungen (mit Kategorie
  verknüpfte Zahlungen zeigen die aktuelle Kategoriesumme).
  Eintrag antippen = Detailblatt. Rechnungen aus `lib/haushalt-rechnen.js` wie am PC; ändern weiter am PC oder über Claude.
- **Mehr:** Zoom-Räume, alle Web-Links aus dem Cockpit-Menü, Claude-Chat (Link einmal je Gerät eintragen, er steht nie im öffentlichen Code), **Zahl am App-Symbol** an/aus, Abmelden.
  Die Zahl zeigt, was heute noch offen ist, Stand beim letzten Öffnen. iPhone: nur als App vom Home-Bildschirm und mit erlaubten
  Mitteilungen (die App fragt einmal). Android: von den Browsern nicht unterstützt.
- **Start:** Die App öffnet immer mit „Heute“, auch nach 30 Minuten Pause oder am neuen Tag.
- Zeigt beim Öffnen sofort den letzten Stand (Handy-Speicher `tk-handy-cache`, wird beim Abmelden gelöscht) und lädt
  dann nach; „offline, Stand …“ im Kopf, wenn das Laden scheitert. Nach unten ziehen = aktualisieren.
- **Ohne Empfang:** Die App bleibt angemeldet und startet aus dem Speicher. Änderungen warten, solange sie offen ist
  („offline, 2 Änderungen warten“), und werden danach gespeichert. Wird sie vorher geschlossen, sind sie verloren; die App
  nennt sie beim nächsten Start.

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
  wiederholen. Je Datei läuft nur ein Speichern gleichzeitig, schnelle Haken werden zusammengefasst (`apply`/`flush` in
  `app.js`). Änderungen laufen deshalb mehrfach (Anzeige, OneDrive, Wiederholung): feste Werte setzen, nie umschalten.
  Unlesbare oder unvollständige Dateien werden nie überschrieben (`read` in `daten.js`). To-dos/Routinen einzeln mit `updatedAt`, Gelöschtes in `removed`, `savedAt` wird gesetzt – wie `todo.mjs`.
  Leads: Datei normalisieren, nur den einen Kontakt ändern und dessen `updatedAt` setzen (`leadDo` in `app.js`); das
  Cockpit am PC führt je Kontakt nach `updatedAt` zusammen.
- Bei jedem Hochladen `?v=N` in `index.html` und `CACHE` in `sw.js` gemeinsam hochzählen.
- Testen am PC mit Handy-Größe: Testbrowser auf „mobile“ stellen; `window.__handy` gibt Zugriff auf Zustand und Ansichten.
  Mit Beispieldaten testen (das Repo ist öffentlich, keine echten Finanzdaten in Screenshots oder Dateien): im Testbrowser
  `__handy.st.busy = true` (stoppt das Nachladen), dann `__handy.st.h = Haushalt.normalize({…})` und `__handy.goTab('haushalt')`.
