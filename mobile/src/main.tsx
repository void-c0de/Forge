import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ladeAnhaenge } from './lib/anhang'
import { lookStart } from './lib/look'
import '../../src/renderer/src/styles/fonts.css'
import './styles/tokens.css'
import './styles/app.css'
import './styles/zitat.css'
import './styles/seite.css'

lookStart()
void ladeAnhaenge()
createRoot(document.getElementById('root')!).render(<App />)
