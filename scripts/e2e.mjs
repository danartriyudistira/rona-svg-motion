// End-to-end smoke test using the installed Edge/Chrome (no browser download).
// Usage: npm run build && node scripts/e2e.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const EDGE_CANDIDATES = [
  process.env.BROWSER_EXE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const executablePath = EDGE_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  console.error('No Edge/Chrome executable found. Set BROWSER_EXE.');
  process.exit(1);
}

const PORT = Number(process.env.E2E_PORT || 4174);
const BASE = `http://127.0.0.1:${PORT}/`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rona-svg-motion-e2e-'));

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const server = spawn(npx, ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
  cwd: process.cwd(),
  stdio: 'ignore',
  shell: process.platform === 'win32',
});

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(BASE);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Preview server did not start');
}

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('dialog', (d) => d.accept());

  await page.goto(BASE);
  await page.waitForSelector('.canvas-svg');
  assert((await page.textContent('.brand-name'))?.includes('Rona SVG Motion'), 'brand renders');

  // ---- 1. Draw a rectangle ----
  await page.click('.tool-btn[data-tool="rect"]');
  const svgBox = await page.locator('.canvas-svg').boundingBox();
  const x0 = svgBox.x + svgBox.width * 0.3;
  const y0 = svgBox.y + svgBox.height * 0.3;
  const x1 = svgBox.x + svgBox.width * 0.55;
  const y1 = svgBox.y + svgBox.height * 0.6;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
  await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector('.layer-row');
  assert((await page.textContent('.layer-row .layer-name'))?.includes('Rectangle 1'), 'rect layer created');
  assert((await page.locator('svg.canvas-svg [data-el-id]').count()) === 1, 'rect rendered on canvas');
  // Elements search filter
  await page.fill('.rel-search', 'Rectangle');
  assert((await page.locator('.layer-row').count()) === 1, 'elements search keeps matching layer');
  await page.fill('.rel-search', 'zzz-no-match');
  assert((await page.locator('.layer-row').count()) === 0, 'elements search filters out non-matching layers');
  await page.fill('.rel-search', '');

  // ---- 2. SVGator workflow: element → + Animate → Position X → first key at playhead ----
  await page.click('.btn-animate');
  await page.waitForSelector('.animator-btn');
  await page.locator('.animator-btn', { hasText: 'Position X' }).click();
  await page.waitForSelector('.tl-kf');
  assert((await page.locator('.tl-kf').count()) === 1, 'animator starts with a single keyframe at the playhead');
  const txRow = page.locator('.prop-row', { hasText: 'Translate X' });
  const ruler = await page.locator('.tl-lane-ruler').boundingBox();
  // Move playhead to 1.5s (50%) and change the tracked value: auto-creates the second keyframe.
  await page.mouse.click(ruler.x + ruler.width * 0.5, ruler.y + ruler.height * 0.6);
  const txInput = txRow.locator('input[type="number"]').first();
  await txInput.fill('150');
  await page.waitForFunction(() => document.querySelectorAll('.tl-kf').length === 2);
  assert((await txInput.inputValue()) === '150', 'tracked value edit accepted at playhead');

  // ---- 3. Scrub to 25% (0.75s) and verify canvas interpolation ----
  await page.mouse.click(ruler.x + ruler.width * 0.25, ruler.y + ruler.height * 0.6);
  const transform = await page.locator('svg.canvas-svg [data-el-id]').getAttribute('transform');
  const readout3 = await page.textContent('.time-readout');
  assert(
    transform && /translate\(75(\s|,)/.test(transform),
    `mid-time transform interpolated, got: ${transform} (time readout: ${readout3})`,
  );

  // ---- 4. Drag the element at 0.75s: animated property records a keyframe there ----
  await page.keyboard.press('v');
  const elBox = await page.locator('svg.canvas-svg [data-el-id]').boundingBox();
  const txBefore = Number(await txRow.locator('input[type="number"]').first().inputValue());
  await page.mouse.move(elBox.x + elBox.width / 2, elBox.y + elBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(elBox.x + elBox.width / 2 + 30, elBox.y + elBox.height / 2, { steps: 5 });
  await page.mouse.up();
  assert((await page.locator('.tl-kf').count()) === 3, 'drag on animated property inserted a keyframe at playhead');
  const txAfter = Number(await txRow.locator('input[type="number"]').first().inputValue());
  assert(txAfter > txBefore + 10, `drag updated animated tx (${txBefore} -> ${txAfter})`);

  // ---- 5. Add an opacity animator at the playhead (single key) ----
  const opRow = page.locator('.prop-row', { hasText: /^Opacity/ });
  await opRow.locator('.kf-toggle').click();
  await page.waitForFunction(() => document.querySelectorAll('.tl-row').length >= 3); // ruler + tx + opacity
  assert((await page.locator('.tl-kf').count()) === 4, 'second track added (3 tx + 1 opacity key)');

  // ---- 6. Export SVG ----
  const [svgDownload] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const svgPath = path.join(tmp, 'export.svg');
  await svgDownload.saveAs(svgPath);
  const svgText = fs.readFileSync(svgPath, 'utf8');
  assert(svgText.includes('<animateTransform'), 'export has animateTransform');
  assert(svgText.includes('attributeName="opacity"'), 'export has opacity animate');
  assert(svgText.includes('repeatCount="indefinite"'), 'loop exports as indefinite repeat');
  assert(/type="translate"[^>]*values="0 0;[^;]+ 0;150 0;150 0"/.test(svgText), 'export contains tx keyframe values with trailing hold');
  assert(svgText.includes('data-el-id') === false, 'export has no editor-only attrs');
  await page.waitForSelector('.toast.success');
  assert(((await page.textContent('.toast-text')) ?? '').includes('lolos validasi RONA'), 'export validation toast shown');

  // ---- 7. Save project ----
  const [projDownload] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const projPath = path.join(tmp, 'project.svgm.json');
  await projDownload.saveAs(projPath);
  const project = JSON.parse(fs.readFileSync(projPath, 'utf8'));
  assert(project.format === 'rona-svg-motion' && project.version === 1, 'project format saved');
  assert(project.document.elements.length === 1, 'project has 1 element');
  assert(project.document.tracks.length === 2, 'project has 2 tracks');

  // ---- 8. New + Open project ----
  await page.click('button:has-text("New")');
  await page.waitForFunction(() => document.querySelectorAll('.layer-row').length === 0);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Open")')]);
  await chooser.setFiles(projPath);
  await page.waitForSelector('.layer-row');
  assert((await page.locator('.tl-row').count()) === 3, 'opened project restores tracks');
  assert((await page.locator('svg.canvas-svg [data-el-id]').count()) === 1, 'opened project restores element');

  // ---- 9. Undo/redo ----
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');

  // ---- 10. Import SVG with SMIL animation ----
  const importPath = path.join(tmp, 'import.svg');
  fs.writeFileSync(
    importPath,
    `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200">
      <rect x="40" y="40" width="80" height="60" fill="#ff6600">
        <animateTransform attributeName="transform" type="rotate" dur="2s" repeatCount="indefinite" values="0;360" keyTimes="0;1" calcMode="linear" />
      </rect>
    </svg>`,
  );
  const [importChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import SVG")')]);
  await importChooser.setFiles(importPath);
  await page.waitForSelector('.layer-row');
  assert((await page.locator('.tl-row').count()) === 2, 'imported SVG created a track');
  assert((await page.locator('.tl-prop-name').first().textContent()) === 'Rotate', 'imported rotate track');

  // ---- 11. Validate button ----
  await page.click('button:has-text("Validate")');
  await page.waitForSelector('.toast');
  const toast = (await page.textContent('.toast')) ?? '';
  assert(toast.includes('Valid'), `validate toast: ${toast}`);

  // ---- 12. Convert shape to path + node editing ----
  await page.locator('.tl-row').nth(1).locator('.tl-label').click();
  await page.click('button:has-text("Convert to Path")');
  await page.waitForSelector('button:has-text("Edit Nodes")');
  await page.click('button:has-text("Edit Nodes")');
  await page.waitForSelector('svg.canvas-svg circle[data-node-index]');
  const nodeCount = await page.locator('svg.canvas-svg circle[data-node-index]:not([data-node-handle])').count();
  assert(nodeCount === 4, `rect-to-path exposes 4 nodes, got ${nodeCount}`);
  const dBefore = await page.locator('svg.canvas-svg path[data-el-id]').getAttribute('d');
  const node1 = await page.locator('svg.canvas-svg circle[data-node-index="1"]:not([data-node-handle])').boundingBox();
  await page.mouse.move(node1.x + node1.width / 2, node1.y + node1.height / 2);
  await page.mouse.down();
  await page.mouse.move(node1.x + node1.width / 2 - 24, node1.y + node1.height / 2 + 14, { steps: 5 });
  await page.mouse.up();
  const dAfter = await page.locator('svg.canvas-svg path[data-el-id]').getAttribute('d');
  assert(dAfter !== dBefore, 'dragging a node changed path data');
  assert(await page.locator('.node-section').count() === 1, 'node editor panel visible');
  await page.click('.node-section button:has-text("Delete node")');
  const nodeCountAfterDelete = await page.locator('svg.canvas-svg circle[data-node-index]:not([data-node-handle])').count();
  assert(nodeCountAfterDelete === 3, 'deleting a node removes it');
  await page.keyboard.press('Escape');
  assert((await page.locator('svg.canvas-svg circle[data-node-index]').count()) === 0, 'Escape closes node editor');

  // ---- 13. Hold easing + curve editor UI ----
  await page.locator('.tl-kf').first().click();
  await page.waitForSelector('.kf-editor select');
  await page.locator('.kf-editor select').selectOption('hold');
  assert((await page.locator('.kf-editor select').inputValue()) === 'hold', 'hold easing selected');
  assert((await page.locator('.bezier-svg').count()) === 1, 'easing curve preview rendered');

  // ---- 14. Auto-key creates tracks on canvas drag ----
  const tracksBefore = await page.locator('.tl-track-label').count();
  await page.locator('.auto-key-btn').click();
  assert((await page.locator('.canvas-status .auto-key-badge').count()) === 1, 'auto-key badge visible');
  const ruler2 = await page.locator('.tl-lane-ruler').boundingBox();
  await page.mouse.click(ruler2.x + ruler2.width * 0.5, ruler2.y + ruler2.height * 0.6);
  const elBox2 = await page.locator('svg.canvas-svg [data-el-id]').boundingBox();
  await page.keyboard.press('v');
  await page.mouse.move(elBox2.x + elBox2.width / 2, elBox2.y + elBox2.height / 2);
  await page.mouse.down();
  await page.mouse.move(elBox2.x + elBox2.width / 2 + 26, elBox2.y + elBox2.height / 2 + 18, { steps: 5 });
  await page.mouse.up();
  const tracksAfter = await page.locator('.tl-track-label').count();
  assert(tracksAfter >= tracksBefore + 2, `auto-key drag created translate tracks (${tracksBefore} -> ${tracksAfter})`);
  await page.locator('.auto-key-btn').click();

  // ---- 15. Track enable toggle + validate still clean ----
  await page.locator('.tl-enable-track').first().click();
  assert((await page.locator('.tl-row.track-off').count()) >= 1, 'track can be disabled');
  await page.locator('.tl-enable-track').first().click();
  await page.click('button:has-text("Validate")');
  await page.waitForSelector('.toast');
  const toast2 = (await page.textContent('.toast')) ?? '';
  assert(toast2.includes('Valid'), `validate after edits: ${toast2}`);

  // ---- 16. Edit tool button (SVGator Node tool): select element via layer, press Edit, nodes appear ----
  await page.locator('.layer-row').first().click();
  await page.click('.tool-btn[data-tool="edit"]');
  await page.waitForSelector('svg.canvas-svg circle[data-node-index]');
  assert((await page.locator('svg.canvas-svg circle[data-node-index]:not([data-node-handle])').count()) >= 3, 'edit tool shows path nodes');
  await page.click('.tool-btn[data-tool="select"]');
  assert((await page.locator('svg.canvas-svg circle[data-node-index]').count()) === 0, 'select tool hides node overlay');

  // ---- 17. Pen tool auto-enters Edit mode after finishing a path ----
  const pathCountBefore = await page.locator('svg.canvas-svg [data-el-id]').count();
  await page.keyboard.press('p');
  const cbox = await page.locator('.canvas-svg').boundingBox();
  const px = cbox.x + cbox.width * 0.65;
  const py = cbox.y + cbox.height * 0.35;
  await page.mouse.click(px, py);
  await page.mouse.click(px + 40, py - 30);
  await page.mouse.click(px + 70, py + 20);
  await page.keyboard.press('Enter');
  await page.waitForFunction((n) => document.querySelectorAll('svg.canvas-svg [data-el-id]').length === n + 1, pathCountBefore);
  assert((await page.locator('.tool-btn[data-tool="edit"]').getAttribute('class'))?.includes('active'), 'pen finish switches to Edit tool');
  assert((await page.locator('.node-section').count()) === 1, 'new pen path opens in node editor');
  await page.keyboard.press('Escape');

  // ---- 18. Color menu: palette + gradient preset + gradient editor ----
  await page.locator('.layer-row').first().click();
  await page.click('.color-menu-btn');
  await page.waitForSelector('.color-popover');
  assert((await page.locator('.cp-swatch').count()) >= 30, 'color menu has palette swatches');
  await page.locator('.cp-gradient-card', { hasText: 'Sunset' }).click();
  await page.waitForSelector('.gradient-section .grad-card');
  assert((await page.locator('.gradient-section .grad-card').count()) >= 1, 'gradient editor card appears');
  const stopsBefore = await page.locator('.gradient-section .grad-stop-row').count();
  assert(stopsBefore === 3, 'Sunset preset has 3 stops');
  await page.click('.gradient-section button:has-text("+ Add stop")');
  assert((await page.locator('.gradient-section .grad-stop-row').count()) === 4, 'gradient stop added');
  // Left rail quick palette applies fill to selection.
  await page.locator('.paint-target', { hasText: 'Fill' }).click();
  await page.locator('.palette-swatch').nth(8).click(); // first mint swatch
  // Re-apply gradient for export check via Color menu preset.
  await page.click('.color-menu-btn');
  await page.locator('.cp-gradient-card', { hasText: 'Ocean' }).click();
  const [svg2Download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const svg2Path = path.join(tmp, 'export-gradient.svg');
  await svg2Download.saveAs(svg2Path);
  const svg2 = fs.readFileSync(svg2Path, 'utf8');
  assert(svg2.includes('<linearGradient'), 'export contains linearGradient defs');
  assert(/fill="url\(#grad-/.test(svg2), 'export references gradient fill');
  assert(svg2.includes('<stop offset="0" stop-color="#4fe6da"'), 'export contains gradient stop');
  await page.waitForSelector('.toast.success');

  // ---- 19. Timeline zoom slider ----
  const zoomInput = page.locator('.tl-zoom input[type="range"]');
  await zoomInput.focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  assert(((await page.textContent('.tl-zoom-val')) ?? '').includes('2.00'), 'timeline zoom updates to 2.00x');

  // ---- 20. Animator preset (Fade In) via Animate panel ----
  await page.locator('.layer-row').first().click();
  const trackRowsBefore = await page.locator('.tl-track-label').count();
  await page.click('.btn-animate');
  await page.locator('.animator-preset-btn', { hasText: 'Fade In' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('.tl-track-label').length >= n + 1, trackRowsBefore);
  assert(((await page.textContent('.toast-text')) ?? '').includes('Fade In'), 'animator preset applied toast');

  // ---- 21. Complex SVG import: matrices, clipPath, userSpaceOnUse gradient, symbol/use image ----
  const complexPath = path.join(tmp, 'complex.svg');
  fs.writeFileSync(
    complexPath,
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
      <defs>
        <clipPath id="cep1"><path d="M 10 10 L 100 10 L 100 100 Z" clip-rule="evenodd"/></clipPath>
        <linearGradient id="cg1" gradientUnits="userSpaceOnUse" x1="20" y1="40" x2="120" y2="80">
          <stop stop-color="#ffd728" offset="0"/><stop stop-color="#ff321300" offset="1"/>
        </linearGradient>
        <symbol id="sym1" viewBox="0 0 160 161" preserveAspectRatio="none">
          <image x="0" y="0" width="160" height="161" href="data:image/png;svgedit_url=x;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="/>
        </symbol>
      </defs>
      <g clip-path="url(&#x27;#cep1&#x27;)" transform="translate(100 50)">
        <g transform="matrix(2 0 0 2 5 5)" opacity="0.8">
          <path d="M 0 0 L 100 0 L 100 80 Z" fill="url(&#x27;#cg1&#x27;)" fill-rule="evenodd"/>
        </g>
        <rect x="5" y="5" width="60" height="40" fill="#ff5ea8" clip-path="url('#cep1')"/>
      </g>
      <use href="#sym1" transform="matrix(1.5 0 0 1.5 260 40)" width="160" height="161"/>
      <animateMotion dur="1s" path="M 0 0 L 1 1"/>
    </svg>`,
  );
  const [complexChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import SVG")')]);
  await complexChooser.setFiles(complexPath);
  await page.waitForFunction(() => document.querySelectorAll('.layer-row').length === 3);
  assert((await page.locator('svg.canvas-svg clipPath').count()) >= 1, 'clipPath defs rendered in canvas');
  assert((await page.locator('svg.canvas-svg image').count()) === 1, 'symbol/use embedded image imported');
  assert((await page.locator('svg.canvas-svg g[clip-path]').count()) >= 2, 'clipped wrappers rendered');
  const [complexExport] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const complexOut = path.join(tmp, 'complex-export.svg');
  await complexExport.saveAs(complexOut);
  const complexSvgText = fs.readFileSync(complexOut, 'utf8');
  assert(complexSvgText.includes('<clipPath'), 'complex export keeps clipPath defs');
  assert(complexSvgText.includes('gradientUnits="userSpaceOnUse"'), 'complex export keeps userSpace gradient');
  assert(complexSvgText.includes('fill-rule="evenodd"'), 'complex export keeps evenodd fill rule');
  assert(complexSvgText.includes('xlink:href="data:image/png;base64,'), 'complex export keeps normalised image href');
  assert(/matrix\(1\.5 0 0 1\.5 260 40\)/.test(complexSvgText), 'complex export keeps affine matrix transform');
  assert(complexSvgText.includes('clip-path="url(#'), 'complex export keeps clip-path references');
  await page.waitForSelector('.toast');
  assert(((await page.textContent('.toast-text')) ?? '').includes('RONA'), 'complex export shows validation result toast');
  assert((await page.locator('.toast.error').count()) === 0, 'complex export has no RONA compatibility errors');
  // Warnings from import are aggregated (not hundreds of lines).
  const detailCount = await page.locator('.toast-details').count();
  assert(detailCount <= 1, 'import warnings are aggregated');

  // ---- 22. Satisium Ease integration: spring & overshoot easing baked for RONA ----
  await page.locator('.layer-row').first().click();
  await page.click('.btn-animate');
  await page.locator('.animator-btn', { hasText: 'Position X' }).click();
  await page.waitForSelector('.tl-kf');
  const ruler3 = await page.locator('.tl-lane-ruler').boundingBox();
  // Timeline is still zoomed 2x from step 19: 0.3 of the lane stays inside the viewport.
  await page.mouse.click(ruler3.x + ruler3.width * 0.3, ruler3.y + ruler3.height * 0.6);
  const txInput2 = page.locator('.prop-row', { hasText: 'Translate X' }).locator('input[type="number"]').first();
  await txInput2.fill('120');
  await page.waitForFunction(() => document.querySelectorAll('.tl-kf').length >= 2);
  await page.locator('.tl-kf').first().click();
  await page.waitForSelector('.kf-editor select');
  const easingSelect = page.locator('.kf-editor select');
  const optionCount = await easingSelect.locator('option').count();
  assert(optionCount > 55, `easing select includes Ease Bézier + spring presets (${optionCount} options)`);
  await easingSelect.selectOption('ease-spring:material-pop');
  await page.waitForSelector('.spring-editor');
  const springBadge = (await page.textContent('.bezier-badge')) ?? '';
  assert(springBadge.includes('overshoot') && springBadge.includes('baked'), `spring badge shows baked/overshoot: ${springBadge}`);
  const springMeta = (await page.textContent('.spring-meta')) ?? '';
  assert(springMeta.includes('ζ'), `spring meta shows damping ratio: ${springMeta}`);
  // Overshoot Bézier preset also bakes
  await easingSelect.selectOption('ease-bezier:back-out');
  await page.waitForFunction(() => !document.querySelector('.spring-editor'));
  const bezBadge = (await page.textContent('.bezier-badge')) ?? '';
  assert(bezBadge.includes('overshoot') && bezBadge.includes('baked'), `overshoot bezier badge: ${bezBadge}`);
  // Back to spring and export: baked SMIL must have many keyTimes and validate cleanly.
  await easingSelect.selectOption('ease-spring:material-pop');
  await page.waitForSelector('.spring-editor');
  const [springExport] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const springOut = path.join(tmp, 'spring-export.svg');
  await springExport.saveAs(springOut);
  const springSvg = fs.readFileSync(springOut, 'utf8');
  const keyTimesLists = [...springSvg.matchAll(/keyTimes="([^"]+)"/g)].map((m) => m[1].split(';').length);
  assert(Math.max(...keyTimesLists) > 15, `spring baked into many SMIL keyframes (max ${Math.max(...keyTimesLists)})`);
  assert(springSvg.includes('calcMode="linear"'), 'baked spring uses linear interpolation between sampled keys');
  await page.waitForSelector('.toast');
  assert((await page.locator('.toast.error').count()) === 0, 'spring export has no RONA validation errors');
  assert(((await page.textContent('.toast-text')) ?? '').includes('RONA'), 'spring export validation toast shown');

  // ---- 23. Raster image import: downscale ≤2048, WebP compression, PNG alpha preserved, asset dedupe ----
  const rasterB64 = await page.evaluate(async () => {
    const w = 2200;
    const h = 400;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(w, h);
    let seed = 123456789;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const i = (y * w + x) * 4;
        data.data[i] = seed & 255;
        data.data[i + 1] = (seed >>> 8) & 255;
        data.data[i + 2] = (seed >>> 16) & 255;
        data.data[i + 3] = x < 24 || y < 24 || x > w - 25 || y > h - 25 ? 0 : 255;
      }
    }
    ctx.putImageData(data, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const rasterPath = path.join(tmp, 'noisy-alpha.png');
  fs.writeFileSync(rasterPath, Buffer.from(rasterB64, 'base64'));
  const rasterOriginalSize = fs.statSync(rasterPath).size;
  const layersBeforeImg = await page.locator('.layer-row').count();
  const [imgChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import Image")')]);
  await imgChooser.setFiles(rasterPath);
  await page.waitForFunction((n) => document.querySelectorAll('.layer-row').length === n + 1, layersBeforeImg);
  await page.waitForSelector('.asset-section');
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('Gambar diimpor'));
  const imgToast = (await page.textContent('.toast-text')) ?? '';
  assert(imgToast.includes('WEBP') && imgToast.includes('2048×372'), `image downscale/WebP toast: ${imgToast}`);
  assert(imgToast.includes('2200×400') && imgToast.includes('−'), `image compression metadata toast: ${imgToast}`);

  const alphaCheck = await page.evaluate(async () => {
    const imgs = document.querySelectorAll('svg.canvas-svg image');
    const el = imgs[imgs.length - 1];
    const href = el.getAttribute('href') || '';
    const img = new Image();
    img.src = href;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return {
      corner: ctx.getImageData(2, 2, 1, 1).data[3],
      center: ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data[3],
      w: img.naturalWidth,
      h: img.naturalHeight,
      prefix: href.slice(0, 22),
    };
  });
  assert(alphaCheck.w === 2048 && alphaCheck.h === 372, `image naturally decoded at downscaled size: ${alphaCheck.w}x${alphaCheck.h}`);
  assert(alphaCheck.prefix.startsWith('data:image/webp'), `image embedded as WebP: ${alphaCheck.prefix}`);
  assert(alphaCheck.corner === 0 && alphaCheck.center === 255, `PNG alpha preserved: corner=${alphaCheck.corner} center=${alphaCheck.center}`);

  // Re-import same file → layer added but asset pool deduplicates payload.
  const layersBeforeDup = await page.locator('.layer-row').count();
  const [dupImgChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import Image")')]);
  await dupImgChooser.setFiles(rasterPath);
  await page.waitForFunction((n) => document.querySelectorAll('.layer-row').length === n + 1, layersBeforeDup);
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('asset pool dedupe'));
  const dedupeToast = (await page.textContent('.toast-text')) ?? '';
  assert(dedupeToast.includes('asset pool dedupe'), `dedupe toast shown: ${dedupeToast}`);

  const [rasterProjDownload] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const rasterProjPath = path.join(tmp, 'raster-project.svgm.json');
  await rasterProjDownload.saveAs(rasterProjPath);
  const rp = JSON.parse(fs.readFileSync(rasterProjPath, 'utf8'));
  const rasterAssets = rp.document.assets.filter((a) => a.name.startsWith('noisy-alpha'));
  assert(rasterAssets.length === 1, `deduplicated asset pool keeps one raster asset (${rasterAssets.length})`);
  const ra = rasterAssets[0];
  assert(ra.mime === 'image/webp' && ra.width === 2048 && ra.height === 372, `saved asset metadata: ${ra.mime} ${ra.width}x${ra.height}`);
  assert(ra.originalWidth === 2200 && ra.originalHeight === 400 && ra.originalBytes === rasterOriginalSize, 'original dimensions/bytes recorded');
  assert(ra.bytes < rasterOriginalSize, `recompressed smaller than original: ${ra.bytes} < ${rasterOriginalSize}`);
  const rasterEls = rp.document.elements.filter((e) => e.assetId === ra.id);
  assert(rasterEls.length === 2, `two raster layers share one asset (${rasterEls.length})`);
  assert(typeof ra.data === 'string' && ra.data.length > 100 && !String(ra.data).startsWith('data:'), 'asset data embedded base64 (no external link)');

  // Animator compatibility on the freshly duplicated (selected) raster layer.
  await page.click('.btn-animate');
  await page.locator('.animator-btn', { hasText: 'Rotate' }).click();
  await page.waitForSelector('.tl-kf');
  const ruler4 = await page.locator('.tl-lane-ruler').boundingBox();
  await page.mouse.click(ruler4.x + ruler4.width * 0.2, ruler4.y + ruler4.height * 0.6);
  const rotRow = page.locator('.prop-row', { hasText: 'Rotate' });
  await rotRow.locator('input[type="number"]').first().fill('45');
  await page.waitForFunction(() => document.querySelectorAll('.tl-kf').length >= 2);
  const [rasterExport] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const rasterOut = path.join(tmp, 'raster-export.svg');
  await rasterExport.saveAs(rasterOut);
  const rasterSvg = fs.readFileSync(rasterOut, 'utf8');
  assert(/<image[^>]*>[\s\S]*?<animateTransform/.test(rasterSvg), 'raster layer accepts animator tracks in export');
  assert(rasterSvg.includes('data:image/webp;base64,'), 'export embeds raster asset (self-contained)');
  await page.waitForSelector('.toast');
  assert((await page.locator('.toast.error').count()) === 0, 'raster export has no RONA validation errors');

  // Delete both raster layers → unused asset pruned from pool/save.
  await page.locator('.layer-row').first().click();
  await page.keyboard.press('Delete');
  await page.locator('.layer-row').first().click();
  await page.keyboard.press('Delete');
  await page.waitForFunction((n) => document.querySelectorAll('.layer-row').length === n - 2, layersBeforeImg + 2);
  const [rasterProj2Download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const rasterProj2Path = path.join(tmp, 'raster-project-deleted.svgm.json');
  await rasterProj2Download.saveAs(rasterProj2Path);
  const rp2 = JSON.parse(fs.readFileSync(rasterProj2Path, 'utf8'));
  assert(!rp2.document.assets.some((a) => a.id === ra.id), 'unused raster asset pruned after layer deletion');
  assert(rp2.document.elements.every((e) => e.assetId !== ra.id), 'deleted raster layers removed');

  // ---- 24. JPEG upload path (opaque) ----
  const jpegB64 = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 640, 360);
    g.addColorStop(0, '#ff6600');
    g.addColorStop(1, '#2244ff');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 640, 360);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  const jpegPath = path.join(tmp, 'sample.jpg');
  fs.writeFileSync(jpegPath, Buffer.from(jpegB64, 'base64'));
  const layersBeforeJpg = await page.locator('.layer-row').count();
  const [jpgChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import Image")')]);
  await jpgChooser.setFiles(jpegPath);
  await page.waitForFunction((n) => document.querySelectorAll('.layer-row').length === n + 1, layersBeforeJpg);
  await page.waitForSelector('.asset-section');
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('JPEG'));
  const jpgToast = (await page.textContent('.toast-text')) ?? '';
  assert(jpgToast.includes('JPEG 640×360') && jpgToast.includes('Gambar diimpor'), `JPEG import toast: ${jpgToast}`);

  // ---- 25. Gesture motion recording while playing + auto-key, then smooth/tidy ----
  await page.click('button:has-text("New")');
  await page.waitForFunction(() => document.querySelectorAll('.layer-row').length === 0);
  await page.click('.tool-btn[data-tool="rect"]');
  const recSvg = await page.locator('.canvas-svg').boundingBox();
  const rx0 = recSvg.x + recSvg.width * 0.38;
  const ry0 = recSvg.y + recSvg.height * 0.38;
  const rx1 = recSvg.x + recSvg.width * 0.6;
  const ry1 = recSvg.y + recSvg.height * 0.62;
  await page.mouse.move(rx0, ry0);
  await page.mouse.down();
  await page.mouse.move((rx0 + rx1) / 2, (ry0 + ry1) / 2, { steps: 4 });
  await page.mouse.move(rx1, ry1, { steps: 4 });
  await page.mouse.up();
  await page.waitForSelector('.layer-row');
  await page.locator('.auto-key-btn').click();
  await page.locator('.tbtn.primary').click(); // play
  await page.waitForTimeout(120);
  assert((await page.locator('.playing-dot').count()) === 1, 'playback running before gesture recording');

  const recBox = await page.locator('svg.canvas-svg [data-el-id]').boundingBox();
  const cx = recBox.x + recBox.width / 2;
  const cy = recBox.y + recBox.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.waitForSelector('.canvas-status .rec-badge');
  assert(await page.locator('.canvas-status .rec-badge').isVisible(), 'REC gesture badge visible during drag');
  for (let i = 0; i < 16; i += 1) {
    const u = i / 15;
    const px = cx + u * 130 + (i % 2 === 0 ? 1 : -1);
    const py = cy - Math.sin(u * Math.PI) * 52 + (i % 2 === 0 ? -0.8 : 0.8);
    await page.mouse.move(px, py);
    await page.waitForTimeout(42);
  }
  assert((await page.locator('.playing-dot').count()) === 1, 'playback continues while recording gesture');
  await page.mouse.up();
  await page.waitForSelector('.rec-badge', { state: 'detached' });
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('Gerakan terekam'));
  const recToast = (await page.textContent('.toast-text')) ?? '';
  assert((await page.locator('.toast.error').count()) === 0, `gesture record toast is not error: ${recToast}`);
  const recMatch = /Gerakan terekam & dirapikan: (\d+) → (\d+) keyframe/.exec(recToast);
  assert(recMatch !== null, `record+tidy toast format: ${recToast}`);
  assert(Number(recMatch[1]) > 2 && Number(recMatch[2]) >= 2, `recorded multiple keys: ${recToast}`);
  assert(Number(recMatch[2]) < Number(recMatch[1]), `tidy reduced recorded keyframes: ${recToast}`);
  await page.locator('.tbtn.primary').click(); // pause

  const [recProjDownload] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const recProjPath = path.join(tmp, 'gesture-record.svgm.json');
  await recProjDownload.saveAs(recProjPath);
  const recProj = JSON.parse(fs.readFileSync(recProjPath, 'utf8'));
  const recTracks = recProj.document.tracks.filter((t) => t.property === 'tx' || t.property === 'ty');
  assert(recTracks.length === 2, `recorded tx and ty tracks (${recTracks.length})`);
  const totalKf = recTracks.reduce((n, t) => n + t.keyframes.length, 0);
  assert(totalKf === Number(recMatch[2]), `saved tracks match tidy result (${totalKf} vs ${recMatch[2]})`);
  assert(totalKf >= 4, `recorded tracks present (${totalKf} keyframes)`);
  assert(recTracks.every((t) => t.keyframes.every((k) => typeof k.value === 'number')), 'recorded keys numeric');

  // Manual tidy controls in Properties panel.
  await page.locator('.tl-kf').first().click();
  await page.waitForSelector('.keyframe-section .tidy-row');
  await page.locator('.tidy-row select').selectOption('strong');
  await page.locator('.tidy-row button', { hasText: 'Smooth track' }).click();
  await page.waitForFunction(() => {
    const t = document.querySelector('.toast-text')?.textContent ?? '';
    return t.includes('Smooth & tidy') || t.includes('halus');
  });
  const tidyToast = (await page.textContent('.toast-text')) ?? '';
  assert(tidyToast.includes('Smooth & tidy') || tidyToast.includes('halus'), `manual smooth track toast: ${tidyToast}`);
  await page.locator('.tidy-row button', { hasText: 'Smooth all' }).click();
  await page.waitForSelector('.toast');

  const [recExport] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const recSvgOut = path.join(tmp, 'gesture-export.svg');
  await recExport.saveAs(recSvgOut);
  const recSvgText = fs.readFileSync(recSvgOut, 'utf8');
  assert(recSvgText.includes('animateTransform'), 'recorded motion exports as SMIL animateTransform');
  await page.waitForSelector('.toast');
  assert((await page.locator('.toast.error').count()) === 0, 'recorded export has no RONA validation errors');

  // ---- 26. Motion path: select marker, drag to adjust path, add/remove points ----
  const trackValueAt = (track, t) => {
    const kfs = [...track.keyframes].sort((a, b) => a.time - b.time);
    if (!kfs.length) return 0;
    if (t <= kfs[0].time) return Number(kfs[0].value);
    for (let i = 0; i < kfs.length - 1; i += 1) {
      const a = kfs[i];
      const b = kfs[i + 1];
      if (t >= a.time && t <= b.time) {
        const u = b.time === a.time ? 0 : (t - a.time) / (b.time - a.time);
        return Number(a.value) + (Number(b.value) - Number(a.value)) * u;
      }
    }
    return Number(kfs[kfs.length - 1].value);
  };
  const readMotionTracks = (proj) => ({
    tx: proj.document.tracks.find((t) => t.property === 'tx' && t.enabled !== false),
    ty: proj.document.tracks.find((t) => t.property === 'ty' && t.enabled !== false),
  });

  await page.waitForSelector('.motion-marker-hit');
  await page.waitForSelector('.motion-path-line');
  const markerHits = page.locator('.motion-marker-hit');
  const markerCount0 = await markerHits.count();
  assert(markerCount0 >= 2, `motion path shows selectable keyframe markers (${markerCount0})`);
  assert((await page.locator('.motion-path-section').count()) === 1, 'Motion Path panel section visible');

  const [mpBeforeDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const mpBeforePath = path.join(tmp, 'motionpath-before.svgm.json');
  await mpBeforeDl.saveAs(mpBeforePath);
  const mpBefore = JSON.parse(fs.readFileSync(mpBeforePath, 'utf8'));
  const beforeTracks = readMotionTracks(mpBefore);

  // Drag the last marker to reshape the path.
  const targetHit = markerHits.nth(markerCount0 - 1);
  const targetTime = Number(await targetHit.getAttribute('data-motion-time'));
  const targetBox = await targetHit.boundingBox();
  const mcx = targetBox.x + targetBox.width / 2;
  const mcy = targetBox.y + targetBox.height / 2;
  const baseTx = trackValueAt(beforeTracks.tx, targetTime);
  const baseTy = trackValueAt(beforeTracks.ty, targetTime);
  await page.mouse.move(mcx, mcy);
  await page.mouse.down();
  await page.mouse.move(mcx + 38, mcy + 24, { steps: 6 });
  await page.mouse.up();
  await page.waitForSelector('.motion-marker.selected');
  const selectedTimeAttr = await page.locator('.motion-marker.selected').getAttribute('data-motion-time');
  assert(Number(selectedTimeAttr) === targetTime, `dragged marker selected @ ${selectedTimeAttr}s vs ${targetTime}s`);
  assert(
    ((await page.textContent('.motion-path-section .panel-title')) ?? '').includes('terpilih'),
    'selected motion point reflected in panel',
  );
  const movedBox = await page.locator(`.motion-marker-hit[data-motion-time="${targetTime}"]`).boundingBox();
  const movedCx = movedBox.x + movedBox.width / 2;
  const movedCy = movedBox.y + movedBox.height / 2;
  assert(movedCx > mcx + 10 && movedCy > mcy + 5, `marker moved on canvas (${mcx.toFixed(1)},${mcy.toFixed(1)} -> ${movedCx.toFixed(1)},${movedCy.toFixed(1)})`);

  const [mpAfterDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const mpAfterPath = path.join(tmp, 'motionpath-after.svgm.json');
  await mpAfterDl.saveAs(mpAfterPath);
  const mpAfter = JSON.parse(fs.readFileSync(mpAfterPath, 'utf8'));
  const afterTracks = readMotionTracks(mpAfter);
  const near = (a, b) => Math.abs(a - b) <= 0.002;
  const afterTxKey = afterTracks.tx.keyframes.find((k) => near(k.time, targetTime));
  const afterTyKey = afterTracks.ty.keyframes.find((k) => near(k.time, targetTime));
  assert(!!afterTxKey && !!afterTyKey, `dragged path point upserts tx & ty keyframes @ ${targetTime}s`);
  assert(
    Math.abs(afterTxKey.value - baseTx) > 1 && Math.abs(afterTyKey.value - baseTy) > 1,
    `dragging marker changed path coordinates (tx ${baseTx}->${afterTxKey.value}, ty ${baseTy}->${afterTyKey.value})`,
  );

  // Double-click the path line to insert a new point, then remove it from the panel.
  const pathPointAt = (fraction) =>
    page.evaluate((f) => {
      const poly = document.querySelector('.motion-path-line');
      const len = poly.getTotalLength();
      const p = poly.getPointAtLength(len * f);
      const ctm = poly.getScreenCTM();
      const sp = new DOMPoint(p.x, p.y).matrixTransform(ctm);
      return { x: sp.x, y: sp.y };
    }, fraction);
  let inserted = false;
  for (const frac of [0.37, 0.63, 0.22, 0.78, 0.5]) {
    const pt = await pathPointAt(frac);
    const cBefore = await page.locator('.motion-marker-hit').count();
    await page.mouse.dblclick(pt.x, pt.y);
    await page.waitForTimeout(150);
    const cAfter = await page.locator('.motion-marker-hit').count();
    if (cAfter === cBefore + 1) {
      inserted = true;
      break;
    }
  }
  assert(inserted, 'double-clicking motion path inserts a new keyframe point');
  const addPointToast = (await page.textContent('.toast-text')) ?? '';
  assert(addPointToast.includes('Titik path ditambahkan'), `add path point toast: ${addPointToast}`);
  await page.locator('.motion-path-section button', { hasText: 'Delete point' }).click();
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('Titik path dihapus'));
  const countAfterDelete = await page.locator('.motion-marker-hit').count();
  assert(countAfterDelete === markerCount0, `delete point removes inserted marker (${countAfterDelete} vs ${markerCount0})`);

  // ---- 27. Doodle Brush layer: contextual toolbar, CTM-inverse drawing under zoom/rotation, metadata + export ----
  await page.click('button:has-text("New")');
  await page.waitForFunction(() => document.querySelectorAll('.layer-row').length === 0);
  await page.locator('.doodle-add-btn').click();
  await page.waitForSelector('.layer-row');
  assert((await page.locator('.layer-row').count()) === 1, 'Doodle Brush Layer added to layer panel');
  assert(((await page.textContent('.layer-row .layer-name')) ?? '').includes('Doodle Brush'), 'layer named Doodle Brush 1');
  assert((await page.locator('svg.canvas-svg g[data-layer-type="doodle-brush"]').count()) === 1, 'doodle group rendered in main SVG');
  await page.waitForSelector('.doodle-toolbar');
  assert((await page.locator('.doodle-toolbar .doodle-mode-btn').count()) === 2, 'contextual toolbar has 2 modes');
  assert(
    ((await page.locator('.doodle-mode-btn[data-mode="brush"]').getAttribute('class')) ?? '').includes('active'),
    'Brush mode active by default',
  );
  // Toolbar is contextual: hidden when selection is cleared, back when layer selected.
  await page.keyboard.press('Escape');
  assert((await page.locator('.doodle-toolbar').count()) === 0, 'doodle toolbar hidden when layer not selected');
  await page.locator('.layer-row').first().click();
  await page.waitForSelector('.doodle-toolbar');

  const drawDoodleStroke = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8 + Math.sin(i * 1.3) * 3);
      await page.waitForTimeout(12);
    }
    await page.mouse.up();
  };

  const scrollBox1 = await page.locator('.canvas-scroll').boundingBox();
  await drawDoodleStroke(
    scrollBox1.x + scrollBox1.width * 0.34,
    scrollBox1.y + scrollBox1.height * 0.45,
    110,
    35,
  );
  await page.waitForFunction(() => document.querySelectorAll('svg.canvas-svg g[data-layer-type="doodle-brush"] path').length === 1);
  assert((await page.locator('svg.canvas-svg g[data-layer-type="doodle-brush"] path').count()) === 1, 'brush drag created a doodle stroke path');

  const [doodleProj1Dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const doodleProj1Path = path.join(tmp, 'doodle-project-1.svgm.json');
  await doodleProj1Dl.saveAs(doodleProj1Path);
  const doodleProj1 = JSON.parse(fs.readFileSync(doodleProj1Path, 'utf8'));
  const doodleEl1 = doodleProj1.document.elements.find((e) => e.type === 'doodle-brush');
  assert(!!doodleEl1, 'project JSON contains doodle-brush element');
  assert(doodleEl1.doodle.strokes.length === 1, `raw stroke stored in project (${doodleEl1.doodle.strokes.length})`);
  assert(doodleEl1.doodle.strokes[0].points.length >= 4, 'raw stroke keeps multiple points');
  assert(typeof doodleEl1.doodle.strokes[0].points[0].x === 'number', 'raw stroke points numeric');

  // Zoom to 150% and rotate the layer 30 degrees + blend screen.
  for (let i = 0; i < 5; i += 1) {
    await page.click('button[title="Zoom in"]');
    await page.waitForTimeout(35);
  }
  await page.waitForFunction(() => (document.querySelector('.zoom-label')?.textContent ?? '').includes('150%'));
  const rotDoodleRow = page.locator('.prop-row', { hasText: 'Rotate' });
  await rotDoodleRow.locator('input[type="number"]').first().fill('30');
  await rotDoodleRow.locator('input[type="number"]').first().press('Tab');
  await page.waitForFunction(() =>
    (document.querySelector('svg.canvas-svg g[data-layer-type="doodle-brush"]')?.getAttribute('transform') ?? '').includes('rotate(30'),
  );
  await page.selectOption('select[aria-label="Layer blend mode"]', 'screen');
  await page.waitForFunction(() =>
    (document.querySelector('svg.canvas-svg g[data-layer-type="doodle-brush"]')?.getAttribute('style') ?? '').includes('mix-blend-mode'),
  );

  const scrollBox2 = await page.locator('.canvas-scroll').boundingBox();
  const screenPt = {
    x: scrollBox2.x + scrollBox2.width * 0.42,
    y: scrollBox2.y + scrollBox2.height * 0.52,
  };
  const inverseInfo = await page.evaluate(({ x, y }) => {
    const layerEl = document.querySelector('svg.canvas-svg g[data-layer-type="doodle-brush"]');
    const svgEl = document.querySelector('svg.canvas-svg');
    const local = new DOMPoint(x, y).matrixTransform(layerEl.getScreenCTM().inverse());
    const root = new DOMPoint(x, y).matrixTransform(svgEl.getScreenCTM().inverse());
    return { local: { x: local.x, y: local.y }, root: { x: root.x, y: root.y } };
  }, screenPt);
  assert(
    Math.hypot(inverseInfo.local.x - inverseInfo.root.x, inverseInfo.local.y - inverseInfo.root.y) > 5,
    'rotated layer CTM inverse differs from root SVG space',
  );
  await drawDoodleStroke(screenPt.x, screenPt.y, 55, 22);
  await page.waitForFunction(() => document.querySelectorAll('svg.canvas-svg g[data-layer-type="doodle-brush"] path').length === 2);

  const [doodleProj2Dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const doodleProj2Path = path.join(tmp, 'doodle-project-2.svgm.json');
  await doodleProj2Dl.saveAs(doodleProj2Path);
  const doodleProj2 = JSON.parse(fs.readFileSync(doodleProj2Path, 'utf8'));
  const doodleEl2 = doodleProj2.document.elements.find((e) => e.type === 'doodle-brush');
  assert(doodleEl2.doodle.strokes.length === 2, 'second stroke recorded while zoomed + rotated');
  assert(doodleEl2.blendMode === 'screen', `blend mode persisted (${doodleEl2.blendMode})`);
  assert(Math.abs(doodleEl2.rotation - 30) < 0.01, `layer rotation persisted (${doodleEl2.rotation})`);
  const secondStrokeStart = doodleEl2.doodle.strokes[1].points[0];
  assert(
    Math.abs(secondStrokeStart.x - inverseInfo.local.x) < 3 && Math.abs(secondStrokeStart.y - inverseInfo.local.y) < 3,
    `pointer mapped via layerEl.getScreenCTM().inverse(): got (${secondStrokeStart.x},${secondStrokeStart.y}) expected (${inverseInfo.local.x.toFixed(2)},${inverseInfo.local.y.toFixed(2)})`,
  );

  // Switch contextual toolbar to Animate mode: None + 9 motions, choose Trace then Sparkle.
  await page.locator('.doodle-mode-btn[data-mode="animate"]').click();
  await page.waitForSelector('.doodle-toolbar[data-mode="animate"]');
  const doodleMotionSelect = page.locator('select[aria-label="Doodle motion"]');
  const motionValues = await doodleMotionSelect.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
  assert(
    motionValues.join(',') === 'none,trace,flow,dash,comet,wobble,scribble,goo,pulse,sparkle',
    `motion list has None + 9 motions (${motionValues.join(',')})`,
  );
  assert((await doodleMotionSelect.inputValue()) === 'none', 'motion None by default');
  await doodleMotionSelect.selectOption('trace');
  await page.waitForFunction(() => (document.querySelector('select[aria-label="Doodle motion"]')?.value ?? '') === 'trace');
  // At playhead 0 every stroke is hidden (display none), not just dashed to a leaked dot.
  const hiddenAtZero = await page.evaluate(() => {
    const paths = Array.from(document.querySelectorAll('svg.canvas-svg g[data-layer-type="doodle-brush"] path'));
    return {
      total: paths.length,
      hidden: paths.filter((p) => p.getAttribute('display') === 'none').length,
    };
  });
  assert(hiddenAtZero.total === 2 && hiddenAtZero.hidden === 2, `all doodle strokes hidden at t=0 (${JSON.stringify(hiddenAtZero)})`);
  // Play briefly then pause: strokes animate in (visible partial stroke, not stray start dots).
  await page.locator('.tbtn.primary').click();
  await page.waitForTimeout(320);
  await page.locator('.tbtn.primary').click();
  await page.waitForTimeout(100);
  const doodlePreviewState = await page.evaluate(() => ({
    time: document.querySelector('.time-readout')?.textContent ?? '',
    paths: Array.from(document.querySelectorAll('svg.canvas-svg g[data-layer-type="doodle-brush"] path')).map((p) => ({
      display: p.getAttribute('display'),
      dash: p.getAttribute('stroke-dashoffset'),
      dasharray: p.getAttribute('stroke-dasharray'),
    })),
  }));
  assert(
    !doodlePreviewState.time.startsWith('0.00') &&
      doodlePreviewState.paths.length === 2 &&
      doodlePreviewState.paths.some((p) => p.display !== 'none' && p.dash !== null),
    `animated doodle preview partial after playback: ${JSON.stringify(doodlePreviewState)}`,
  );

  const [doodleSvgDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export SVG")')]);
  const doodleSvgPath = path.join(tmp, 'doodle-export.svg');
  await doodleSvgDl.saveAs(doodleSvgPath);
  const doodleSvg = fs.readFileSync(doodleSvgPath, 'utf8');
  assert(doodleSvg.includes('data-layer-type="doodle-brush"'), 'export keeps doodle layer group marker');
  assert(doodleSvg.includes('<defs>') && doodleSvg.includes('<mask ') && doodleSvg.includes('<style id='), 'export includes defs + mask + scoped style');
  assert(doodleSvg.includes('<metadata ') && doodleSvg.includes('data-format="doodle-brush-v1"'), 'export embeds raw strokes in metadata');
  assert(doodleSvg.includes('animate attributeName="stroke-dashoffset"'), 'export includes SMIL draw-on animation in mask');
  assert(doodleSvg.includes('mix-blend-mode:screen'), 'export includes layer blend mode');
  const exportedIds = [...doodleSvg.matchAll(/(?:^|\s)id="([^"]+)"/g)].map((m) => m[1]);
  assert(exportedIds.length >= 4 && new Set(exportedIds).size === exportedIds.length, `export IDs unique (${exportedIds.length})`);
  await page.waitForSelector('.toast');
  assert((await page.locator('.toast.error').count()) === 0, 'doodle SVG export has no RONA validation errors');

  const [doodleProj3Dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const doodleProj3Path = path.join(tmp, 'doodle-project-3.svgm.json');
  await doodleProj3Dl.saveAs(doodleProj3Path);
  const doodleProj3 = JSON.parse(fs.readFileSync(doodleProj3Path, 'utf8'));
  const doodleEl3 = doodleProj3.document.elements.find((e) => e.type === 'doodle-brush');
  assert(doodleEl3.doodle.animation.enabled === true, 'animation setting saved in project');
  assert(doodleEl3.doodle.animation.motion === 'trace', `trace motion saved (${doodleEl3.doodle.animation.motion})`);
  assert(doodleEl3.doodle.strokes.length === 2, 'raw strokes remain available non-destructively after export');

  // Switch to a non-Trace motion (Sparkle) and verify toolbar hint + preview/save.
  await doodleMotionSelect.selectOption('sparkle');
  await page.waitForFunction(() => (document.querySelector('select[aria-label="Doodle motion"]')?.value ?? '') === 'sparkle');
  const sparkleHint = (await page.textContent('.doodle-toolbar .doodle-hint')) ?? '';
  assert(sparkleHint.toLowerCase().includes('bintang'), `sparkle motion hint shown: ${sparkleHint}`);
  await page.waitForFunction(() => document.querySelector('svg.canvas-svg g[data-doodle-motion="sparkle"]') !== null);
  const [doodleProj4Dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const doodleProj4Path = path.join(tmp, 'doodle-project-4.svgm.json');
  await doodleProj4Dl.saveAs(doodleProj4Path);
  const doodleProj4 = JSON.parse(fs.readFileSync(doodleProj4Path, 'utf8'));
  const doodleEl4 = doodleProj4.document.elements.find((e) => e.type === 'doodle-brush');
  assert(doodleEl4.doodle.animation.motion === 'sparkle' && doodleEl4.doodle.animation.enabled === true, 'sparkle motion saved');
  assert(doodleEl4.doodle.strokes.length === 2, 'raw strokes preserved with sparkle motion');

  // ---- 28. Brush Templates picker: live previews, filters, include-animation toggle, custom templates + pack JSON ----
  await page.locator('.doodle-template-btn').click();
  await page.waitForSelector('[data-doodle-template-picker]');
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card').length === 12);
  assert(
    (await page.locator('[data-doodle-template-picker] .tpl-card').count()) === 12,
    'template picker shows 12 built-in cards',
  );
  const previewSvgCount = await page.locator('[data-doodle-template-picker] .tpl-preview-svg g[data-layer-type="doodle-brush"]').count();
  assert(previewSvgCount === 12, `all cards render live engine preview SVG (${previewSvgCount})`);
  const previewD1 = await page.evaluate(() =>
    document
      .querySelector('.tpl-card[data-template-id="builtin-comic-ink"] .tpl-preview-svg path')
      ?.getAttribute('d'),
  );
  await page.waitForFunction(
    (prev) => {
      const d = document
        .querySelector('.tpl-card[data-template-id="builtin-comic-ink"] .tpl-preview-svg path')
        ?.getAttribute('d');
      return !!d && d !== prev;
    },
    previewD1,
    { timeout: 3000 },
  );
  const previewD2 = await page.evaluate(() =>
    document
      .querySelector('.tpl-card[data-template-id="builtin-comic-ink"] .tpl-preview-svg path')
      ?.getAttribute('d'),
  );
  assert(!!previewD1 && !!previewD2 && previewD1 !== previewD2, 'template mini preview is actually animated by the motion engine');

  // Category filters.
  await page.locator('.tpl-filter-chip[data-filter="neon"]').click();
  assert((await page.locator('[data-doodle-template-picker] .tpl-card').count()) === 1, 'Neon filter shows 1 template');
  assert(((await page.textContent('[data-doodle-template-picker] .tpl-card .tpl-name')) ?? '').includes('Neon Comet'), 'Neon filter card is Neon Comet');
  await page.locator('.tpl-filter-chip[data-filter="ink"]').click();
  assert((await page.locator('[data-doodle-template-picker] .tpl-card').count()) === 4, 'Ink filter shows 4 templates');
  await page.locator('.tpl-filter-chip[data-filter="my"]').click();
  assert((await page.locator('[data-doodle-template-picker] .tpl-empty').count()) === 1, 'My Templates empty state shown');
  await page.locator('.tpl-filter-chip[data-filter="all"]').click();
  assert((await page.locator('[data-doodle-template-picker] .tpl-card').count()) === 12, 'All filter restores 12 templates');

  // Include Animation OFF → brush only, current motion (sparkle) untouched.
  const includeCheck = page.locator('input[aria-label="Include Animation"]');
  assert(await includeCheck.isChecked(), 'Include Animation ON by default');
  await includeCheck.uncheck();
  await page.locator('.tpl-card[data-template-id="builtin-liquid-slime"]').click();
  await page.waitForSelector('[data-doodle-template-picker]', { state: 'detached' });
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('Liquid Slime'));
  const offToast = (await page.textContent('.toast-text')) ?? '';
  assert(offToast.includes('brush saja'), `brush-only apply toast: ${offToast}`);
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('svg.canvas-svg g[data-layer-type="doodle-brush"] path')).some(
      (p) => (p.getAttribute('stroke') ?? '').toLowerCase() === '#7cff4f',
    ),
  );
  const [tplOffDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save")')]);
  const tplOffPath = path.join(tmp, 'template-off.svgm.json');
  await tplOffDl.saveAs(tplOffPath);
  const tplOffEl = JSON.parse(fs.readFileSync(tplOffPath, 'utf8')).document.elements.find((e) => e.type === 'doodle-brush');
  assert(tplOffEl.doodle.defaults.type === 'solid' && tplOffEl.doodle.defaults.color === '#7cff4f', 'brush-only applied Liquid Slime brush');
  assert(tplOffEl.doodle.animation.motion === 'sparkle', 'brush-only kept current motion (sparkle)');

  // Include Animation ON → Neon Comet applies brush + comet motion + gradient defs.
  await page.locator('.doodle-template-btn').click();
  await page.waitForSelector('[data-doodle-template-picker]');
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card').length === 12);
  await page.locator('.tpl-card[data-template-id="builtin-neon-comet"]').click();
  await page.waitForSelector('[data-doodle-template-picker]', { state: 'detached' });
  await page.waitForFunction(() => (document.querySelector('.toast-text')?.textContent ?? '').includes('Neon Comet'));
  const onToast = (await page.textContent('.toast-text')) ?? '';
  assert(onToast.includes('brush + motion comet'), `brush+motion apply toast: ${onToast}`);
  await page.waitForFunction(() => (document.querySelector('select[aria-label="Doodle motion"]')?.value ?? '') === 'comet');
  const gradientPreview = await page.evaluate(() => {
    const layer = document.querySelector('svg.canvas-svg g[data-layer-type="doodle-brush"]');
    const grads = Array.from(layer.querySelectorAll('linearGradient'));
    return {
      stops: grads.flatMap((g) => Array.from(g.querySelectorAll('stop')).map((s) => s.getAttribute('stop-color'))),
      usesUrl: Array.from(layer.querySelectorAll('path')).some((p) => (p.getAttribute('stroke') ?? '').startsWith('url(#')),
    };
  });
  assert(
    gradientPreview.stops.includes('#22e6ff') && gradientPreview.stops.includes('#ff3df2') && gradientPreview.usesUrl,
    `Neon Comet gradient rendered in canvas: ${JSON.stringify(gradientPreview)}`,
  );

  // Save current as template → custom card in My Templates + localStorage.
  await page.locator('.doodle-template-btn').click();
  await page.waitForSelector('[data-doodle-template-picker]');
  await page.locator('.tpl-save-btn').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card.custom').length === 1);
  const savedName = (await page.textContent('[data-doodle-template-picker] .tpl-card.custom .tpl-name')) ?? '';
  assert(savedName.includes('My Brush'), `custom template saved with default name (${savedName})`);
  const storedAfterSave = await page.evaluate(() => localStorage.getItem('rona.doodle-brush.templates.v1') ?? '');
  assert(storedAfterSave.includes('My Brush') && storedAfterSave.includes('comet'), 'custom template persisted in localStorage');

  // Duplicate, rename inline, delete custom copy.
  const customCard = page.locator('[data-doodle-template-picker] .tpl-card.custom').first();
  await customCard.hover();
  await customCard.locator('button[aria-label^="Duplicate"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card.custom').length === 2);
  const dupCard = page.locator('[data-doodle-template-picker] .tpl-card.custom').nth(1);
  await dupCard.hover();
  await dupCard.locator('button[aria-label^="Rename"]').click();
  const renameInput = page.locator('[data-doodle-template-picker] .tpl-rename-input');
  await renameInput.fill('My Neon Signature');
  await renameInput.press('Enter');
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('[data-doodle-template-picker] .tpl-card.custom .tpl-name')).some((n) =>
      (n.textContent ?? '').includes('My Neon Signature'),
    ),
  );
  const copyCard = page.locator('[data-doodle-template-picker] .tpl-card.custom', { hasText: 'My Brush 1' }).first();
  await copyCard.hover();
  await copyCard.locator('button[aria-label^="Delete"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card.custom').length === 1);
  assert(
    ((await page.textContent('[data-doodle-template-picker] .tpl-card.custom .tpl-name')) ?? '').includes('My Neon Signature'),
    'renamed custom template remains after deleting duplicate',
  );

  // Export JSON pack.
  const [packDl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.tpl-footer button', { hasText: 'Export JSON' }).click(),
  ]);
  const packPath = path.join(tmp, 'templates-pack.json');
  await packDl.saveAs(packPath);
  const packJson = JSON.parse(fs.readFileSync(packPath, 'utf8'));
  assert(packJson.format === 'rona-doodle-brush-templates' && packJson.templates.length === 1, 'exported JSON template pack valid');
  assert(packJson.templates[0].name === 'My Neon Signature', 'pack contains renamed custom template');

  // Import JSON pack (modified id/name) via hidden file input.
  const importPack = {
    ...packJson,
    templates: [{ ...packJson.templates[0], id: 'imported-star-1', name: 'Imported Star', motion: { ...packJson.templates[0].motion, type: 'sparkle' } }],
  };
  const tplImportPath = path.join(tmp, 'templates-import.json');
  fs.writeFileSync(tplImportPath, JSON.stringify(importPack, null, 2));
  await page.locator('input[aria-label="Import template pack file"]').setInputFiles(tplImportPath);
  await page.waitForFunction(() => (document.querySelector('.tpl-status')?.textContent ?? '').includes('Import 1 template'));
  await page.waitForFunction(() => document.querySelectorAll('[data-doodle-template-picker] .tpl-card.custom').length === 2);
  const myNames = await page.locator('[data-doodle-template-picker] .tpl-card.custom .tpl-name').allTextContents();
  assert(myNames.some((n) => n.includes('Imported Star')) && myNames.some((n) => n.includes('My Neon Signature')), `imported template merged into My Templates (${myNames.join(', ')})`);
  await page.locator('.tpl-head-actions button[title="Tutup template picker"]').click();
  await page.waitForSelector('[data-doodle-template-picker]', { state: 'detached' });

  assert(errors.length === 0, `browser errors: ${errors.join(' | ')}`);
  console.log('E2E OK — SVGator workflow, gradients, node editing, complex import, Ease baking, raster JPG/PNG assets, gesture recording + tidy, motion path editing, doodle-brush layer + templates.');
  console.log(`Artifacts: ${tmp}`);
} finally {
  if (browser) await browser.close();
  if (process.platform === 'win32' && server.pid) {
    spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    server.kill();
  }
}
