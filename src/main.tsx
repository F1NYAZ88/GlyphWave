import { createRoot } from 'react-dom/client'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { init } from './state'
import { Mini, bridge } from './Mini'
import App from './App'
import './style.css'

const root = createRoot(document.getElementById('root')!)
if (getCurrentWindow().label === 'mini') root.render(<Mini />)
else {
  bridge()
  root.render(<App />)
  void init()
}
