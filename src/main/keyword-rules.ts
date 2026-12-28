// Main-Seite des Tools keyword_rules: liest/aendert settings.agent.keywordRules, speichert und meldet die neuen Einstellungen
// an die Oberflaeche (IPC.SETTINGS_CHANGED), damit Einstellungen → Stichwörter die Regel sofort zeigt.
import type { KeywordRulesApi, Settings, CustomKeywordRule } from '../core/types'
import { addKeywordRule, removeKeywordRule, updateKeywordRule } from '../core/keyword-rules'

export interface KeywordRulesDeps {
  load: () => Settings
  save: (s: Settings) => Settings
  notify?: (s: Settings) => void
}

export function createKeywordRulesApi(deps: KeywordRulesDeps): KeywordRulesApi {
  const write = (fn: (list: CustomKeywordRule[]) => { list: CustomKeywordRule[]; rule: CustomKeywordRule }): CustomKeywordRule => {
    const s = deps.load()
    const { list, rule } = fn(s.agent.keywordRules ?? [])
    const saved = deps.save({ ...s, agent: { ...s.agent, keywordRules: list } })
    deps.notify?.(saved)
    return rule
  }
  return {
    list: () => [...(deps.load().agent.keywordRules ?? [])],
    add: (r) => write((l) => addKeywordRule(l, r)),
    update: (id, patch) => write((l) => updateKeywordRule(l, id, patch)),
    remove: (id) => write((l) => removeKeywordRule(l, id))
  }
}
