// Welle 87 (Fahrplan Schritt 9): Rechner wach halten, solange ein Auftrag laeuft - die Regel und der Zustand, ohne Electron (pruefbar).
// Der Handschalter „Computer wach halten“ (services.ts keepAwakeSet, haelt auch den Bildschirm an) bleibt daneben unveraendert.
//
// Die Regel (sollWach), mit Begruendung:
// - Rechnet ein Auftrag (Modell oder Werkzeug), bleibt der Rechner wach - auch im Akkubetrieb. Im Akkubetrieb sind die Schlafzeiten
//   von Windows am kuerzesten; genau dort bricht ein langer Auftrag sonst mittendrin ab, und die schon verbrauchte Energie waere
//   umsonst. Der Schutz des Akkus bleibt bei Windows: Deckel zu, Netzschalter und der Ruhezustand bei fast leerem Akku wirken trotzdem
//   (der Blocker haelt nur den Schlaf wegen Leerlaufs auf), und der Bildschirm darf ausgehen.
// - Wartet der Auftrag nur noch auf den Benutzer (Freigabe oder Rueckfrage) und rechnet sonst nichts, tut der Rechner nichts.
//   Wach bleibt er dann nur, wenn eine Antwort ohne ihn nicht ankommen koennte und es nichts kostet: am Netz UND mit eingeschaltetem
//   Fernzugriff (die Antwort kann vom Handy kommen; ein schlafender PC ist nicht erreichbar). Ohne Fernzugriff kann nur jemand am PC
//   antworten - der weckt ihn dabei, und die Frage steht nach dem Aufwachen unveraendert da. Im Akkubetrieb gilt das immer: ein
//   wartender Auftrag soll ueber Nacht nicht den Akku leeren.
// Kein Zeitgeber: geprueft wird nur, wenn sich etwas aendert (Auftrag beginnt/endet, Frage kommt/geht, Stromquelle wechselt).

export interface WachLage {
  /** Einstellung agent.wachBeimAuftrag (Standard an) */
  an: boolean
  /** mindestens ein Auftrag laeuft oder wartet in der Reihe */
  laeuft: boolean
  /** alles, was laeuft, wartet nur auf den Benutzer (Freigabe, Rueckfrage) */
  wartet: boolean
  akku: boolean
  fernzugriff: boolean
}

export function sollWach(l: WachLage): boolean {
  if (!l.an || !l.laeuft) return false
  if (!l.wartet) return true
  return !l.akku && l.fernzugriff
}

/** Haelt hoechstens einen Blocker: start/stop nur beim Wechsel. pruefe() liefert den neuen Zustand. */
export function createAutoWach(d: { start: () => number; stop: (id: number) => void; lage: () => WachLage }): { pruefe: () => boolean; aktiv: () => boolean; ende: () => void } {
  let id: number | null = null
  const ende = (): void => {
    if (id === null) return
    try { d.stop(id) } catch { /* schon weg */ }
    id = null
  }
  return {
    pruefe() {
      let soll = false
      try { soll = sollWach(d.lage()) } catch { soll = false }
      if (soll && id === null) { try { id = d.start() } catch { id = null } } else if (!soll) ende()
      return id !== null
    },
    aktiv: () => id !== null,
    ende
  }
}
