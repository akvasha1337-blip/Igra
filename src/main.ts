import './style.css';
import { showFallback, webglAvailable } from './core/fallback';
import { Game } from './game/Game';

function boot() {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const fail = (lines: string[]) => showFallback('NO GRAPHICS', lines, [{ label: 'TRY AGAIN', run: retry }]);
  if (!webglAvailable()) {
    fail(['This browser could not start WebGL 2, which DOWNHILL draws with.', 'Turn on hardware acceleration in the browser settings, or open this page in a current Chrome, Edge, Firefox or Safari.']);
    return;
  }
  try {
    new Game(canvas);
  } catch (err) {
    console.error(err);
    canvas.replaceWith(canvas.cloneNode()); // a canvas that failed once keeps its broken context
    fail(['The game could not start its 3D renderer. Closing other tabs that use graphics can help.']);
  }
}

function retry() {
  boot();
}

boot();
