/* Einstellungen der Handy-App. clientId kommt aus der App-Registrierung bei Microsoft (Anleitung: LIESMICH.md). */
window.HANDY_CONFIG = {
  clientId: '3d5c99a4-3e1d-4c35-be98-bfb1779801ac',          // „Anwendungs-ID (Client)“ aus dem Microsoft-Portal eintragen
  name: 'Tobias',          // Anrede auf der Startseite
  tenant: 'consumers',     // persönliches Microsoft-Konto (OneDrive privat)
  chatUrl: '',             // bleibt leer, denn diese Datei ist öffentlich. Den Link zum Handy-Chat trägt man in der App unter „Mehr“ ein, er liegt nur auf dem Gerät
  folder: ''               // leer = automatisch suchen (Dokumente/Cockpit); sonst z. B. 'Dokumente/Cockpit'
};
