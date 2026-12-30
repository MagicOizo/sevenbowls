# Anforderung: Höchstfrist für den Papierkorb der Familien (Server-Einstellung)

Stand: 30.12.2026 · aus dem Betrieb auf nextgen (sevenbowls.app, 0.8.0)

## 1 Ausgangslage

Seit 0.8.0 gibt es zwei Löschfristen (Migration 024):

- **Server-Admin:** `retention.deletedFamilies` (`off`, 30, 90, 180, 365) – wann eine gelöschte
  Familie endgültig verschwindet. Auf nextgen: **30 Tage**.
- **Familien-Admin:** `families.trash_retention_days` (`NULL` = aus, 30, 90, 180, 365) – wann
  gelöschte Gerichte und Zutaten aus dem Papierkorb der Familie endgültig verschwinden.

Die zweite Frist liegt allein bei der Familie. Steht sie auf „aus“, bleiben gelöschte Inhalte
**unbegrenzt** im Papierkorb. Für den Betreiber heißt das:

- In der Datenschutzerklärung lässt sich für gelöschte Inhalte keine Höchstdauer nennen, nur
  „bis ein Familien-Admin sie löscht oder die Familie eine Frist eingestellt hat“.
- Datensparsamkeit (Art. 5 Abs. 1 lit. c/e DSGVO) und die Speicherbegrenzung hängen vom Verhalten
  jeder einzelnen Familie ab.

## 2 Ziel

Der Server-Admin legt eine **Höchstfrist** für den Papierkorb fest. Familien-Admins können innerhalb
dieser Grenze **kürzer** wählen, aber nicht länger und nicht „aus“. Ohne Höchstfrist bleibt alles
wie heute.

## 3 Anforderungen

### 3.1 Einstellung

- Neue Server-Einstellung `retention.familyTrashMax` (Enum wie die übrigen: `off`, 30, 90, 180, 365),
  Standard **`off`** = keine Grenze, Verhalten wie 0.8.0 (rückwärtskompatibel).
- Oberfläche unter `/admin/settings#retention` neben „gelöschte Familien“, mit kurzer Erklärung
  („Familien können kürzer wählen, aber nicht länger und nicht aus“).
- Probelauf wie bei den anderen Fristen: zählt, wie viele Familien heute über der neuen Grenze
  liegen bzw. auf „aus“ stehen, und wie viele Einträge beim nächsten Lauf endgültig gelöscht würden.
- Eintrag im Audit-Log bei Änderung.

### 3.2 Wirkung (wirksame Frist)

- **Wirksame Frist einer Familie** = `min(Familienwert, Höchstfrist)`; Familienwert „aus“ zählt als
  unendlich, also gilt dann die Höchstfrist.
- Der gespeicherte Familienwert wird **nicht** überschrieben. Wird die Höchstfrist später wieder
  gelockert oder entfernt, gilt wieder die Wahl der Familie.
- Der Lauf, der den Papierkorb leert, nutzt ausschließlich die wirksame Frist.
- Die Familien-API lehnt beim Speichern Werte über der Höchstfrist und „aus“ mit `400` und eigenem
  Fehlercode ab (z. B. `retention_above_server_max`), solange eine Höchstfrist gesetzt ist.

### 3.3 Anzeige für Familien-Admins

- Auf der Familienseite: Auswahl nur bis zur Höchstfrist, „aus“ und längere Werte ausgegraut mit
  Hinweis „Höchstens X Tage – vom Betreiber dieser Instanz festgelegt“.
- Liegt der gespeicherte Wert über der Grenze (oder „aus“): Hinweis „Es gelten X Tage, weil der
  Betreiber eine Höchstfrist gesetzt hat“; der Probelauf der Familie rechnet mit der wirksamen Frist.
- Beim **Setzen oder Verkürzen** der Höchstfrist: Familien, deren Papierkorb dadurch früher geleert
  wird, bekommen vorab einen Hinweis (in der App oder per Mail an die Familien-Admins) – mit
  einer Schonfrist, z. B. 7 Tage bis zum ersten Lauf nach neuer Frist, damit niemand überrascht
  Daten verliert.

### 3.4 Export und Doku

- Der Familien-Export nennt die wirksame Frist.
- README „Retention“: Höchstfrist beschreiben. **Vorlage der Datenschutzerklärung** um eine
  Variante ergänzen: „Gelöschte Gerichte und Zutaten werden spätestens nach [Höchstfrist] Tagen
  endgültig gelöscht; eine Familie kann eine kürzere Frist einstellen.“

## 4 Tests

- Höchstfrist `off`: Verhalten exakt wie 0.8.0 (Familie „aus“ → nichts wird gelöscht).
- Höchstfrist 90, Familie „aus“ → wirksam 90; Familie 365 → wirksam 90; Familie 30 → wirksam 30.
- Familien-API: 180 bzw. „aus“ speichern bei Höchstfrist 90 → `400 retention_above_server_max`;
  30 → ok.
- Höchstfrist wieder `off` → Familie mit gespeichertem 365 hat wieder 365.
- Probelauf Server und Familie zählen mit der wirksamen Frist.
- Hinweis/Schonfrist beim Verkürzen: erster Lauf frühestens nach der Schonfrist.

## 5 Auf nextgen danach

- `retention.familyTrashMax` auf **90 Tage** (Vorschlag; Familien können 30 wählen).
- Datenschutzerklärung anpassen: „… spätestens nach 90 Tagen endgültig gelöscht“.
