// Welle 18b: Schleifen-Bremse in der Oberflaeche - Karte "Schleife erkannt" (Weiter / Anders versuchen / Stopp).
import React from 'react'
import { continueRun, continueWith, retryDifferent, stopAfterLoop } from '../state/store'
import AskCard from './AskCard'
import { loopAction, loopQuestions } from '../lib/ask-cards'

/** Karte nach einem Lauf, den die Schleifen-Bremse angehalten hat (Grund 'loop'): Weiter / Anders versuchen / Stopp - oder unten schreiben,
 *  wie es weitergehen soll (geht als gewoehnliche Nachricht raus und setzt fort). */
export function LoopCard({ sessionId, message }: { sessionId: string; message: string }): React.JSX.Element {
  return (
    <AskCard
      className="w18-loop-card"
      title="Forge kommt hier nicht weiter."
      ariaLabel="Forge kommt nicht weiter"
      intro={message}
      questions={loopQuestions('')}
      imFeld="senden"
      onSubmit={(answers) => {
        const a = loopAction(answers)
        if (a.kind === 'weiter') void continueRun(sessionId)
        else if (a.kind === 'anders') void retryDifferent(sessionId)
        else if (a.kind === 'stopp') stopAfterLoop(sessionId)
        else void continueWith(sessionId, a.text)
      }}
    />
  )
}
