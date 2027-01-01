// Probe: sherpa-onnx in einem Electron-utilityProcess (eigener Kindprozess, kein Netzwerk-Dienst).
const { app, utilityProcess } = require('electron'); const path = require('path');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const t0 = Date.now();
  const kind = utilityProcess.fork(path.join(__dirname, 'arbeiter.cjs'), [process.env.SPRACHE], { serviceName: 'Forge Sprache', stdio: 'inherit' });
  kind.on('message', (m) => { console.log('ANTWORT nach', Date.now() - t0, 'ms:', JSON.stringify(m)); if (m.fertig) { kind.kill(); app.quit(); } });
  kind.on('exit', (c) => { console.log('Kind beendet', c); app.quit(); });
  kind.postMessage({ datei: path.join(process.env.SPRACHE, 'material/code19.wav') });
});
