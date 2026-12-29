# Anforderung für 1.0.0: Admin-Bereich unter eigenem Hostnamen (`ADMIN_URL`)

Stand: 29.12.2026 · aus dem Betrieb auf nextgen (sevenbowls.app, 0.8.0-slice.4)

## 1 Ausgangslage und Problem

Der Admin-Bereich liegt unter `/admin/` auf demselben Host wie die App (`PUBLIC_URL`). Der Reverse
Proxy gibt ihn nur für das VPN frei (`ADMIN_ALLOWED_NETWORKS`, auf nextgen `10.10.0.0/27,
10.10.1.0/27`). Das funktioniert, hat aber eine Folge, die das README unter „Only over a VPN, and
locked out?“ selbst beschreibt:

- Ein VPN-Client löst `sevenbowls.app` öffentlich auf und erreicht den Server mit seiner öffentlichen
  Adresse am Tunnel vorbei → `403`.
- Abhilfe heute ist **Split-DNS**: Hosts-Eintrag oder DNS-Rewrite `sevenbowls.app → 10.10.0.1`.
  Damit läuft auf diesem Gerät aber die **ganze App** über den Tunnel. Ohne Tunnel ist sevenbowls
  auf dem Admin-Gerät nicht erreichbar, auch der Familienbereich nicht. Ein DNS-Rewrite im Heimnetz
  zwingt zusätzlich alle Familiengeräte zu Hause über den Tunnel.

Bei allen anderen Diensten auf nextgen (Authentik, Stalwart, Vaultwarden) lösen wir das mit einem
**eigenen Admin-Hostnamen**: `*.admin.zoeller.me` steht im öffentlichen DNS auf der Tunneladresse
`10.10.0.1`. Diese Namen erreicht man nur durch den Tunnel, und zwar ohne Split-DNS. Die
öffentlichen Namen bleiben für alle normal erreichbar.

Für sevenbowls geht das heute nicht, weil Passkeys, Cookies und OIDC-Rücksprünge an den einen
Host aus `PUBLIC_URL` gebunden sind (README: „a second host name for the admin area does not
work“).

## 2 Ziel

Optional einen eigenen Host für den Admin-Bereich konfigurieren können, z. B.
`ADMIN_URL=https://admin.sevenbowls.app`. Dann:

- Die App für Familien bleibt unter `PUBLIC_URL` für alle erreichbar, von überall und ohne Tunnel.
- Der Admin-Bereich liegt **nur** unter `ADMIN_URL`. Der Betreiber kann den Namen im DNS auf eine
  VPN-Adresse zeigen lassen, so dass er nur durch den Tunnel erreichbar ist. Split-DNS entfällt.
- Ohne `ADMIN_URL` verhält sich alles **genau wie bisher** (rückwärtskompatibel, Home-Lab-Betrieb
  unverändert).

## 3 Anforderungen

### 3.1 Konfiguration

- Neue optionale Variable `ADMIN_URL` (Schema + Host, ohne Pfad, wie `PUBLIC_URL`), auch in
  `docker-compose.yml` und `.env.example` dokumentiert.
- **Start-Prüfung:** Der Host von `ADMIN_URL` muss der Host von `PUBLIC_URL` sein oder eine
  Subdomain davon (`admin.sevenbowls.app` zu `sevenbowls.app`). Sonst Abbruch mit klarer Meldung,
  weil die Passkeys sonst nicht passen (3.2).
- Die Start-Ausgabe nennt den Admin-Host, wie heute „Admin area /admin/ open to: …“.

### 3.2 Passkeys (WebAuthn)

- **RP-ID bleibt der Host von `PUBLIC_URL`** (`sevenbowls.app`). WebAuthn erlaubt das: Die RP-ID darf
  ein registrierbares Suffix des Origins sein, also gilt ein Passkey mit der RP-ID `sevenbowls.app`
  auch auf `https://admin.sevenbowls.app`.
- **Bereits registrierte Admin-Passkeys bleiben gültig**, ohne neue Registrierung. Auf nextgen sind
  schon zwei registriert (YubiKey und Bitwarden).
- Erwarteter Origin (`expectedOrigin`) bei Registrierung und Anmeldung:
  - Admin-Zeremonien: **nur** `ADMIN_URL` (wenn gesetzt), sonst `PUBLIC_URL` wie bisher
  - Familien-Zeremonien: **nur** `PUBLIC_URL`
- So kann ein Admin-Passkey weiterhin nicht im Familienbereich genutzt werden und umgekehrt
  (Trennung bleibt wie heute über die Benutzertabellen und die JWT-Audience).

### 3.3 Routing nach Host

- Mit `ADMIN_URL`:
  - auf dem Admin-Host: `/admin/…` (Oberfläche, `/admin/api/v1/…`, Anmeldung, Assets des
    Admin-Bundles). Alles andere → `404` (oder Weiterleitung auf `/admin/`, beides ok).
  - auf dem Haupt-Host: `/admin` und `/admin/…` → `404`, wie heute bei falschen Schreibweisen. **Keine**
    Weiterleitung zum Admin-Host, damit der öffentliche Host den Admin-Namen nicht verrät.
  - Unbekannter `Host` → `404` (oder `421`). Der `Host`-Header dient nur der Zuordnung zu einem der
    beiden konfigurierten Hosts. Links und Mails werden wie bisher nie daraus gebaut.
- Groß-/Kleinschreibung und Pfad-Varianten wie heute (Fix aus 0.8.0-slice.4) auch auf dem Admin-Host.
- `ADMIN_ALLOWED_NETWORKS`, `ADMIN_ENABLED` und das Audit `ADMIN_ACCESS_BLOCKED` gelten unverändert
  für den Admin-Host.

### 3.4 Cookies und Sitzungen

- Refresh-Cookie des Admin-Bereichs **host-only** auf dem Admin-Host (kein `Domain`-Attribut, am
  besten Präfix `__Host-`), Pfad wie heute. Familien-Cookies host-only auf dem Haupt-Host. Kein
  Cookie mit `Domain=sevenbowls.app`, damit nichts zwischen den Hosts geteilt wird.
- Keine CORS-Freigaben nötig: Jeder Bereich spricht nur mit seinem eigenen Origin. CSP
  `connect-src 'self'` bleibt.

### 3.5 OIDC für Server-Admins

- Redirect-URI: `<ADMIN_URL>/admin/api/v1/auth/oidc/callback` (ohne `ADMIN_URL` wie bisher mit
  `PUBLIC_URL`). Die Einstellungsseite zeigt die gültige URI zum Kopieren an.
- Zentrale und familieneigene Provider bleiben auf `PUBLIC_URL` (`/api/v1/auth/oidc/callback`).

### 3.6 Links und Skripte

- `admin-create.sh`, `admin-recover.sh` und die Admin-Einladungsmails bauen ihre Links aus `ADMIN_URL`
  (falls gesetzt).
- Hinweise auf der Admin-Oberfläche (z. B. zu fehlendem Impressum) und Links aus dem Admin-Bereich in
  die App, etwa „Familie ansehen“, zeigen auf `PUBLIC_URL`.

### 3.7 Zertifikat (nur Doku, kein App-Code)

Ein Admin-Name mit privater Adresse im öffentlichen DNS bekommt **kein** Let's-Encrypt-Zertifikat per
HTTP-01, denn Let's Encrypt erreicht `10.10.0.1` nicht. Optionen für Betreiber (README):

- DNS-01 beim DNS-Anbieter (falls dieser eine API hat)
- eigene CA, deren Wurzel auf den Admin-Geräten vertraut ist. So machen wir es bei `*.admin.zoeller.me`.
  WebAuthn funktioniert mit einem vertrauten privaten Zertifikat (sicherer Kontext).

`.app` steht in der HSTS-Preload-Liste. Ein nicht vertrautes Zertifikat lässt sich dort nicht
wegklicken.

## 4 Proxy-Beispiele und Tests

- `docker-compose.override.example.yml` (Labels) und **zusätzlich ein Beispiel für den
  Traefik-File-Provider** (dynamische Datei). Viele Betreiber lassen den Docker-Provider aus
  Sicherheitsgründen weg, wir auch. Unsere heutige Datei als Vorlage:

```yaml
http:
  routers:
    sevenbowls:
      entryPoints: [websecure]
      rule: "Host(`sevenbowls.app`)"
      middlewares: [hsts-only]
      service: sevenbowls
      tls: { certResolver: le }
    sevenbowls-admin:                      # mit ADMIN_URL: Host(`admin.sevenbowls.app`)
      entryPoints: [websecure]
      rule: "Host(`sevenbowls.app`) && (Path(`/admin`) || PathPrefix(`/admin/`))"
      priority: 1000
      middlewares: [admin-only, hsts-only] # admin-only = ipAllowList der VPN-Netze
      service: sevenbowls
      tls: { certResolver: le }            # mit ADMIN_URL: Zertifikat der eigenen CA (tls: {})
    sevenbowls-redirect:
      entryPoints: [websecure]
      rule: "Host(`www.sevenbowls.app`) || Host(`sevenbowls.de`) || Host(`www.sevenbowls.de`)"
      middlewares: [sevenbowls-redirect]
      service: noop@internal
      tls: { certResolver: le }
  services:
    sevenbowls:
      loadBalancer:
        servers: [{ url: 'http://sevenbowls:3000' }]
```

- nginx-Beispiel: eigener `server`-Block für den Admin-Host mit `allow`/`deny`.
- `npm run check:proxy` erweitern:
  - Admin-Host von außerhalb der Admin-Netze → `403` am Proxy
  - `/admin/` auf dem Haupt-Host → `404`
  - Admin-Host liefert nur `/admin/…`
  - ein **vor** dem Setzen von `ADMIN_URL` registrierter Admin-Passkey meldet sich danach auf dem
    Admin-Host an
  - Admin-Cookie wird nicht an den Haupt-Host gesendet (und umgekehrt)
  - Admin-OIDC-Rücksprung auf dem Admin-Host
- CHANGELOG-Abschnitt mit Schritten für bestehende Instanzen: `ADMIN_URL` setzen, DNS und Zertifikat
  für den Admin-Host, Proxy-Regel umstellen, Redirect-URI beim OIDC-Provider der Admins ändern.
  Passkeys bleiben.

## 5 Abnahme auf nextgen (nach dem Update)

1. `ADMIN_URL=https://admin.sevenbowls.app`, DNS `admin.sevenbowls.app A 10.10.0.1` (checkdomain),
   Zertifikat der eigenen CA, Traefik-Router `sevenbowls-admin` auf den Admin-Host.
2. Hosts-Eintrag auf dem Admin-PC entfernen.
3. Mit Tunnel: `https://admin.sevenbowls.app/admin/` → Anmeldung mit dem **vorhandenen** YubiKey-
   bzw. Bitwarden-Passkey.
4. Ohne Tunnel: `https://sevenbowls.app` funktioniert normal, `https://sevenbowls.app/admin/` → `404`,
   `admin.sevenbowls.app` nicht erreichbar.
5. Admin-OIDC (Authentik) mit der neuen Redirect-URI.

## 6 Nebenbefunde aus dem Betrieb (0.8.0-slice.4)

- **`HEAD /`** liefert `Content-Security-Policy: default-src 'none'`, `GET /` die richtige CSP der SPA.
  Harmlos, aber uneinheitlich; Prüfwerkzeuge nutzen oft `HEAD`.
- **Header-Middleware des Proxys:** Die App setzt CSP, `X-Frame-Options: DENY`, `Referrer-Policy:
  no-referrer` und Cross-Origin-Policies selbst. Eine allgemeine Header-Middleware im Proxy (bei uns
  `sec-headers`) schwächt das ab (`SAMEORIGIN`, `strict-origin-when-cross-origin`). Wir nutzen nur
  HSTS am Proxy. Ein Satz dazu im README unter „Behind a reverse proxy“ wäre hilfreich.
- **`DB_DATA` als Host-Ordner:** Der Ordner muss dem Postgres-Benutzer gehören (UID **70** bei
  `postgres:18-alpine`), sonst bricht der Start ab mit `mkdir: can't create directory
  '/var/lib/postgresql/18/': Permission denied`. Das README nennt die UID nur für `FILES_DATA` (1001).
  Bitte ergänzen: `chown 70:70` bzw. `install -d -o 70 -g 70`.
- **`TRUST_PROXY` mit Traefik im Container:** Traefik braucht eine feste Adresse (`ipv4_address`) im
  Proxy-Netz. Ohne sie vergibt Docker die Adresse bei jedem Neustart neu. Das README empfiehlt das
  bereits; bei uns hatte es tatsächlich gefehlt und ist jetzt gesetzt (`172.30.50.250`).
