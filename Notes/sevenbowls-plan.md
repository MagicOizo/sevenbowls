# 1 Sevenbowls Project Plan

## 1.1 Projektbeschreibung

Sevenbowls ist eine WebApp, mit der eine Familie ihren Essensplan organisiert: Gerichte mit Rezept,
Zutaten und Bild sammeln, daraus einen Wochenplan erstellen (auch per Vorschlag), spontan aus dem
Vorhandenen etwas vorschlagen lassen und die Einkaufsliste gemeinsam im Laden abarbeiten.

Die App ist **mandantenfähig**: eine Instanz kann online für viele Familien gehostet werden und
läuft genauso im Home-Lab für eine einzige Familie. Ein Android-Client ist eine mögliche spätere
Ausbaustufe; zuerst wird die WebApp als installierbare PWA gebaut (siehe 2.1).

Quelle der Anforderungen: [vorgaben/Projektidee.txt](../vorgaben/Projektidee.txt). Vorbild für
Arbeitsweise, Struktur und Versionierung ist das Parallelprojekt eunomia
(`/home/magicoizo/projects/eunomia`, `Notes/eunomia-plan.md`).

### 1.1.1 Der Loop

1. Gerichte erfassen (Rezept als Link oder PDF, Zutaten, Bild, Bewertung, Zeitraum, Frequenz)
1. Wochenplan erstellen: Slots von Hand belegen oder Vorschläge erzeugen lassen
1. Einkaufsliste aus dem Wochenplan erzeugen, um freie Einträge ergänzen
1. Gemeinsam einkaufen: live abhaken, auch ohne Netz im Laden
1. Gekocht wird, was im Plan steht; der Plan wird zur Historie, aus der die nächsten Vorschläge lernen
1. Zwischendurch: „Was haben wir im Kühlschrank?" → Ad-hoc-Vorschlag → ggf. Einkaufsliste für den Rest

## 1.2 Geklärte Entscheidungen (mit dem Autor, 2026-12-17)

| Thema | Entscheidung |
|---|---|
| Tech-Stack | wie eunomia, aber **PostgreSQL** statt MariaDB (wegen Row-Level-Security) |
| Android | zuerst **PWA** (installierbar, Einkaufsliste offline); API so gebaut, dass ein nativer Client später andocken kann |
| Name | **Sevenbowls** (2026-12-17): sieben Schüsseln für sieben Tage, passend zum Schalen-Logo; Domains `sevenbowls.de` und `sevenbowls.app` (`.com` ist vergeben). Bis `0.1.0-slice.2` hieß das Projekt **Hestia** (Göttin des Herdfeuers); `hestia.de` gehört einer Firma, daher der Wechsel vor der ersten Datenbank. |
| Design | **neu gestalten**: Regeln von eunomia (WCAG AA, Dark Mode per System, Tastatur, Dialog-Regeln) übernehmen, Look neu: **warm, küchennah** |
| Repository | wie eunomia: öffentlich (`MagicOizo/sevenbowls`), MIT, GHCR-Image, Releases aus `CHANGELOG.md` |
| Sicht des Server-Admins | durch **Rechte + PostgreSQL-RLS** gesperrt; keine Verschlüsselung je Familie |
| Familie bei der Anmeldung | **Kennung im Pfad** (`/f/<kennung>`) |
| Familien je Konto | **genau eine** |
| Neue Familien | Server-Admin legt an **und** Selbstregistrierung, vom Server-Admin ein-/ausschaltbar |
| Mail-Anmeldung | Mail mit **Einmal-Code und Link** |
| Zutaten | **strukturiert** (Menge, Einheit, Zutat aus Familien-Katalog) |
| Mahlzeiten im Plan | **je Familie einstellbar** |
| Bevorzugter Zeitraum | **Monate, Wochentage und Mahlzeit** (alle drei, jeweils optional) |
| Bewertung | **eine je Familie** (plus Kindertauglichkeit) |
| Import von Rezeptseiten | **nur Bild und Titel** |
| Einkaufsliste | **Live-Abgleich, offline im Laden, nach Warengruppen sortiert, freie Einträge** |
| Warengruppen | statt „Abteilungen“ (Supermarkt-Sicht) **Warengruppen** der Artikel (2026-12-18): Vorgaben als Schlüssel, übersetzt in der UI; Farbe und Icon; „Sonstiges“ immer da |
| Kühlschrank-Vorschlag | Zutaten **ad hoc eingeben**, kein gepflegter Vorrat |
| Sprachen | **Deutsch und Englisch ab Start**, Deutsch ist Quelle und Schema; jede Familie hat eine **Familiensprache** (2026-12-18, Slice 11a) |
| Dateien | **Docker-Volume**, Speicher hinter einer Schnittstelle, S3 später möglich |
| Löschen | **Papierkorb je Familie + Aufbewahrungsfrist** (Vorgabe aus), wie eunomia |
| Home-Lab | Server-Admin kann eine **Standard-Familie** setzen; `/` führt zu ihr |
| Server-Admin | **eigenes Konto ohne Familie**; wer auch Mitglied ist, hat ein zweites Konto |
| Kinder | eigene **Rolle mit weniger Rechten** |
| Erster Betrieb | **eigener VPS des Autors** mit vorhandenem Traefik und abgesichertem Admin-Zugang (2026-12-17); kein Cloudflare-Tunnel — TLS endet beim eigenen Proxy, keine Familiendaten bei Dritten. Wächst die Nutzung, wird neu entschieden. |
| Server-Admin-Bereich | **ein eigener Pfad-Präfix** `/admin/` für Oberfläche, API und Anmeldung, damit ein Reverse Proxy ihn auf ein Netz beschränken kann (2.5.1) |
| Anmeldung Server-Admin | **nur Passkey oder OIDC**, kein Mail-Code; erster Admin und Wiederherstellung per `docker exec` |

# 2 Architektur

## 2.1 App-Architektur & -Vorgaben

- Betrieb hinter einem Reverse Proxy (z. B. Traefik), der TLS übernimmt; Rate-Limiting und
  `trust proxy` berücksichtigen das; vertraut wird nur den Proxys in `TRUST_PROXY`, per Adresse oder
  Netz, nie per Hop-Anzahl (§2.14 Punkt 2).
- **Genau ein App-Container** (API liefert auch die gebaute SPA aus) und ein PostgreSQL-Container.
  Keine horizontale Skalierung; Migrationen trotzdem per Advisory Lock serialisiert.
- Prod-Start mit einem `docker compose up -d`, ohne `-f` und ohne `--env-file`.
- Port standardmäßig an `127.0.0.1` gebunden, `BIND_ADDRESS` als Ausweg ohne Proxy. App-Container mit
  schreibgeschütztem Dateisystem (außer Datei-Volume), ohne Capabilities, `no-new-privileges`,
  Speicher-/CPU-Grenzen.
- Migration beim Start und nach dem Einspielen eines Backups einer Vorgängerversion.
- **Backup/Restore** per `docker exec` von außen, im laufenden Betrieb (2026-12-17):
  `backup.sh` schreibt einen konsistenten `pg_dump` (plain, unkomprimiert, damit Borg nächtlich
  dedupliziert) auf stdout; seit Slice 13 `backup-files.sh` ein unkomprimiertes tar des
  Datei-Volumes (nach dem Dump, `restore-files.sh` entsprechend nach `restore.sh`). `restore.sh`
  schaltet den **Wartungsmodus** ein (Flag-Datei in `/tmp`, API antwortet `503 maintenance`,
  Healthcheck bleibt grün), prüft den Dump auf Anfangs- und Schlusszeile, ersetzt das Schema in
  **einer** Transaktion und migriert danach. Verschlüsselt wird auf dem Host (`age`/`gpg`), nicht in
  der App.
- API versioniert (`/api/v1/…`).
- **PWA:** Web-App-Manifest und Service Worker (`vite-plugin-pwa`). Offline nötig ist nur die
  Einkaufsliste; alles andere darf eine Verbindung voraussetzen.
- **Nativer Client offen halten:** Die API ist vollständig REST/JSON, jede Funktion der Oberfläche
  ist über sie erreichbar, und die Token-Ausgabe ist so gekapselt, dass ein späterer Client den
  Refresh-Token im Body statt im Cookie bekommen kann. Gebaut wird das erst mit dem Client.

## 2.2 Technologie-Entscheidungen

| Bereich | Entscheidung | Begründung |
|---|---|---|
| Repo-Struktur | Monorepo, npm workspaces: `apps/api`, `apps/web`, `packages/shared` (`@sevenbowls/shared`) | wie eunomia; `shared` enthält, was beide Seiten gleich benennen oder entscheiden (Fehlercodes, Enums, Rechte, Settings-Schlüssel, Einheiten, Formate) und wird zuerst gebaut |
| Backend | TypeScript auf Node.js 26, Express 5 | wie eunomia |
| Frontend | Vue 3 (`<script setup>`) + TypeScript + Vite, `vue-router`, `pinia`, `vue-i18n`, `vite-plugin-pwa` | wie eunomia, plus PWA |
| Datenbank | **PostgreSQL 18** | Row-Level-Security erzwingt die Mandantentrennung in der Datenbank selbst (2.4) |
| DB-Zugriff | rohes SQL über `pg`, kein ORM | wie eunomia; Typen über eine Tabellenbeschreibung, nicht über `as` (eunomia 2.8) |
| Migrationen | `umzug` mit handgeschriebenen SQL-Migrationen | wie eunomia |
| Validierung | `zod`, Schemas in `@sevenbowls/shared` | wie eunomia |
| Anmeldung | `@simplewebauthn/server`/`browser` (Passkeys), eigener Mail-Code-Ablauf, `openid-client` (OIDC), `jose` (JWT) | OIDC-Ablauf nach eunomias `Notes/oidc-blueprint.md` |
| Live-Abgleich | **Server-Sent Events** für Änderungen, Schreiben über REST | einfacher als WebSockets, läuft durch jeden Reverse Proxy |
| Offline | Service Worker + IndexedDB-Warteschlange für Abhaken/freie Einträge | nur die Einkaufsliste |
| Bilder | `sharp`: neu kodieren, verkleinern, EXIF entfernen | Uploads und abgerufene Bilder werden nie unverändert ausgeliefert |
| Mail | `nodemailer`, SMTP-Konfiguration in der DB, Secret verschlüsselt (`CONFIG_ENCRYPTION_KEY`, AES-256-GCM) | wie eunomia 2.6 |
| Tests | `node:test` (API), `vitest` (Web), `axe-core` für A11y, Playwright für Durchklick-Prüfungen | wie eunomia |
| Qualität | ESLint (inkl. `eslint-plugin-jsdoc`, vue-i18n-Regeln) + Prettier, husky + lint-staged | wie eunomia |
| CI | GitHub Actions: audit, version:check, format, lint, typecheck, test (gegen echtes PostgreSQL), build; Image- und Release-Workflow | wie eunomia |

## 2.3 Datenmodell (Entwurf)

Übernommen von eunomia: öffentliche IDs als NanoID mit Entitäts-Präfix — und zwar als **einziger
Schlüssel** (`id text PRIMARY KEY`, 2026-12-17; eunomias zusätzlicher numerischer Schlüssel wurde
dort nie für die Paginierung gebraucht). Jede Tabelle hat `created_at`; Listen paginieren per Keyset
über `(Sortierspalte, id)`. Weiter von eunomia: Soft-Delete über `status`
und `deletedAt` (eine Kaskade schreibt denselben Zeitstempel, das Wiederherstellen kehrt genau diesen
Vorgang um), Datumsfelder als `DATE`, Zeitstempel als `timestamptz`.

**Instanzweite Tabellen** (ohne RLS, nur die Anmelde- und Verwaltungsschicht liest sie):

- `families` — Kennung (Pfad-Slug, eindeutig), Name, Status, Theme (seit Slice 9), Sprache (seit Slice 11a), Anmeldemethode (`sign_in_method`, seit Slice 25: `central` / `local`, seit Slice 27 auch `oidc`), Schalter „Code und Passkey geschlossen“ (`local_sign_in_closed`, seit Slice 28),
  Aufbewahrungsfrist, `deletedAt`
- `family_oidc_providers` (seit Slice 27) — der eigene Anbieter einer Familie, höchstens einer:
  Issuer, Client-ID, Secret (verschlüsselt), Anbietername (Spalte `button_label`), Status der letzten Prüfung
- `users` — `family_id` (NULL für Server-Admins), E-Mail (eindeutig **je Familie** bzw. unter den
  Server-Admins), Anzeigename, Rolle, Sprache, Status
- `passkeys`, `login_codes` (seit Slice 8: Code mit der Zeilen-ID als Salz gehasht, dazu der Hash
  des Link-Tokens, 10 Minuten, Versuchszähler), `refresh_tokens`, `invitations`
  (seit Slice 6: Token-Hash, Ablauf, angenommen/widerrufen, zu einem `pending`-Nutzer, der Familie
  und Rolle trägt), `oidc_identities` (seit Slice 24: Konto ↔ `issuer` + `sub`, eindeutig je
  Familie bzw. unter den Server-Admins und höchstens eine Identität je Konto und Issuer)
- `system_settings` — SMTP, zentrale Anmeldemethode, Selbstregistrierung an/aus und Tagesgrenze
  (Slice 10), Standard-Familie (`families.defaultId`, Slice 6), der OIDC-Anbieter der Server-Admins
  samt Status der letzten Verbindungsprüfung (`oidc.admin…`, Slice 23), der zentrale Anbieter der
  Familien ebenso (`oidc.family…`, Slice 25), private Netze für eigene Anbieter der Familien
  (`oidc.familyPrivateNetworks`, Slice 27)
- `registrations` (seit Slice 10) — unbestätigte Selbstregistrierungen: Familienname, Kennung, Name,
  Adresse, Sprache, Code- und Link-Hash wie `login_codes`; `families.origin` (`admin`/`self`)

**Familientabellen** (jede mit `family_id`, alle unter RLS):

- `categories` (seit Slice 11) — Warengruppen, je Familie sortierbar: Vorgabe-Schlüssel **oder**
  eigener Name (eine umbenannte Vorgabe behält ihren Schlüssel, der Name geht vor), Farbe und Icon
  aus festen Listen (`CATEGORY_COLORS`, `CATEGORY_ICONS`), Position. Vorgabe-Satz beim Anlegen der
  Familie (Obst & Gemüse, Brot & Backwaren, Milchprodukte & Eier, Fleisch & Fisch, Tiefkühl,
  Nudeln/Reis/Getreide, Konserven & Gläser, Backzutaten, Gewürze/Öl/Essig, Getränke, Haushalt,
  Hygiene, Sonstiges). **„Sonstiges“** (`other`) gibt es immer: nicht umbenenn- oder löschbar,
  aber verschiebbar; wird eine Warengruppe gelöscht (hart), wandern ihre Zutaten dorthin.
- `ingredients` (seit Slice 11) — Zutaten-Katalog: Name (je Familie eindeutig unter den aktiven),
  Warengruppe (Pflicht), Standardeinheit (optional), **weich gelöscht** (`status`, `deleted_at`):
  danach nicht mehr auswählbar, in Gerichten weiter angezeigt, der Name ist wieder frei. `staple`
  (seit Slice 22) heißt „immer da“ (2.7); ohne Angabe beginnt eine Zutat der Warengruppe `spices` so.
  Seit Slice 42 beginnt eine neue Familie mit einem **Grundstock** von 86 Zutaten in ihrer Sprache;
  bestehende ergänzen ihn auf der Zutaten-Seite. `picture` (seit Slice 44) nennt ein Bild aus dem
  mitgelieferten Satz (`INGREDIENT_PICTURES`) oder keines; ohne Bild zeigt die Zutat das Symbol
  ihrer Warengruppe.
- `dishes` (seit Slice 12) — Name (je Familie eindeutig unter den aktiven), Beschreibung,
  Zubereitung (Rezepttext), Rezept-Link (nur http/https) oder Rezept-Datei und Bild (Slice 13),
  Bewertung (1–5), Kindertauglichkeit (1–3), Frequenz (`often`, `normal`, `rare`, `special`),
  bevorzugte Monate und Wochentage (ISO 1–7; jeweils leer = egal), Portionen, Zubereitungszeit
  (Minuten); **weich gelöscht** wie Zutaten
- `dish_ingredients` (seit Slice 12) — Position, Menge (optional, `numeric(10,3)`), Einheit
  (optional), Zutat (über den zusammengesetzten Schlüssel nur aus der eigenen Familie), Notiz
- `tags`, `dish_tags` (seit Slice 12) — freie Schlagwörter je Familie, beim Gericht angelegt
  (Groß-/Kleinschreibung egal); ein Tag, den kein Gericht mehr trägt (gelöschte mitgezählt),
  verschwindet
- `meal_slots` (seit Slice 16) — Mahlzeiten der Familie: Vorgabe-Schlüssel (`lunch` Sa/So, `dinner`
  täglich) **oder** eigener Name wie bei den Warengruppen, Reihenfolge, Wochentage (ISO, mindestens
  einer); mindestens eine Mahlzeit bleibt
- `dish_meal_slots` (seit Slice 16) — bevorzugte Mahlzeiten eines Gerichts (keine = jede); sie
  verschwinden mit der Mahlzeit
- `plan_entries` (seit Slice 17) — Datum, Mahlzeit, Gericht **oder** Freitext („Reste", „Essen
  gehen"), Reihenfolge im Platz (mehrere Einträge je Mahlzeit und Tag); die vergangenen Einträge sind
  zugleich die Koch-Historie. Wird die Mahlzeit gelöscht, halten sie deren Namen fest (`meal_key`,
  `meal_name`); ein endgültig gelöschtes Gericht wird zu Freitext. Ob ein Eintrag von Hand oder
  aus einem Vorschlag stammt, wird nicht gespeichert (Slice 18: nichts würde es auswerten)
- `shopping_lists`, `shopping_items` (seit Slice 19) — Zutat (steht in deren Warengruppe) oder
  Freitext mit eigener Warengruppe, Menge, Einheit, Namen der Gerichte von damals, `checked_at`;
  endgültig gelöscht, ohne Papierkorb. Eine endgültig gelöschte Zutat bleibt als Text stehen.
  `checked_by` (seit Slice 20) nennt, wer abgehakt hat; leer, sobald das Mitglied entfernt ist
- `shopping_additions` (seit Slice 21) — Schlüssel, die ein Gerät seinen Einträgen gibt, damit ein
  erneut gesendeter nicht doppelt zählt; nach 100 Tagen und mit der Liste gelöscht
- `shopping_plan_entries` (seit Slice 19) — welcher Plan-Eintrag auf welcher Liste steht, damit er
  nicht noch einmal vorgeschlagen wird; verschwindet mit der Liste, mit dem Eintrag und wenn der
  Eintrag ein anderes Gericht bekommt
- `files` (seit Slice 13) — Art (`image`/`pdf`), Bytes, bei Bildern Breite und Höhe; der Inhalt
  liegt im Datei-Speicher (2.6). `dishes.image_file_id` und `recipe_file_id` zeigen über den
  zusammengesetzten Schlüssel darauf (`ON DELETE SET NULL (spalte)`)

Einheiten sind eine feste Liste in `@sevenbowls/shared` (`UNITS`) mit Umrechnung innerhalb einer
Dimension (g/kg, ml/l, TL/EL — Löffel werden nie in ml umgerechnet; dazu ohne Umrechnung Stück,
Prise, Bund, Zehe, Scheibe, Dose, Glas, Packung, Becher); die Einkaufsliste summiert nur, was sich
umrechnen lässt, und zeigt den Rest als getrennte Zeilen.

## 2.4 Mandanten und Rechte

**Trennung in der Datenbank.** Jede Familientabelle hat eine RLS-Policy
`family_id = current_setting('sevenbowls.family_id')`. Die App verbindet sich als Rolle ohne
`BYPASSRLS`, die nicht Eigentümerin der Tabellen ist; jede Anfrage einer Familie läuft in einer
Transaktion mit `SET LOCAL sevenbowls.family_id`. Ohne gesetzte Familie sieht eine Abfrage **nichts**.
Ein Test hält eine Inventarliste aller Tabellen gegen den Katalog: jede Tabelle mit `family_id` muss
RLS aktiviert und erzwungen haben, sonst bricht die Suite (Vorbild: eunomias Export-Inventar).

**Umsetzung (Slice 2, 2026-12-17):** Migrationen laufen als Eigentümer (`DB_USER`, Superuser des
db-Containers). Die App-Rolle (`DB_APP_USER`, Standard `<DB_NAME>_app`) legt die App beim Start selbst
an und gibt ihr ein **zufälliges Passwort je Start**, das nur im Prozess liegt; danach schließt sie den
Eigentümer-Pool. Die Rechte der Rolle werden bei jedem Start und nach jedem Restore neu gesetzt
(`app-role.ts`), nicht in einer Migration. Die Policy liest `current_family_id()` (`NULLIF` auf die
Einstellung, weil nach `SET LOCAL` in derselben Session `''` statt NULL bleibt); neue Familientabellen
kommen mit `SELECT enable_family_rls('<tabelle>')` unter RLS. Eine Tabelle ohne `family_id` muss in
`INSTANCE_TABLES` mit Grund stehen.

**Server-Admin.** Verwaltet Familien und Nutzer über die instanzweiten Tabellen. Eine Familie
endgültig zu löschen läuft über eine Datenbankfunktion, die löscht, ohne Inhalte zurückzugeben. Die
Admin-Oberfläche zeigt von einer Familie nur Name, Kennung, Status, Anmeldemethode und Mitglieder,
keine Zahlen über Inhalte.

**Rechte** als Tabellenstruktur wie in eunomia (`permissions`, `roles`, `role_permissions`), aber
ohne Konto-Scope: der Scope ist die Familie. Vier Systemrollen, **festgezurrt in Slice 3
(2026-12-17)**, Quelle ist `ROLE_PERMISSIONS` in `@sevenbowls/shared`, Migration 002 schreibt
dasselbe in die Tabellen, ein Test hält beide zusammen:

| Recht | Kind | Mitglied | Familien-Admin |
|---|---|---|---|
| `dishes.read`, `plan.read`, `shopping.read` | x | x | x |
| `shopping.check` (abhaken, freie Einträge) | x | x | x |
| `dishes.write`, `plan.write`, `shopping.write` | – | x | x |
| `dishes.delete`, `plan.delete`, `shopping.delete` (weich) | – | x | x |
| `family.members`, `family.settings`, `family.trash` | – | – | x |

Der Server-Admin hat nur `admin.families`, `admin.users`, `admin.settings`, **kein** Familienrecht.
Zutaten und Warengruppen zählen zu `dishes.*`, die Mahlzeiten der Familie zu `plan.*`, Vorschläge zu
`plan.write`; Ideen aus dem Kühlschrank sieht, wer `dishes.read` hat, „Das kochen wir“ braucht
`plan.write` und `shopping.write`. Rechte und Rollen haben
einen Scope (`instance`/`family`); zusammengesetzte Fremdschlüssel verhindern, dass eine Rolle ein
Recht des anderen Scopes trägt und dass ein Nutzer ohne Familie etwas anderes als Server-Admin ist.
`users` hat zwar `family_id`, steht aber mit Begründung in `INSTANCE_TABLES` (Anmeldung findet den
Nutzer, bevor eine Familie gesetzt ist).

**Sitzungen (Slice 3, 2026-12-17):** Signierschlüssel (je einer für Familie und Admin) sind
**zufällig je Start** und liegen nur im Prozess, wie das Passwort der App-Rolle; ein Neustart kostet
jeden Client einen Refresh. Familie: Access 15 Minuten, Refresh rotiert und verfällt nach
**90 Tagen ohne Nutzung**. Admin: Access 5 Minuten, Sitzung höchstens **8 Stunden ab Anmeldung**,
Cookie ohne Ablaufdatum (endet mit dem Browser).

Die Oberfläche spiegelt die Rechte wie in eunomia (CR-26): Bereiche ohne Recht verschwinden,
Aktionen bleiben sichtbar und deaktiviert, Masken öffnen nur lesend.

## 2.5 Anmeldung und Mail

- **Zugang über die Familienkennung:** `/f/<kennung>/login` zeigt die Anmeldemethode dieser
  Familie. Ist eine Standard-Familie gesetzt, führt `/` dorthin. Server-Admins melden sich
  ausschließlich im Admin-Bereich an (2.5.1).
- **Zentrale Methode** (Systemeinstellung) gilt für jede Familie ohne eigene. **Je Familie**
  wählbar: lokal oder eigenes OIDC. Für Server-Admins gelten eigene, strengere Regeln (2.5.1).
- **Lokal = passwortlos:** Passkey (FIDO2/WebAuthn) oder Mail mit Einmal-Code (6 Ziffern, ca. 10
  Minuten, begrenzte Versuche, gehasht gespeichert) und Link. Nach der ersten Mail-Anmeldung bietet
  die App an, einen Passkey anzulegen.
- **OIDC:** zentral und je Familie; Konten werden über eine Einladung oder die bestätigte E-Mail
  verknüpft, nie stillschweigend angelegt (nach eunomias OIDC-Blueprint).
- **Sitzung** wie in eunomia: Access-Token (JWT) im Speicher, als Bearer gesendet; Refresh-Token als
  httpOnly-Cookie, pfadgebunden, mit Wiederverwendungs-Erkennung. Seit Slice 9a ist eine Sitzung
  die Kette rotierter Refresh-Tokens mit derselben `session_id`, das Access-Token trägt sie als
  `sid`, und die Middleware prüft bei jeder Anfrage in derselben Abfrage wie den Nutzer, dass die
  Sitzung noch lebt: Abmelden, Deaktivieren und Diebstahl-Erkennung wirken sofort, nicht erst nach
  dem Ablauf des Access-Tokens. Jede Sitzung merkt sich ein kurzes Geräte-Label aus dem User-Agent
  und die Anmeldeart (keine IP); Nutzer sehen ihre Geräte und melden sie ab. Seit Slice 21 gilt ein
  rotiertes Refresh-Token einer **Familie** noch einmal, solange mit seinem direkten Nachfolger
  (`rotated_from`) nie erneuert wurde: Dann ging wohl die Antwort im Funkloch verloren. Der
  Nachfolger wird dabei ungültig; taucht er doch noch auf, enden alle Sitzungen wie bisher. Ein
  Diebstahl fällt also auf, nur etwas später. Der Admin-Bereich bleibt streng.
- **Mail** nur zentral: der Server-Admin konfiguriert SMTP in der Oberfläche. Mails: Einladung,
  Anmelde-Code, Bestätigung der Selbstregistrierung. Ohne Mail-Konfiguration funktionieren
  Passkey und OIDC weiter; die Einstellungsseite sagt, was fehlt.
- **Selbstregistrierung** (abschaltbar, Vorgabe aus): Familienname, Kennung, E-Mail → Bestätigung per
  Code → erster Familien-Admin. Rate-Limits je IP und je Adresse. Sie gehört zum öffentlichen Teil,
  nicht zum Admin-Bereich.

### 2.5.1 Der Server-Admin-Bereich (festgelegt 2026-12-17)

Ziel: Auf einer aus dem Internet erreichbaren Instanz soll die Admin-Schnittstelle so gut wie möglich
geschützt sein, und der wichtigste Schutz ist, dass sie von außen gar nicht erreichbar ist. Dafür
muss sie sich am Reverse Proxy mit **einer** Regel abgrenzen lassen.

**Ein Präfix für alles.** Alles, was zum Server-Admin gehört, liegt unter `/admin/` und nirgends
sonst:

| Teil | Pfad |
|---|---|
| Oberfläche (eigener Einstieg, eigenes Bundle) | `/admin/`, Assets unter `/admin/assets/` |
| API (Familien, Nutzer, Systemeinstellungen, Mail-Test, OIDC-Test) | `/admin/api/v1/…` |
| Anmeldung, Passkey, OIDC-Callback, Refresh, Abmeldung | `/admin/api/v1/auth/…` |

Daraus folgt:

- **Keine Admin-Funktion unter `/api/v1/`.** Die öffentliche API kennt keine Admin-Route, auch keine,
  die nur „mit Admin-Token" anders antwortet. Ein Test geht alle registrierten Routen durch: jede
  Route, die ein Server-Admin-Recht prüft, muss unter `/admin/` liegen, und keine Route unter
  `/admin/` darf ohne ein solches Recht auskommen (außer der Anmeldung selbst).
- **Eigenes Bundle:** Die Admin-Oberfläche ist ein eigener Vite-Einstieg. Das Bundle der Familien-App
  enthält keinen Admin-Code und verlinkt nicht auf `/admin/`; ist der Präfix am Proxy gesperrt,
  verrät die öffentliche Seite nicht einmal, dass es ihn gibt.
- **Getrennte Sitzungen:** eigene JWT-Audience (`sevenbowls-admin` vs. `sevenbowls-family`), eigener
  Signierschlüssel, eigener Refresh-Cookie mit `Path=/admin/api/v1/auth`. Ein Familien-Token gilt
  im Admin-Bereich nicht und umgekehrt. Kürzere Laufzeiten als für Familien (Vorschlag: Access 5
  Minuten, Sitzung höchstens 8 Stunden, kein „angemeldet bleiben").
- **Präfix fest, nicht geheim:** `/admin/` ist fest, damit die Proxy-Regel in der README stehen kann.
  Ein frei wählbarer Präfix wäre Verschleierung und kein Schutz; die Absicherung kommt aus den Punkten
  hier.

**Schutz in der App selbst, falls der Proxy fehlt oder falsch steht:**

- `ADMIN_ALLOWED_NETWORKS` (CIDR-Liste, Vorgabe leer = keine Einschränkung durch die App): Anfragen auf
  `/admin/` von anderen Adressen beantwortet die App mit `404`, nicht `403`. Die Client-Adresse kommt
  aus `trust proxy` und ist nur so verlässlich wie dessen Einstellung; das dokumentiert die README.
- `ADMIN_ENABLED=false` schaltet den Bereich ganz ab (alle `/admin/`-Pfade `404`). Familien laufen
  weiter; für einzelne Eingriffe kann man ihn kurz einschalten.
- Eigene, strengere Rate-Limits für die Admin-Anmeldung; jede Admin-Anmeldung, jeder Fehlschlag und
  jede Admin-Aktion landen im Audit-Trail (`ADMIN_*`-Ereignisse).
- `X-Robots-Tag: noindex` und eine eigene, strenge CSP für `/admin/`.

**Anmeldung der Server-Admins: nur Passkey oder OIDC.** Kein Mail-Code, auch nicht, wenn die
zentrale Methode für Familien Mail-Codes erlaubt. Mail ist der schwächste Weg (abfangbar, anfällig
für Phishing), und ein übernommenes Admin-Konto trifft jede Familie der Instanz.

- **Erster Server-Admin:** `docker compose exec app /app/scripts/admin-create.sh <mail> [<name>]`
  (festgelegt in Slice 3; Link 60 Minuten gültig, Token im Fragment, nur als Hash gespeichert) erzeugt einen einmaligen, kurzlebigen Einrichtungslink. Wer ihn öffnet, muss einen
  Passkey anlegen. Es gibt keinen Einrichtungsschritt im Browser, den der Erste gewinnt, der die
  Instanz im Internet findet.
- **Wiederherstellung** (Passkey verloren) ebenfalls nur per `docker exec`: wer die Shell auf dem
  Host hat, ist ohnehin Betreiber.
- **OIDC für Admins** ist eine eigene Konfiguration, getrennt von der zentralen Methode für Familien,
  mit eigenem Redirect unter `/admin/api/v1/auth/oidc/callback`. Mehrstufige Anmeldung ist dann
  Sache des Identity Providers.
- Weitere Admins lädt ein bestehender Admin ein; die Einladung führt ebenfalls direkt zum Anlegen
  eines Passkeys.

**Beispiel-Regel für die README:** Traefik-Router für `PathPrefix(`/admin`)` mit
`ipAllowList`-Middleware auf das Heimnetz bzw. VPN, alles andere ohne. Dasselbe als nginx-`location`.

### 2.5.2 Impressum und Datenschutz (festgelegt 2026-12-17)

Eine öffentlich gehostete Instanz braucht ein Impressum (§ 5 DDG) und eine Datenschutzerklärung
(Art. 13 DSGVO). Beide pflegt der Server-Admin; Sevenbowls liefert nur den Rahmen.

- **Pflege in den Systemeinstellungen:** je Seite und Sprache (DE/EN) ein Markdown-Text **oder** ein
  Link auf eine vorhandene Seite (etwa die Homepage des Betreibers). Markdown wird ohne rohes HTML
  gerendert und bereinigt; die CSP bleibt unverändert. Fehlt eine Sprache, gilt die andere.
- **Öffentlich und ohne Anmeldung erreichbar:** feste Pfade `/impressum` und `/datenschutz` in der
  Familien-App, verlinkt in der Fußzeile jeder Seite — auch auf Anmeldung, Einladung und
  Registrierung („unmittelbar erreichbar“). Inhalt aus `GET /api/v1/legal` (ohne Anmeldung, nur die
  veröffentlichten Texte bzw. Links); der Service Worker nimmt beide Pfade in seine Allowlist. Die
  Admin-Oberfläche verlinkt dieselben Seiten.
- **Leer = keine Links:** Eine reine Home-Lab-Instanz braucht beides nicht, deshalb kein Pflichtfeld.
  Solange eine Seite leer ist, erscheint ihr Link nicht, und der Admin-Bereich zeigt einen Hinweis.
- **Vorlage für die Datenschutzerklärung:** ausdrücklich unverbindlich (keine Rechtsberatung), mit
  dem, was Sevenbowls tatsächlich verarbeitet: nur technisch nötige Cookies, kein Tracking, Schriften
  vom eigenen Server, Mailversand über den SMTP-Server des Betreibers, Server-Logs mit IP-Adresse und
  ihre Aufbewahrung, Passkeys, Familiendaten und Löschung. Der Admin ergänzt Verantwortliche,
  Kontakt und Hoster. Spätere Pakete ergänzen die Vorlage, wenn sie neue Verarbeitungen bringen
  (Dateien und Import in Slice 13/14, OIDC, Aufbewahrungsfrist).
- Die Selbstregistrierung (Slice 10) verweist vor dem Absenden auf die Datenschutzerklärung.
- **Ohne JavaScript lesbar** (Slice 36, 2026-12-30): Der Server rendert beide Seiten selbst in die
  ausgelieferte `index.html`, ein hinterlegter Link ist ein `302`. Jeder Text nennt, wann er zuletzt
  geändert wurde (aus der Datenbank).
- **Nutzungsbedingungen** (Slices 38/39) sind ein eigener, versionierter Text mit PDF und
  Zustimmung, siehe Paket „Rechtstexte und Fristen“.

## 2.6 Dateien und Rezept-Import

- Speicher hinter einer Schnittstelle (`put`, `get`, `delete`); erste Umsetzung: Verzeichnis im
  Volume, Pfade aus Familie und Datei-ID, nie aus dem Dateinamen.
- Größenlimits je Art; Typ wird am Inhalt erkannt, nicht an der Endung. Bilder werden über `sharp`
  neu kodiert. PDFs werden mit `Content-Disposition` und einer eigenen, strengen CSP ausgeliefert.
- **Umgesetzt mit Slice 13** (`apps/api/src/files/`): Speicher `<FILES_DIR>/<familyId>/<dateiId>-<variante>`,
  atomar über `.tmp-*` und Umbenennen. Bilder (JPEG, PNG, WebP, AVIF, GIF; Typ an den ersten Bytes,
  höchstens 40 MP) werden als WebP ohne Metadaten in zwei Größen gespeichert (`card` 640, `full`
  1600, Rezeptfotos 2400), PDFs unverändert (Kopf und `%%EOF` geprüft); Grenzen 15 MB Bild, 20 MB
  PDF (`FILE_LIMITS`). Hochgeladen wird als roher Body (`PUT /dishes/:id/image|recipe-file`, kein
  Multipart). **Abruf über signierte Adressen** `GET /api/v1/files/:familyId/:dateiId/:variante?exp&sig`
  ohne Sitzung (HMAC je Prozess, 12–13 h gültig, auf die Stunde gerundet, damit der Browser-Cache
  greift; eigenes Rate-Limit `RATE_LIMIT_FILES_MAX`), gelesen in `withFamily`. Eine ersetzte Datei
  geht nach dem Commit; was keine Zeile mehr nennt, entfernt ein Aufräumlauf beim Start und täglich
  nach einem Tag Schonfrist.
- **Import von einer Rezeptseite:** Titel und Bild aus `og:`-Angaben bzw. schema.org-Daten. Der
  Abruf ist ein SSRF-Risiko: nur http(s), Ziel-IP nach der Auflösung prüfen (private Netze
  standardmäßig gesperrt, per Systemeinstellung für das Home-Lab freigebbar), Zeit- und
  Größenlimit, keine Cookies.
- **Umgesetzt mit Slice 14:** `apps/api/src/lib/safe-fetch.ts` ist der **einzige Weg**, auf dem der
  Server eine eingetippte Adresse öffnet. Namen werden dort aufgelöst, nur geprüfte Adressen
  verbunden (kein DNS-Rebinding), IP-Literale vorab und jede Weiterleitung neu geprüft (höchstens 5);
  bei IPv6 ist nur `2000::/3` ohne Teredo, 6to4 und Doku-Netze offen. Ports 80/443, 10 s, Seite 3 MB
  (danach abgeschnitten), Bild 15 MB, gezählt nach dem Entpacken. `import.privateNetworks` gibt
  RFC 1918, CGNAT und ULA frei, dann auf jedem Port; Loopback und Link-Local nie. Nach außen gibt es
  für gesperrt und nicht erreichbar **dieselbe** Antwort, der Grund steht als `IMPORT_FAILED` im Log.

## 2.7 Vorschläge

**Wochenplan-Vorschlag** füllt die leeren Plätze einer Woche, in der laufenden ab heute (Slice 18,
`apps/api/src/plan/suggest.ts`). Für jedes Gericht ein Gewicht aus:

- **Fälligkeit** (im Quadrat): Abstand zum nächstgelegenen Plan-Eintrag, davor **oder danach**, im
  Verhältnis zum Zielabstand der Frequenz (häufig 10 Tage, normal 30, selten 90), höchstens 1,5. Nie
  geplante Gerichte zählen 1,5 / 1 / 0,5. `special` wird **nie** automatisch vorgeschlagen.
- **Passung:** Monat, Wochentag und Mahlzeit des Platzes gegen die Vorlieben des Gerichts (leer =
  passt immer; nicht passend = ausgeschlossen); jede ausdrücklich passende Vorliebe zählt × 1,2.
- **Bewertung** (0,4–1,6) und **Kindertauglichkeit** (0,6–1,3) als Faktor, ohne Angabe 1.

Unter **7 Tagen** Abstand kommt ein Gericht nie, also auch nicht zweimal in einer Woche. Eines, das
noch nicht wieder fällig ist, füllt nur einen Platz, für den es kein anderes gibt; gibt es gar keines,
bleibt der Platz leer. Unter den besten fünf entscheidet der Zufall nach Gewicht, und der Platz mit
der kleinsten Auswahl ist zuerst dran.

Der Vorschlag ist ein Entwurf in der Wochenansicht: einzelne Plätze lassen sich neu würfeln, sperren
oder von Hand belegen, bevor er übernommen wird. Er liegt nur im Speicher des Geräts. Die
Zielabstände sind fest und werden erst bei Bedarf je Familie einstellbar.

**Ad-hoc-Vorschlag** (Slice 22, `rankByFridge` in `packages/shared/src/fridge.ts`): Zutaten aus dem
Katalog eingeben (Typeahead); es erscheinen die Gerichte, die mindestens eine davon brauchen, mit den
fehlenden Zutaten daneben. Gereiht wird nach dem Anteil der vorhandenen Zutaten, bei Gleichstand nach
mehr verwendeten, dann Bewertung, dann Name. Zutaten, die **„immer da“** sind (Salz, Öl), zählen weder
als vorhanden noch als fehlend, es sei denn, sie wurden ausdrücklich gewählt. Mengen werden nicht
verglichen, und Monat, Wochentag und Häufigkeit schließen nichts aus, auch `special` nicht: hier
wurde gefragt. „Das kochen wir“ plant das Gericht ein und setzt das Fehlende auf eine Liste, beides in
einer Transaktion und einzeln abwählbar.

## 2.8 Einkaufsliste

- Erzeugt aus einem Plan-Zeitraum oder einem Ad-hoc-Vorschlag; gleiche Zutaten werden summiert,
  soweit die Einheiten es zulassen. Freie Einträge jederzeit. Mehrere offene Listen sind möglich.
- **Summen** (Slice 19, `packages/shared/src/shopping.ts`): eine Menge ohne Einheit zählt als Stück;
  das Ergebnis steht in der größten Einheit, die es mit mindestens 1 und drei Stellen genau sagt
  (1500 g → 1,5 kg, 4 TL bleiben TL). „Nach Geschmack“ hat nur eine Zeile, wenn die Zutat sonst
  keine hat. Gespeichert wird genau, gerundet nur gezeigt: Stück, Bund, Dose … auf ganze auf, g und
  ml auf ganze, Löffel auf eine Stelle. Neues wächst in den offenen Eintrag; Abgehaktes bleibt, wie
  es ist.
- **Immer da** (Slice 22): solche Zutaten stehen beim Erzeugen zur Wahl, sind aber nicht vorausgewählt.
- Gruppiert nach Warengruppe, in der Reihenfolge der Familie; abgehakte Einträge rutschen ans Ende.
- **Live** (Slice 20): `GET /api/v1/events` ist ein SSE-Strom je Gerät. Ein Ereignis sagt nur, *dass*
  sich etwas geändert hat (`shopping`, `catalog`); das Gerät liest über die gewöhnlichen Routen nach.
  Reihenfolge und verlorene Ereignisse sind damit unkritisch. Verteilt wird im Prozess
  (`apps/api/src/live/hub.ts`), immer erst nach dem Commit; mehrere Prozesse bräuchten LISTEN/NOTIFY.
  Alle 25 s kommt ein Lebenszeichen, dabei wird die Sitzung neu geprüft. Offen ist der Strom nur,
  solange die Einkaufsliste sichtbar ist.
- **Offline** (Slice 21, `apps/web/src/lib/shopping-store.ts`): Alle Listen der Familie liegen samt
  Katalog in IndexedDB und werden bei jedem App-Start aufgefrischt, egal auf welcher Seite. Abhaken
  und Hinzufügen gehen mit und ohne Netz denselben Weg: Warteschlange auf dem Gerät, sofort
  sichtbar, dann der Reihe nach gesendet. Alles andere braucht eine Verbindung. Der Service Worker
  liefert nur die App-Hülle. **Konflikte** entscheidet der Server, nie die Uhr eines Geräts:
  „abgehakt“ gewinnt, und ist es inzwischen mehr geworden, sagt die App das; wieder öffnen nimmt nur
  den Haken zurück, den man gesehen hat (`seen`); ein Eintrag trägt einen Schlüssel und kommt so
  genau einmal an. Eine gelöschte Zutat kommt als Freitext auf die Liste; was nicht übernommen
  werden konnte, wird beim Namen genannt.

## 2.9 Navigations-, Design- und Barrierefreiheits-Konzept

**Übernommen von eunomia (2.7 und `Notes/dialog-design.md` dort):**

- Farben als CSS Custom Properties, getrennte Light-/Dark-Sätze, Umschaltung **nur** über
  `prefers-color-scheme`.
- WCAG AA für Text und Bedienelemente, gemessen und dokumentiert (`CONTRAST.md`); Status nie nur
  über Farbe; sichtbarer Fokus-Stil in beiden Modi, auch in Scroll-Containern (eunomias
  Fokus-Ring-Lehre).
- `axe-core`-Prüfung in der Definition of Done jeder UI-nahen Scheibe.
- Dialoge: höchstens ca. 90 % der Höhe, Kopf und Fuß fest, nur der Körper scrollt; Anzeige-/Bearbeiten-
  Maske getrennt vom Anlegen-Formular; Auswahlfelder als Typeahead mit Ad-hoc-Anlegen statt langer
  Dropdowns; Aktions-Icons für Löschen/Zurücksetzen mit denselben Regeln.
- Icons: Font Awesome Free, dekorative Icons `aria-hidden`, Icon-Knöpfe mit `aria-label`.
- Eine Style-Guide-Seite als lebende Referenz aller Grundkomponenten.

**Neu für Sevenbowls:**

- **Look: warm, küchennah** — Erdtöne, Bilder der Gerichte groß und als Karten. Festgelegt in
  Slice 1 (2026-12-17) aus einer Vergleichsseite mit Varianten:
  - **Themes je Familie:** drei Farb-Themes — `paprika` (Paprika & Salbei, **Standard**),
    `terrakotta` (Terrakotta & Creme), `olive` (Olivgarten) —, jedes mit Hell- und Dunkel-Satz.
    Namen in `@sevenbowls/shared` (`FAMILY_THEMES`), Werte in `apps/web/src/design-system/tokens.css`,
    gesetzt als `data-theme` auf `<html>`. Die Auswahl speichert der Familien-Admin auf der Familienseite
    (`families.theme`, Slice 9). Sie gilt in der App und schon auf Anmelde- und Einladungsseite der
    Familie; unter `/admin/`, auf `/welcome` und den Rechtsseiten ohne Sitzung gilt der Standard.
  - **Schriften:** Lora (Überschriften, Wortmarke) und Nunito Sans (Text), OFL, über Fontsource
    selbst ausgeliefert.
  - **Logo:** eine Schale mit zwei Blättern (Essen, gesund, abwechslungsreich — statt der Herdflamme
    des Arbeitsnamens Hestia). Eigene, feste Farben in jedem Theme; nur Hell/Dunkel wechselt.
  - Komponenten mit Präfix `Sb`, Tokens `--sb-…`; die Anlegen-Zeile der Typeahead steht **hinter**
    den Treffern (Enter auf „Zwie“ nimmt „Zwiebeln“, legt nicht „Zwie“ an — Abweichung von eunomia).
- **Mobile first:** eingekauft wird mit dem Handy. Auf dem Handy eine untere Navigationsleiste, auf
  breiten Bildschirmen eine Seitenleiste. Große Trefferflächen in der Einkaufsliste.
- **Hauptnavigation** (fixiert in Slice 4, 2026-12-17, wächst danach nur noch): Wochenplan `/plan`
  (Start, `/` führt dorthin), Gerichte `/dishes`, Einkaufsliste `/shopping`, Kühlschrank `/fridge`;
  dazu Familie `/family` (Mitglieder, Einstellungen, Papierkorb) für den Familien-Admin. Die Familie
  steht **nicht** im Pfad, sie kommt aus der Sitzung wie in der API; nur die Anmeldeseite trägt die
  Kennung (`/f/<kennung>/login`). Jeder Eintrag nennt sein Recht (`navigation.ts`); Bereiche ohne
  Recht verschwinden. Seit Slice 8 brauchen alle Bereiche eine Sitzung. Das **Profil** `/profile`
  liegt außerhalb der Hauptnavigation: ein runder Knopf mit Initialen, mobil oben rechts neben dem
  Logo, breit am Fuß der Seitenleiste mit Namen (2026-12-18).
- **Sprache** (Slice 4): Wahl im Fußbereich per Umschalter (zweiteilige Pille mit Flagge und
  Kürzel je Sprache, Englisch mit US-Flagge; ersetzt am 2026-12-18 die Auswahlliste; gespeichert in `localStorage`, `sevenbowls.locale`) →
  Browser → Deutsch; seit Slice 9 geht die Sprache des Profils vor (oder „wie dieses Gerät“), und der Umschalter speichert angemeldet ins Profil. Seit Slice 11a steht die **Familiensprache** zwischen Gerätewahl und Browser: Profil → Gerätewahl → Familie → Browser → Deutsch. Sie kommt aus der Sitzung, auf der Anmeldeseite aus der Familie und auf der Einladungsseite aus der Sprache, die der Einladende für die Person gewählt hat; gemerkt wird sie nur als Hinweis (`sevenbowls.familyLocale`), nie als Wahl des Geräts. Gesetzt wird sie bei der Selbstregistrierung von der registrierenden Person, beim Anlegen vom Server-Admin (die erste Einladung folgt ihr); ändern können sie Server-Admin und Familien-Admin. Mails an Mitglieder ohne eigene Sprache folgen ihr. Im Dev-Build zusätzlich `?lang=en`. Der Server-Admin hat eine eigene, getrennte Oberfläche unter `/admin/` mit eigenem
  Bundle (2.5.1); sie nutzt dieselben Design-Komponenten, aber keine Navigation der Familien-App.

## 2.10 Dokumentations- und Namenskonventionen (von eunomia übernommen)

- Alles, was mit dem Repo nach außen geht, ist **englisch**: Code, Kommentare, `README.md`,
  `DEV.md`, `CHANGELOG.md`, Commit-Meldungen, Issue-Vorlagen.
- **Deutsch** bleiben die Planungsnotizen in `Notes/` und die deutsche UI-Sprache. UI-Texte stehen
  ausschließlich in `apps/web/src/locales/*.json` (`de.json` ist Quelle und Schema); Lint verbietet
  Text im Template.
- Ein Wort, eine Bedeutung: `family` ist der Mandant, `user` die Anmeldung, `member` die Rolle in der
  Familie; `dish` das Gericht, `recipe` nur das Rezept-Dokument.
- Sprechende Namen vor Kommentaren; Kommentare für Invarianten, unübliche Lösungen, Randfälle.
  Ausführliche Doku vor allem für die Vorschlagsregeln (2.7), die RLS-Einrichtung (2.4) und den
  Offline-Abgleich (2.8).
- Typen statt Zusicherungen: Zeilentypen einmal in der Tabellenbeschreibung, `as` nur an der Grenze
  zu einer Fremd-API und mit Begründung.
- Code ist immer Prettier-formatiert; Formatierungs-Drift kommt in einen eigenen Commit, dessen Hash
  in `.git-blame-ignore-revs` steht.

## 2.11 Versionierung (`x.y.z`, übernommen von eunomia 2.9)

An semver orientiert, mit derselben Belegung wie eunomia:

- **Major `x`** — nur bei einem wirklich bedeutenden Stand: alle Grundfeatures vorhanden und in der
  Nutzung mit echten Daten als gut genug befunden. Keine Regel, sondern eine Entscheidung des Autors.
  Bis dahin `0.y.z`.
- **Minor `y`** — jedes vollständig abgeschlossene Feature (in diesem Plan: ein Paket). Tag
  `vX.Y.0`, volles GitHub-Release, Docker-`:latest`.
- **Patch `z`** — nur für Hotfixes auf ein veröffentlichtes Minor, ebenfalls Tag, volles Release,
  `:latest`. Nicht für die Arbeit an einem Feature.
- **Slices während der Arbeit an einem Feature** — Prereleases auf die **kommende** Minor:
  `0.1.0-slice.1`, `0.1.0-slice.2`, … Tag `v0.1.0-slice.N`, GitHub-Prerelease, Docker-Image unter
  dieser Version, **ohne** `:latest`.
  - Gezählt wird pro gepushtem Commit, der am Produkt etwas ändert. Reine Doku-, Formatierungs- und
    Build-Commits bekommen keine Nummer.
  - Der Versions-Bump gehört in den Slice-Commit selbst, zusammen mit seinem `CHANGELOG.md`-Abschnitt.
- **Tags, Releases und Pushes legt der Autor an, nie der Assistent** — auch nicht auf eine beiläufige
  Aufforderung hin; der Assistent gibt die fertigen Befehle aus.
- Eine Minor-Nummer darf übersprungen werden; eine rückwirkend erfundene nicht.

**Mechanik** von eunomia übernommen (Slice 0): `scripts/version.ts` mit `npm run version:next --
slice|minor|patch`, `version:set`, `version:check` (Workspaces, Lockfile und `CHANGELOG.md` stimmen
überein; läuft in der CI), der `pre-push`-Hook, der jedes `v*`-Tag gegen die Version **im getaggten
Commit** prüft, und ein `version`-Job im Release-Workflow, der **vor** dem Image-Job läuft (eunomia
`issues.md` 0.18.0-1: ein falsches Tag hatte `:latest` schon verschoben). Ein Update-Check gegen
`releases/latest` kann später dazukommen.

## 2.12 Sicherheit

Wie in eunomia wird eine Sicherheitsakte geführt (`Notes/Sicherheits-Review.md`) mit
Bedrohungsmodell und **Invarianten**, gegen die jede Scheibe geprüft wird. Maßstab ist die
Internet-Exposition einer gehosteten Instanz. Erste Invarianten, die von Anfang an gelten:

- **I-1 Mandantentrennung:** keine Familientabelle ohne erzwungene RLS-Policy (Test, 2.4); keine
  Abfrage auf Familiendaten außerhalb einer Transaktion mit gesetzter Familie.
- **I-2 Server-Admin ohne Einblick:** kein Endpunkt gibt einem Server-Admin Familieninhalte zurück
  (Test über alle Routen).
- **I-3 Kein Secret im Klartext:** SMTP- und OIDC-Secrets verschlüsselt, Anmelde-Codes und
  Refresh-Tokens gehasht; Settings-Änderungen nennen im Log Schlüssel, nie Werte.
- **I-4 Uploads und Abrufe:** Inhalt geprüft, Bilder neu kodiert, SSRF-Schutz beim Import (2.6).
- **I-5 Admin nur unter `/admin/`:** jede Route mit Server-Admin-Recht liegt unter `/admin/`, keine
  dort kommt ohne aus (Routen-Test); Admin- und Familien-Token sind gegenseitig ungültig;
  Server-Admins melden sich nie per Mail-Code an (2.5.1).
- Security-Header und CSP in der App (`helmet`), Audit-Trail als fester Ereigniskatalog (Zeilen
  tragen IDs, keine Inhalte), `npm audit --omit=dev --audit-level=high` in der CI.

Vor 1.0.0 folgt ein vollständiger Sicherheits- und Code-Review wie in eunomia.

## 2.13 Arbeitsweise und Zusammenarbeit (von eunomia übernommen)

- **Ein-Personen-Projekt:** nur der Autor committet ins Repo; Beiträge beginnen als Issue
  (`CONTRIBUTING.md`, `SECURITY.md`, Issue-Vorlagen wie in eunomia).
- **Pro Slice:** echter Plan-Modus → offene Fragen klären → Freigabe → der Assistent baut, prüft
  (format, lint, typecheck, test, build; nach Exit-Code beurteilt) und **committet** selbstständig →
  Übergabe mit Zusammenfassung **vor dem Push**. Der Dev-Stack bleibt danach für die Sichtprüfung
  laufen.
- **Schutz gegen Veröffentlichung durch den Assistenten:** `.claude/settings.json` mit Deny-Regeln
  und dem PreToolUse-Hook `block-remote-writes.py` aus eunomia (samt Tests).
- **Notizen:** `Notes/sevenbowls-plan.md` (dieser Plan), `Notes/issues.md` (Befunde aus der Nutzung, mit
  Vermerk `Umgesetzt mit vX.Y.Z-slice.N`), `Notes/Arbeitsstand.md` (Schreibtisch des laufenden Pakets,
  wird danach geleert; nichts verweist darauf), `CHANGELOG.md` (Quelle der Release-Texte).
- **Dev-Umgebung host-basiert:** nur PostgreSQL läuft in Docker, API und Web auf dem Host
  (`npm run dev:up` / `dev:down` / `dev:seed` / `dev:reset`), Seed mit Demo-Familien. Die
  Integrationstests löschen Daten und laufen nur gegen eine eigene Test-Datenbank.
- **Keine echten Daten im Repo:** keine Screenshots mit echten Inhalten, Commit-Adresse ist die
  GitHub-noreply-Adresse.

## 2.14 Hinweise aus dem Betrieb (2026-12-17)

Aus der ersten Einrichtung auf dem VPS des Autors (Traefik im Container, Admin-Bereich nur per
VPN, Backup mit Borg) kamen zehn Hinweise. Der Autor hat entschieden (2026-12-17): Slice 4 bleibt
wie geplant, nimmt nur die `/admin*`-Kleinigkeit mit; alles andere wird hier festgehalten und den
Scheiben zugeordnet.

| # | Hinweis | Entscheidung / Ort |
|---|---|---|
| 1 | `/admin/` per IP-Allowlist auf ein VPN: löst der Hostname öffentlich auf, kommt der Admin-PC mit seiner öffentlichen IP an und sperrt sich aus; Lösung Split-DNS | **Kein eigener Admin-Hostname** (RP-ID der Passkeys, Cookies und OIDC-Redirects hängen am Namen): fester Pfad `/admin/` auf derselben Origin bleibt (§2.5.1). README-Fallstrick → **erledigt in Slice 33** (0.8.0-slice.4). **Abgelöst am 2026-12-29:** optionaler eigener Admin-Host → Paket Admin-Host (→ 0.10.0, verschoben am 2026-12-30); App in Slice 40, Proxy-Beispiele und README-Abschnitt „On a host of its own“ in Slice 41 (0.10.0-slice.2) |
| 2 | `TRUST_PROXY` heute nur Hop-Anzahl; ohne Proxy davor kann ein Client per `X-Forwarded-For` Allowlist und Rate-Limits umgehen | Nur Adressen/Netze (keine Hop-Anzahl: sie vertraut einer Position im Header, nicht dem Absender), App-Standard Loopback, im Compose zusätzlich das Gateway eines festen Subnetzes → **erledigt in Slice 4a** |
| 3 | eine kanonische `PUBLIC_URL` für Passkeys, OIDC und Mail-Links, nie aus dem `Host`-Header | Pflicht seit Slice 7 (**erledigt**, 0.2.0-slice.5), Mail-Links seit Slice 5; Weiterleitung weiterer Domains → README, **erledigt in Slice 33** |
| 4 | OIDC: Redirect-URIs dokumentieren, zwei getrennte Clients | Paket OIDC |
| 5 | Datenbank-Speicherort wählbar (`DB_DATA`), ebenso das Datei-Volume | `DB_DATA` → Slice 4a, `FILES_DATA` → Slice 13 (**erledigt**, 0.3.0-slice.4) |
| 6 | Proxy im Container erreicht `127.0.0.1:3000` des Hosts nicht | README „Traefik in Docker“ mit `docker-compose.override.example.yml` → **erledigt in Slice 33** |
| 7 | geprüfte Traefik-Regeln; `PathPrefix(/admin)` trifft auch `/administrator` | Regeln → **erledigt in Slice 33**, geprüft mit `check:proxy`; `/admin*` außerhalb von `/admin/` antwortet `404` → **erledigt in Slice 4** |
| 8 | Mail: Absender = SMTP-Konto, 465 und 587, immer Textteil, Mails einzeln | Slice 5 (Versand einzeln auch für Einladungen in Slice 6/9) |
| 9 | ausgehende Verbindungen dokumentieren; SSRF auch für IPv6 und Weiterleitungen | Liste → **erledigt in Slice 33**; SSRF → Slice 14 (**erledigt**, 0.3.0-slice.5) |
| 10 | Version pinnen statt `latest`; Healthcheck, `read_only`, `cap_drop`, Limits so lassen | README → **erledigt in Slice 33**; Härtung bleibt |

---

# 3 Umsetzungsplanung (Slices)

Jede Scheibe ist für sich lauffähig und prüfbar. Die Reihenfolge ist eine Abhängigkeitskette, keine
Zeitschätzung. Pakete enden mit einem Minor-Release; die Scheiben darin sind `-slice.N`-Vorschauen.
Die genaue Zahl der Scheiben je Paket legt der Plan-Modus der jeweiligen Scheibe fest.

## Paket Fundament (→ 0.1.0)

### Slice 0 — Projekt-Grundgerüst
Monorepo mit `apps/api`, `apps/web`, `packages/shared`; TypeScript strict, ESLint, Prettier, husky,
lint-staged, `.editorconfig`, `.gitattributes`; `docker-compose.yml` (App + PostgreSQL),
`docker-compose.dev.yml`, `.env.example`; CI- und Image-/Release-Workflows; Versions-Mechanik und
`pre-push`-Hook aus eunomia; `.claude`-Schutz; `README.md`, `DEV.md`, `CHANGELOG.md`, `LICENSE`,
`CONTRIBUTING.md`, `SECURITY.md`; `GET /api/v1/version`.
**DoD:** `docker compose up -d` startet beide Container, `/api/v1/version` antwortet, CI grün,
`version:check` grün.

### Slice 1 — Design-Konzept & Design-System
Zwei bis drei Paletten-Varianten „warm, küchennah" als Entwurf zur Auswahl; danach Tokens (Light/Dark),
Schriften, Icons, Fokus-Stil, Grundkomponenten (Button, Textfeld, Toggle, Badge, Dialog, Typeahead mit
Ad-hoc-Anlegen, Karte für Gerichte, Listeneintrag zum Abhaken), Style-Guide-Seite, `CONTRAST.md`.
**DoD:** Style-Guide in Light und Dark, Kontraste dokumentiert, `axe-core` ohne kritische Befunde.

### Slice 2 — Datenbank, RLS & Migrationen
`umzug` + erste Migration, Rollen (Eigentümer vs. App-Rolle ohne `BYPASSRLS`), RLS-Grundgerüst,
Transaktions-Helfer mit `SET LOCAL sevenbowls.family_id`, RLS-Inventartest, Migration beim Start mit
Advisory Lock, Seed, Backup-/Restore-Skripte.
**DoD:** frische DB → Migration → Seed; zweiter Start ändert nichts; eine Abfrage ohne Familie sieht
nichts; der Inventartest bricht bei einer Tabelle ohne Policy.

### Slice 3 — Rechte-Grundgerüst & Sitzungen
Rechte- und Rollentabellen mit den vier Systemrollen, `hasPermission()`, JWT/Refresh-Mechanik,
Audit-Katalog, Security-Header, Rate-Limits. Getrennte Router für `/api/v1/` und `/admin/api/v1/`
mit eigener JWT-Audience und eigenem Schlüssel, `ADMIN_ENABLED`, `ADMIN_ALLOWED_NETWORKS`, Routen-Test
für I-5. Erster Server-Admin per `docker exec`-Befehl mit einmaligem Einrichtungslink.
**DoD:** geschützte Testroute; Rollen-Matrix als Test; Familien-Token wird unter `/admin/`
abgewiesen und umgekehrt; gesperrtes Netz bekommt `404`.

### Slice 4 — SPA-Shell & Sprachen
Router, Layout (untere Leiste mobil, Seitenleiste breit), Navigation fixiert, Fußzeile mit Version,
`vue-i18n` mit `de.json`/`en.json`, Spracherkennung, Lint gegen Text im Template, PWA-Manifest.
Zweiter Vite-Einstieg für die Admin-Oberfläche unter `/admin/`.
**DoD:** leere Bereiche navigierbar in beiden Sprachen, installierbar als PWA; das Bundle der
Familien-App enthält keinen Admin-Code (Build-Prüfung).
**Umgesetzt (0.1.0-slice.6, 2026-12-17):** zwei getrennte Vite-Builds (`dist/` und `dist/admin/`,
Admin-Texte in eigenen Katalogen), `check-bundles.ts` verbietet im Familien-Build den Marker des
Admin-Bundles und die Zeichenfolge `/admin`; deshalb beantwortet der Service Worker Navigationen per
**Allowlist** der Familienpfade statt per Denylist. Service Worker mit App-Shell-Precache (nur
lateinische Schriftschnitte). Die API liefert `/admin/…` die Admin-Seite (hinter dem Gate) und
beantwortet `/administrator` u. ä. mit `404` (Betriebshinweis 7, §2.14).

**Release 0.1.0** — die sechs Vorschauen als volles Release; Release-Commit 2026-12-17 nach Prüfung
im Dev-Stack und im Produktions-Image gegen eine frische Datenbank, Veröffentlichung durch den Autor.

## Paket Familien & Anmeldung (→ 0.2.0)

- **Slice 4a — Proxy-Vertrauen & Datenort** (vor dem ersten öffentlichen Betrieb, §2.14 Punkte 2
  und 5): `TRUST_PROXY` nimmt eine CIDR-Liste oder eine Hop-Anzahl, Standard nur Loopback; Test,
  dass `X-Forwarded-For` eines nicht vertrauten Absenders nichts bewirkt (weder Admin-Gate noch
  Rate-Limit). `DB_DATA` in `docker-compose.yml`/`.env.example` (absoluter Pfad = Bind-Mount, sonst
  das benannte Volume), README-Hinweis, dass `backup.sh` die Sicherung ist, nicht der DB-Ordner.
  **Umgesetzt (0.2.0-slice.1, 2026-12-17):** `TRUST_PROXY` nimmt `loopback`, Adressen, CIDRs oder
  `none` und **keine Hop-Anzahl mehr** (Entscheidung des Autors: eine Zahl vertraut der Position im
  Header statt dem tatsächlichen Absender); eine Zahl bricht den Start mit Hinweis ab. Ein Proxy
  auf dem Host erscheint im Container als Gateway des Compose-Netzes, deshalb hat das Netz ein
  festes Subnetz `172.30.247.0/24` (`NETWORK_SUBNET`/`NETWORK_GATEWAY`), Compose-Standard
  `TRUST_PROXY=loopback,<Gateway>`. Traefik verwirft vom Client mitgeschickte `X-Forwarded-*`,
  solange am Entrypoint keine `forwardedHeaders.trustedIPs` gesetzt sind (README).

- **Slice 5 — Systemeinstellungen & Mail:** Einstellungsseite des Server-Admins, verschlüsselte
  Secrets, SMTP-Versand mit Testmail, Mail-Vorlagen in beiden Sprachen. Aus dem Betrieb (§2.14
  Punkt 8): Absender standardmäßig = SMTP-Benutzer, Hinweis bei Abweichung; Port 465 (TLS) und 587
  (STARTTLS); jede Mail `multipart/alternative` mit Textteil; der Mail-Test zeigt die Antwort des
  Servers. Links in Mails nur aus `PUBLIC_URL`, nie aus dem `Host`-Header (Punkt 3).
  **Impressum und Datenschutz** (§2.5.2): Texte oder Links je Sprache in den Einstellungen,
  öffentliche Seiten `/impressum` und `/datenschutz` mit Links in der Fußzeile, Vorlage für die
  Datenschutzerklärung, Hinweis im Admin-Bereich, solange sie fehlen.
  **Aufgeteilt (2026-12-17):** Einstellungen und Mail als `0.2.0-slice.2`, Impressum und
  Datenschutz als `0.2.0-slice.3`. Entscheidungen des Autors: `CONFIG_ENCRYPTION_KEY` ist
  **Pflicht** (ohne ihn kein Start); nur **TLS (465) und STARTTLS (587, TLS erzwungen)**, kein
  unverschlüsselter Modus; bis Slice 7 gibt es für die Sichtprüfung nur die Entwickler-Sitzung
  `npm run admin:session` (nicht im Image).
  **Umgesetzt (0.2.0-slice.2, 2026-12-17):** `system_settings` als Schlüssel-Wert-Tabelle
  (Migration 003, instanzweit), Katalog in `settings/registry.ts` nach eunomias Vorbild, Secrets
  mit AES-256-GCM (`lib/secret-box.ts`). Die Testmail geht nur an die eigene Adresse des Admins;
  die Seite zeigt die Antwort des Servers zur letzten Mail. Absender leer = SMTP-Benutzer, sonst
  Hinweis. Mails einzeln, `multipart/alternative`, Links nur über `mailLink()` aus `PUBLIC_URL`.
  Dev-Stack mit Mailpit (STARTTLS, eigenes Zertifikat über `NODE_EXTRA_CA_CERTS`).
  **Umgesetzt (0.2.0-slice.3, 2026-12-17):** acht Schlüssel `legal.<seite><Sprache>Url|Text`, ein
  Link gewinnt über den Text. `GET /api/v1/legal` liest nur diese Zeilen (öffentlich, im
  Routen-Test als Ausnahme begründet); die Einstellungs-Route nimmt 512 kB, ihr Parser sitzt hinter
  dem Admin-Gate. Markdown mit `markdown-it` (`html: false`, keine Bilder, Links nur http(s),
  mailto, eigene Pfade; Überschriften eine Ebene tiefer) als eigener Lazy-Chunk; CSP unverändert.
  Seiten in einem schlanken öffentlichen Rahmen, Pfade in der Service-Worker-Allowlist. Der
  Admin-Rahmen zeigt einen Hinweis, solange eine Seite in keiner Sprache gesetzt ist.
- **Slice 6 — Familien verwalten:** Server-Admin legt Familien an, sperrt und löscht sie;
  Standard-Familie; Einladung des ersten Familien-Admins.
  **Umgesetzt (0.2.0-slice.4, 2026-12-17).** Entscheidungen des Autors: **Löschen zweistufig** —
  `deleted` sperrt die Anmeldung, behält Kennung und Daten und lässt sich wiederherstellen;
  „endgültig löschen“ verlangt die Eingabe der Kennung und läuft über `purge_family()`
  (Migration 004, `SECURITY DEFINER`, nur für gelöschte Familien, gibt nichts zurück). Ab jetzt
  verweist jede Familientabelle mit `ON DELETE CASCADE` auf `families`; der Inventartest prüft es.
  **Einladung per Mail und einmalig als Link** im Admin-Bereich (Home-Lab ohne SMTP); Tabelle
  `invitations` (instanzweit, Token nur als SHA-256, 7 Tage, höchstens eine offene je Person) zu
  einem `pending`-Nutzer; „erneut senden“ widerruft den alten Link, „zurückziehen“ entfernt die
  eingeladene Person. Weitere Familien-Admins lädt nicht der Server-Admin ein (Slice 9).
  **Standard-Familie** als Einstellung `families.defaultId` (nur über die Familien-Route, nur
  aktive Familien, beim Löschen entfernt); `/` fragt `GET /api/v1/families/default` und führt zu
  `/f/<kennung>/login`, sonst zu `/plan`. Die Seiten `/f/<kennung>/login` und `/invite` sind bis
  Slice 8 Platzhalter mit dem Familiennamen (`GET /api/v1/families/by-slug/:slug`, nur aktive
  Familien). **Kennung änderbar** mit Warnung; reservierte Kennungen in `@sevenbowls/shared`.
  Sperren und Löschen widerrufen sofort alle Familien-Sitzungen.
  Für Slice 8: Einladungslinks tragen die Kennung zum Zeitpunkt des Versands; die Annahme muss die
  Familie aus dem Token nehmen, nicht aus dem Pfad, sonst bricht ein Link nach einer
  Kennungsänderung.
- **Slice 7 — Passkeys:** registrieren, anmelden, verwalten; zuerst für Server-Admins (Einrichtungs-
  link aus Slice 3, Anmeldung unter `/admin/`, Wiederherstellung per `docker exec`), dann für Familien.
  RP-ID und erwartete Origin aus `PUBLIC_URL`, das damit Pflicht wird (§2.14 Punkt 3).
  **Umgesetzt (0.2.0-slice.5, 2026-12-18) — nur für Server-Admins.** Entscheidungen des Autors:
  **Familien-Passkeys wandern in Slice 8**, weil Familienmitglieder erst dort eine Sitzung bekommen
  können; die Bausteine (`passkeys`-Tabelle, `passkeys/webauthn.ts`, `lib/passkeys.ts` im Web) sind
  dafür geschnitten. **Anmeldung ohne Adresse** (discoverable Passkeys, User Verification Pflicht).
  **Wiederherstellung ersetzt alles:** `admin-recover.sh` druckt einen Link (60 Minuten); beim
  Einlösen werden alle Passkeys des Admins gelöscht und alle seine Sitzungen beendet. **Weitere
  Admins** lädt ein Admin auf der Seite „Admins“ ein (Mail und einmalig angezeigter Link, 24
  Stunden); deaktivieren und aktivieren, nie sich selbst, damit bleibt immer ein aktiver Admin.
  Umsetzung: `@simplewebauthn/server`, Bescheinigung `none` und nur Antworten **ohne
  Zertifikatskette** (sonst lädt die Bibliothek Sperrlisten von Adressen aus einem vom Client
  gesendeten Zertifikat, I-4). Challenges im Prozess (5 Minuten, einmalig). Die Einrichtungslinks
  haben jetzt eine Art (`setup`, `recovery`, `invitation`, Migration 005). Der strenge
  Admin-Rate-Limit gilt nur noch für Anmeldung und Einrichtungslinks; Refresh und Abmeldung zählen
  unter dem normalen Auth-Limit, sonst sperrt wiederholtes Neuladen die Anmeldung. `PUBLIC_URL` ist
  Pflicht und muss eine reine Origin sein. **Anmeldeseite (Nacharbeit 2026-12-18):** ohne Sitzung
  ein eigener, mittiger Rahmen — Logo, „Server-Verwaltung“, Karte mit Überschrift und Knopf,
  darunter Sprachumschalter und Rechtliches; keine Navigation, keine Version, keine Erklärtexte
  (Wiederherstellung steht im README, „Was ist ein Passkey?“ hinter einem `?` auf der
  Einrichtungsseite, die denselben Rahmen nutzt). Unter dem Knopf ist Platz für einen OIDC-Knopf.
- **Slice 8 — Anmeldung per Mail-Code und Passkeys für Familien:** `/f/<kennung>/login`, Code + Link,
  Einladung annehmen, danach Angebot eines Passkeys; Passkey-Anmeldung, -Verwaltung auf der
  Profilseite (aus Slice 7 verschoben).
  **Umgesetzt (0.2.0-slice.6, 2026-12-18).** Entscheidungen des Autors: Ein Passkey einer **anderen
  Familie** (oder eines Server-Admins) wird auf `/f/<kennung>/login` abgelehnt, mit derselben Meldung
  wie jeder Fehlschlag — die Seite ist die Tür genau einer Familie. **Ohne Sitzung** führt die App zur
  Anmeldung der zuletzt auf diesem Gerät benutzten Familie (`localStorage`), sonst der
  Standard-Familie, sonst auf `/welcome`, das nur um den Link der Familie bittet (kein Eingabefeld
  für Kennungen); nach der Anmeldung geht es zur angefragten Seite zurück. **Profil** als
  Initialen-Knopf außerhalb der Hauptnavigation (§2.9). Das **Passkey-Angebot** kommt nur einmal,
  direkt nach dem Annehmen der Einladung. Umsetzung: Migration 006 `login_codes`; Code 6 Ziffern,
  10 Minuten, 5 Versuche, höchstens 3 Codes je Adresse in 15 Minuten, eine neue Anforderung ersetzt
  den offenen Code; die Mail enthält Code und Link (Token im Fragment, einmalig, verbraucht den Code
  mit). Die Anforderung antwortet immer `204` und verschickt die Mail **nach** der Antwort, damit
  weder Inhalt noch Laufzeit verraten, ob eine Adresse zur Familie gehört. `pending`-Nutzer bekommen
  keinen Code (ihr Weg ist der Einladungslink). Die Login-Seite erfährt über
  `GET /api/v1/families/by-slug/:slug` (`mailSignIn`), ob Mail eingerichtet ist, und bietet sonst nur
  den Passkey an. Ein Familienmitglied darf seinen **letzten Passkey entfernen**, solange Mail
  eingerichtet ist (Abweichung vom Admin). Die Anmeldeschritte zählen unter dem Auth-Limit;
  Refresh und Abmeldung nur unter dem globalen, weil ein Haushalt sich eine Adresse teilt.
  Anmeldeseiten nutzen einen eigenen, mittigen Rahmen wie die Admin-Anmeldung.
- **Slice 9 — Mitglieder verwalten:** Familien-Admin lädt ein, vergibt Rollen, deaktiviert, entfernt;
  Profilseite (Name, Sprache); Theme der Familie wählen (§2.9).
  **Umgesetzt (0.2.0-slice.7, 2026-12-18).** Entscheidungen des Autors: **Entfernen löscht das
  Konto** (Passkeys, Sitzungen, Codes per Kaskade; der Audit-Trail behält es; die Adresse ist wieder
  einladbar) — Deaktivieren ist der umkehrbare Weg und beendet sofort alle Sitzungen. **Nie auf sich
  selbst** (Rolle, deaktivieren, entfernen; `409 member_self`), so bleibt immer ein aktiver
  Familien-Admin. Der **Sprachumschalter speichert angemeldet ins Profil**; das Profil kennt auch
  „wie dieses Gerät“ (NULL). Das **Theme gilt schon auf Anmelde- und Einladungsseite** der Familie.
  Weitere Festlegungen: Der Familien-Admin lädt mit jeder Familienrolle ein (Mail nennt die
  einladende Person, Link einmalig sichtbar), ändert nur die Rolle — auch offener Einladungen —, nie
  Name oder Adresse; den Namen pflegt jeder im Profil, die Adresse ändert man durch Entfernen und neu
  Einladen. Rechte werden je Anfrage gelesen: eine neue Rolle wirkt in der API sofort, die Navigation
  beim nächsten Refresh. Routen unter `/api/v1/family/…` nehmen die Familie aus der Sitzung; eine
  Person einer anderen Familie ist ein `404`. Das Theme liegt auf `families` (Migration 007), weil die
  Anmeldeseite es vor jeder Sitzung braucht. Kein eigenes Rate-Limit fürs Einladen (angemeldete
  Familien-Admins, globales Limit).
- **Slice 9a — Angemeldete Geräte:** jeder sieht im Profil (Server-Admins auf ihrer Kontoseite) die
  Geräte, auf denen er angemeldet ist, und meldet einzelne oder alle anderen ab.
  **Umgesetzt (0.2.0-slice.8, 2026-12-18).** Entscheidungen des Autors: **Abmelden wirkt sofort** —
  die Middleware las den Nutzer ohnehin bei jeder Anfrage; die Sitzungsprüfung ist ein `EXISTS` in
  derselben Abfrage über einen Index. Angezeigt werden **Geräte-Label** („Firefox · Android“, nur
  das Label wird gespeichert, keine IP), angemeldet seit, zuletzt aktiv (letzter Refresh),
  Anmeldeart und „Dieses Gerät“. **Server-Admins gleich mit** (`admin.users` wie die
  Admin-Passkeys). Weitere Festlegungen: Migration 008 erweitert `refresh_tokens` (`session_id`,
  `device_label`, `sign_in_method`), alte Sitzungen erscheinen als „Unbekanntes Gerät“. Nur ein
  rotiertes Token gilt beim erneuten Vorzeigen als gestohlen (beendet alle Sitzungen); ein absichtlich
  beendetes ist bloß ungültig — sonst würde ein abgemeldetes Gerät mit seinem nächsten Refresh alle
  anderen mit abmelden. Das aktuelle Gerät meldet sich über den bestehenden Abmelden-Knopf ab.
- **Backlog — Profilbild und Profilfarbe** (nach Slice 13): ein Bild (über die Datei-Schnittstelle
  aus Slice 13, quadratisch zugeschnitten) ersetzt die Initialen überall — Profilknopf,
  Mitgliederlisten, später „wer hat's eingetragen“. Ohne Bild färbt eine Profilfarbe aus einer festen
  Palette den Initialen-Kreis, damit man in Listen schneller sieht, wer es ist; mit Bild höchstens als
  Rand. Der Kontrast der Initialen je Palettenfarbe kommt in `contrast.test.ts`.
- **Slice 10 — Selbstregistrierung:** abschaltbar, Bestätigung per Code, Rate-Limits; Verweis auf die
  Datenschutzerklärung (§2.5.2).
  **Umgesetzt (0.2.0-slice.9, 2026-12-18).** Entscheidungen des Autors: Eine Anfrage liegt in einer
  **eigenen Tabelle `registrations`** (Migration 009, instanzweit); Familie und erster Familien-Admin
  entstehen erst beim Bestätigen, eine Kennung ist bis dahin nicht reserviert (wer zuerst bestätigt,
  bekommt sie). **Nur mit Datenschutzerklärung:** angeboten wird die Registrierung nur, wenn sie
  eingeschaltet ist, Mail funktioniert und eine Datenschutzerklärung (eine Sprache genügt)
  existiert; die Einstellungsseite nennt, was fehlt. **Einstieg nur über die Willkommensseite**
  (`/register`), die Anmeldeseiten der Familien bleiben die Tür genau einer Familie. **Zusätzlicher
  Schutz:** Tagesgrenze (`registration.dailyLimit`, Vorgabe 20, je UTC-Tag, auch beim Bestätigen
  geprüft, unter einer Advisory-Sperre), Honeypot-Feld (gleiche Antwort, nichts gespeichert), Mail an
  alle aktiven Server-Admins je neuer Familie, Markierung `families.origin = 'self'` im
  Admin-Bereich. Weitere Festlegungen: Code und Link wie bei der Anmeldung (6 Ziffern, 10 Minuten, 5
  Versuche, 3 Anfragen je Adresse in 15 Minuten, eine neue Anfrage verbrennt die offene); eigenes
  Rate-Limit je Client-Adresse für die POSTs (`RATE_LIMIT_REGISTRATION_MAX`, 10 je Stunde). Nach der
  Bestätigung ist die Person angemeldet (Anmeldeart `registration`) und bekommt einmal das
  Passkey-Angebot. Unbestätigte Anfragen werden einen Tag nach Ablauf gelöscht.

**Release 0.2.0** — die neun Vorschauen als volles Release; Release-Commit 2026-12-18 nach Prüfung
im Dev-Stack und im Produktions-Image gegen eine frische Datenbank. Die Prüfung im Image fand einen
Fehler, den der Dev-Server nicht zeigt (FontAwesome fügte sein CSS als `<style>` ein, die strengere
CSP des Admin-Bereichs blockierte es); behoben vor dem Release, das CSS kommt jetzt gebündelt.
Veröffentlichung durch den Autor.

## Paket Gerichte (→ 0.3.0)

- **Slice 11a — Sprache der Familie** (eingeschoben 2026-12-18): `families.locale`, siehe §2.9.
  **Umgesetzt (0.3.0-slice.1, 2026-12-18).**
- **Slice 11 — Zutaten & Warengruppen** (bis 2026-12-18 „Abteilungen“): Katalog mit Warengruppen,
  Einheiten aus `@sevenbowls/shared`. **Umgesetzt (0.3.0-slice.2, 2026-12-18).** Erste
  Familientabellen unter RLS (`categories`, `ingredients`, Migration 011). Unter `/dishes` als
  Reiter „Gerichte | Zutaten | Warengruppen“; Warengruppen per Hoch/Runter-Knöpfen sortiert (per
  Tastatur bedienbar, Fokus bleibt am Knopf). Lesen `dishes.read`, ändern `dishes.write`, löschen
  `dishes.delete`; Inhalte werden nicht auditiert. Farben der Warengruppen sind in jedem Theme
  gleich (`--sb-category-*`, Kontrast in `CONTRAST.md`).
- **Backlog — Vorgabe-Zutaten** (2026-12-18): eine neue Familie bekommt neben den Warengruppen
  einen Grundstock der wichtigsten Zutaten (je mit Warengruppe und Standardeinheit), damit der
  Katalog nicht leer startet. Offen: Umfang der Liste; Namen in der Sprache der Familie
  (`families.locale`) oder Vorgabe-Schlüssel wie bei den Warengruppen; ob bestehende Familien den
  Grundstock nachträglich (z. B. per Knopf „Vorgaben ergänzen“, ohne Dubletten) übernehmen können.
  **Umgesetzt mit 0.11.0-slice.1** (Slice 42, Paket Backlog).
- **Backlog — Platzhalterbild für Gerichte ohne Bild** (2026-12-19): gezeichnet wie das Bild der
  „Linsensuppe mit Möhren“ im Styleguide, mit einer kleinen Varianz von bis zu fünf Bildern; in der
  Gerichteliste **und im Wochenplan**. Vorschlag: die Variante folgt fest aus der ID des Gerichts,
  damit sie überall gleich bleibt, und die Farben passen zu Theme und Dunkelmodus.
- **Backlog — Bilder für die Zutaten** (2026-12-19, Wunsch des Autors): Zutaten zeigen ein Bild statt
  nur Text. Umgesetzt in Slice 44 (Paket Backlog, `0.11.0-slice.3`); Fotos folgen in Slice 45.
- **Slice 12 — Gerichte:** Liste als Karten mit Suche und Filtern, Anzeige-/Bearbeiten-Maske,
  Zutatenliste, Bewertung, Kindertauglichkeit, Frequenz, Monate/Wochentage/Mahlzeiten.
  **Umgesetzt (0.3.0-slice.3, 2026-12-18).** Entscheidungen des Autors: die **Mahlzeiten-Vorliebe
  kommt mit Slice 16**, wenn es die Slots gibt. Ein Gericht hat eine **eigene Seite**
  `/dishes/:id` (ohne die Reiter, „Alle Gerichte“ führt zur Liste samt Filtern zurück); „Bearbeiten“
  macht dieselbe Seite zum Formular, Anlegen fragt per Dialog nur den Namen und öffnet danach das
  Formular (`?edit=1`). **Zutatenzeile:** Menge und Einheit optional („nach Geschmack“), die
  Standardeinheit der Zutat kommt mit, Notiz je Zeile, Reihenfolge per Hoch/Runter; eine neue
  Zutat aus der Zeile landet in „Sonstiges“ ohne Einheit. **Zusätzlich:** Zubereitungszeit,
  Rezepttext (Zubereitung) und **Tags** (beim Gericht per Typeahead angelegt, ohne eigenen Reiter).
  **Filter:** Tags (alle), Zeit bis, Bewertung ab, Kinder ab, Frequenz, „passt in diesen Monat“;
  die Suche findet auch Zutaten. **Sortierung:** Name (Standard), Bewertung, Neueste. **Löschen
  weich**, wiederherstellen im Papierkorb (Slice 15). Weitere Festlegungen: die ganze Liste kommt auf einmal und
  wird im Browser gefiltert; Suche, Filter und Sortierung stehen in der Adresse. Gespeichert wird das
  Gericht als Ganzes (`PUT` mit Zeilen und Tags in einer Transaktion). Eine Zeile behält eine
  inzwischen gelöschte Zutat (markiert), neu wählen lässt sie sich nicht (`ingredient_deleted`).
  Monats- und Wochentagsnamen kommen aus `Intl`. Verlassen des Formulars mit Änderungen fragt nach.
- **Backlog — Rezept teilen** (2026-12-18): die installierte PWA meldet sich als Teilen-Ziel an
  (`share_target` im Web-App-Manifest); teilt man im Browser eine Rezeptseite mit Sevenbowls, nimmt
  die App den Link an und legt damit ein neues Gericht mit diesem Rezept-Link an — nach Slice 14
  gleich mit importiertem Titel und Bild. Offen: direkt zum neuen Gericht im Formular oder erst ein
  kurzer Bestätigungsdialog; was ohne Sitzung passiert (anmelden, danach weiter).
- **Slice 13 — Dateien:** Speicher-Schnittstelle, Bild- und PDF-Upload, Auslieferung. Datei-Volume
  mit `FILES_DATA` wählbar wie `DB_DATA` (§2.14 Punkt 5).
  **Umgesetzt (0.3.0-slice.4, 2026-12-18).** Entscheidungen des Autors: **signierte Adressen** für
  den Abruf (das Access-Token liegt nur im Speicher, ein `<img>` kann es nicht senden); je Gericht
  **ein Bild und eine Rezept-Datei**, die PDF **oder** Foto sein darf, neben dem Rezept-Link;
  Backup per **`backup-files.sh`/`restore-files.sh`** (tar über stdout/stdin, Wartungsmodus beim
  Restore) oder das Verzeichnis direkt; PDFs **im Browser** (`inline`) unter eigener CSP ohne
  Skripte und Verbindungen. Weitere Festlegungen: Upload sofort beim Auswählen, unabhängig vom
  Speichern des Formulars; ein weich gelöschtes Gericht behält seine Dateien (Papierkorb); das
  endgültige Löschen einer Familie entfernt ihr Verzeichnis. Datenschutz-Vorlage ergänzt (§2.5.2).
  Die Grenzen stehen fest in `@sevenbowls/shared`, nicht in der Umgebung (die Oberfläche prüft
  vorab dieselben).
- **Slice 14 — Import von Rezeptseiten:** Titel und Bild per Link, SSRF-Schutz — auch IPv6 (ULA
  `fc00::/7`, Link-Local `fe80::/10`, `::1`) und jede Weiterleitung erneut prüfen (§2.14 Punkt 9).
  **Umgesetzt (0.3.0-slice.5, 2026-12-19).** Entscheidungen des Autors: übernommen wird **alles**, was
  die Seite strukturiert mitliefert (schema.org), also auch Zubereitung und **Zutaten**; ausgelöst im
  Anlegen-Dialog und am Rezept-Link im Formular; **gefüllt wird nur Leeres**; fehlen strukturierte
  Daten, sagt eine Meldung das und was zu tun ist. Weitere Festlegungen: `POST /recipe-import` liefert
  nur eine Vorschau, gespeichert wird mit dem Formular (das Bild sofort, `POST
  /dishes/:id/image/import`, nur in den leeren Platz). Zutaten gehen immer durch die Prüfmaske; neue
  kommen erst beim Übernehmen in den Katalog („Sonstiges“). Die Zerlegung
  (`ingredient-lines.ts`, deutsch und englisch) rät nicht: ein Maß ohne passende Einheit landet in der
  Notiz, zugeordnet wird nur bei gleichem Namen oder eindeutiger Ein-/Mehrzahl. Ohne schema.org
  bleiben Titel, Bild und Beschreibung aus den `og:`-Angaben.
- **Slice 15 — Papierkorb:** weich löschen, wiederherstellen, endgültig löschen (Familien-Admin).
  Für gelöschte Zutaten (2026-12-18): je Zutat die Gerichte, die sie verwenden, mit Link zum
  Gericht, um sie dort zu ersetzen; endgültig löschen nur ohne Verwendung.
  **Umgesetzt (0.3.0-slice.6, 2026-12-19).** Entscheidungen des Autors: **eigene Seite**
  `/family/trash`, verlinkt von der Familienseite; ist der Name beim Wiederherstellen inzwischen
  vergeben, **fragt ein Dialog nach einem neuen** (Vorschlag „Pizza (2)“); ersetzt wird eine Zutat
  **nur von Hand** in den verlinkten Gerichten; **„Papierkorb leeren“** mit Rückfrage. Weitere
  Festlegungen: alles unter `/trash` braucht `family.trash`; als Verwendung zählen auch Gerichte im
  Papierkorb; ein wiederhergestelltes Gericht behält gelöschte Zutaten als markierte Zeilen. Leeren
  schickt die angezeigten IDs mit, damit nichts ungesehen verschwindet, und lässt verwendete Zutaten
  stehen. Endgültiges Löschen entfernt auch Dateien und verwaiste Tags und schreibt als einzige
  Aktion auf Familieninhalten eine Audit-Zeile (`TRASH_PURGED`, nur Anzahlen). Warengruppen werden
  weiter hart gelöscht. Die Aufbewahrungsfrist kommt mit der Betriebsreife.

**Release 0.3.0** — die sechs Vorschauen als volles Release; Release-Commit 2026-12-19 nach Prüfung
im Produktions-Image: Upgrade einer Instanz von 0.2.0 mit zwei Familien und frische Datenbank. Die
Prüfung fand einen falschen Plural über der gefilterten Gerichteliste („1 von 2 Gericht“), behoben
vor dem Release. Die beiden Backlog-Punkte (Vorgabe-Zutaten, Rezept teilen) sind nicht enthalten.
Veröffentlichung durch den Autor.

## Paket Wochenplan (→ 0.4.0)

- **Slice 16 — Mahlzeiten der Familie:** Slots und Wochentage einstellen; dazu die
  **Mahlzeiten-Vorliebe der Gerichte** (aus Slice 12 hierher verschoben, 2026-12-18).
  **Umgesetzt (0.4.0-slice.1, 2026-12-19).** Entscheidungen des Autors: Vorgabe für neue und
  bestehende Familien ist **Mittagessen Sa/So und Abendessen täglich**; ändern dürfen auch
  **Mitglieder** (`plan.write`), auf einer eigenen Seite `/plan/meals` unter dem Wochenplan; Löschen
  ist **endgültig**, ein Gericht ohne weitere bevorzugte Mahlzeit passt wieder zu jeder (der Dialog
  nennt die Zahl der Gerichte); die Gerichteliste filtert nach Mahlzeit. Weitere Festlegungen: die
  letzte Mahlzeit bleibt; eine Mahlzeit, die beim Bearbeiten eines Gerichts gelöscht wurde, fällt beim
  Speichern still weg. Keine Uhrzeiten, Farben oder Icons.
- **Urheberrechts-Hinweis bei Rezepten** (eingeschoben). **Umgesetzt (0.4.0-slice.2, 2026-12-19).**
  Wunsch des Autors: nach dem Übernehmen und dauerhaft beim Gericht mit Rezept-Link (dort mit
  Quelle). Grundlage, recherchiert, keine Rechtsberatung: Privatkopie nach § 53 UrhG, nicht
  verbreiten oder öffentlich wiedergeben (Abs. 6); Fotos sind immer geschützt, Rezepttexte je nach
  Formulierung; eine Quellenangabe ersetzt die Erlaubnis nicht. Das Backlog-Thema „Rezept teilen“
  führt nur **in** die App hinein; ein Teilen nach außen müsste das neu bedenken.
- **Slice 17 — Wochenplan:** Wochenansicht, Slots von Hand belegen, Freitext-Einträge, verschieben.
  Dabei festlegen, was beim Löschen einer Mahlzeit mit ihren Plan-Einträgen geschieht.
  **Umgesetzt (0.4.0-slice.3, 2026-12-19).** Entscheidungen des Autors: beim Löschen einer Mahlzeit
  verschwinden ihre Einträge **ab heute**, **vergangene bleiben** unter dem damaligen Namen (der Dialog
  nennt die Zahl); **mehrere Einträge** je Mahlzeit und Tag; verschieben per **Dialog und Ziehen**;
  **Ausnahmen** an nicht eingestellten Wochentagen über „Weitere Mahlzeit“. Weitere Festlegungen:
  vergangene Wochen bleiben änderbar; die Woche beginnt am Montag und steht in der Adresse
  (`/plan?week=<Montag>`); ein Gericht im Papierkorb bleibt markiert im Plan; Entfernen ohne
  Rückfrage. „Heute“ schickt das Gerät mit (`?today=`, höchstens ein Tag neben dem Serverdatum),
  weil der Server keine Zeitzone der Familie kennt. Portionen je Eintrag sind Sache von Slice 19.
  **Nachtrag (0.4.0-slice.4, 2026-12-19),** Wunsch des Autors: ein Klick auf die KW öffnet einen
  Monatskalender; jede Zeile ist ein Knopf und führt zu ihrer Woche.
- **Slice 18 — Vorschlag:** Vorschlagsregeln (2.7), Entwurf mit Neu-Würfeln/Sperren, Übernahme.
  **Umgesetzt (0.4.0-slice.5, 2026-12-19).** Entscheidungen des Autors: der Entwurf entsteht **direkt
  in der Wochenansicht**; er gilt für **die gezeigte Woche**, ab heute; zu frühe Gerichte füllen nur,
  wenn nichts anderes passt, und **unter 7 Tagen nie**; die **Herkunft** eines Eintrags wird nicht
  gespeichert. Weitere Festlegungen: der Server merkt sich keinen Entwurf (`POST /plan/suggestions`
  speichert nichts, `POST /plan/batch` trägt ihn als Ganzes ein); er übersteht das Blättern, nicht das
  Neuladen; von Hand Gewähltes ist gesperrt; beim Übernehmen fällt weg, was inzwischen nicht mehr
  geht (Platz belegt, Mahlzeit oder Gericht gelöscht), und die Meldung nennt die Zahl.

**Release 0.4.0** — die fünf Vorschauen als volles Release; Release-Commit 2026-12-19 nach Prüfung
im Produktions-Image: Upgrade einer Instanz von 0.3.0 mit zwei Familien, Rückspielen einer Sicherung
aus 0.3.0 und einer aus 0.4.0 auf frischer Datenbank. Die Prüfung fand keine Fehler. Veröffentlichung
durch den Autor.

## Paket Einkaufsliste (→ 0.5.0)

- **Slice 19 — Liste erzeugen:** aus Plan-Zeitraum, Summen nach Einheiten, freie Einträge,
  Gruppierung nach Warengruppe.
  **Umgesetzt (0.5.0-slice.1, 2026-12-19).** Entscheidungen des Autors: **Portionen** werden beim
  Erzeugen je Gericht angepasst, der Plan speichert keine; vor dem Erzeugen sind **Gerichte und
  Zutaten** wählbar; beim erneuten Erzeugen ist **nur Neues** vorausgewählt; „Einkauf abschließen“
  **entfernt Abgehaktes**, Offenes bleibt, keine Historie. Weitere Festlegungen: das Erzeugen ist eine
  eigene Seite in zwei Schritten (`/shopping/from-plan?from=…&to=…`), der Wochenplan führt mit seiner
  Woche dorthin; auf die Liste kommt genau, was der zweite Schritt zeigt (`POST /shopping/batch`).
  Ein Gericht ohne Portionsangabe wird vervielfacht statt umgerechnet. Wird eine Liste gelöscht,
  gelten ihre Plan-Einträge wieder als neu. `/shopping` zeigt eine Liste (`?list=`, sonst die zuletzt
  auf dem Gerät benutzte). Die Schnelleingabe liest „500 g Mehl“ mit dem Zeilenleser des
  Rezept-Imports; mit einer Bemerkung („Milch, laktosefrei“) bleibt der Text, wie er ist. Kinder
  haken ab und fügen hinzu, entfernen aber nichts.
- **Slice 20 — Live-Abgleich:** SSE-Kanal je Familie, Abhaken in Echtzeit.
  **Umgesetzt (0.5.0-slice.2, 2026-12-19).** Entscheidungen des Autors: Abgehaktes zeigt, **wer** es
  abgehakt hat; live ist **nur die Einkaufsliste**, der Kanal ist aber allgemein gebaut. Weitere
  Festlegungen: kein Änderungszähler, weil nachgeladen wird (ob Slice 21 einen braucht, klärt sich
  dort); gelesen wird der Strom mit `fetch`, weil `EventSource` kein Access-Token im Header schickt;
  höchstens 10 Ströme je Sitzung; fremde Änderungen kommen still, nur eine gelöschte Liste wird
  gemeldet; unter einem offenen Dialog ändert sich nichts. Scheitert das Nachladen, bleibt die Liste
  stehen. Eine Anzeige „keine Verbindung“ gehört zu Slice 21. Dabei behoben: mehrere gleichzeitige
  `401` erneuerten die Sitzung mehrfach, was der Server als gestohlenes Token wertet und alle
  Sitzungen des Mitglieds beendet; und ein Funkloch beim Erneuern führte zur Anmeldung.
- **Slice 21 — Offline:** Service Worker, IndexedDB-Warteschlange, Abgleich und Konfliktregel.
  **Umgesetzt (0.5.0-slice.3, 2026-12-19).** Entscheidungen des Autors: **alle Listen** liegen auf dem
  Gerät, aufgefrischt **bei jedem App-Start**; ohne Netz gestartet, öffnet die App die
  **Einkaufsliste**; bei inzwischen größerer Menge bleibt der Haken, **mit Hinweis**; die
  Wiederverwendungs-Erkennung wird für Familien gelockert (§2.5). Weitere Festlegungen: kein
  Änderungszähler, kein Background Sync (Safari kennt ihn nicht, und der Service Worker käme nicht
  an die Sitzung), gesendet wird bei offener App. Wer angemeldet ist, merkt sich das Gerät ohne
  Token; antwortet der Server beim Start 4 s nicht, geht es damit los. „Keine Verbindung“ richtet
  sich nach gescheiterten Anfragen, nicht nach `navigator.onLine`. Abmelden löscht alles vom Gerät,
  fragt bei ungesendeten Änderungen nach und braucht den Server, weil nur er das Cookie
  zurücknehmen kann. Beendet der Server die Sitzung, verschwinden die Listen; Ungesendetes wartet
  auf dasselbe Mitglied.
  Die Prüfung im Produktions-Image fand: nach einem Server-Update
  blieb die alte App-Hülle aktiv, bis alle Fenster geschlossen waren; behoben (`skipWaiting`).

**Release 0.5.0** — die drei Vorschauen als volles Release; Release-Commit 2026-12-19 nach Prüfung im
Produktions-Image: Upgrade einer Instanz von 0.4.0 mit zwei Familien bei offenen Browsern, Rückspielen
einer Sicherung aus 0.4.0 und einer aus 0.5.0 auf frischer Datenbank. Die Prüfung fand einen kleinen
Fehler: nach einem Start ohne Netz blieb in der Fußzeile „Version unbekannt“ stehen, auch als die
Verbindung wieder da war; behoben vor dem Release. Veröffentlichung durch den Autor.

## Paket Kühlschrank (→ 0.6.0)

- **Slice 22 — Ad-hoc-Vorschlag:** Zutaten eingeben, „immer da"-Zutaten, Reihung, fehlende Zutaten;
  einplanen und Fehlendes auf die Einkaufsliste.
  **Umgesetzt (0.6.0-slice.1, 2026-12-19).** Entscheidungen des Autors: Einplanen und Einkaufen sind
  **ein gemeinsamer Schritt**; „immer da“ ist für „Gewürze, Öl & Essig“ **vorbelegt** (vorhandene
  Zutaten in der Migration, neue beim Anlegen) und wirkt **auch bei der Liste aus dem Wochenplan**.
  Weitere Festlegungen: gereiht wird im Browser, jede Zutat wirkt sofort; die Auswahl steht in der
  Adresse (`/fridge?have=…`) und wird nicht gespeichert; gepflegt wird „immer da“ bei der Zutat und
  auf der Kühlschrank-Seite; ein belegter Platz im Plan wird genannt, aber nicht gesperrt. Was der
  Plan schon auf einer Liste hat, weiß er auch von hier. Kinder sehen nur die Ideen. Der Platzhalter
  für leere Bereiche (`AreaView`) ist entfallen, jeder Bereich hat nun eine eigene Seite.

**Release 0.6.0** — die Vorschau als volles Release; Release-Commit 2026-12-19 nach Prüfung im
Produktions-Image: Upgrade einer Instanz von 0.5.0 mit zwei Familien bei offenen Browsern, darunter
ein Gerät ohne Netz mit wartenden Änderungen an der Einkaufsliste; Rückspielen einer Sicherung aus
0.5.0 und einer aus 0.6.0 auf frischer Datenbank. Die Prüfung fand einen Fehler, den es seit 0.3.0
gab: ein Foto im Hochformat dehnte die Gerichtekarte, statt beschnitten zu werden; behoben vor dem
Release. Veröffentlichung durch den Autor.

## Paket OIDC (→ 0.7.0)

OIDC für Server-Admins (eigene Konfiguration, Callback unter `/admin/`), zentral für Familien ohne
eigene Methode und je Familie; Verbindungstest, Verknüpfen und Lösen von Konten — nach eunomias
`oidc-blueprint.md` und dessen Slices 85–91. README nennt beide Redirect-URIs
(`<PUBLIC_URL>/api/v1/auth/oidc/callback`, `<PUBLIC_URL>/admin/api/v1/auth/oidc/callback`) und
empfiehlt zwei getrennte Clients im IdP, den Admin-Client nur für eine Admin-Gruppe; die
Admin-Anmeldung per OIDC geht damit nur aus dem freigegebenen Netz, das ist gewollt (§2.14 Punkt 4).

**Entscheidungen des Autors (2026-12-21):**

- **Admin zuerst**, das Schließen der lokalen Anmeldung zuletzt (Blueprint: so sperrt man sich nie
  aus). Scheibenschnitt:
  - Slice 23 — gemeinsamer OIDC-Kern, Admin-OIDC konfigurierbar, prüfbar, mit Ansicht
  - Slice 24 — Admin-Login-Weg (`/admin/api/v1/auth/oidc/start|callback`), Knopf, Tabelle
    `oidc_identities`, „Verknüpfung lösen“ in der Admin-Liste
  - Slice 25 — zentrales Familien-OIDC (Systemeinstellung) und Anmeldemethode je Familie
    (zentral / lokal; eigenes OIDC kommt mit 27)
  - Slice 26 — Familien-Login-Weg (`/api/v1/auth/oidc/…`), Knopf auf `/f/<slug>/login`, Einladung
    über OIDC
  - Slice 27 — eigenes OIDC je Familie
  - Slice 28 — lokale Anmeldung einer OIDC-Familie zu (ein **eigener Schalter je Familie**,
    unabhängig von der Methode, festgelegt 2026-12-21), Sperren, Rettung durch den Server-Admin
    (statt der Umgebungsvariable, 2026-12-23), README
- Steht eine Familie auf OIDC, gilt **nur noch OIDC**: Mail-Code und Passkey sind für sie zu (ein
  beim Anbieter gesperrtes Konto kommt dann wirklich nicht mehr herein). Umschalten nur nach grüner
  Prüfung, der Rückweg ist immer offen. Statt eines Notausgangs per Umgebungsvariable öffnet der
  Server-Admin Code und Passkey einer Familie wieder (2026-12-23, Slice 28).
- Das eigene OIDC einer Familie richtet der **Familien-Admin** ein (`family.settings`). Abrufe
  laufen über den geschützten fetch; private Netze nur, wenn der Server-Admin es erlaubt. Anbieter,
  die der Server-Admin einträgt (Admin, zentral), dürfen private Netze immer.
- Ein eingeladenes Mitglied wird **über die Einladung** verknüpft: die zurückkommende Identität
  gehört genau diesem Mitglied, auch wenn die Adresse beim Anbieter anders lautet. Ohne Einladung
  verknüpft die Adresse.
- Server-Admins **behalten ihre Passkeys** immer; OIDC kommt dazu und ersetzt nichts.

### Slice 23 — Admin-OIDC konfigurierbar und prüfbar (umgesetzt 2026-12-21, `0.7.0-slice.1`)

- **Schlüssel** `oidc.admin{Enabled,Issuer,ClientId,ClientSecret,ButtonLabel}` und readonly
  `oidc.adminLastTest{At,Result,Error,Detail}` im Katalog, gebaut von `oidcSettings(name)` in
  `settings/registry.ts`. Die Form `oidc.<name><Feld>` folgt aus dem Schlüssel-CHECK der Tabelle
  (`^[a-z]+\.[A-Za-z]+$`, Migration 003); Slice 25 bekommt `oidc.family…` mit einer Zeile. Der
  Issuer muss https sein, ohne `/.well-known/`, Query oder Fragment (`isOidcIssuer` in
  `shared/oidc.ts`, die Ansicht prüft dasselbe).
- **Querprüfung** im PATCH (`settings/oidc.ts`, über Hooks von `writeSettings` in derselben
  Transaktion, beurteilt den Zustand danach): an nur mit Issuer, Client-ID und Secret, sonst 400
  `oidc_config_incomplete` mit `details.missing` (kommagetrennt). Ein neuer Issuer, eine neue
  Client-ID oder jedes Schreiben des Secrets leert den Prüfstatus; Beschriftung und Schalter nicht.
  `enabled` wirkt erst ab Slice 24.
- **`POST /admin/api/v1/settings/oidc/admin/test`** (`admin.settings`): Discovery ohne Cache über
  openid-client, ein asymmetrisches Verfahren unter `id_token_signing_alg_values_supported`,
  mindestens ein Schlüssel `RSA`/`EC`/`OKP` am `jwks_uri` (nur https). Ursache als Code
  (`OIDC_TEST_FAILURES`, dazu `address_blocked` für eine gesperrte Adresse) und technisches Detail.
  Fehlt etwas: 409, nichts versucht und nichts gespeichert; rot ist eine Antwort (200). Gespeichert
  wird nur, wenn Issuer, Client-ID und Secret noch dieselben sind wie beim Start der Prüfung.
  Audit `OIDC_TEST_OK`/`OIDC_TEST_FAILED`.
- **Geschützter fetch** `lib/guarded-fetch.ts` als `customFetch` für openid-client: dieselbe
  Adressprüfung wie der Rezept-Import (aus `lib/safe-fetch.ts` herausgezogen, `createAddressGuard`),
  auch POST, keine Redirects, 1 MB, 10 s. Für Admin-Anbieter sind private Netze offen, der Server
  selbst, Link-Local und Metadaten nie. Eine eigene CA kommt über `NODE_EXTRA_CA_CERTS`.
- **Redirect-URI** aus einer Quelle: `ADMIN_OIDC_CALLBACK_PATH`/`FAMILY_OIDC_CALLBACK_PATH` und
  `oidcRedirectUri()` in `shared/oidc.ts`, aus `PUBLIC_URL`. Der Snapshot trägt je Konfiguration
  `oidc.<name> = { redirectUri, missing, lastTest }`.
- **Ansicht** `admin/settings/OidcSection.vue` (Prop `config`, in 25 wiederverwendet) direkt nach
  „Mail-Versand“: Schalter, Redirect-URI mit „Kopieren“ (verweigert → Zeile markiert), Issuer,
  Client-ID, Secret wie das Mail-Passwort, Beschriftung; „Verbindung prüfen“ gesperrt bei
  ungespeicherten Änderungen oder fehlenden Feldern; Sätze je Ursache in `oidc-test-text.ts` (eine
  Tabelle über `OidcTestFailure`). Bis Slice 24 sagt ein Satz, dass der Knopf folgt.

### Slice 24 — Admin-Login per OIDC (umgesetzt 2026-12-21, `0.7.0-slice.2`)

**Entscheidungen des Autors (2026-12-21):** ein **pending** Admin (Einrichtungslink nicht
eingelöst) wird abgewiesen, jeder Admin hat also immer einen Passkey; die Erstverknüpfung über die
Adresse verlangt **`email_verified: true`**; „Verknüpfung lösen“ darf jeder Admin für jeden, auch
für sich (die Passkeys bleiben).

- **Tabelle** `oidc_identities` (Migration 020, Präfix `o`): `user_id`, `family_id` (vom Nutzer
  übernommen, NULL für Admins), `issuer`, `subject`, `last_used_at`; `UNIQUE NULLS NOT DISTINCT
  (family_id, issuer, subject)` — dieselbe Person kann Admin und Familienmitglied sein, mit gleichem
  `sub` — und `UNIQUE (user_id, issuer)`. Instanzweit im RLS-Inventar (bei der Anmeldung gelesen,
  bevor eine Familie gesetzt ist). `refresh_tokens.sign_in_method` kennt `oidc`.
- **Kern** `oidc/flow.ts` (für Slice 26): Flow-Zustand (state, nonce, PKCE-Verifier) als JWT mit
  dem Schlüssel der Welt, eigener Audience und `use: 'oidc-flow'`, 10 Minuten, Cookie
  `sb_admin_oidc` (`lax`, Pfad `/admin/api/v1/auth/oidc`); Discovery-Cache je Router, beim Speichern
  der Einstellungen geleert, Fehlschläge nicht gemerkt; Callback-URL für den Tausch aus `PUBLIC_URL`
  mit der Query des Requests. Scopes `openid profile email`. openid-clients `discovery` und
  `authorizationCodeGrant` sind über `deps.oidc` ersetzbar.
- **Kontoauflösung** `oidc/identities.ts`: erst `(issuer, sub)`, sonst Adresse (nur bestätigt), ein
  per Adresse gefundenes Konto mit anderer Identität → Konflikt statt Überschreiben
  (`ON CONFLICT DO NOTHING`); inaktive Konten werden weder verknüpft noch berührt.
- **Routen** `oidc/admin-routes.ts`: `GET /admin/api/v1/auth/options` (`{ oidc: { label } | null }`,
  nichts über den Anbieter), `GET …/auth/oidc/start` und `…/callback`. Erfolg setzt nur das
  Refresh-Cookie und leitet auf `/admin/`; Fehler leiten auf `/admin/?oidc_error=<code>`
  (`OIDC_LOGIN_FAILURES` in `shared/oidc.ts`), Einzelheiten im Audit `OIDC_SIGN_IN_FAILED`. Dazu
  `OIDC_LINKED`, `OIDC_UNLINKED`, `ADMIN_SIGNED_IN` mit `method`. Start/Callback unter dem strengen
  Admin-Limit (darüber ebenfalls ein Redirect, Code `rate_limited`, statt einer JSON-Seite), die
  Optionen unter dem Auth-Limit.
- **Admin-Liste:** `AdminAccount.oidcLinked`, `lastSignInAt` aus Passkeys und Identitäten;
  `DELETE /admin/api/v1/admins/:id/oidc` (`admin.users`).
- **Ansicht:** zweiter Knopf auf der Anmeldeseite (ein Link, „Mit {label} anmelden“), Satz je
  Fehlercode (`admin/account/oidc-login-text.ts`), der Code verschwindet aus der Adresse; in der
  Admin-Liste „Single Sign-on verknüpft“ und „Verknüpfung lösen“; die Einstellungsseite erklärt
  den Knopf und die Verknüpfung.

### Slice 25 — zentrales Familien-OIDC und Anmeldemethode (umgesetzt 2026-12-21, `0.7.0-slice.3`)

**Entscheidungen des Autors (2026-12-21):** `central` heißt **„OIDC zusätzlich“**: der zentrale
Anbieter erscheint (ab 26) als Knopf **neben** Code und Passkey, `local` bietet nie einen Anbieter
an. Ob Code und Passkey für eine Familie schließen, wird in Slice 28 ein eigener Schalter je
Familie, nicht Teil der Methode. Die Methode wählt der **Familien-Admin** (`family.settings`), der
Server-Admin sieht sie nur (Liste und Ansicht der Familie).

- **Konfiguration** `family` in `OIDC_CONFIGS`: Schlüssel `oidc.family…` aus `oidcSettings('family')`,
  Redirect-URI `FAMILY_OIDC_CALLBACK_PATH`. Querprüfung, Leeren des Prüfstatus, Snapshot und
  `POST /admin/api/v1/settings/oidc/family/test` laufen unverändert über die Liste (private Netze
  offen, der Server-Admin trägt ihn ein). Die Ansicht ist eine zweite `OidcSection` mit eigenem
  Titel, eigener Einleitung und eigenem Hinweis (`signInNote.<config>`).
- **Spalte** `families.sign_in_method` (Migration 021, `central` | `local`, Vorgabe `central`;
  Slice 27 erweitert den CHECK um `oidc`). `FAMILY_SIGN_IN_METHODS` in `shared/families.ts`, ein Test
  hält CHECK und Liste zusammen.
- **Eine Funktion** `familyOidcProvider(settings, method)` in `settings/oidc.ts` beantwortet, welchen
  Anbieter eine Familie bekommt; Slice 26 hängt Anmeldeseite und Start-Route daran.
- **`GET`/`PATCH /api/v1/family/settings`** tragen `signInMethod` und `centralOidc: { label } | null`
  (nur die Beschriftung, nichts über den Anbieter). Audit `FAMILY_SETTINGS_CHANGED` mit
  `signInMethod=<wert>`.
- **Ansicht:** Abschnitt „Anmeldung“ auf der Familienseite (`views/family/SignInSection.vue`), zwei
  Karten, sofort gespeichert; der Satz unter „Wie vom Betreiber eingerichtet“ sagt, ob der Anbieter
  gerade an ist.

### Slice 26 — Familien-Login per OIDC (umgesetzt 2026-12-21, `0.7.0-slice.4`)

**Entscheidungen des Autors (2026-12-21):** wer eine Einladung über den Anbieter annimmt, kommt
**direkt in die App** (kein Passkey-Angebot, der Passkey geht im Profil). „Verknüpfung lösen“ darf
der **Familien-Admin** für Mitglieder (`family.members`) und **jedes Mitglied für sich** im Profil;
Code und Passkey bleiben bis Slice 28 offen, niemand sperrt sich aus.

- **Start** `POST /api/v1/auth/oidc/start` mit `{ slug }` oder `{ invitation: <token> }`: ein fetch,
  kein Link wie bei den Admins, damit der Einladungs-Token nie in einer URL steht; Antwort
  `{ url }` (`OidcStartAnswer`), die Seite navigiert selbst. Fehler als JSON
  `oidc_sign_in_failed` mit `details.reason` aus `OIDC_LOGIN_FAILURES`. Unbekannte und inaktive
  Familie sind beide `disabled`.
- **Flow** wie Slice 24, mit `keys.family`, Cookie `sb_oidc` (`lax`, Pfad `/api/v1/auth/oidc`);
  `FlowState` trägt `family` und `invitation` (die ID, nie der Token) als Claims `fam`/`inv`.
- **Callback** `GET /api/v1/auth/oidc/callback`: Familie (aktiv, frischer Slug) und Anbieter
  (`familyOidcProvider` mit ihrer Methode) werden nach der Rückkehr erneut gefragt. Erfolg setzt
  das Refresh-Cookie und leitet auf `/`; Fehler auf `/f/<slug>/login?oidc_error=<code>`, ohne
  bekannte Familie auf `/?oidc_error=`, das der Router an Anmeldeseite oder `/welcome` weiterreicht.
  Neuer Code `invitation_invalid`.
- **Kontoauflösung** `oidc/identities.ts` mit Geltungsbereich (Admin / Familie):
  `resolveFamilyIdentity` wie bei Admins (erst `(family, issuer, sub)`, sonst bestätigte Adresse in
  der Familie; ein pending Mitglied per Adresse ist `account_inactive`, sein Weg ist die
  Einladung). `linkInvitedIdentity` verknüpft das eingeladene Mitglied ohne Adressprüfung, unter
  Sperre der Einladung (`findAcceptableInvitationById`); gehört die Identität schon einem anderen
  Mitglied, `identity_conflict` und die Einladung bleibt offen.
- **Ein Discovery-Cache** für beide Router (`oidc/providers.ts`, `ApiDeps.oidcProviders`, in app.ts
  gebaut): Speichern der Einstellungen leert ihn auch für die Familien.
- **Öffentlich** nur die Beschriftung: `FamilyLoginInfo.oidc`, `InvitationInfo.oidc`
  (`familyOidcButton`). `SessionUser.oidcLinked`, `AdminFamilyMember.oidcLinked`.
- **Lösen** `DELETE /api/v1/family/members/:id/oidc` und `DELETE /api/v1/me/oidc`, Audit
  `OIDC_UNLINKED` mit `family`. Audit `OIDC_LINKED` mit `family` und `by=address|invitation`,
  `FAMILY_SIGNED_IN` mit `method=oidc`.
- **Limits:** `/api/v1/auth/oidc` unter dem Auth-Limit der Familie; über dem Limit leitet der
  Callback auf `/?oidc_error=rate_limited`.
- **Ansicht:** Knopf „Mit {label} anmelden“ unter dem Passkey, „Mit {label} annehmen“ auf der
  Einladungsseite mit einem Satz zur abweichenden Adresse; Sätze je Code in
  `lib/oidc-login-text.ts`; Mitgliederliste und Profil zeigen die Verknüpfung und lösen sie nach
  Rückfrage.

### Slice 27 — eigenes OIDC je Familie (umgesetzt 2026-12-22, `0.7.0-slice.5`)

**Entscheidungen des Autors (2026-12-22):** steht die Familie auf `oidc`, bleiben Issuer, Client-ID
und Secret **so, wie sie geprüft wurden** (Ändern und Entfernen erst nach einem Wechsel der
Methode, die Beschriftung jederzeit); private Netze öffnet **ein Schalter für die ganze Instanz**;
die Erstverknüpfung läuft **wie beim zentralen Anbieter über die bestätigte Adresse**, nur in der
Familie, und das README sagt, dass der Betreiber des Anbieters sich so als jedes Mitglied anmelden
kann; der Server-Admin sieht **Methode und Issuer**, nie Client-ID oder Secret.

- **Tabelle** `family_oidc_providers` (Migration 022, Schlüssel `family_id`, ON DELETE CASCADE),
  instanzweit im RLS-Inventar wie `oidc_identities`; die Routen erreichen nur die Zeile der eigenen
  Familie aus der Sitzung. Der CHECK von `families.sign_in_method` kennt `oidc`
  (`FAMILY_SIGN_IN_METHODS` = `central`, `oidc`, `local`). Repository `oidc/family-providers.ts`,
  Secret mit `lib/secret-box.ts`; ein nicht lesbares Secret zählt als fehlend
  (`FAMILY_OIDC_SECRET_UNREADABLE`).
- **Eine Antwort** bleibt `familyOidcProvider(settings, method, own)`; `ownOidcProvider` verlangt
  zum **Wählen** eine grüne Prüfung (`tested: true`), eine Familie **auf** `oidc` nicht noch einmal:
  ihre Felder sind seit der Prüfung fest, und eine spätere rote Prüfung (ein Ausfall) nimmt ihr den
  Knopf nicht. `providerOfFamily` liest den eigenen Anbieter nur auf `oidc`.
- **Routen** `GET`/`PUT`/`DELETE /api/v1/family/oidc` und `POST /api/v1/family/oidc/test`
  (`family.settings`), Antwort `FamilyOidcView` (Redirect-URI, Werte ohne Secret, `secretSet`,
  `missing`, `lastTest`, `inUse`). Ändern unter Sperre der Familienzeile (`lockFamilyForSignIn`,
  dieselbe Sperre nimmt `PATCH /family/settings` beim Wählen von `oidc`): auf `oidc` 409
  `oidc_provider_in_use`, Wählen ohne grüne Prüfung 409 `oidc_not_tested`. Die Prüfung speichert
  nur, wenn Issuer, Client-ID und (verschlüsseltes) Secret noch dieselben sind; sie steht unter
  dem Import-Limit (sie lässt den Server Adressen abrufen, die eine Familie wählt).
- **Reichweite** `ProviderReach` im Discovery-Cache (`operator` | `family` | `family-private`, Teil des
  Schlüssels): Anbieter der Server-Admins dürfen private Netze immer, eigene der Familien nur mit
  `oidc.familyPrivateNetworks`. `deps.oidc.familyFetch` ersetzt den fetch in Tests.
- **Audit** `FAMILY_OIDC_CHANGED` (Felder und Issuer), `FAMILY_OIDC_REMOVED`, `OIDC_TEST_OK/FAILED`
  und die Anmelde-Zeilen mit `config=own`; DEV.md listet dazu die fehlenden `OIDC_SIGN_IN_FAILED`,
  `OIDC_LINKED`, `OIDC_UNLINKED`.
- **Ansicht:** dritte Karte „Eigener Anbieter“ im Abschnitt „Anmeldung“, wählbar erst nach grüner
  Prüfung; darunter `views/family/OwnOidcForm.vue` (Redirect-URI kopieren, Felder, Secret wie beim
  Admin, Prüfen, Entfernen nach Rückfrage; auf `oidc` die drei Felder schreibgeschützt,
  `SbTextField` kennt dafür `readonly`). Die Sätze je Prüfursache stehen für beide Apps in
  `lib/oidc-test-text.ts`, ein Test hält beide Gruppen an `OIDC_TEST_FAILURES`. Im Admin-Bereich ein
  zweiter Schalter für private Netze (`ImportSection` mit `area="familyOidc"`) und Methode samt
  Issuer in Liste und Ansicht der Familie. README: Abschnitt „Sign-in through a provider (OIDC)“.

### Slice 28 — Code und Passkey schließen (umgesetzt 2026-12-23, `0.7.0-slice.6`)

**Entscheidungen des Autors (2026-12-23):** Sitzungen, die per Code oder Passkey entstanden sind,
**laufen weiter**; geschlossen sind nur neue Anmeldungen. **Kein Notausgang per Umgebungsvariable**
für Familien: Familien-Admins haben keinen Host-Zugriff, eingreifen muss ohnehin der Server-Admin;
er öffnet Code und Passkey in der Ansicht der Familie wieder (nur öffnen, nie schließen). Server-Admins
behalten ihre Passkeys immer und brauchen keinen.

- **Spalte** `families.local_sign_in_closed` (Migration 023, Vorgabe `false`), gelesen von
  `findActiveFamilySignIn`, `readFamilySettings` und der Admin-Liste.
- **Eine Antwort** `localSignInState(settings, family, own)` in `settings/oidc.ts`: `closed` wie
  gespeichert; `open` außer geschlossen **und** mit Anbieter — fällt der Anbieter weg (zentraler aus,
  Methode `local`), gelten Code und Passkey von selbst wieder; `closable` mit einem Anbieter, dessen
  letzte Prüfung grün ist (zentral der Status in den Einstellungen, eigen der in seiner Zeile).
  `signInWaysOfFamily` liest Anbieter und Zustand in einem; `auth/local-sign-in.ts`
  (`isLocalSignInOpen`) ist die Frage der Türen.
- **Sperren** in `PATCH /api/v1/family/settings` (Feld `localSignInClosed`, unter
  `lockFamilyForSignIn`): nur der Übergang offen → zu verlangt `closable` (409
  `local_sign_in_not_closable`), spätere Speicherungen nicht; Öffnen geht immer. Bei geschlossener Tür
  nimmt `local` das Öffnen mit, ein Wechsel zu einem anderen Anbieter ist 409 `local_sign_in_closed`
  (erst öffnen). Audit `FAMILY_SETTINGS_CHANGED` mit `localSignIn=closed|open`.
- **Türen:** Code anfordern antwortet wie immer 204, schickt aber nichts (Grund `local_closed`, vor
  Adresse und Drossel); Code prüfen und Passkey-Anmeldung weisen nach der Kennung ab, vor jeder
  Adresse und jedem Schlüssel; der Mail-Link nach dem Einlösen; die Einladung ohne Anbieter, die
  Einladung bleibt offen. Antwort 409 `local_sign_in_closed`, Audit `FAMILY_SIGN_IN_FAILED` /
  `FAMILY_LOGIN_CODE_REQUESTED` mit `local_closed`.
- **Sich selbst lösen** (`DELETE /api/v1/me/oidc`) ist bei geschlossener Tür 409 (Blueprint Fund 6);
  der Familien-Admin löst Mitglieder weiter, das ist die Reparatur.
- **Verträge:** `FamilyLoginInfo.localSignIn`, `InvitationInfo.localSignIn`,
  `SessionFamily.localSignIn`, `FamilySettings.localSignIn` (`LocalSignInState`),
  `AdminFamily.localSignInClosed`, `AdminFamilyDetail.localSignInOpen`.
- **Server-Admin:** `POST /admin/api/v1/families/:id/local-sign-in/open`, idempotent, Audit
  `ADMIN_LOCAL_SIGN_IN_OPENED` mit `changed`; Ansicht der Familie mit Zustand und Knopf nach
  Rückfrage, die Liste mit „(nur Anbieter)“. Der Hinweis zum zentralen Anbieter sagt, dass Abschalten
  die Familien wieder öffnet.
- **Familien-App:** Schalter „Nur über den Anbieter anmelden“ unter den Karten (gesperrt mit Grund,
  Rückfrage vor dem Schließen); Anmelde- und Einladungsseite zeigen dann nur den Anbieter-Knopf (eine
  Antwort ohne Knopf gilt als offen); das Profil behält die Verknüpfung und sagt, dass Passkeys gerade
  nicht zur Anmeldung dienen.

### Slice 29 — Einstellungsseite in Gruppen (umgesetzt 2026-12-23, `0.7.0-slice.7`)

Bei der Release-Prüfung zu 0.7.0 fand der Autor `/admin/settings` unübersichtlich: sieben Abschnitte
untereinander, drei davon neu mit 0.7.0. **Entscheidung des Autors (2026-12-23):** Gruppen mit einer
kleinen Sprungnavigation, alles bleibt offen (die Suche des Browsers findet weiter alles), als eigene
Scheibe noch vor 0.7.0.

- **Gruppen** mit eigener Adresse: `#mail`, `#sign-in` (Admin-Anbieter, zentraler Familien-Anbieter,
  private Netze für eigene Anbieter, mit eigenem `h2` und kurzen `h3`-Titeln über die Prop `level` von
  `OidcSection`/`ImportSection`), `#registration`, `#legal`, `#import`. Ein Abschnitt allein ist seine
  Gruppe.
- **Navigation** mit einfachen Ankern (`<a href="#…">`): breit links und mitlaufend, schmal als Reihe
  darüber; die aktuelle Gruppe trägt `aria-current="location"` (aus der Lage der Überschriften beim
  Scrollen, am Seitenende die letzte).
- **Sprung:** nach dem Laden, bei `hashchange` (Ankerklick des Browsers, den der Router nicht meldet)
  und bei einem Router-Hash (Hinweis „Impressum fehlt“) geht der Fokus auf die Überschrift der Gruppe;
  `scrollBehavior` im Admin-Router scrollt, wenn das Ziel schon da ist. Behoben dabei: der Hinweis
  führte bisher nur an den Seitenanfang. Das README verlinkt die Gruppen.

**Release 0.7.0** — die sieben Vorschauen als volles Release; Release-Commit 2026-12-27 nach Prüfung
im Produktions-Image: Upgrade einer Instanz von 0.6.0 bei offenen Browsern, Rückspielen einer
Sicherung aus 0.6.0 und einer aus 0.7.0 auf frischer Datenbank; dann von Hand mit dem echten
Authentik des Autors: Admin-Anbieter (verknüpfen, lösen, wieder verknüpfen, Passkey), zentraler
Familien-Anbieter (Einladung über den Anbieter, Verknüpfen per Adresse nach dem Lösen, Code und
Passkey schließen, Selbst-Lösen abgelehnt, Anmeldeseite nur mit Anbieter, Rettung durch den
Server-Admin), eigener Anbieter einer Familie (eingerichtet, geprüft, gewählt, Felder gesperrt;
ausgesperrt und über die Adresse wieder herein) und die Trennung der Familien (ein Mitglied der einen
Familie über den Anbieter der anderen: `no_account`). Zwischendurch kamen Slice 29 und zwei Fixes der
Admin-Leiste (mitlaufend, Link zur offenen Seite führt nach oben). Die Prüfung fand, behoben vor dem
Release:
- Das Feld hieß „Beschriftung des Knopfs“, der Knopf aber schon „Mit {label} anmelden“; wer den
  ganzen Satz eintrug, bekam ihn doppelt. **Entscheidung des Autors (2026-12-26):** das Feld ist der
  **Anbietername** (Hinweis mit Beispiel), die Karten der Familienseite zitieren den ganzen Knopf.
- Ein Profil von vor dem Schließen zeigte „Verknüpfung lösen“; die Ablehnung brachte einen Text für
  Familien-Admins („Öffnet zuerst …“). Jetzt lädt die Seite die Sitzung neu und schließt den Dialog;
  „Passkeys und Code per Mail gehen weiterhin“ steht nur noch, solange sie offen sind.
- **Entscheidung des Autors (2026-12-26/27):** der Schließen-Dialog warnt einen Familien-Admin, der
  selbst nicht mit dem Anbieter der Familie verknüpft ist (`FamilySettings.selfLinked`, Issuer ohne
  abschließenden Schrägstrich verglichen), und rät, sich zuerst einmal über den Anbieter anzumelden;
  Schließen bleibt erlaubt (Rettung durch den Betreiber oder Verknüpfen per Adresse).
- README: eigene CA nur über ein Compose-Override (`NODE_EXTRA_CA_CERTS` und Zertifikat), Authentik
  ab 2025.10 sendet `email_verified: false` (eigenes Scope-Mapping), Features ohne „Planned“.
Veröffentlichung durch den Autor.

## Paket Betriebsreife (→ 0.8.0)

Aufbewahrungsfrist, Auskunft, geprüftes Backup und die Doku für den Betrieb hinter einem Proxy.
Vorbild für Frist und Auskunft ist eunomias §2.11 (Aufbewahrung, Löschung, Auskunft).

**Entscheidungen des Autors (2026-12-27):**

- Eine Frist gibt es für den **Papierkorb je Familie** und **instanzweit für gelöschte Familien**;
  beide sind anfangs aus und haben einen Probelauf.
- Der Export einer Familie ist eine **ZIP-Datei mit JSON und Dateien**; herunterladen darf ihn der
  **Familien-Admin** (`family.settings`), der Server-Admin nicht (I-2).
- Backup-Prüfung und Proxy-Doku sind **zwei Scheiben**. Scheibenschnitt:
  - Slice 30 — Aufbewahrungsfrist
  - Slice 31 — Datenexport einer Familie
  - Slice 32 — Backup und Restore geprüft
  - Slice 33 — Betrieb hinter dem Proxy
  - Slice 34 — Befunde vom VPS (nachträglich, 2026-12-29)
  - Slice 35 — Familienlink ohne `/login` (nachträglich, 2026-12-29)

### Slice 30 — Aufbewahrungsfrist (umgesetzt 2026-12-27, `0.8.0-slice.1`)

- **Papierkorb je Familie:** `families.trash_retention_days` (NULL = aus, vorgeschlagen 90 Tage),
  eingestellt vom Familien-Admin (`family.settings`), mit Probelauf, der zählt und nichts löscht.
- **Gelöschte Familien:** Systemeinstellungen `retention.familiesEnabled`/`retention.familiesDays`
  (Vorgabe aus) in einer Gruppe der Admin-Einstellungsseite, ebenfalls mit Probelauf.
- **Ein täglicher Lauf** neben `sweepFiles` (`index.ts`) nimmt nur die vorhandenen Löschwege:
  `purgeDishes`/`purgeIngredient`/`emptyTrash` (`trash/repository.ts`; eine verwendete Zutat bleibt
  stehen) und `purgeFamily` mit `store.removeFamily` wie die Route `POST /families/:id/purge`. Es
  gibt keinen zweiten Löschweg mit eigenen Regeln.
- **Ohne `deleted_at` keine Frist.** Audit `TRASH_PURGED` und `ADMIN_FAMILY_PURGED` mit
  `by=retention`, nur Anzahlen bzw. IDs. Die Datenschutzvorlage nennt die Frist (§2.5.2).

**Umgesetzt (0.8.0-slice.1, 2026-12-27).** Entscheidungen des Autors: die Frist des Papierkorbs
steht in den **Familien-Einstellungen** (`PATCH /family/settings`, `family.settings`), gezeigt im
Abschnitt „Papierkorb“ der Familienseite; die Dauer ist eine **feste Auswahl** (aus, 30, 90, 180,
365 Tage, `RETENTION_DAYS` in `shared/retention.ts`) für beide Fristen. Deshalb gibt es statt zweier
Schlüssel nur **einen**, `retention.deletedFamilies` (enum `off|30|90|180|365`), in der neuen Gruppe
„Aufbewahrung“ (`#retention`). Weitere Festlegungen: Migration 024 gibt `families` die Spalte
`trash_retention_days` (NULL = aus, CHECK auf die Auswahl). Der Lauf `retention/sweep.ts` kommt mit
dem Datei-Sweep beim Start und alle 24 Stunden, ruft `emptyTrash` mit den fälligen IDs auf und die
Nachbehandlung `afterTrashPurge` (`trash/service.ts`, auch von der Route benutzt); eine gelöschte
Familie wird unter Zeilensperre noch einmal beurteilt, dann `purge_family` und `removeFamilyFiles`
wie beim Klick. Jede Familie ist eine eigene Transaktion, ein Fehler hält die anderen nicht auf; im
Wartungsmodus läuft nichts. Der Probelauf des Papierkorbs führt denselben Löschweg aus und rollt auf
einen Savepoint zurück, damit Zählen und Löschen nicht auseinanderlaufen können. Gesperrte
Familien behalten ihre Frist für den Papierkorb. Die Papierkorb-Seite nennt je Eintrag den Tag (schon fällig: „in Kürze“, bis der nächste Lauf kommt), eine
noch verwendete Zutat keinen; die Familienliste im Admin-Bereich ebenso für eine gelöschte Familie
(`AdminFamilyPage.retentionDays`).

### Slice 31 — Datenexport einer Familie (umgesetzt 2026-12-27, `0.8.0-slice.2`)

- `GET /api/v1/family/export` (`family.settings`) liefert eine gestreamte ZIP-Datei, der Knopf
  steht auf der Familienseite; die ZIP-Abhängigkeit wählt der Slice-Plan.
- Inhalt: `family.json` mit allen Tabellen der Familie (Werte wie gespeichert, gelöschte Zeilen mit
  Status und Löschdatum, Mitglieder ohne Geheimnisse: keine Hashes, Tokens, Passkey-Schlüssel,
  kein OIDC-Secret) und die Dateien unter `files/`.
- **Vollständigkeit geprüft:** ein Inventar-Test gegen `information_schema` (Vorbild eunomias
  `account-export` und `db/rls-inventory.ts`); jede Tabelle ist im Export oder trägt einen Satz,
  warum nicht.
- Audit `FAMILY_EXPORTED` (nur IDs); die Datenschutzvorlage nennt die Auskunft.

**Umgesetzt (0.8.0-slice.2, 2026-12-27).** Entscheidungen des Autors: der Download geht über einen
**signierten Link** statt fetch + Blob, damit die ZIP-Datei direkt auf die Platte streamt;
`POST /family/export` (`family.settings`) gibt ihn aus, gültig 60 Sekunden, HMAC über Nutzer,
Familie und Ablauf mit einem Schlüssel je Prozess (`export/signing.ts`, wie `files/signing.ts`).
`GET /family/export/download` braucht keine Sitzung, prüft aber beim Öffnen erneut, ob der Nutzer
noch aktiv, in der Familie und mit `family.settings` ist (Familie aktiv); sonst 404. ZIP mit
**yazl**; **alle gespeicherten Fassungen** der Dateien (`files/<fileId>-<variant>.webp|pdf`, ohne
erneute Kompression); Mitglieder als **Konten mit Metadaten**: `users` ohne `webauthn_handle`,
`passkeys` ohne `credential_id`/`public_key`, `oidc_identities`, `invitations` ohne `token_hash`,
`family_oidc_providers` ohne `client_secret`. Draußen mit Begründung: Sitzungen, Anmeldecodes,
Setup-Links, Registrierungen und die Tabellen der Instanz. Weitere Festlegungen: das Inventar
`EXPORT_INVENTORY` (`export/inventory.ts`) führt jede Tabelle; die Spalten liest der Export zur
Laufzeit aus `information_schema`, eine neue Spalte kommt also von selbst mit, und der Test verlangt
für jede Spalte, die nach Geheimnis aussieht (`hash|token|secret|credential|handle|password|…_key`),
eine benannte Auslassung. Alle Tabellen kommen aus **einem** Schnappschuss (`withFamilySnapshot`,
REPEATABLE READ READ ONLY); `family.json` (`format: 1`) ist flach wie die Datenbank und der
**letzte** Eintrag der ZIP, damit er die Dateien nennen kann und die in `missingFiles`, die
zwischendurch verschwunden sind. Bricht der Stream ab, wird die Antwort abgebrochen statt halb
beendet. Audit `FAMILY_EXPORTED` (info) erst nach dem vollständigen Download, mit Anzahl der
Dateien. Der Knopf steht im Abschnitt „Daten exportieren“ der Familienseite; ein eigenes
Rate-Limit gibt es nicht (das allgemeine gilt).

### Slice 32 — Backup und Restore geprüft (umgesetzt 2026-12-27, `0.8.0-slice.3`)

- Ein automatischer Rundlauf gegen das gebaute Image: Daten mit Dateien anlegen, `backup.sh` und
  `backup-files.sh`, auf frischer Datenbank `restore.sh` und `restore-files.sh`, dann Zeilen und
  Datei-Hashes vergleichen; dazu das Einspielen eines Backups der Vorgängerversion. Er ersetzt den
  Handteil früherer Release-Prüfungen; ob er in die CI kommt, entscheidet der Slice-Plan.
- README „Backup & restore“ geschärft: was zusammengehört (`CONFIG_ENCRYPTION_KEY`), Reihenfolge,
  Aufbewahrung der Backups, der Export als Weg für eine einzelne Familie.

**Umgesetzt (0.8.0-slice.3, 2026-12-27).** Entscheidungen des Autors: der Rundlauf läuft **in der CI
und lokal** (`npm run check:backup`); die Vorgängerversion kommt als **Image von ghcr.io** (die
neueste fertige Version vor der aktuellen in `CHANGELOG.md`, `--previous` übersteuert); die
Testdaten gehen **über die API** hinein; das Skript ist **TypeScript für node**
(`scripts/backup-check.ts`, reine Teile getestet in `backup-check.test.ts`). Weitere Festlegungen:
die Instanzen sind das echte `docker-compose.yml` mit einem Override (eigenes Image, ohne feste
Containernamen, Netz `172.30.249.0/24`, Port 3290), nacheinander als Projekt
`sevenbowls-backupcheck`. Familie und Einladungen legt der Rundlauf mit den Modulen des Images an
(`insertFamily`, `insertPendingUser`, `issueInvitation`), alles Weitere über die API: zwei
Mitglieder, Gerichte mit Bildern und Rezept-PDF, ein Gericht im Papierkorb, Plan, Einkaufsliste,
dazu das verschlüsselte Mail-Passwort. Verglichen werden je Tabelle Zeilenzahl und ein Hash über alle
Zeilen, die Sequenzen und die SHA-256 jeder Datei, jeweils im Wartungsmodus; die Kerntabellen
(`CORE_TABLES`) dürfen nicht leer sein. Ablauf: Vorgänger befüllen, sichern, an Ort und Stelle
aktualisieren — eine frische Instanz muss aus dem Backup **genau dasselbe** ergeben wie das Update;
dann mehr Daten, Backup der aktuellen Version, Restore auf frischer Instanz, derselbe Vergleich; danach
eine Sitzung von vor dem Backup, ein Bild Byte für Byte und das Mail-Passwort; zuletzt werden ein
abgeschnittener Dump und ein komprimiertes Archiv abgelehnt, ohne etwas zu ändern. In
`docker.yml` steht der Job `backup` vor `image`: ohne bestandenen Rundlauf wird kein Image gepusht
und `:latest` nicht bewegt; sein Build füllt den Cache, aus dem `image` baut. Damit ist der Handteil
„Restore eines Backups der Vorgängerversion“ der Release-Prüfung abgedeckt.

### Slice 33 — Betrieb hinter dem Proxy (umgesetzt 2026-12-27, `0.8.0-slice.4`)

- Erste Zielumgebung ist der VPS des Autors (1.2): Traefik-Labels für `sevenbowls.de` und
  `sevenbowls.app` (eine Domain kanonisch, die andere leitet um — `.app` erzwingt HTTPS ohnehin per
  HSTS-Preload), `/admin/` per Traefik-Middleware nur über den vorhandenen Admin-Zugang erreichbar,
  `trust proxy` passend zu Traefik.
- README aus den Betriebshinweisen (§2.14): Split-DNS-Fallstrick bei `/admin/` nur per VPN
  (Punkt 1); weitere Domains per 301 auf die kanonische `PUBLIC_URL`, dort keine Auslieferung
  (Punkt 3); „Proxy in Docker“ mit `compose.override.yaml` (`ports: !reset []`, externes
  Proxy-Netz) und `TRUST_PROXY` auf dessen Netz (Punkt 6); geprüfte Traefik-Regeln mit
  Hauptrouter, Admin-Router mit höherer Priorität und Weiterleitungs-Router, Admin-Regel
  ``Path(`/admin`) || PathPrefix(`/admin/`)`` (Punkt 7); Liste der ausgehenden Verbindungen für
  Hosts mit Egress-Firewall (Punkt 9); Version pinnen statt `latest` (Punkt 10); dazu ein
  nginx-Beispiel, das `/admin/` auf ein Netz beschränkt.
- Beispieldateien im Repo (Traefik-Labels als `compose.override.example.yaml`, ein
  nginx-Server-Block). Der Autor prüft sie auf seinem VPS; Befunde gehen vor dem Release ein.

**Umgesetzt (0.8.0-slice.4, 2026-12-27).** Entscheidungen des Autors: **`sevenbowls.app` ist
kanonisch**, `sevenbowls.de` leitet um; die Beispiele lesen ihre Werte **aus `.env`**, im Repo
stehen nur Platzhalter (`sevenbowls.example`, `.example.org`); die Regeln prüft **`npm run
check:proxy` lokal und in der CI**. Weitere Festlegungen: das Traefik-Beispiel heißt
`docker-compose.override.example.yml` (wie das schon dokumentierte `docker-compose.override.yml`
für die CA, Compose liest nur eine Override-Datei), drei Router `sevenbowls`, `sevenbowls-admin`
(Priorität 100, `ipAllowList` aus demselben `ADMIN_ALLOWED_NETWORKS` wie der Zaun der App, ohne
Wert bricht Compose ab) und `sevenbowls-redirect` (`redirectregex`, `noop@internal`); neue
Variablen `SEVENBOWLS_HOST`, `SEVENBOWLS_REDIRECT_HOST`, `PROXY_NETWORK`, `TRAEFIK_ENTRYPOINT`,
`TRAEFIK_CERTRESOLVER`. nginx-Beispiel `deploy/nginx/sevenbowls.conf` (Host-nginx, `allow`/`deny`
für `= /admin` und `/admin/`, `default_server` mit `return 444`). **Befund beim Erkunden:** Express
hängt `/admin` ohne Groß-/Kleinschreibung ein, Proxy-Regeln unterscheiden sie; `/ADMIN/…` kam also
am Proxy-Zaun vorbei in den Admin-Bereich (nicht am Zaun der App). Jetzt antwortet jede andere
Schreibweise mit 404 (`isAdminCaseVariant`, `app.ts`); im CHANGELOG als Sicherheitshinweis.
`scripts/proxy-check.ts` startet das echte `docker-compose.yml` mit dem Traefik-Beispiel
unverändert, dazu Traefik v3.8 (nur Labels dieses Projekts, ein Resolver ohne erreichbares ACME,
also das Standardzertifikat), nginx 1.30 mit dem Beispiel (nur Upstream, Admin-Netz und
Zertifikatspfade ersetzt) und zwei curl-Clients mit festen Adressen; Phase A mit abgeschaltetem
Zaun der App (der Proxy hält allein, auch gegen `/ADMIN/`, `//admin/`, `/x/../admin/`, `/%61dmin/`),
Phase B mit eingeschaltetem (der Admin-Client kommt durch, also passt `TRUST_PROXY`; ein
gefälschtes `X-Forwarded-For` hilft niemandem). Gegenprobe gegen das Image von 0.8.0-slice.3: die
drei Schreibweisen fallen auf beiden Proxys durch. In `docker.yml` steht der Job `proxy` neben
`backup` vor `image`. Der Autor prüft die Beispiele auf seinem VPS; Befunde gehen vor dem Release
ein.

### Slice 34 — Befunde vom VPS (umgesetzt 2026-12-29, `0.8.0-slice.5`)

Beim Aufsetzen von `sevenbowls.app` auf dem öffentlichen VPS (0.8.0-slice.4) fielen auf
(`Notes/sevenbowls-anforderung-admin-host.md` §4 und §6):

- Der Traefik des Autors hat **nur den File-Provider** (kein Docker-Socket, mit Absicht); die Labels
  des Beispiels bewirken dort nichts. → `deploy/traefik/sevenbowls.yml` mit denselben Regeln, als
  dritter Proxy in `check:proxy` geprüft; das Override bleibt für Netz und Port.
- `HEAD` auf eine Seite der App (`/`, `/plan`, `/admin/`) gab `404` mit der CSP von Express
  (`default-src 'none'`), weil die Auslieferung der Seiten nur `GET` bediente. → `HEAD` wie `GET`;
  ein Fall in `check:proxy`.
- Eine allgemeine Header-Middleware am Proxy schwächt die Header der App (`X-Frame-Options`,
  `Referrer-Policy`). → README: die App setzt ihre Header selbst, am Proxy höchstens HSTS.
- `DB_DATA` als Host-Ordner muss UID 70 gehören (`postgres:18-alpine`). → README, `.env.example`.

**Umgesetzt (0.8.0-slice.5, 2026-12-29).** Die Auslieferung der Seiten (`app.ts`) bedient `GET` und
`HEAD`, andere Methoden weiter nicht. `deploy/traefik/sevenbowls.yml` hat dieselben drei Router und
zwei Middlewares wie die Labels, mit den Platzhaltern des nginx-Beispiels; die Labels im Override
bleiben, ohne Docker-Provider tun sie nichts. `check:proxy` startet einen zweiten Traefik v3.8 nur mit
dem File-Provider (ohne Docker-Socket, `.4` in beiden Netzen, auch in `TRUST_PROXY`), die Datei
nur in Upstream (`app:3000`) und Admin-Netz ersetzt (`traefikFileConfig`); jeder Fall läuft durch
alle drei Proxys, dazu „HEAD on a page answers like GET“. Ergebnis 63/63 und 12/12; Gegenprobe gegen
das Image von 0.8.0-slice.4: nur der `HEAD`-Fall fällt durch, auf allen drei Proxys. README: neuer
Abschnitt „Traefik with the file provider“, Absatz „Security headers“ (keine allgemeine
Header-Middleware, höchstens HSTS mit `includeSubDomains`, für weitere Domains am Redirect-Router),
UID 70 für `DB_DATA`.

### Slice 35 — Familienlink ohne `/login` (umgesetzt 2026-12-29, `0.8.0-slice.6`)

Befund beim ersten Anmelden auf dem VPS (0.8.0-slice.5): `/f/<kürzel>` ohne `/login`, die Adresse,
die man aus dem Kopf tippt, zeigte den Anmelderahmen mit **leerer Karte**. Unter `/f/:slug` gab es nur
die Kinder `login` und `invite`, der Elternpfad passte selbst, also griff auch der allgemeine
Fallback nicht. Ebenso bei `/f/<kürzel>/` und einem Tippfehler wie `/f/<kürzel>/logn`.

**Entscheidung des Autors (2026-12-29):** weiterleiten, nicht nur eine Fehlermeldung.

**Umgesetzt (0.8.0-slice.6, 2026-12-29).** Zwei weitere Kinder unter `/f/:slug` (`''` und
`:rest(.*)*`) leiten mit `toFamilyLogin` auf `/f/<kürzel>/login`, die Query bleibt (`redirect`,
`oidc_error`). Eine unbekannte Familie sagt dort „Familie nicht gefunden“, ein angemeldetes Mitglied
der eigenen Familie geht weiter in die App (`skipOwnLogin`). Der Service Worker bleibt: der nackte
Link geht ans Netz, der Server liefert die App aus.

**Release 0.8.0** — die sechs Vorschauen als volles Release; Release-Commit 2026-12-29. Geprüft im
Produktions-Image von 0.8.0-slice.4 (2026-12-27): Upgrade einer Instanz von 0.7.0 bei offenen
Browsern, Papierkorb-Frist (Probelauf, Speichern, Löschtage, Löschen beim Neustart mit
`by=retention`), Frist für gelöschte Familien, Export (ZIP ohne Geheimnisse, `FAMILY_EXPORTED`),
`/ADMIN/` → `404`, Rückspielen einer Sicherung aus 0.7.0 auf frischer 0.8.0 mit alter Sitzung. Die
Befunde des öffentlichen VPS kamen als Slice 34 und 35; 0.8.0-slice.6 läuft dort hinter Traefik mit
File-Provider: Anmeldung über den Anbieter, Weiterleitung des Familienlinks und „Familie nicht
gefunden“ vom Autor geprüft. README: „bis 0.7.0“ beim Hinweis zu `/ADMIN/`. Veröffentlichung durch
den Autor.

## Paket Rechtstexte und Fristen (→ 0.9.0)

Rechtstexte, die ohne JavaScript lesbar sind, eine Höchstfrist für den Papierkorb und verbindliche,
versionierte Nutzungsbedingungen. Alle drei Punkte sind Pflicht für eine öffentliche Instanz. Quellen:
`Notes/sevenbowls-anforderung-rechtstexte-ohne-js.md` und
`Notes/sevenbowls-anforderung-papierkorb-hoechstfrist.md` (beide aus dem Betrieb, 2026-12-30) und
der Wunsch des Autors nach Nutzungsbedingungen bei der Registrierung.

**Entscheidungen des Autors (2026-12-30):**

- Eigenes Paket **vor** dem Admin-Host; der rückt auf 0.10.0.
- **Ohne JavaScript:** Der Server rendert den Text in die gebaute `index.html` (Weg b der
  Anforderung), Vue übernimmt beim Start. Impressum und Datenschutz zeigen „zuletzt geändert“ aus
  der Datenbank (`system_settings.updated_at`), nicht aus dem Text.
- **Nutzungsbedingungen** sind kein dritter Text wie die beiden anderen, die jeweils zum Zeitpunkt
  des Abrufs gelten, sondern ein Vertrag: **Fassungen** (Entwurf → veröffentlicht, danach
  unveränderlich), DE/EN als Markdown, mit Datum des Inkrafttretens, und eine **PDF, die der Server
  beim Veröffentlichen erzeugt**.
- **Zustimmung** per Pflicht-Häkchen bei der Selbstregistrierung **und bei jeder Einladung**.
  Gespeichert werden Nutzer, Familie, Fassung, Sprache, Zeitpunkt und Anlass.
- **Änderungen:** Ankündigung per Mail an die Familien-Admins mindestens **6 Wochen** vor dem
  Inkrafttreten (fest). Bis dahin kann man vorab zustimmen oder widersprechen. Ab dem Stichtag muss
  der Familien-Admin **aktiv** zustimmen oder widersprechen, bevor er weiterarbeitet. **Mitglieder**
  sehen nur einen Hinweis. Keine Zustimmung durch Schweigen (BGH XI ZR 26/20).
- Scheibenschnitt:
  - Slice 36 — Rechtstexte ohne JavaScript
  - Slice 37 — Höchstfrist für den Papierkorb
  - Slice 38 — Nutzungsbedingungen: Fassungen, PDF, Zustimmung
  - Slice 39 — Änderungsverfahren der Nutzungsbedingungen

### Slice 36 — Rechtstexte ohne JavaScript (umgesetzt 2026-12-30, `0.9.0-slice.1`)

Befund aus dem Betrieb: Ein Prüfwerkzeug für Impressum und Datenschutz meldete „Inhalte nur mit
JavaScript sichtbar“ und fand Angaben deshalb nicht oder falsch. Crawler, Archive und Textbrowser
sahen eine leere Seite; § 5 DDG verlangt „ständig verfügbar“.

**Umgesetzt (0.9.0-slice.1, 2026-12-30).** `spaAnswerFor` kennt die Rechtstexte (`{ legal }`), und
`legal/page.ts` beantwortet `GET`/`HEAD` auf `/impressum` und `/datenschutz` selbst. Die Sprache
kommt aus `?lang=de|en`, sonst aus `Accept-Language`, sonst Deutsch, mit Rückfall auf die andere
Sprache (`pickLegal`). Ein hinterlegter Link → `302`, ein Text → die gebaute `index.html` (einmal
gelesen) mit Titel „Impressum · Sevenbowls“, `lang`, und in `#app` Überschrift, Datum, Text und Links
zu den anderen Seiten. Fehlt der Text → Hinweis mit `404`. `Cache-Control: no-cache`,
`Vary: Accept-Language`. Gerendert mit **derselben Funktion** wie in der App: `markdown.ts` liegt
jetzt in `shared` als Unterpfad `@sevenbowls/shared/markdown`, damit `markdown-it` nicht in jedes
Bundle kommt. Daneben steht die Antwort von `GET /api/v1/legal` als `<script type="application/json"
id="sb-legal">` (Daten, kein Skript, kein `<` darin). `loadLegal` liest sie zuerst, also gibt es
keinen zweiten Abruf und kein Flackern. Die CSP bleibt unverändert, das CSS der statischen Fassung
steht in `global.css`. `LegalContent` trägt bei Texten `updatedAt`. `writeSettings` lässt
`updated_at` und `updated_by` stehen, wenn ein Wert unverändert gespeichert wird, damit das Speichern
einer ganzen Gruppe das Datum nicht verschiebt. `LEGAL_PATHS` liegt in `shared`. `check:proxy` ruft
`/impressum` mit `GET` und `HEAD` auf. README: Absatz zu den Rechtstexten und „Compression“ unter
„Behind a reverse proxy“ (der Proxy komprimiert HTML und Assets, nicht die JSON-Antworten der API).

### Slice 37 — Höchstfrist für den Papierkorb (umgesetzt 2026-12-30, `0.9.0-slice.2`)

Neue Einstellung `retention.familyTrashMax` (`off|30|90|180|365`, Vorgabe `off`). Die wirksame
Frist einer Familie ist `min(Familienwert, Höchstfrist)`, „aus“ zählt als unendlich. Der Familienwert
wird nicht überschrieben. Die Familien-API lehnt Werte darüber und „aus“ ab
(`RETENTION_ABOVE_SERVER_MAX`). Wird die Grenze gesetzt oder verkürzt, bekommen betroffene
Familien-Admins eine Mail, und es gilt eine Schonfrist von 7 Tagen. Dazu kommen ein Probelauf für den
Server-Admin, der Export mit der wirksamen Frist und eine Variante in der Datenschutz-Vorlage.

**Umgesetzt (0.9.0-slice.2, 2026-12-30).** Die Regel liegt einmal in `shared/retention.ts`:
`TrashRetentionRule` (Wahl der Familie und Grenze `{ days, from }`), `effectiveTrashRetention`,
`trashDueAt` und `withinTrashCap`. Die Grenze **beißt ab `from`** = letzte echte Änderung der
Einstellung (`system_settings.updated_at`, seit Slice 36 nur bei geändertem Wert) plus
`TRASH_MAX_GRACE_DAYS` (7). Ein Eintrag ist fällig nach den Tagen der Familie **oder** nach den
Tagen der Grenze, aber nicht vor `from`. Die eigene, kürzere Wahl der Familie wartet also nicht auf
die Schonfrist, und eine verkürzte Grenze löscht nichts vor Ablauf der 7 Tage. Dieselbe Regel steht
als SQL in `dueTrash` (`retention/trash.ts`). Lauf, Probeläufe, Papierkorb (Tag je Eintrag über
`Trash.retention`) und Export (`family.json` → `trashRetention`) nutzen sie. `readTrashCap`
(`retention/cap.ts`) liest die Grenze. Familien-API: `trashRetentionMax` in
`GET /family/settings`, `PATCH` lehnt „aus“ und Längeres mit `400 retention_above_server_max`
(`details.max`) ab. Andere Einstellungen bleiben speicherbar, auch wenn der gespeicherte Wert
darüber liegt. Die Familienseite graut diese Optionen aus (`SbChoiceChips` kann jetzt `disabled`)
und sagt, was ab wann gilt. Admin: `TrashMaxForm` in der Gruppe „Aufbewahrung“, Probelauf
`GET /admin/api/v1/settings/retention/trash-max/preview?days=` (betroffene Familien und was der erste
Lauf nach der Schonfrist löschen würde, je Familie über Savepoint). Beim Setzen oder Verkürzen geht
im Hintergrund eine Mail (`trash_max_notice`) an die Familien-Admins aktiver Familien mit „aus“ oder
einem längeren Wert, über den neuen Rundmail-Helfer `mail/broadcast.ts` (`listFamilyAdmins`,
`broadcast`), den Slice 39 wiederverwendet. Lockern oder unverändert speichern schreibt niemandem.
Abweichung vom Plan: Die Admin-Familienliste zeigt die wirksame Frist nicht; sie zeigt nur den Tag
gelöschter Familien, und Papierkorb-Inhalte sieht der Server-Admin ohnehin nicht.

### Slice 38 — Nutzungsbedingungen: Fassungen, PDF, Zustimmung (umgesetzt 2026-12-30, `0.9.0-slice.3`)

Tabellen `terms_versions` (Fassung, Texte DE/EN, Zusammenfassung, Inkrafttreten, Veröffentlichung,
PDFs; ein Trigger verbietet das Ändern veröffentlichter Fassungen) und `terms_decisions`. Fassung 1
darf sofort gelten, jede weitere frühestens 6 Wochen nach dem Veröffentlichen. Die PDF erzeugt der
Server mit `pdfkit` und den Schriften der App. Öffentlich: `/nutzungsbedingungen` (vorgerendert wie
Slice 36) mit Archiv und PDFs. Im Admin-Bereich: Entwurf, Vorschau, Veröffentlichen. Pflicht-Häkchen
bei Registrierung und Einladung (lokal und OIDC), `409 TERMS_CHANGED` bei veralteter Fassung. Ohne
gültige Fassung gibt es keine Selbstregistrierung; Einladungen laufen dann wie bisher (Home-Lab).

**Umgesetzt (0.9.0-slice.3, 2026-12-30).** Migration `025-terms.ts`: `terms_versions` (höchstens ein
Entwurf über einen Teilindex; der Trigger `terms_versions_keep_published` weist `UPDATE`/`DELETE`
veröffentlichter Zeilen ab, auch für den Eigentümer; `published_by` ohne Fremdschlüssel, weil die
Zeile nie mehr geändert wird) und `terms_decisions` (eindeutig je Nutzer und Fassung, mit Familie
und Nutzer per `CASCADE` gelöscht). `registrations` merkt sich Fassung, Sprache und Zeitpunkt der
Zustimmung; aufgezeichnet wird beim Bestätigen, mit dem Zeitpunkt der Anfrage. Beide Tabellen stehen
in `INSTANCE_TABLES`, `terms_decisions` im Export der Familie. Stichtage zählen in Berliner Tagen
(`shared/terms.ts`: `earliestTermsDay`, `termsEffectiveAt`): Fassung 1 ab heute (dann sofort),
jede weitere frühestens am 43. Tag, also nach sechs vollen Wochen ab dem Tag nach der Ankündigung,
und nur mit Zusammenfassung. Öffentlich: `GET /api/v1/terms`, `/terms/:version`,
`/terms/:version/pdf?lang=` (Rückfall auf die andere Sprache, `immutable`, PDF-CSP), dazu die
vorgerenderte Seite `/nutzungsbedingungen` mit `?fassung=N` und JSON-Block `sb-terms`. Impressum und
Datenschutz verlinken sie im statischen Teil, sobald es eine Fassung gibt. Admin:
`/admin/api/v1/terms` (Entwurf speichern und verwerfen, PDF-Vorschau aus dem Formular,
Veröffentlichen mit `400 terms_notice_too_short` und `details.earliest`, `409 terms_no_draft`),
Audit `ADMIN_TERMS_PUBLISHED`, Seite `/admin/terms` mit den Vorlagen `terms-de.md`/`terms-en.md`.
Zustimmung: `RegistrationInput.terms`, `POST /auth/invitation/accept` mit `terms`, OIDC-Start mit
Einladung trägt sie im Flow-Cookie (`tv`/`tl`/`ta`) und zeichnet beim Rückweg auf. Wird zwischen
Start und Rückweg erstmals eine Fassung gültig, endet der Rückweg mit `terms_changed`, ohne etwas zu
verknüpfen. `requireTermsConsent` antwortet bei fehlender oder veralteter Fassung mit
`409 terms_changed` und `details.version`, die Formulare laden dann neu und fragen erneut.
Abweichungen vom Plan: Die PDF nutzt die Standardschrift Helvetica statt Lora/Nunito Sans, weil die
Schriften der App nur als woff2 im Web-Build liegen und pdfkit TTF braucht; ein eigener kleiner
Zeilenumbruch ersetzt pdfkits `continued`-Text, der an Stilwechseln falsch umbrach. Ohne Häkchen
bleibt der Knopf aktiv und das Formular nennt den Fehler am Kästchen, wie bei den anderen Feldern.

### Slice 39 — Änderungsverfahren der Nutzungsbedingungen (umgesetzt 2026-12-30, `0.9.0-slice.4`)

Rundmail an die Familien-Admins mit PDF im Anhang. In den Familieneinstellungen kann man vorab
zustimmen oder widersprechen. Ab dem Stichtag sperrt ein Gate den Familien-Admin
(`403 TERMS_PENDING`, Auth, Rechtstexte, Export und Profil ausgenommen), bis er entscheidet.
Mitglieder sehen ein Banner. Ein Widerspruch geht per Mail an die Server-Admins; die Kündigung nach
den Bedingungen ist ein bewusster Schritt des Betreibers. Die Admin-Übersicht zeigt den Stand je
Familie.

**Umgesetzt (0.9.0-slice.4, 2026-12-30).** Die Antwort gilt für die **Familie**: gespeichert wird
sie je Person in `terms_decisions` (Kontext `family` vorab, `gate` ab dem Stichtag), es zählt die
jüngste Antwort eines heutigen Familien-Admins der Familie. Die Zustimmung eines Mitglieds bei
seiner Einladung ist seine eigene, keine Antwort der Familie. Eine Zustimmung ist endgültig
(`409 terms_already_accepted` für einen späteren Widerspruch); ein Widerspruch lässt sich jederzeit
in eine Zustimmung wandeln. Das Gate steckt in der Abfrage, die jede Anfrage ohnehin macht
(`findSessionUser`, Spalte `terms_pending`), und in `requireAuth` (`terms/gate.ts`): offen bleiben
`/auth`, `/me`, `/sessions`, `/passkeys`, `/legal`, `/terms`, `/family/terms` und `/family/export`.
Der Routentest schreibt die offenen Routen aus. Jede Sitzungsantwort trägt `terms`
(`FamilyTermsStatus`: gültige und angekündigte Fassung mit Antwort der Familie und eigener
Zustimmung); die App führt mit `isTermsPending` zur Seite `/family/terms`, auch wenn die API
unterwegs `403 terms_pending` meldet. Diese eine Seite ist Gate, Ziel des Mail-Links und der Karte
„Nutzungsbedingungen“ auf der Familienseite (dort Stand und Link statt eigener Knöpfe). Am Gate
bleiben Export und Profil (Abmelden) erreichbar. Neu gegenüber dem Plan: Solange eine Fassung
angekündigt ist, wird keine weitere veröffentlicht (`409 terms_already_announced`), damit jede
Familie eine Änderung nach der anderen beantwortet. Fassung 1 schickt die Mail „Es gibt jetzt
Nutzungsbedingungen“; gilt sie sofort, fragt das Gate bestehende Familien-Admins bei der nächsten
Anfrage. Der Hinweis über der App: Familien-Admins sehen die angekündigte, noch offene Fassung,
Mitglieder und Kinder eine gültige Fassung, der sie nicht selbst zugestimmt haben; geschlossen
bleibt er auf dem Gerät je Fassung zu. Mail-Zwecke `terms_notice` und `terms_objection`, Audit
`FAMILY_TERMS_DECIDED`.

**Release 0.9.0** — die vier Vorschauen als volles Release; Release-Commit 2026-12-30. Geprüft:
`npm run check:backup` gegen das Produktions-Image (Stand 0.9.0-slice.4, Code wie 0.9.0): eine
Instanz von 0.8.0 an Ort und Stelle aktualisiert (Migration 025), ihre Sicherung auf frischer 0.9.0
gleich bis auf die Zeile, Sicherung und Rückspielen der neuen Version, Sitzung, Bild und
verschlüsselte Einstellung danach intakt, kaputte Sicherungen abgewiesen. Gate, Ankündigung,
Widerspruch und Admin-Liste mit dem gebauten Server und Playwright (Slice 39). CHANGELOG mit
Upgrade-Hinweis: Selbstregistrierung erst wieder mit gültiger Fassung der Nutzungsbedingungen.
Beispiel für `SEVENBOWLS_VERSION` in README und `.env.example` auf 0.9.0. Veröffentlichung durch den
Autor.

## Paket Admin-Host (→ 0.10.0)

Anforderung aus dem Betrieb: `Notes/sevenbowls-anforderung-admin-host.md` (2026-12-29). Ein
optionaler eigener Host für den Admin-Bereich (`ADMIN_URL`, z. B. `admin.sevenbowls.app`), dessen
Name im DNS auf eine VPN-Adresse zeigt: Split-DNS entfällt, die App bleibt für alle unter
`PUBLIC_URL`; ohne `ADMIN_URL` alles wie bisher.

**Entscheidung des Autors (2026-12-29):** eigenes Paket nach 0.8.0. Es löst §2.14 Punkt 1 („kein
eigener Admin-Hostname“) ab: die RP-ID der Passkeys bleibt der Host von `PUBLIC_URL`, der Admin-Host
muss derselbe oder eine Subdomain sein, also gelten vorhandene Admin-Passkeys weiter; nur der
erwartete Origin der Admin-Zeremonien wird `ADMIN_URL`.

Offen bis zur Planung des Pakets (Anmerkungen zur Anforderung):
- kein Präfix `__Host-`: es verlangt `Path=/`, die Cookies hängen bewusst an engen Pfaden; host-only
  ohne `Domain` trennt die Hosts schon;
- der Host entscheidet nur über den Admin-Bereich, nicht „unbekannter Host → 404“ überall:
  Healthcheck (`localhost`), Skripte und Home-Labs per IP schicken andere Namen;
- der rohe `Host`-Header, nicht `req.hostname` (mit `TRUST_PROXY` liest Express dort
  `X-Forwarded-Host`);
- der Admin-Name ist nicht geheim (öffentliches DNS, CT-Logs bei einem öffentlichen Zertifikat);
  der Schutz bleiben Tunnel und die zwei Zäune.

**Entscheidungen des Autors (2026-12-30):**

- Nur der Admin-Bereich richtet sich nach dem Host. Mit `ADMIN_URL` antwortet `/admin/…` nur, wenn der
  rohe `Host`-Header der Admin-Host ist. Der Admin-Host liefert nur `/admin/…`. Jeder andere Host
  (`PUBLIC_URL`, `localhost` des Healthchecks, eine IP im Home-Lab) bekommt die Familien-App wie bisher,
  und `/admin…` gibt dort `404`, ohne Weiterleitung und ohne Audit.
- Auf dem Admin-Host leitet nur `/` mit `308` auf `/admin/` weiter, alles andere gibt `404`.
- Kein Präfix `__Host-`: Es verlangt `Path=/`. Die Cookies bleiben host-only und an ihre engen Pfade
  gebunden.
- Zwei Scheiben: Slice 40 baut die App, Slice 41 Proxy-Beispiele, `check:proxy`, README und die
  Schritte für bestehende Instanzen.

### Slice 40 — Admin-Bereich unter `ADMIN_URL` (umgesetzt 2026-12-30, `0.10.0-slice.1`)

**Umgesetzt (0.10.0-slice.1, 2026-12-30).**

- **Konfiguration:** `ADMIN_URL` ist optional und hat dieselbe Form wie `PUBLIC_URL`. Beim Start bricht
  die App ab, wenn das Schema ein anderes ist oder der Host keine echte Subdomain des `PUBLIC_URL`-Hosts
  ist. Dazu zählen auch derselbe Host und ein `PUBLIC_URL`, das eine IP ist. `config.adminUrl` gilt
  immer (Vorgabe `publicUrl`). `config.adminHost` ist `null` ohne `ADMIN_URL`.
- **Passkeys:** `config.webAuthn` hat `rpId`, `familyOrigin` und `adminOrigin`.
  `adminParty`/`familyParty` (`passkeys/webauthn.ts`) geben jeder Welt ihren Origin.
- **Routing:** `lib/admin-host.ts` liest `req.headers.host` (Kleinbuchstaben, ohne Port und ohne Punkt am
  Ende). Es sitzt in `createApp` vor dem Admin-Gate und vor jeder Route, auch vor `/api/v1/version`.
- **Admin-OIDC und Links:** Der Redirect, die Einstellungsseite (`oidcViews` mit einem Origin je
  Konfiguration), die Admin-Einladung, `admin-create.sh`/`admin-recover.sh` und die Admin-Hinweise auf
  `/admin/families/:id` kommen aus `adminUrl`.
- **Admin-Bundle:** Der Server legt einen JSON-Block `sb-admin-instance` mit `publicUrl`, den
  Rechtstexten und der Version (`VersionInfo` bekommt einen eigenen Loader) in die Admin-Seite
  (`admin/page.ts`). Die Einstellungen liefern die Rechtstexte mit
  (`SettingsSnapshot.legal`). Damit fragt das Admin-Bundle die Familien-API nicht mehr (`reloadLegal`
  und `reloadTerms` fallen weg). Ohne Block, also im Vite-Dev, nimmt es den eigenen Origin und
  `/api/v1/legal` wie bisher. Die Links in die App sind absolut zu `publicUrl`. Das Admin-Build
  bekommt ein eigenes `/admin/favicon.svg`.
- **Start und Doku:** Die Startzeile nennt den Admin-Host. `ADMIN_URL` steht in `docker-compose.yml`,
  `.env.example` und `DEV.md`. Im Vite-Dev gibt es den Admin-Host nicht, weil `changeOrigin` den Host
  umschreibt.
- **Geprüft im Produktions-Image:** zuerst ohne `ADMIN_URL` einen Admin mit `admin-create.sh` und
  virtuellem Passkey angelegt, dann mit `ADMIN_URL` neu gestartet. Die Namen waren
  `sevenbowls.test`/`admin.sevenbowls.test:8443` hinter einem kleinen TLS-Proxy. Mit
  `admin.localhost` geht es nicht, weil Chromium `localhost` dort nicht als RP-ID nimmt.
  - Der alte Passkey meldet sich auf dem Admin-Host an.
  - Das Admin-Cookie gilt nur für den Admin-Host.
  - `/admin/` auf `PUBLIC_URL` gibt `404`. Auf dem Admin-Host leitet `/` mit `308` weiter, `/plan` und
    `/api/v1/version` geben `404`.
  - Die Footer-Links zeigen auf `PUBLIC_URL`, das Favicon kommt, es gibt keine CSP-Fehler.
  - Die Prüfung fand, dass die Versionszeile `/api/v1/version` fragte. Behoben über den Block.

### Slice 41 — Proxy-Beispiele und README für den Admin-Host (umgesetzt 2026-12-31, `0.10.0-slice.2`)

**Umgesetzt (0.10.0-slice.2, 2026-12-31).** Entscheidungen des Autors:

- Je Proxy gibt es eine eigene, vollständige Datei für den Admin-Host. Die bisherigen Dateien bleiben.
- `check:proxy` prüft mit `ADMIN_URL` nur das Routing. Passkey-Origin, Cookie ohne `Domain` und
  OIDC-Rücksprung decken die Integrationstests und die Image-Prüfung aus Slice 40 ab.

Was gebaut ist:

- **Beispiele:** `docker-compose.override.admin-host.example.yml` (neue Pflichtvariable
  `SEVENBOWLS_ADMIN_HOST`), `deploy/traefik/sevenbowls-admin-host.yml`,
  `deploy/nginx/sevenbowls-admin-host.conf`.
  - Der Haupt-Host hat keine Admin-Regel mehr. `/admin…` beantwortet dort die App mit 404.
  - Der Admin-Router nimmt den ganzen Admin-Host (`Host(admin)` bzw. ein eigener `server`-Block mit
    `allow`/`deny`) hinter der Allowlist. Den Rest (`/` → 308, sonst 404) regelt die App.
  - Der Admin-Host hat keinen Zertifikats-Resolver (`tls: {}` bzw. `tls=true`). Das Zertifikat kommt
    von der eigenen CA (`tls.certificates`, auskommentiert) oder per DNS-01.
- **`check:proxy`:** Nach A und B laufen zwei neue Phasen mit `ADMIN_URL=https://admin.sevenbowls.example`
  und den Admin-Host-Dateien (`EXAMPLES`, `Run.variant`, `restartApp`).
  - **C**, Zaun der App aus:
    - Der Admin-Host ist von außen 403, auf jedem Pfad.
    - Aus dem Admin-Netz gilt dort: `/` → 308 `/admin/`, Admin-Bereich und OIDC-Callback (302
      `?oidc_error=flow_invalid`) von der App, `/plan` und `/api/v1/version` 404, HTTP → HTTPS.
    - Auf dem Haupt-Host sind die Admin-Pfade für beide Clients die 404 der App.
  - **D**, Zaun an: dieselben drei Fälle mit gefälschtem `X-Forwarded-For` wie in B, auf dem Admin-Host.
  - Ergebnis: 69/69, 12/12, 96/96, 12/12.
  - **Befund:** nginx wählt die `location` nach dem bereinigten Pfad, reicht ihn aber wie geschrieben
    weiter. Ohne Admin-Location antwortet die App auf `//admin/`, `/x/../admin/` und `/%61dmin/` mit
    der Seite der Familien-App (200). Das ist nie der Admin-Bereich, deshalb verlangt der Fall dort
    nur `adminArea: false`.
  - **Gegenproben:** Mit der alten Admin-Regel im File-Beispiel fallen nur dessen Fälle durch (C 81/96,
    D 9/12). Mit dem Image von 0.9.0 bestehen A und B, C fällt mit 63/96 durch und D mit 9/12.
- **README:** neuer Abschnitt „On a host of its own (`ADMIN_URL`)“ unter „Admin area“ mit Subdomain,
  Passkeys, Host-Header, DNS auf die VPN-Adresse, Name nicht geheim, Zertifikat (HTTP-01 geht nicht,
  DNS-01 oder eigene CA, HSTS-Preload) und Redirect-URI. „Locked out?“ nennt beide Wege, der Satz
  „a second host name … does not work“ ist weg. Jeder Proxy-Abschnitt nennt seine Admin-Host-Datei.
- **CHANGELOG:** die Schritte „Moving an existing instance to an admin host“.

**Release 0.10.0** — die zwei Vorschauen als volles Release; Release-Commit 2026-12-31. Geprüft:
`npm run check:backup` gegen das Produktions-Image (Stand 0.10.0-slice.2, Code wie 0.10.0): eine
Instanz von 0.9.0 an Ort und Stelle aktualisiert (keine Migration), ihre Sicherung auf frischer
0.10.0 gleich bis auf die Zeile, Sicherung und Rückspielen der neuen Version, Sitzung, Bild und
verschlüsselte Einstellung danach intakt, kaputte Sicherungen abgewiesen. Admin-Host im Image mit
Passkey und Playwright (Slice 40), Proxy-Beispiele mit `check:proxy` (Slice 41). CHANGELOG mit
Upgrade-Hinweis: ohne `ADMIN_URL` ändert sich nichts. Beispiel für `SEVENBOWLS_VERSION` in README und
`.env.example` auf 0.10.0. Veröffentlichung durch den Autor.

## Paket Backlog (→ 0.11.0)

**Entscheidung des Autors (2026-12-31):** Nach 0.10.0 kommen die fünf Punkte des Backlogs in ein
gemeinsames Paket. Jede Scheibe ist eine `0.11.0-slice.N`-Vorschau. Die Reihenfolge beginnt mit den
Vorgabe-Zutaten, weil ein mitgelieferter Bildersatz für die Zutaten auf sie aufbauen kann:

1. Vorgabe-Zutaten (Slice 42)
2. Seite „nicht gefunden“ für Browser (Slice 43, eingeschoben 2026-12-31)
3. Bilder für die Zutaten (Slice 44)
4. Fotos für die Zutaten, wo es gute freie gibt (Slice 45, eingeschoben 2026-12-31)
5. Platzhalterbild für Gerichte ohne Bild
6. Profilbild und Profilfarbe
7. Rezept teilen

**Seite „nicht gefunden“ für Browser** (Hinweis des Autors vom Betrieb auf `sevenbowls.app`,
2026-12-31): Wer außerhalb des Tunnels `https://sevenbowls.app/admin/` oder einen anderen Pfad mit
`/admin` aufruft, bekommt das rohe JSON `{"error":{"code":"not_found",…}}`. Der 404 selbst ist richtig
(Slice 40: kein Hinweis auf den Admin-Host). Nur die Darstellung passt nicht für Menschen. Andere
unbekannte Pfade bekommen die App, die zur Anmeldung oder nach `/welcome` weiterleitet.
- Vorschlag: Ein Aufruf, der HTML will (`Accept: text/html`, kein `/api/…`), bekommt eine schlichte,
  serverseitig gerenderte Seite „Seite nicht gefunden“ mit Status `404`, in der Sprache des Browsers
  und mit einem Link zur Startseite. API-Aufrufe behalten das JSON.
- Offen: ob die Seite auch für `/admin…` auf dem Admin-Host gilt und für `ADMIN_ENABLED=false` sowie
  die Adress-Sperre (`ADMIN_ALLOWED_NETWORKS`), damit alle 404 gleich aussehen; dass sie nichts über
  den Admin-Bereich verrät; CSP ohne Inline-Stil (wie die Rechtstexte aus Slice 36).

Seit 0.10.0 läuft die offizielle Instanz `sevenbowls.app` mit echten Familien (Nutzungsbedingungen,
Impressum und Datenschutz in beiden Sprachen aktiv, 2026-12-31). Neues muss deshalb auch für
bestehende Familien taugen, nicht nur für neue.

### Slice 44 — Bilder für die Zutaten (umgesetzt 2026-12-31, `0.11.0-slice.3`)

**Entscheidungen des Autors (2026-12-31):**

- **Mitgelieferter Satz, Symbol als Ersatz:** keine Uploads, also nichts Neues für Dateispeicher,
  Export, Papierkorb oder Backup. Ohne Bild zeigt eine Zutat das Symbol ihrer Warengruppe in deren
  Farbe.
- **Fotos, wo es gute gibt, sonst Emoji.** Pixabay scheidet aus: Seine Bedingungen (Stand
  20.10.2026) verbieten, Bilder im Wesentlichen unverändert weiterzugeben („Standalone“, §5;
  Verkleinern und Zuschneiden zählen dazu), und das massenhafte Kopieren (§8). Ein Repo und ein
  Image mit den Dateien wären genau das. Es geht nur, was nachweislich CC0 oder gemeinfrei ist
  (Pixabay vor dem 9.1.2019, Wikimedia Commons, Openverse). Diese Scheibe baut den Mechanismus mit
  Noto Emoji. Slice 45 ersetzt einzelne Bilder unter demselben Namen durch Fotos, nachdem der
  Autor die Auswahl gesehen hat.
- **Überall, wo Zutaten stehen:** Zutaten-Seite, Zutatenliste im Gericht, Einkaufsliste (auch „aus dem
  Plan“), Kühlschrank (Chips und Koch-Dialog).
- **Bestand nach Namen:** Die Migration gibt den Zutaten, die es schon gibt, das Bild ihres Namens.
- **Eigene Auswahl** aus dem Satz, auch für selbst angelegte Zutaten, und „kein Bild“.

**Umgesetzt (0.11.0-slice.3, 2026-12-31).**

- **Bildersatz:** `INGREDIENT_PICTURES` in `@sevenbowls/shared` umfasst 68 Namen (Gemüse, Obst,
  Backwaren, Milchprodukte, Fleisch und Fisch, Vorrat, Getränke). Ein Bild kann für mehrere Zutaten
  stehen, `cheese` etwa für Parmesan, Feta und Reibekäse.
  - Die Quellen liegen unter `scripts/ingredient-pictures/sources/`. Die Noto-SVGs sind aus
    `2D/svg` und auf einen Commit festgelegt. Seit dem Umbau des Repos (September 2026) trägt der
    Stamm die OFL. Der Ordner `2D/svg` hat aber eine eigene Apache-2.0-Lizenz, und die README nennt
    die Bilder Apache 2.0.
  - `manifest.json` nennt je Bild Datei, Quelle, Urheber und Lizenz. Ein Test lässt nur Apache-2.0,
    CC0-1.0 und „Public domain“ zu und hält Manifest, Quellen, Ausgabe und die gemeinsame Liste
    zusammen.
  - `node scripts/ingredient-pictures/build.ts` schreibt quadratische WebP-Dateien mit 160 px nach
    `apps/web/src/assets/ingredient-pictures/`, zusammen etwa 240 KB. Die Ausgabe ist eingecheckt.
  - Die Lizenz liegt unter `apps/web/public/third-party/noto-emoji/` und geht so mit ins Image.
    Die README hat einen Bildnachweis.
- **Kein `data:`-Bild:** Vite hätte Dateien unter 4 KB als `data:`-URL eingebettet, und die CSP
  (`img-src 'self'`) hätte sie blockiert. Die Bilder werden deshalb mit `?url&no-inline` geladen;
  ein Test hält das fest. Der Service Worker hat sie im Precache (`webp` in `globPatterns`).
- **Datenmodell:** Migration 026 fügt `ingredients.picture` hinzu.
  - Bewusst ohne Liste im CHECK, nur mit dem Format: Der Satz kann sich ohne Migration ändern, und
    ein Name, den er nicht mehr hat, gilt beim Lesen als „kein Bild“ (`knownIngredientPicture`).
  - Die Zuordnung Name → Bild steht festgeschrieben in der Migration.
- **Zuordnung nach Namen:** `pictureForName(name, locale)` vergleicht in JavaScript, getrimmt und
  ohne Groß-/Kleinschreibung, in beiden Sprachen. Die Sprache der Familie geht vor, denn „Paprika“
  ist auf Deutsch das Gemüse und auf Englisch das Gewürz.
  - Das gilt beim Anlegen ohne Angabe (`POST /ingredients`), für den Grundstock und das Nachtragen
    der Vorgaben (`DEFAULT_PICTURES`, 73 der 86 Vorgaben haben eines) und in der Migration.
  - Wo der Satz nichts Passendes hat, gibt es kein Ersatzbild, also keine Kastanie für Muskatnuss.
  - Umbenennen ändert das Bild nicht.
- **API:** `picture` steht in `Ingredient` und `DefaultIngredient`. `POST` und `PATCH` nehmen einen
  Namen des Satzes oder `null`. Gerichtszeilen (`DishLine`) bringen `picture` und `category`
  (Farbe und Symbol) mit, denn die Gerichtsansicht lädt den Katalog erst beim Bearbeiten.
- **Oberfläche:**
  - `SbIngredientPicture` zeigt das Bild auf einer runden Kachel, sonst das Symbol der Warengruppe.
    Es ist immer `aria-hidden`, weil der Name daneben steht.
  - `SbCheckItem` und `BuyRow` haben einen Slot `picture`.
  - Die Auswahl im Zutaten-Dialog ist eine Radiogruppe aus nativen Radios (Pfeiltasten,
    Screenreader), mit Suche nach dem Bildnamen in der Sprache der Familie, „Kein Bild“ und beim
    Anlegen „Passend zum Namen“.
  - Kühlschrank und „aus dem Plan“ laden dafür zusätzlich Warengruppen bzw. Katalog.
- **Sichtprüfung:** Sie fand zwei Fehler, beide vor dem Commit behoben. Die Gerichtsansicht zeigte
  leere Kreise, behoben durch `picture`/`category` in der Zeile. Im scrollenden Raster der Auswahl
  wurden die Zeilen auf `min-height` gestaucht und verschluckten die Namen, behoben durch
  `grid-auto-rows: max-content`.

### Slice 43 — Seite „nicht gefunden“ für Browser (umgesetzt 2026-12-31, `0.11.0-slice.2`)

**Entscheidungen des Autors (2026-12-31):**

- **Alle 404 gleich:** Groß-/Kleinschreibung von `/admin`, Host-Tor (`ADMIN_URL`), Admin-Tor
  (`ADMIN_ENABLED=false`, `ADMIN_ALLOWED_NETWORKS`), `/administrator` und eine fehlende Admin-Build
  laufen alle über `sendNotFound`. Eine abgewiesene Adresse sieht Byte für Byte dasselbe wie ein
  unbekannter Pfad.
- **Eigenständige Seite mit eigener CSP:** Sie hat kein Skript und braucht keine Datei der
  Web-Build. Es gibt einen `<style>`-Block, den nur sein `sha256` in einer eigenen CSP erlaubt
  (`default-src 'none'`). So funktioniert sie auch auf dem Admin-Host, der keine Dateien der
  Familien-App ausliefert.
- **Link nach `PUBLIC_URL`**, auch vom Admin-Host aus.

**Umgesetzt (0.11.0-slice.2, 2026-12-31).** `apps/api/src/lib/not-found-page.ts` baut die Seite auf
Deutsch oder Englisch (`?lang=`, dann Accept-Language, wie die Rechtstexte). `sendNotFound(req, res)`
liefert sie, wenn `req.accepts(['json','html'])` HTML ergibt und der volle Pfad (`originalUrl`, nicht
das unter einem Mount relative `req.path`) nicht unter `/api/` oder `/admin/api/` liegt. Sonst kommt
das JSON wie bisher. Die Antwort hat `Cache-Control: no-store` und `Vary: Accept, Accept-Language`.
Das Admin-Tor setzt seine CSP und `X-Robots-Tag` erst nach dem Durchlass, deshalb trägt die
404-Seite keine Spur des Admin-Bereichs. Unbekannte Pfade der Familien-App bekommen weiter die App.

### Slice 42 — Vorgabe-Zutaten (umgesetzt 2026-12-31, `0.11.0-slice.1`)

**Entscheidungen des Autors (2026-12-31):**

- **Namen in der Sprache der Familie**, keine Vorgabe-Schlüssel: Der Grundstock wird als gewöhnliche
  Zutaten mit Namen angelegt. Es gibt keine Schema-Änderung, und Suche, Einkaufsliste, Kühlschrank
  und Export bleiben, wie sie sind. Wechselt die Familie später die Sprache, bleiben die Namen.
- **Umfang etwa 80:** gängige Grundzutaten ohne Haushalt und Hygiene. Es sind 86 geworden, in
  `apps/api/src/catalog/default-ingredients.ts`, je mit Warengruppe und Standardeinheit.
- **Nachtragen mit Auswahl:** Auf der Zutaten-Seite öffnet „Vorgaben ergänzen“ (mit `dishes.write`)
  einen Dialog mit den fehlenden Vorgaben, nach Warengruppe und alle gewählt.

**Umgesetzt (0.11.0-slice.1, 2026-12-31).** `insertFamily` legt nach den Warengruppen den Grundstock
in der Familiensprache an (`seedFamilyIngredients`). Das gilt für Admin und Selbstregistrierung, nicht
aber für das Test-Harness; die Dev-Seed-Familien bekommen ihn, solange sie keine Zutat haben.
`GET /api/v1/ingredients/defaults` nennt, was fehlt. `POST` mit `{ keys }` legt die gewählten an und
meldet `{ added }`. Ein Schlüssel nennt einen Eintrag nur zwischen App und API und wird nie
gespeichert. Ein Name, den die Familie hat, gilt als vorhanden, gleich in welcher Schreibweise und
auch im Papierkorb: Was jemand gelöscht hat, kommt nicht wieder. Verglichen wird in JavaScript, weil
`lower()` der Datenbank je nach Sortierfolge nur ASCII kennt. Die Abfragen filtern selbst nach
`family_id`, statt sich auf RLS zu verlassen. Die Sichtprüfung hat gezeigt, warum: Der Dev-Seed und
Skripte laufen als Eigentümer, den RLS nicht bremst, und dort zählten die Namen fremder Familien mit. Fehlt die Warengruppe, kommt die Zutat
nach „Sonstiges“. Gewürze sind ausdrücklich „immer da“, auch dort. Im Dialog dient `BuyRow` (wie beim
Einkauf aus dem Plan) als Zeile, nicht `SbCheckItem`: Das streicht Gewähltes durch.

## Weg zu 1.0.0

Sicherheits-Review und Code-Review (eigene Akten wie in eunomia), Befunde in Scheiben abarbeiten,
Betrieb mit echten Daten; dann entscheidet der Autor über 1.0.0.

- **Backlog — Öffentliche Startseite** (2026-12-19, **Pflicht für 1.0.0**): die Startseite soll von
  Suchmaschinen gut gefunden und indexiert werden. Wunsch des Autors: eine kleine Rubrik, die das
  Projekt erklärt, der Link zum GitHub-Repository, die Einladung, es im eigenen Home-Lab zu betreiben
  **oder** direkt eine Familie auf der offiziellen Instanz zu registrieren, vielleicht dazu ein paar
  Screenshots zum Kennenlernen.
  - Ausgangslage: `/` leitet heute nur weiter (Wochenplan, Anmeldung oder `/welcome`), und das HTML
    ist bis zum Start der App leer, ohne Beschreibung, `robots.txt` oder Sitemap.
  - Zu bedenken: Inhalt schon im ausgelieferten HTML statt erst per JavaScript; Titel, Beschreibung,
    Open Graph, kanonische Adresse (`sevenbowls.de`/`.app`), Sitemap und `robots.txt`; Deutsch und
    Englisch unter eigenen Adressen mit `hreflang`; Familien- und Anmeldeseiten nicht indexieren;
    Screenshots nur aus einer erfundenen Familie; Angemeldete kommen weiter direkt zum Wochenplan.
  - Offen: Vorschlag, die Seite je Instanz schaltbar zu machen (Vorgabe aus), damit ein Home-Lab
    nicht für Sevenbowls wirbt und nicht in Suchmaschinen landet; wie sie sich zu `/welcome` und zur
    Standard-Familie verhält.

## Ausblick (nicht Teil dieser Slices)

Nativer Android-Client (Refresh-Token im Body, ggf. Push), gepflegter Vorrat, Zutaten-Import von
Rezeptseiten, S3-Speicher, je Familie einstellbare Vorschlagsgewichte, Update-Check gegen
GitHub-Releases, Nährwerte/Portionen umrechnen.
