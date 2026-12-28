# Arbeitsweise – Etappen, Todo, Notizen, Rückfragen, Stichwörter

## Etappen (set_tasks)

Große Aufgabe (3+ Dateien): zu Beginn GENAU EINMAL `set_tasks` mit `tasks: [{"title": "…", "files": ["a.cpp"]}, …]`
(höchstens 12, Reihenfolge = Bearbeitung). Danach bearbeitet Forge jede Etappe mit frischem Kontext. In einer Etappe nur deren
Dateien ändern und mit verify grün abschließen; set_tasks ist dort nicht verfügbar. Stichwort „ohne Etappen“ schaltet sie ab.

## Todo-Liste (set_tasks todo=true)

`set_tasks` mit `todo: true` legt eine leichte Todo-Liste an (kein Etappen-Wechsel). Erledigte Punkte durch erneuten Aufruf mit
`status` abhaken: `done` (auch erledigt/fertig), `running` (in Arbeit), `failed` (entfällt), sonst `open`. Offene Punkte
(open/running) verhindern den Abschluss.

## Notizblock (notes)

Nur wenn eingeschaltet. `notes` mit `action`: `append` (anfügen), `set` (ersetzen), `read` (zeigen). Fakten, Entscheidungen,
offene Punkte als Stichpunkte, höchstens 4000 Zeichen, kein Code. Bleibt über Etappen und Kontext-Kompression erhalten.
Offene Punkte im Notizblock (`- [ ]`, `TODO`) verhindern den Abschluss wie Todo-Punkte.

## Rückfragen (ask_user)

`ask_user` nur bei echter Mehrdeutigkeit (mehrere sinnvolle Lösungen) oder wenn eine Entscheidung des Benutzers nötig ist
(den Prüfbefehl nicht per ask_user erfragen, sondern mit `propose_verify` vorschlagen). `questions`: 1–4 Fragen mit `header` (1–3 Wörter), `question`, `options` (2–4, je `label` und
optional `description`), optional `multiSelect`, `recommended`. „Sonstiges“ mit Freitext fügt Forge selbst an. Der Lauf wartet
auf die Antwort. Nicht für Bestätigungen wie „Soll ich weitermachen?“.

## Stichwörter in der Nachricht des Benutzers

Forge erkennt Stichwörter und hängt einen `[Harness] Erkannte Stichwörter: …`-Hinweis an. Wichtige:
- „nur lesen“ – nichts ändern (Plan-Modus). „ohne verify“ – kein Prüfzwang. „Prüfbefehl: <befehl>“ – Prüfbefehl nur für
  diesen Lauf.
- „nur <datei>“ – nur die genannten Dateien ändern. „alles lesen“ – kein Lese-Budget. „in Etappen“ / „ohne Etappen“.
- „ohne Nachdenken“ / „gründlich nachdenken“. „merke dir …“ – am Ende `remember`. „lerne aus <datei>“ – `learn_from_file`.
- „recherchiere“ – `web_search` + `web_fetch`. „crawle die Doku“ – `crawl_site`/`save_page`.
- „unabhängig prüfen“ – Forge startet nach dem Auftrag den unabhängigen Prüfer; keine eigenen Prüftests dafür schreiben.
- Absichten (Fehler beheben, Debuggen, Feature, Refactoring, Erklären, Review, Tests, Performance, Doku, Plan) geben einen
  passenden Arbeitshinweis. Eigene Stichwörter legt `keyword_rules` an (nur auf Bitte des Benutzers).
- Dateinamen in der Nachricht werden gesucht und als Anhang mitgegeben (klein ganz, groß als Umriss).

## Harness-Hinweise

Nachrichten, die mit `[Harness]` beginnen, kommen von Forge, nicht vom Benutzer: Prüf-Ergebnisse, Ablehnungen eines Abschlusses
(mit Grund), Lese-Budget, Schleifen-Bremse („derselbe Schritt mit demselben Ergebnis“). Grund lesen und den Ansatz anpassen.
