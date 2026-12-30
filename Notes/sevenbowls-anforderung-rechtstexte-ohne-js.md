# Anforderung für 1.0.0: Impressum und Datenschutzerklärung ohne JavaScript lesbar

Stand: 30.12.2026 · aus dem Betrieb auf nextgen (sevenbowls.app, 0.8.0-slice.5)

## 1 Ausgangslage und Problem

`/impressum` und `/datenschutz` sind Seiten der Vue-App. Der Server liefert dafür `index.html` aus,
den Inhalt holt erst das JavaScript im Browser über `GET /api/v1/legal` und setzt das Markdown
zusammen. Ohne JavaScript bleibt die Seite leer.

Für Menschen in einem normalen Browser ist das kein Problem. Es gibt aber Fälle, in denen der Inhalt
**ohne** JavaScript gelesen wird:

- **Prüfwerkzeuge** für Impressum und Datenschutz. Ein Online-Test (teil1, 29.12.2026) meldete
  „Inhalte nur mit JavaScript sichtbar“ und fand dadurch Angaben nicht bzw. falsch (z. B. eine
  angeblich erwähnte USt-IdNr., die im Text gar nicht vorkommt).
- **Abmahn-Crawler, Suchmaschinen, Archive** (z. B. Wayback Machine): Wer das Impressum belegen oder
  finden will, sieht eine leere Seite.
- **Textbrowser, Vorlese-Werkzeuge, strenge Script-Blocker** und Nutzer, bei denen das Bundle nicht
  lädt (alter Browser, Fehler im Bundle, gestörte Verbindung): Gerade dann sollte das Impressum noch
  erreichbar sein. § 5 DDG verlangt, dass die Angaben „leicht erkennbar, unmittelbar erreichbar und
  ständig verfügbar“ sind.

## 2 Ziel

Ein `GET` auf `/impressum` und `/datenschutz` (inkl. englischer Pfade, falls vorhanden) liefert den
**hinterlegten Text bereits im HTML der Antwort** – lesbar ohne JavaScript. Mit JavaScript verhält
sich die Seite wie heute (gleiches Aussehen, Sprachwahl, Navigation).

## 3 Anforderungen

### 3.1 Ausgabe

- Der Server rendert für diese beiden Pfade den Inhalt aus `system_settings` (`legal.*`, wie
  `readLegal` in `apps/api/src/legal/routes.ts`) in das HTML. Zwei mögliche Wege, beide sind ok:
  - **a) eigene schlanke HTML-Seite** (bevorzugt): ein kleines, statisches Template mit Überschrift,
    gerendertem Markdown, Link zur Startseite und dem anderen Rechtstext; ohne SPA-Bundle oder mit
    dem Bundle als Fortschritt („progressive enhancement“).
  - **b) `index.html` mit vorgerendertem Inhalt** in einem Container, den die SPA beim Start
    übernimmt bzw. ersetzt, plus `<noscript>`-Hinweis.
- **Sprache:** nach `Accept-Language` (de/en) mit demselben Rückfall wie heute (fehlt eine Sprache,
  die andere). Optional `?lang=de|en`.
- **Als Link hinterlegt** (`kind: 'url'`): `302` auf die hinterlegte Adresse statt einer leeren Seite.
  So sieht auch ein Crawler das Ziel.
- **Nicht hinterlegt:** wie heute ein Hinweistext, aber ebenfalls im HTML (Status `200` oder `404`,
  Hauptsache ohne JavaScript lesbar).
- `HEAD` wie `GET` ohne Körper (wie seit 0.8.0-slice.5 für die anderen Seiten).

### 3.2 Sicherheit

- Markdown mit **derselben Bereinigung** wie in der App rendern: kein rohes HTML, Links nur
  `http(s)`, `mailto:` und Pfade dieser Seite (README „Legal pages“). Am besten dieselbe Funktion
  serverseitig nutzen, damit beide Wege nicht auseinanderlaufen.
- CSP der Seite unverändert streng (`default-src 'self'`, kein `unsafe-inline` für Skripte). Ein
  Inline-`<style>` braucht ggf. einen Hash oder ein eigenes CSS-File.
- Die Route liest wie `GET /api/v1/legal` **nur** die `legal.*`-Zeilen, nie die übrigen
  Einstellungen.
- `Cache-Control: no-cache` wie bei `/api/v1/legal`, damit ein korrigiertes Impressum sofort gilt.

### 3.3 Sonstiges

- In `<head>`: `<title>Impressum – Sevenbowls</title>` bzw. „Datenschutzerklärung“, `lang`-Attribut
  passend zur Sprache. `noindex` **nicht** setzen (Rechtstexte dürfen gefunden werden).
- Die Links im Fuß der App und der Anmelde- und Einladungsseiten bleiben, wie sie sind.

## 4 Tests

- `curl -s https://<host>/impressum | grep -c '<Name aus dem Impressum>'` → ≥ 1 (ohne JavaScript).
- Dasselbe für `/datenschutz`, mit `Accept-Language: en` und mit fehlender englischer Fassung
  (Rückfall auf Deutsch).
- Als Link hinterlegt → `302` mit `Location` = hinterlegte Adresse.
- Markdown mit `<script>`, `javascript:`-Link und rohem HTML → bereinigt, nichts davon im HTML.
- `npm run check:proxy`: Rechtstext-Seite über Traefik und nginx mit `GET` und `HEAD`.
- Im Browser mit JavaScript: Aussehen und Verhalten unverändert.

## 5 Nebenbefund: Kompression

Die App komprimiert ihre Antworten nicht selbst (kein `compression` in Express). Das ist in Ordnung –
auf nextgen übernimmt das jetzt der Proxy (Traefik-Middleware `compress`, nur für HTML, CSS,
JavaScript, SVG und Manifest, **nicht** für JSON-Antworten der API, um BREACH-artige Angriffe auf
Antworten mit Tokens auszuschließen). Ein Satz dazu im README unter „Behind a reverse proxy“ wäre
hilfreich: „Compression: the app does not compress; let the proxy compress static assets and HTML,
not API responses.“
